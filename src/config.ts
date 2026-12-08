import { load } from "js-yaml";
import { z } from "zod";

export const DEFAULT_COMMIT_PREFIX = "leech:";

const DIFFICULTIES = ["Easy", "Medium", "Hard"] as const;
type Difficulty = (typeof DIFFICULTIES)[number];

const DEFAULT_FILTERS = {
  status: "accepted" as const,
  languages: [] as string[],
  excludeLanguages: [] as string[],
  problems: [] as string[],
  excludeProblems: [] as string[],
  difficulty: [] as Difficulty[],
  excludeDifficulty: [] as Difficulty[],
  tags: [] as string[],
  excludeTags: [] as string[],
};

const DEFAULT_COMMIT = {
  prefix: DEFAULT_COMMIT_PREFIX,
  message: "Sync {{ question.title }} ({{ submission.lang }})",
  authorName: "leech-bot",
  authorEmail: "leech-bot@users.noreply.github.com",
};

const DEFAULT_CLIENT = { delayMs: 250 };

const DEFAULT_RENDER = { throwOnUndefined: false };

/** Default output layout: one folder per problem (under `destination`, default `solutions/`). */
export const DEFAULT_FILES: FileTemplate[] = [
  {
    filename: "{{ question.title_slug }}/README.md",
    content: `---
title: "{{ question.title }}"
id: {{ question.frontend_id }}
slug: "{{ question.title_slug }}"
difficulty: {{ question.difficulty }}
lang: "{{ submission.lang }}"
status: "{{ submission.status }}"
timestamp: {{ submission.timestamp }}
date: "{{ submission.timestamp | datefmt('YYYY-MM-DD') }}"
tags: [{% for t in question.tags %}"{{ t }}"{% if not loop.last %}, {% endif %}{% endfor %}]
---

# {{ question.title }}

{{ question.content | toMarkdown({ gfm: true }) }}
`,
  },
  {
    filename: "{{ question.title_slug }}/{{ submission.lang }}.{{ submission.lang_ext }}",
    content: `{{ submission.code }}
`,
  },
];

const fileTemplateSchema = z
  .object({
    filename: z.string().min(1),
    content: z.string(),
  })
  .strict();

export const filterConfigSchema = z
  .object({
    status: z.enum(["accepted", "all"]).default(DEFAULT_FILTERS.status),
    languages: z.array(z.string()).default(DEFAULT_FILTERS.languages),
    excludeLanguages: z
      .array(z.string())
      .default(DEFAULT_FILTERS.excludeLanguages),
    problems: z.array(z.string()).default(DEFAULT_FILTERS.problems),
    excludeProblems: z
      .array(z.string())
      .default(DEFAULT_FILTERS.excludeProblems),
    difficulty: z
      .array(z.enum(DIFFICULTIES))
      .default(DEFAULT_FILTERS.difficulty),
    excludeDifficulty: z
      .array(z.enum(DIFFICULTIES))
      .default(DEFAULT_FILTERS.excludeDifficulty),
    tags: z.array(z.string()).default(DEFAULT_FILTERS.tags),
    excludeTags: z.array(z.string()).default(DEFAULT_FILTERS.excludeTags),
    since: z
      .union([z.number(), z.string()])
      .transform(parseBound)
      .nullish(),
    until: z
      .union([z.number(), z.string()])
      .transform(parseBound)
      .nullish(),
  })
  .strict()
  .default({ ...DEFAULT_FILTERS });

export const commitConfigSchema = z
  .object({
    prefix: z.string().min(1).default(DEFAULT_COMMIT.prefix),
    message: z.string().default(DEFAULT_COMMIT.message),
    authorName: z.string().default(DEFAULT_COMMIT.authorName),
    authorEmail: z.string().default(DEFAULT_COMMIT.authorEmail),
  })
  .strict()
  .default({ ...DEFAULT_COMMIT });

export const clientConfigSchema = z
  .object({
    delayMs: z
      .number()
      .int()
      .min(0)
      .max(10000)
      .default(DEFAULT_CLIENT.delayMs),
  })
  .strict()
  .default({ ...DEFAULT_CLIENT });

export const renderConfigSchema = z
  .object({
    throwOnUndefined: z
      .boolean()
      .default(DEFAULT_RENDER.throwOnUndefined),
  })
  .strict()
  .default({ ...DEFAULT_RENDER });

const HOOK_ERROR_POLICIES = ["fail", "warn"] as const;
const SUBMISSION_HOOK_ERROR_POLICIES = ["fail", "warn", "skip"] as const;
const SUBMISSION_HOOK_PHASES = ["before-commit", "after-commit"] as const;

const DEFAULT_HOOKS = {
  shell: "bash",
  timeoutMs: 30000,
  onError: "fail" as const,
};

