import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import diffCommand, {
  filterConfigDiffs,
  formatDiffMarkdown,
  shouldFailDiff,
  summarizeConfigDiff,
  writeDiffOutputFile,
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
    expect(diffCommand.args?.markdown?.type).toBe("boolean");
    expect(diffCommand.args?.output?.alias).toBe("o");
    expect(diffCommand.args?.["summary-only"]?.type).toBe("boolean");
  });

  it("formats Markdown diff reports, summary-only output, and writes output files cleanly", () => {
    const identical = summarizeConfigDiff("cursor", "vscode", []);
    const identicalMd = formatDiffMarkdown(identical);
    expect(identicalMd).toContain("## mcpman Config Diff Report");
    expect(identicalMd).toContain("- **Status:** `IDENTICAL`");
    expect(identicalMd).toContain("_Configurations are identical._");

    const drifted = summarizeConfigDiff("cursor", "vscode", [
      { server: "fetch|v2", change: "added" },
      { server: "github", change: "changed", details: ["command: npx -> node", "env | updated"] },
    ]);
    const fullMd = formatDiffMarkdown(drifted);
    expect(fullMd).toContain("- **Status:** `DRIFT_DETECTED`");
    expect(fullMd).toContain("| `fetch\\|v2` | `added` | — |");
    expect(fullMd).toContain("| `github` | `changed` | command: npx -> node; env \\| updated |");

    const summaryOnlyMd = formatDiffMarkdown(drifted, { summaryOnly: true });
    expect(summaryOnlyMd).toContain("- **Total Differences:** `2`");
    expect(summaryOnlyMd).not.toContain("| Server | Change |");

    const tmpRoot = mkdtempSync(join(tmpdir(), "mcpman-diff-out-"));
    try {
      const target = join(tmpRoot, "nested", "diff-report.md");
      const writtenPath = writeDiffOutputFile(target, fullMd.trimEnd());
      const content = readFileSync(writtenPath, "utf-8");
      expect(content.endsWith("\n")).toBe(true);
      expect(content).toContain("## mcpman Config Diff Report");
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
