import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { renderTemplate } from "./render";
import type { TemplateContext } from "./render";
import type { CommitFile } from "./git";
import type { HookErrorPolicy, SubmissionPhase } from "./config";
import type { SyncSummary } from "./types";
import { log } from "./log";

/* ------------------------------------------------------------------ */
/* Environment                                                         */
/* ------------------------------------------------------------------ */

const SENSITIVE_ENV_KEY_RE = /^INPUT_/;
const SENSITIVE_ENV_KEYS = new Set([
  "LEETCODE_SESSION",
  "LEETCODE_CSRF_TOKEN",
  "LEECH_SESSION",
  "LEECH_CSRF",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "ACTIONS_RUNTIME_TOKEN",
  "ACTIONS_ID_TOKEN_REQUEST_URL",
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
]);

/** Removes action/leech secrets so child hooks can never inherit them. */
export function scrubEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (SENSITIVE_ENV_KEY_RE.test(key) || SENSITIVE_ENV_KEYS.has(key)) continue;
    out[key] = value;
  }
  return out;
}

export interface HookEnvVars {
  hook: string;
  phase?: string;
  repo: string;
  branch: string;
  destination: string;
  site: string;
  dryRun: boolean;
  verbose: boolean;
  workspace?: string;
  submission?: { id: number; timestamp: number; lang: string };
  question?: { titleSlug: string; title: string; frontendId: string };
}

/** Builds the LEECH_* convenience variables exposed to hooks. */
export function hookEnvVars(v: HookEnvVars): Record<string, string> {
  return {
    LEECH_HOOK: v.hook,
    LEECH_PHASE: v.phase ?? "",
    LEECH_REPO: v.repo,
    LEECH_BRANCH: v.branch,
    LEECH_DESTINATION: v.destination,
    LEECH_SITE: v.site,
    LEECH_DRY_RUN: v.dryRun ? "true" : "false",
    LEECH_VERBOSE: v.verbose ? "true" : "false",
    LEECH_HOOK_DIR: v.workspace ?? "",
    LEECH_SUBMISSION_ID: v.submission ? String(v.submission.id) : "",
    LEECH_SUBMISSION_TIMESTAMP: v.submission
      ? String(v.submission.timestamp)
      : "",
    LEECH_SUBMISSION_LANG: v.submission?.lang ?? "",
    LEECH_QUESTION_SLUG: v.question?.titleSlug ?? "",
    LEECH_QUESTION_TITLE: v.question?.title ?? "",
    LEECH_FRONTEND_ID: v.question?.frontendId ?? "",
  };
}

/** Scrubs the process environment and overlays the LEECH_* variables. */
export function hookEnv(
  base: NodeJS.ProcessEnv,
  vars: Record<string, string>
): NodeJS.ProcessEnv {
  return { ...scrubEnv(base), ...vars };
}

/* ------------------------------------------------------------------ */
/* Hook context                                                        */
/* ------------------------------------------------------------------ */

export interface RepoContext {
  repo: { owner: string; name: string };
  branch: string;
  destination: string;
  site: string;
  dryRun: boolean;
  verbose: boolean;
}

export interface PreHookContext extends RepoContext {
  hook: "pre";
  watermark: number;
  prefix: string;
}

export interface SubmissionHookContext extends RepoContext {
  hook: "submission";
  phase: SubmissionPhase;
  index: number;
  total: number;
  submission: TemplateContext["submission"];
  question: TemplateContext["question"];
  files: { path: string; asset: boolean }[];
  workspace: string;
}

export interface PostHookContext extends RepoContext {
  hook: "post";
  summary: SyncSummary;
  finalWatermark: number;
  /** Number of per-submission commits created in this run (the post commit is extra). */
  commitCount: number;
  submissions: Array<{
    id: number;
    slug: string;
    lang: string;
    timestamp: number;
    files: string[];
  }>;
}

export function buildRepoContext(o: {
  owner: string;
  repo: string;
  branch: string;
  destination: string;
  site: string;
  dryRun: boolean;
  verbose: boolean;
}): RepoContext {
  return {
    repo: { owner: o.owner, name: o.repo },
    branch: o.branch,
    destination: o.destination,
    site: o.site,
    dryRun: o.dryRun,
    verbose: o.verbose,
  };
}

export function preHookContext(
  repo: RepoContext,
  watermark: number,
  prefix: string
): PreHookContext {
  return { ...repo, hook: "pre", watermark, prefix };
}

export function submissionHookContext(
  repo: RepoContext,
  phase: SubmissionPhase,
  index: number,
  total: number,
  context: TemplateContext,
  files: { path: string; asset: boolean }[],
  workspace: string
): SubmissionHookContext {
  return {
    ...repo,
    hook: "submission",
    phase,
    index,
    total,
    submission: context.submission,
    question: context.question,
    files,
    workspace,
  };
}

