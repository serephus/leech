import { afterEach, describe, expect, it, vi } from "vitest";
import { parseArgs, parseRepo } from "../src/cli";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseArgs", () => {
  it("parses separate and inline values", () => {
    expect(
      parseArgs(["--config", "@config.yaml", "--repo=o/r", "--dry-run"])
    ).toEqual({
      config: "@config.yaml",
      repo: "o/r",
      dryRun: true,
      verbose: false,
    });
  });

  it("parses all value flags", () => {
    expect(
      parseArgs([
        "--session",
        "s",
        "--csrf",
        "c",
        "--token",
        "t",
        "--branch",
        "deploy",
      ])
    ).toEqual({
      session: "s",
      csrf: "c",
      token: "t",
      branch: "deploy",
      dryRun: false,
      verbose: false,
    });
  });

  it("handles --help", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(parseArgs(["--help"])).toBeNull();
  });

  it("rejects unknown flags", () => {
    expect(() => parseArgs(["--nope"])).toThrow(/unknown argument/);
  });

  it("rejects a missing value", () => {
    expect(() => parseArgs(["--config"])).toThrow(/missing value/);
  });

  it("rejects a value on a boolean flag", () => {
    expect(() => parseArgs(["--dry-run=true"])).toThrow(/takes no value/);
  });
});

describe("parseRepo", () => {
  it("splits owner/name", () => {
    expect(parseRepo("serephus/solutions")).toEqual({
      owner: "serephus",
      name: "solutions",
    });
  });

  it("rejects anything that is not owner/name", () => {
    expect(() => parseRepo("solutions")).toThrow(/owner\/name/);
    expect(() => parseRepo("a/b/c")).toThrow(/owner\/name/);
  });
});