const hookBaseSchema = z
  .object({
    run: z.string().min(1),
    cwd: z.string().optional(),
    timeoutMs: z.number().int().min(0).optional(),
    onError: z.enum(HOOK_ERROR_POLICIES).optional(),
    env: z.record(z.string(), z.string()).optional(),
  })
  .strict();

const submissionHookSchema = hookBaseSchema.extend({
  when: z.enum(SUBMISSION_HOOK_PHASES).default("before-commit"),
  onError: z.enum(SUBMISSION_HOOK_ERROR_POLICIES).optional(),
});

const postHookSchema = hookBaseSchema.extend({
  commit: z.string().nullable().optional(),
});

/**
 * A hook accepts a plain string shorthand (`run`) or an object. The string is
 * expanded to `{ run }` before validation so the object schema's defaults
 * (e.g. `when: before-commit`) still apply.
 */
function hookField<S extends z.ZodType>(schema: S) {
  return z.preprocess(
    (value) => (typeof value === "string" ? { run: value } : value),
    schema
  );
}

const preHookFieldSchema = hookField(hookBaseSchema);
const submissionHookFieldSchema = hookField(submissionHookSchema);
const postHookFieldSchema = hookField(postHookSchema);

export const hooksConfigSchema = z
  .object({
    shell: z.string().min(1).default(DEFAULT_HOOKS.shell),
    timeoutMs: z.number().int().min(0).default(DEFAULT_HOOKS.timeoutMs),
    onError: z.enum(HOOK_ERROR_POLICIES).default(DEFAULT_HOOKS.onError),
    pre: preHookFieldSchema.optional(),
    submission: submissionHookFieldSchema.optional(),
    post: postHookFieldSchema.optional(),
  })
  .strict()
  .default({ ...DEFAULT_HOOKS });

export const configSchema = z
  .object({
    repo: z
      .object({ owner: z.string().min(1), name: z.string().min(1) })
      .strict()
      .optional(),
    branch: z.string().min(1).optional(),
    destination: z
      .string()
      .default("solutions")
      .transform(normalizeDestination),
    site: z.enum(["leetcode.com", "leetcode.cn"]).default("leetcode.com"),
    assets: z
      .string()
      .nullable()
      .default(null)
      .transform(normalizeAssets),
    filters: filterConfigSchema,
    // A factory keeps parses independent: mutating one config's `files` must
    // not mutate the shared DEFAULT_FILES constant (or later parses).
    files: z
      .array(fileTemplateSchema)
      .min(1)
      .default(() => DEFAULT_FILES.map((file) => ({ ...file }))),
    commit: commitConfigSchema,
    client: clientConfigSchema,
    render: renderConfigSchema,
    hooks: hooksConfigSchema,
  })
  .strict();

// Config types are derived from the zod schema so they cannot drift from it.
export type FileTemplate = z.infer<typeof fileTemplateSchema>;
export type FilterConfig = z.infer<typeof filterConfigSchema>;
export type CommitConfig = z.infer<typeof commitConfigSchema>;
export type ClientConfig = z.infer<typeof clientConfigSchema>;
export type RenderConfig = z.infer<typeof renderConfigSchema>;
export type HookConfig = z.infer<typeof hookBaseSchema>;
export type SubmissionHookConfig = z.infer<typeof submissionHookSchema>;
export type PostHookConfig = z.infer<typeof postHookSchema>;
export type HooksConfig = z.infer<typeof hooksConfigSchema>;
export type HookErrorPolicy = (typeof SUBMISSION_HOOK_ERROR_POLICIES)[number];
export type SubmissionPhase = (typeof SUBMISSION_HOOK_PHASES)[number];
export type LeechConfig = z.infer<typeof configSchema>;

export function parseConfig(raw: string): LeechConfig {
  let data: unknown;
  try {
    data = load(raw);
  } catch (err) {
    throw new Error(`config is not valid YAML: ${(err as Error).message}`);
  }
  if (data === null || data === undefined) data = {};
  if (typeof data !== "object") {
    throw new Error("config must be a YAML mapping");
  }

  const parsed = configSchema.safeParse(data);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new Error(`invalid config: ${details}`);
  }

  return parsed.data;
}

export function normalizeDestination(dest: string): string {
  return dest.replace(/^\/+|\/+$/g, "");
}

/**
 * Normalizes the merged assets config: strips leading/trailing slashes from a
 * path value; `null` (disabled) and `""` (assets under destination) pass through.
 */
function normalizeAssets(value: string | null): string | null {
  return value === null ? null : value.trim().replace(/^\/+|\/+$/g, "");
}

/** Parses a filter bound: unix seconds, a numeric string, or an ISO/date string. */
export function parseBound(value: number | string): number {
  if (typeof value === "number") return Math.floor(value);
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const ts = Date.parse(trimmed);
  if (Number.isNaN(ts)) {
    throw new Error(`cannot parse date bound "${value}"`);
  }
  return Math.floor(ts / 1000);
}