export function postHookContext(
  repo: RepoContext,
  summary: SyncSummary,
  finalWatermark: number,
  commitCount: number,
  submissions: PostHookContext["submissions"]
): PostHookContext {
  return {
    ...repo,
    hook: "post",
    summary,
    finalWatermark,
    commitCount,
    submissions,
  };
}

/* ------------------------------------------------------------------ */
/* Workspace protocol                                                  */
/* ------------------------------------------------------------------ */

/**
 * Writes the given commit files into `dir` at their repo-relative paths so a
 * hook can edit/add/delete them in place.
 */
export async function materializeWorkspace(
  dir: string,
  files: CommitFile[]
): Promise<void> {
  const root = path.resolve(dir) + path.sep;
  for (const f of files) {
    const abs = path.resolve(dir, f.path);
    if (!abs.startsWith(root)) {
      throw new Error(`refusing to write outside workspace: ${f.path}`);
    }
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const data =
      typeof f.content === "string"
        ? Buffer.from(f.content, "utf8")
        : f.content;
    await fs.writeFile(abs, data);
  }
}

/**
 * Reads the workspace back into commit files. Unchanged originals keep their
 * original content/encoding (so binary assets are never re-encoded); changed
 * or new files are detected as utf-8 or base64 by a NUL-byte heuristic.
 */
export async function collectWorkspace(
  dir: string,
  originals: CommitFile[]
): Promise<CommitFile[]> {
  const originalByPath = new Map(originals.map((f) => [f.path, f]));
  const collected: CommitFile[] = [];

  async function walk(rel: string): Promise<void> {
    const abs = rel ? path.join(dir, rel) : dir;
    const entries = await fs.readdir(abs, { withFileTypes: true });
    for (const entry of entries) {
      // A hook that initializes a repository must not commit its internals.
      if (entry.name === ".git") continue;
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(relPath);
      } else if (entry.isFile()) {
        const absPath = path.join(dir, relPath);
        const bytes = await fs.readFile(absPath);
        const stat = await fs.stat(absPath);
        const mode: CommitFile["mode"] =
          stat.mode & 0o111 ? "100755" : "100644";
        const original = originalByPath.get(relPath);
        if (original) {
          const originalBytes =
            typeof original.content === "string"
              ? Buffer.from(original.content, "utf8")
              : original.content;
          if (bytes.equals(originalBytes)) {
            collected.push(
              (original.mode ?? "100644") === mode ? original : { ...original, mode }
            );
            continue;
          }
        }
        const binary = bytes.includes(0);
        collected.push({
          path: relPath,
          content: binary ? bytes : bytes.toString("utf8"),
          encoding: binary ? "base64" : "utf-8",
          mode,
        });
      }
    }
  }

  await walk("");
  collected.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return collected;
}

/**
 * Creates a private temp directory, runs `fn`, and always removes the
 * directory afterwards (even when `fn` throws).
 */
export async function withTempWorkspace<T>(
  fn: (dir: string) => Promise<T>
): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "leech-hook-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

export interface ResolvedHook {
  run: string;
  cwd?: string;
  timeoutMs?: number;
  onError?: HookErrorPolicy;
  env?: Record<string, string>;
}

export interface RunHookResult {
  ok: boolean;
  timedOut: boolean;
  error?: string;
}

/** Grace period between SIGTERM and SIGKILL for a timed-out hook. */
const KILL_GRACE_MS = 2000;

/**
 * Builds the argv for the configured shell. bash-like shells get `-e -o
 * pipefail`; POSIX shells (dash/sh) reject `-o pipefail`, so they get `-c`
 * with `set -e` prepended to the command.
 */
export function shellArgs(shell: string, run: string): string[] {
  const name = path.basename(shell).toLowerCase();
  if (["bash", "zsh", "ksh", "mksh"].includes(name)) {
    return ["-e", "-o", "pipefail", "-c", run];
  }
  return ["-c", `set -e\n${run}`];
}

/**
 * Signals a hook and all of its descendants. The child is spawned detached, so
 * it leads its own process group and `-pid` reaches backgrounded children too.
 */
export function signalProcessTree(
  child: ChildProcess,
  signal: NodeJS.Signals
): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
  }
}

/**
 * Runs a hook command. `run`/`cwd`/`env` values are rendered as Nunjucks
 * templates against `context` first; the context is also written to stdin as
 * JSON. Returns ok/timedOut/error; exit-code policy is applied by the caller.
 */
