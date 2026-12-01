import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { filterHealthResults, parseConcurrency } from "../../src/commands/health.js";
import { filterOutdatedResults, parseUpdateTypeFilter } from "../../src/commands/outdated.js";
import updateCommand, {
  filterUpdateEntries,
  formatUpdateMarkdown,
  summarizeUpdateEntries,
  writeUpdateOutputFile,
} from "../../src/commands/update.js";
import type { UpdateInfo } from "../../src/core/version-checker.js";

describe("health and outdated command helpers", () => {
  it("parseConcurrency validates defaults and integer range 1..50", () => {
    expect(parseConcurrency(undefined)).toBe(5);
    expect(parseConcurrency(" ")).toBe(5);
    expect(parseConcurrency("12")).toBe(12);
    expect(() => parseConcurrency("0")).toThrow(/Invalid --concurrency value/);
    expect(() => parseConcurrency("51")).toThrow(/Invalid --concurrency value/);
    expect(() => parseConcurrency("abc")).toThrow(/Invalid --concurrency value/);
  });

  it("filterHealthResults keeps only unhealthy entries when requested", () => {
    const sample = [
      { serverName: "ok", status: "healthy" as const, checks: [], checkedAt: "2026-11-29T00:00:00Z" },
      { serverName: "bad", status: "unhealthy" as const, checks: [], checkedAt: "2026-11-29T00:00:00Z" },
      { serverName: "unk", status: "unknown" as const, checks: [], checkedAt: "2026-11-29T00:00:00Z" },
    ];
    expect(filterHealthResults(sample, false)).toHaveLength(3);
    expect(filterHealthResults(sample, true).map((r) => r.serverName)).toEqual(["bad"]);
  });

  it("parseUpdateTypeFilter and filterOutdatedResults filter by server, semver bump type, and outdated flag", () => {
    expect(parseUpdateTypeFilter(undefined)).toBeUndefined();
    expect(parseUpdateTypeFilter(" MINOR ")).toBe("minor");
    expect(() => parseUpdateTypeFilter("prerelease")).toThrow(/Invalid --type value/);

    const items: UpdateInfo[] = [
      {
        server: "fetch",
        packageName: "@modelcontextprotocol/server-fetch",
        currentVersion: "1.0.0",
        latestVersion: "2.0.0",
        hasUpdate: true,
        updateType: "major",
        source: "npm",
      },
      {
        server: "git",
        packageName: "@modelcontextprotocol/server-git",
        currentVersion: "1.0.0",
        latestVersion: "1.1.0",
        hasUpdate: true,
        updateType: "minor",
        source: "npm",
      },
      {
        server: "memory",
        packageName: "@modelcontextprotocol/server-memory",
        currentVersion: "1.0.0",
        latestVersion: "1.0.0",
        hasUpdate: false,
        updateType: "none",
        source: "npm",
      },
    ];

    expect(filterOutdatedResults(items, true).map((r) => r.server)).toEqual(["fetch", "git"]);
    expect(filterOutdatedResults(items, false, { type: "minor" }).map((r) => r.server)).toEqual(["git"]);
    expect(filterOutdatedResults(items, false, { server: "memory" }).map((r) => r.server)).toEqual(["memory"]);
    expect(filterOutdatedResults(items, true, { server: "memory" })).toEqual([]);
  });

  it("update command exposes --markdown, -o/--output, --summary-only and formats reports", () => {
    const args = updateCommand.args as Record<string, { alias?: string; type?: string }>;
    expect(args.markdown?.type).toBe("boolean");
    expect(args.output?.alias).toBe("o");
    expect(args["summary-only"]?.type).toBe("boolean");

    const sample: UpdateInfo[] = [
      {
        server: "fetch|edge",
        packageName: "@mcp/fetch",
        currentVersion: "1.0.0",
        latestVersion: "2.0.0",
        hasUpdate: true,
        updateType: "major",
        source: "npm|public",
      },
      {
        server: "git",
        packageName: "@mcp/git",
        currentVersion: "1.2.0",
        latestVersion: "1.2.0",
        hasUpdate: false,
        updateType: "none",
        source: "npm",
      },
    ];

    expect(filterUpdateEntries(sample, true).map((u) => u.server)).toEqual(["fetch|edge"]);

    const summary = summarizeUpdateEntries(sample);
    expect(summary).toEqual({
      totalChecked: 2,
      upToDate: 1,
      outdated: 1,
      major: 1,
      minor: 0,
      patch: 0,
    });

    const mdFull = formatUpdateMarkdown(sample);
    expect(mdFull).toContain("## mcpman Update Check Report");
    expect(mdFull).toContain("- **Servers Checked:** `2`");
    expect(mdFull).toContain("- **Updates Available:** `1` (`1` major, `0` minor, `0` patch)");
    expect(mdFull).toContain("| `fetch\\|edge` | `1.0.0` | `2.0.0` | `major` | npm\\|public |");

    const mdSummary = formatUpdateMarkdown(sample, { summaryOnly: true });
    expect(mdSummary).toContain("- **Up to Date:** `1`");
    expect(mdSummary).not.toContain("| Server | Current |");

    const mdEmpty = formatUpdateMarkdown([]);
    expect(mdEmpty).toContain("No servers matching the current filter.");

    const tmpDir = mkdtempSync(join(tmpdir(), "mcpman-update-md-"));
    try {
      const target = join(tmpDir, "nested", "update.md");
      const written = writeUpdateOutputFile(target, mdFull);
      expect(existsSync(written)).toBe(true);
      expect(readFileSync(written, "utf-8")).toBe(mdFull);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
