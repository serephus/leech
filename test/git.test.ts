import type { Octokit } from "@octokit/rest";
import { describe, expect, it } from "vitest";
import { SyncCommitter } from "../src/git";

interface GitCalls {
  blobs: Array<Record<string, unknown>>;
  trees: Array<Record<string, unknown>>;
  commits: Array<Record<string, unknown>>;
  updates: Array<Record<string, unknown>>;
}

/** In-memory stand-in for the Git Data API (no network). */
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
  };
  return { octokit: octokit as unknown as Octokit, calls };
}

function makeCommitter(): {
  committer: SyncCommitter;
  calls: GitCalls;
} {
  const { octokit, calls } = fakeOctokit();
  return {
    committer: new SyncCommitter(octokit, "o", "r", "main", "bot", "bot@example.com"),
    calls,
  };
}

describe("SyncCommitter", () => {
  it("chains commits and pushes them with a single ref update", async () => {
    const { committer, calls } = makeCommitter();
    await committer.init();

    await committer.commitSubmission(
      [{ path: "a.md", content: "a" }],
      "leech: a",
      1704067200
    );
    await committer.commitSubmission(
      [{ path: "b.md", content: "b" }],
      "leech: b",
      1704067300
    );

    expect(calls.commits).toHaveLength(2);
    expect(calls.commits[0]!.parents).toEqual(["head0"]);
    expect(calls.trees[0]!.base_tree).toBe("tree0");
    expect(calls.commits[1]!.parents).toEqual(["commit-1"]);
    expect(calls.trees[1]!.base_tree).toBe("tree-1");

    expect(await committer.flush()).toBe(2);
    expect(calls.updates).toEqual([
      {
        owner: "o",
        repo: "r",
        ref: "heads/main",
        sha: "commit-2",
        force: false,
      },
    ]);
  });

  it("stamps submission commits with the submission timestamp", async () => {
    const { committer, calls } = makeCommitter();
    await committer.init();
    await committer.commitSubmission(
      [{ path: "a.md", content: "a" }],
      "leech: a",
      1704067200
    );
    expect(calls.commits[0]!.author).toMatchObject({
      name: "bot",
      email: "bot@example.com",
      date: "2024-01-01T00:00:00.000Z",
    });
  });

  it("does not advance the watermark with a post-sync commit", async () => {
    const { committer, calls } = makeCommitter();
    await committer.init();
    await committer.commitPostSync(
      [{ path: "index.md", content: "x" }],
      "leech: post-sync",
      1704067300
    );
    expect(calls.commits[0]!.author).toMatchObject({
      date: "2024-01-01T00:01:40.000Z",
    });
  });

  it("is a no-op when nothing was committed", async () => {
    const { committer, calls } = makeCommitter();
    await committer.init();
    expect(await committer.flush()).toBe(0);
    expect(calls.updates).toHaveLength(0);
  });

  it("always encodes buffers as base64", async () => {
    const { committer, calls } = makeCommitter();
    await committer.init();
    const bytes = Buffer.from([0x00, 0x01, 0x02, 0xff]);
    await committer.commitSubmission(
      [{ path: "a.bin", content: bytes }],
      "leech: bin",
      0
    );
    expect(calls.blobs[0]).toMatchObject({
      encoding: "base64",
      content: bytes.toString("base64"),
    });
  });

  it("keeps an explicit string encoding", async () => {
    const { committer, calls } = makeCommitter();
    await committer.init();
    await committer.commitSubmission(
      [{ path: "a.bin", content: "AAEC", encoding: "base64" }],
      "leech: bin",
      0
    );
    expect(calls.blobs[0]).toMatchObject({
      encoding: "base64",
      content: "AAEC",
    });
  });

  it("commits executable files with the 100755 tree mode", async () => {
    const { committer, calls } = makeCommitter();
    await committer.init();
    await committer.commitSubmission(
      [{ path: "run.sh", content: "#!/bin/sh\n", mode: "100755" }],
      "leech: script",
      0
    );
    const tree = calls.trees[0]!.tree as Array<Record<string, unknown>>;
    expect(tree[0]).toMatchObject({ path: "run.sh", mode: "100755" });
  });

  it("rejects duplicate output paths before creating any blob", async () => {
    const { committer, calls } = makeCommitter();
    await committer.init();
    await expect(
      committer.commitSubmission(
        [
          { path: "same.md", content: "a" },
          { path: "same.md", content: "b" },
        ],
        "leech: dup",
        0
      )
    ).rejects.toThrow(/duplicate output path/);
    expect(calls.blobs).toHaveLength(0);
  });
});