export async function runHook(
  hook: ResolvedHook,
  context: object,
  opts: {
    shell: string;
    name: string;
    verbose: boolean;
    defaultTimeoutMs: number;
    baseEnv: NodeJS.ProcessEnv;
  }
): Promise<RunHookResult> {
  const timeoutMs = hook.timeoutMs ?? opts.defaultTimeoutMs;
  const env: NodeJS.ProcessEnv = { ...opts.baseEnv };

  let run: string;
  let cwd: string | undefined;
  try {
    run = renderTemplate(hook.run, context);
    cwd = hook.cwd ? renderTemplate(hook.cwd, context) : undefined;
    for (const [key, value] of Object.entries(hook.env ?? {})) {
      env[key] = renderTemplate(value, context);
    }
  } catch (err) {
    return {
      ok: false,
      timedOut: false,
      error: `render: ${(err as Error).message}`,
    };
  }

  return new Promise<RunHookResult>((resolve) => {
    let settled = false;
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;

    const child = spawn(opts.shell, shellArgs(opts.shell, run), {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      // Own process group, so a timeout can signal backgrounded descendants.
      detached: true,
    });

    const finish = (result: RunHookResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        signalProcessTree(child, "SIGTERM");
        const killer = setTimeout(() => {
          signalProcessTree(child, "SIGKILL");
        }, KILL_GRACE_MS);
        killer.unref();
      }, timeoutMs);
      timer.unref();
    }

    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => (stdout += d));
    child.stderr.on("data", (d: string) => (stderr += d));

    // Spawn failures (e.g. missing shell) surface here rather than on close.
    child.on("error", (err) => {
      finish({ ok: false, timedOut, error: err.message });
    });

    child.on("close", (code, signal) => {
      const output = [stdout.trimEnd(), stderr.trimEnd()]
        .filter((s) => s.length > 0)
        .join("\n");
      if (timedOut) {
        // The shell is gone, but backgrounded descendants may still be alive.
        signalProcessTree(child, "SIGKILL");
        if (output) hookLog(opts.name, output);
        finish({
          ok: false,
          timedOut: true,
          error: `timed out after ${timeoutMs}ms`,
        });
        return;
      }
      if (code === 0) {
        if (opts.verbose && output) hookLog(opts.name, output);
        finish({ ok: true, timedOut: false });
      } else {
        if (output) hookLog(opts.name, output);
        finish({
          ok: false,
          timedOut: false,
          error: `exited with code ${code ?? signal ?? "unknown"}`,
        });
      }
    });

    child.stdin.on("error", () => {
      /* ignore EPIPE when the hook never reads stdin */
    });
    child.stdin.end(JSON.stringify(context));
  });
}

function hookLog(name: string, message: string): void {
  for (const line of message.split("\n")) {
    console.log(`[leech:hook:${name}] ${line}`);
  }
}

/** Resolves the effective error policy for a hook (skip only for submission). */
export function resolveOnError(
  hookOnError: HookErrorPolicy | undefined,
  globalOnError: HookErrorPolicy,
  allowSkip: boolean
): "fail" | "warn" | "skip" {
  const policy = hookOnError ?? globalOnError;
  if (policy === "skip" && !allowSkip) return "warn";
  return policy;
}

/** Configuration shared by every hook in a run. */
export interface HookRunnerOptions {
  shell: string;
  timeoutMs: number;
  onError: HookErrorPolicy;
  verbose: boolean;
}

/**
 * Runs hooks and applies their error policy. Centralizes what was previously
 * repeated at each call site (pre / submission / post).
 */
export class HookRunner {
  constructor(private readonly options: HookRunnerOptions) {}

  /**
   * Runs `hook` (a no-op when undefined) and returns the applied policy.
   * `allowSkip` enables the `skip` policy — only meaningful for the
   * per-submission before-commit hook. A `fail` policy throws.
   */
  async run(
    name: string,
    hook: ResolvedHook | undefined,
    context: object,
    baseEnv: NodeJS.ProcessEnv,
    opts: { allowSkip?: boolean } = {}
  ): Promise<"ok" | "warn" | "skip"> {
    if (!hook) return "ok";

    const result = await runHook(hook, context, {
      shell: this.options.shell,
      name,
      verbose: this.options.verbose,
      defaultTimeoutMs: this.options.timeoutMs,
      baseEnv,
    });
    if (result.ok) return "ok";

    const reason = result.error ?? "non-zero exit";
    const policy = resolveOnError(
      hook.onError,
      this.options.onError,
      opts.allowSkip ?? false
    );
    if (policy === "skip") {
      log(`hook "${name}" requested skip (${reason})`);
      return "skip";
    }
    if (policy === "warn") {
      log(`warning: hook "${name}" failed (${reason}); continuing`);
      return "warn";
    }
    throw new Error(`hook "${name}" failed: ${reason}`);
  }
}
