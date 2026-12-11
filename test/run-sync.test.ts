import type { Octokit } from "@octokit/rest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseConfig } from "../src/config";
import type { LeetCodeClient } from "../src/leetcode";
import { runSync } from "../src/sync";
import type { Question, SubmissionDetails, SubmissionListEntry } from "../src/types";

afterEach(() => {
  vi.restoreAllMocks();
});

const mkEntry = (
  id: number,
  slug: string,
  timestamp: number,
  statusDisplay = "Accepted"
): SubmissionListEntry => ({
  id,
  title: slug,
  titleSlug: slug,
  timestamp,
  statusDisplay,
  lang: "python3",
  runtime: null,
  memory: null,
});

const mkDetails = (id: number, timestamp: number): SubmissionDetails => ({
  id,
  timestamp,
  statusDisplay: "Accepted",
  lang: "python3",
  code: `code${id}`,
  runtime: null,
  memory: null,
  runtimePercentile: null,
  memoryPercentile: null,
});

const mkQuestion = (slug: string, title: string): Question => ({
  frontendId: "1",
  title,
  titleSlug: slug,
  difficulty: "Easy",
  tags: [],
  contentHtml: `<p>${title}</p>`,
  acceptanceRate: null,
  isPaidOnly: false,
});

interface GitCalls {
  blobs: Array<Record<string, unknown>>;
  trees: Array<Record<string, unknown>>;
  commits: Array<Record<string, unknown>>;
  updates: Array<Record<string, unknown>>;
}

function fakeOctokit(): { octokit: Octokit; calls: GitCalls } {
  const calls: GitCalls = { blobs: [], trees: [], commits: [], updates: [] };
  const octokit = {
    git: {
      getRef: async () => ({ data: { object: { sha: "head0" } } }),
      getTree: async () => ({ data: { sha: "tree0" } }),
      createBlob: async (args: Record<string, unknown>) => {
        calls.blobs.push(args);
        return { data: { sha: `blob-${calls.blobs.length}` } };
      },
      createTree: async (args: Record<string, unknown>) => {
        calls.trees.push(args);
        return { data: { sha: `tree-${calls.trees.length}` } };
      },
      createCommit: async (args: Record<string, unknown>) => {
        calls.commits.push(args);
        return {
          data: {
            sha: `commit-${calls.commits.length}`,
            tree: { sha: `tree-${calls.trees.length}` },
          },
        };
      },
      updateRef: async (args: Record<string, unknown>) => {
        calls.updates.push(args);
        return { data: {} };
      },
    },
    repos: {
      listCommits: async () => ({ data: [] }),
    },
  };
  return { octokit: octokit as unknown as Octokit, calls };
}

function fakeClient(
  entries: SubmissionListEntry[],
  details: Map<number, SubmissionDetails>,
  questions: Map<string, Question>
): LeetCodeClient {
  return {
    listSubmissions: async () => ({ hasMore: false, submissions: entries }),
    getSubmissionDetails: async (id: number) => details.get(id) ?? null,
    getQuestion: async (slug: string) => questions.get(slug) ?? null,
  } as unknown as LeetCodeClient;
}

const CONFIG = `repo:
  owner: o
  name: r
branch: main
files:
  - filename: "{{ question.title_slug }}/README.md"
    content: "{{ submission.code }}"
`;

function fixtures(): {
  entries: SubmissionListEntry[];
  details: Map<number, SubmissionDetails>;
  questions: Map<string, Question>;
} {
  const entries = [
    mkEntry(3, "two-sum", 300),
    mkEntry(2, "two-sum", 200, "Wrong Answer"),
    mkEntry(1, "add-two", 100),
  ];
  const details = new Map([
    [3, mkDetails(3, 300)],
    [2, mkDetails(2, 200)],
    [1, mkDetails(1, 100)],
  ]);
  const questions = new Map([
    ["two-sum", mkQuestion("two-sum", "Two Sum")],
    ["add-two", mkQuestion("add-two", "Add Two")],
  ]);
  return { entries, details, questions };
}

describe("runSync", () => {
  it("renders a dry run without creating commits", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { octokit, calls } = fakeOctokit();
    const { entries, details, questions } = fixtures();

    const summary = await runSync({
      octokit,
      client: fakeClient(entries, details, questions),
      config: parseConfig(CONFIG),
      dryRun: true,
    });

    expect(summary).toMatchObject({
      scanned: 3,
      skippedFiltered: 1,
      synced: 2,
      watermark: 0,
    });
    expect(calls.blobs).toHaveLength(0);
    expect(calls.commits).toHaveLength(0);
    expect(calls.updates).toHaveLength(0);
  });

  it("commits oldest-first and appends a post-sync commit at the final watermark", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { octokit, calls } = fakeOctokit();
    const { entries, details, questions } = fixtures();

    const config = parseConfig(`${CONFIG}
hooks:
  submission: |
    printf "hooked\\n" >> "$LEECH_HOOK_DIR/solutions/{{ question.title_slug }}/README.md"
    printf "extra\\n" > "$LEECH_HOOK_DIR/extra.txt"
  post:
    run: printf "index\\n" > "$LEECH_HOOK_DIR/index.md"
`);

    const summary = await runSync({
      octokit,
      client: fakeClient(entries, details, questions),
      config,
    });

    expect(summary).toMatchObject({ scanned: 3, skippedFiltered: 1, synced: 2 });

    // One commit per synced submission, oldest first, plus the post commit.
    expect(calls.commits.map((c) => c.message)).toEqual([
      "leech: Sync Add Two (python3)",
      "leech: Sync Two Sum (python3)",
      "leech: post-sync",
    ]);

    // The before-commit hook edited the rendered file and added a new one.
    expect(
      calls.blobs.some(
        (blob) =>
          typeof blob.content === "string" && blob.content.includes("hooked")
      )
    ).toBe(true);
    const firstTree = calls.trees[0]!.tree as Array<Record<string, unknown>>;
    expect(firstTree.map((entry) => entry.path)).toContain("extra.txt");

    // The post commit is stamped with the newest submission timestamp, so the
    // next run's watermark does not jump past skipped submissions.
    expect(calls.commits[2]!.author).toMatchObject({
      date: "1970-01-01T00:05:00.000Z",
    });

    expect(calls.updates).toHaveLength(1);
    expect(calls.updates[0]!.sha).toBe("commit-3");
  });
});
