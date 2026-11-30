import { describe, expect, it } from "vitest";
import diffCommand, {
  filterConfigDiffs,
  shouldFailDiff,
  summarizeConfigDiff,
} from "../../src/commands/diff.js";
import { filterInstalledServerList } from "../../src/commands/list.js";

describe("filterInstalledServerList", () => {
  const sample = [
    { name: "github-mcp", clients: ["cursor"] },
    { name: "fetch", clients: ["claude-code"] },
    { name: "postgres-db", clients: ["zed"] },
  ];

  it("filters server entries case-insensitively by substring and exclude list", () => {
    expect(filterInstalledServerList(sample)).toHaveLength(3);
    expect(filterInstalledServerList(sample, "  GIT ")).toEqual([sample[0]]);
    expect(filterInstalledServerList(sample, "none")).toEqual([]);
    expect(filterInstalledServerList(sample, undefined, [" FETCH ", "missing"])).toEqual([
      sample[0],
      sample[2],
    ]);
    expect(filterInstalledServerList(sample, "git", ["github-mcp"])).toEqual([]);
  });
});

describe("summarizeConfigDiff and shouldFailDiff", () => {
  it("reports summary counts and exit-code gate accurately", () => {
    const identical = summarizeConfigDiff("cursor", "vscode", []);
    expect(identical.identical).toBe(true);
    expect(shouldFailDiff(identical.diffs, true)).toBe(false);

    const drifted = summarizeConfigDiff("cursor", "vscode", [
      { server: "fetch", change: "added" },
      { server: "legacy", change: "removed" },
      { server: "github", change: "changed", details: "args differ" },
    ]);
    expect(drifted.identical).toBe(false);
    expect(drifted.summary).toEqual({ added: 1, removed: 1, changed: 1, total: 3 });
    expect(shouldFailDiff(drifted.diffs, false)).toBe(false);
    expect(shouldFailDiff(drifted.diffs, true)).toBe(true);

    const filtered = filterConfigDiffs(drifted.diffs, ["fetch", "github"]);
    expect(filtered).toEqual([{ server: "legacy", change: "removed" }]);
    const filteredReport = summarizeConfigDiff("cursor", "vscode", filtered);
    expect(filteredReport.summary).toEqual({ added: 0, removed: 1, changed: 0, total: 1 });
    expect(filterConfigDiffs(drifted.diffs, [])).toEqual(drifted.diffs);
    expect(filterConfigDiffs(drifted.diffs, ["fetch", "legacy", "github"])).toEqual([]);
    expect(shouldFailDiff([], true)).toBe(false);
    expect(diffCommand.args?.exclude).toBeDefined();
  });
});
