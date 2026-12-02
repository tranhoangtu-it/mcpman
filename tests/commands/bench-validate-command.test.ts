import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filterVulnerableReports } from "../../src/commands/audit.js";
import benchCommand, {
  type BenchReport,
  formatBenchMarkdown,
  parseOptionalPositiveMs,
  shouldFailBenchSlo,
  summarizeBenchResult,
  writeBenchOutput,
} from "../../src/commands/bench.js";
import * as benchService from "../../src/core/bench-service.js";
import * as lockfile from "../../src/core/lockfile.js";
import { filterUpdateEntries, shouldFailUpdateCheck } from "../../src/commands/update.js";
import { buildUpgradeReportJson } from "../../src/commands/upgrade.js";
import {
  filterValidationResults,
  formatValidateMarkdown,
  summarizeValidation,
  writeValidateOutputFile,
} from "../../src/commands/validate.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("bench SLO helpers, upgrade JSON, and validate filters", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports v2.60.0 version and builds UpgradeReportJson cleanly", () => {
    expect(APP_VERSION).toBe("2.60.0");
    expect(buildUpgradeReportJson("2.30.0", "2.30.0", true, false)).toEqual({
      currentVersion: "2.30.0",
      latestVersion: "2.30.0",
      updateAvailable: false,
      checkOnly: true,
      upgraded: false,
    });
    expect(buildUpgradeReportJson("2.30.0", "2.60.0", false, true)).toEqual({
      currentVersion: "2.30.0",
      latestVersion: "2.60.0",
      updateAvailable: true,
      checkOnly: false,
      upgraded: true,
    });
  });

  it("filterValidationResults narrows to failed entries only when requested", () => {
    const sample = [
      { file: "mcpman.lock", valid: true, errors: [] },
      { file: "cursor", valid: false, errors: ["invalid JSON"] },
    ];
    expect(filterValidationResults(sample, false)).toHaveLength(2);
    expect(filterValidationResults(sample, true)).toEqual([sample[1]]);
    expect(filterValidationResults([sample[0]], true)).toEqual([]);
  });

  it("filterUpdateEntries and shouldFailUpdateCheck gate update checks cleanly", () => {
    const updates = [
      {
        server: "up-to-date",
        currentVersion: "1.0.0",
        latestVersion: "1.0.0",
        hasUpdate: false,
      },
      {
        server: "stale",
        currentVersion: "1.0.0",
        latestVersion: "1.2.0",
        hasUpdate: true,
        updateType: "minor" as const,
      },
    ];
    expect(filterUpdateEntries(updates, false)).toHaveLength(2);
    expect(filterUpdateEntries(updates, true).map((u) => u.server)).toEqual(["stale"]);
    expect(shouldFailUpdateCheck(updates, false)).toBe(false);
    expect(shouldFailUpdateCheck(updates, true)).toBe(true);
    expect(shouldFailUpdateCheck([updates[0]], true)).toBe(false);
  });
  it("parseOptionalPositiveMs accepts blank or positive integers and rejects invalid inputs", () => {
    expect(parseOptionalPositiveMs(undefined)).toBeUndefined();
    expect(parseOptionalPositiveMs("   ")).toBeUndefined();
    expect(parseOptionalPositiveMs("250")).toBe(250);
    expect(() => parseOptionalPositiveMs("0")).toThrow(/Invalid --max-p95/);
    expect(() => parseOptionalPositiveMs("-10")).toThrow(/Invalid --max-p95/);
    expect(() => parseOptionalPositiveMs("abc")).toThrow(/Invalid --max-p95/);
  });

  it("shouldFailBenchSlo enforces timeoutMs and optional maxP95Ms", () => {
    expect(shouldFailBenchSlo(120, 1000, undefined)).toBe(false);
    expect(shouldFailBenchSlo(1200, 1000, undefined)).toBe(true);
    expect(shouldFailBenchSlo(180, 1000, 200)).toBe(false);
    expect(shouldFailBenchSlo(250, 1000, 200)).toBe(true);
  });

  it("summarizeValidation counts passed and failed validation entries", () => {
    expect(
      summarizeValidation([
        { file: "mcpman.lock", valid: true, errors: [] },
        { file: "cursor", valid: false, errors: ["invalid JSON"] },
      ]),
    ).toEqual({ total: 2, passed: 1, failed: 1, valid: false });

    expect(
      summarizeValidation([{ file: "mcpman.lock", valid: true, errors: [] }]),
    ).toEqual({ total: 1, passed: 1, failed: 0, valid: true });
  });

  it("filterVulnerableReports returns only servers with reported vulnerabilities when enabled", () => {
    const reports = [
      {
        server: "clean-srv",
        source: "npm" as const,
        packageName: "clean-srv",
        version: "1.0.0",
        score: 95,
        riskLevel: "LOW" as const,
        metadata: null,
        vulnerabilities: [],
      },
      {
        server: "vuln-srv",
        source: "npm" as const,
        packageName: "vuln-srv",
        version: "1.0.0",
        score: 40,
        riskLevel: "HIGH" as const,
        metadata: null,
        vulnerabilities: [
          {
            id: "GHSA-1234",
            severity: "high" as const,
            title: "Arbitrary command execution",
            range: "<2.0.0",
          },
        ],
      },
    ];
    expect(filterVulnerableReports(reports, false)).toHaveLength(2);
    expect(filterVulnerableReports(reports, true).map((r) => r.server)).toEqual(["vuln-srv"]);
    expect(filterVulnerableReports([reports[0]], true)).toEqual([]);
  });

  it("formatValidateMarkdown and writeValidateOutputFile render reports and handle filtering cleanly", () => {
    const allEntries = [
      { file: "mcpman.lock", valid: true, errors: [] },
      { file: "cursor|cfg.json", valid: false, errors: ["invalid|JSON\nline 2"] },
    ];
    const fullMd = formatValidateMarkdown(allEntries);
    expect(fullMd).toContain("## mcpman Validation Report");
    expect(fullMd).toContain("- **Files Checked:** `2`");
    expect(fullMd).toContain("- **Passed:** `1`");
    expect(fullMd).toContain("- **Failed:** `1`");
    expect(fullMd).toContain("- **Status:** `INVALID`");
    expect(fullMd).toContain("| `mcpman.lock` | `PASS` | — |");
    expect(fullMd).toContain("| `cursor\\|cfg.json` | `FAIL` | invalid\\|JSON line 2 |");

    const summaryOnlyMd = formatValidateMarkdown(allEntries, { summaryOnly: true });
    expect(summaryOnlyMd).toContain("- **Status:** `INVALID`");
    expect(summaryOnlyMd).not.toContain("| Target | Status |");

    const emptyFilteredMd = formatValidateMarkdown([], {
      allResults: [{ file: "mcpman.lock", valid: true, errors: [] }],
    });
    expect(emptyFilteredMd).toContain("- **Status:** `VALID`");
    expect(emptyFilteredMd).toContain("No validation entries matched the current filter.");

    const tmpDir = mkdtempSync(join(tmpdir(), "mcpman-validate-md-"));
    try {
      const outPath = join(tmpDir, "nested", "validate.md");
      writeValidateOutputFile(outPath, fullMd);
      const written = readFileSync(outPath, "utf-8");
      expect(written).toContain("## mcpman Validation Report");
      expect(written.endsWith("\n")).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("summarizeBenchResult handles mixed healthy, failed, SLO breaches, and all-failed edge case", () => {
    const mixedReport: BenchReport = {
      runs: 5,
      timeoutMs: 10000,
      maxP95Ms: 120,
      results: [
        { server: "fast-srv", runs: 5, minMs: 10, maxMs: 90, avgMs: 42, p50Ms: 38, p95Ms: 85 },
        { server: "slow-srv", runs: 5, minMs: 40, maxMs: 260, avgMs: 110, p50Ms: 95, p95Ms: 240 },
        {
          server: "broken-srv",
          runs: 5,
          minMs: 0,
          maxMs: 0,
          avgMs: 0,
          p50Ms: 0,
          p95Ms: 0,
          error: "spawn ENOENT",
        },
      ],
    };

    expect(summarizeBenchResult(mixedReport)).toEqual({
      totalServers: 3,
      okServers: 2,
      failedServers: 1,
      sloTargetMs: 120,
      sloBreaches: 1,
      fastestServer: "fast-srv",
      fastestP50Ms: 38,
      slowestServer: "slow-srv",
      slowestP95Ms: 240,
    });

    const allFailed: BenchReport = {
      results: [
        {
          server: "dead-1",
          runs: 2,
          minMs: 0,
          maxMs: 0,
          avgMs: 0,
          p50Ms: 0,
          p95Ms: 0,
          error: "timeout",
        },
      ],
    };

    expect(summarizeBenchResult(allFailed)).toEqual({
      totalServers: 1,
      okServers: 0,
      failedServers: 1,
      sloTargetMs: null,
      sloBreaches: 0,
      fastestServer: null,
      fastestP50Ms: null,
      slowestServer: null,
      slowestP95Ms: null,
    });
  });

  it("formatBenchMarkdown and writeBenchOutput render full/summary reports and normalize LF output", () => {
    const report: BenchReport = {
      runs: 3,
      timeoutMs: 5000,
      maxP95Ms: 100,
      results: [
        { server: "alpha|mcp", runs: 3, minMs: 12, maxMs: 40, avgMs: 25, p50Ms: 20, p95Ms: 39 },
        {
          server: "beta\nmcp",
          runs: 3,
          minMs: 80,
          maxMs: 190,
          avgMs: 125,
          p50Ms: 110,
          p95Ms: 185,
        },
        {
          server: "down-mcp",
          runs: 3,
          minMs: 0,
          maxMs: 0,
          avgMs: 0,
          p50Ms: 0,
          p95Ms: 0,
          error: "exit|1\ncrash",
        },
      ],
    };

    const fullMd = formatBenchMarkdown(report);
    expect(fullMd).toContain("# MCP Benchmark Report");
    expect(fullMd).toContain("- Total servers: 3");
    expect(fullMd).toContain("- SLO breaches: 1");
    expect(fullMd).toContain("SLO Breach Summary");
    expect(fullMd).toContain("| alpha\\|mcp | ok | 3 | 12 | 25 | 20 | 39 | 40 | pass | none |");
    expect(fullMd).toContain("| beta mcp | ok | 3 | 80 | 125 | 110 | 185 | 190 | breach | none |");
    expect(fullMd).toContain("| down-mcp | fail | 3 | — | — | — | — | — | fail | exit\\|1 crash |");

    const summaryOnlyMd = formatBenchMarkdown(report, { summaryOnly: true });
    expect(summaryOnlyMd).toContain("# MCP Benchmark Report");
    expect(summaryOnlyMd).toContain("SLO Breach Summary");
    expect(summaryOnlyMd).not.toContain("| Server |");

    const tmpDir = mkdtempSync(join(tmpdir(), "mcpman-bench-md-"));
    try {
      const outPath = join(tmpDir, "nested", "reports", "bench-report.md");
      const resolved = writeBenchOutput(outPath, `${fullMd.replaceAll("\n", "\r\n")}`);
      expect(existsSync(resolved)).toBe(true);
      const saved = readFileSync(resolved, "utf8");
      expect(saved.includes("\r\n")).toBe(false);
      expect(saved.endsWith("\n")).toBe(true);
      expect(saved).toContain("# MCP Benchmark Report");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("benchCommand supports --markdown, --summary-only, --output, --json, SLO breaches, and rejects --json + --markdown", async () => {
    expect(benchCommand.args?.markdown?.type).toBe("boolean");
    expect(benchCommand.args?.output?.alias).toBe("o");
    expect(benchCommand.args?.["summary-only"]?.type).toBe("boolean");

    vi.spyOn(lockfile, "readLockfile").mockReturnValue({
      lockfileVersion: 1,
      servers: {
        demo: {
          version: "1.0.0",
          source: "npm",
          command: "node",
          args: ["server.js"],
          envVars: [],
          installedAt: "2026-12-01T00:00:00.000Z",
          clients: [],
        },
      },
    } as never);
    vi.spyOn(benchService, "benchServer").mockResolvedValue({
      runs: 3,
      min: 15,
      max: 140,
      avg: 55,
      p50: 42,
      p95: 135,
      allTimes: [15, 42, 135],
    });

    const tmpDir = mkdtempSync(join(tmpdir(), "mcpman-bench-cli-"));
    try {
      const logs: string[] = [];
      vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(" "));
      });

      await benchCommand.run?.({
        args: { server: "demo", runs: "3", timeout: "5000", markdown: true } as never,
        rawArgs: [],
        cmd: benchCommand,
      });
      expect(logs.join("\n")).toContain("# MCP Benchmark Report");
      expect(logs.join("\n")).toContain("| demo | ok | 3 | 15 | 55 | 42 | 135 | 140 | — | none |");

      logs.length = 0;
      const mdOut = join(tmpDir, "out", "bench-summary.md");
      await benchCommand.run?.({
        args: {
          server: "demo",
          runs: "3",
          timeout: "5000",
          markdown: true,
          "summary-only": true,
          output: mdOut,
        } as never,
        rawArgs: [],
        cmd: benchCommand,
      });
      const writtenMd = readFileSync(mdOut, "utf8");
      expect(writtenMd).toContain("- Fastest server (p50): demo (42ms)");
      expect(writtenMd).not.toContain("| Server |");

      logs.length = 0;
      await benchCommand.run?.({
        args: { server: "demo", runs: "3", timeout: "5000", json: true } as never,
        rawArgs: [],
        cmd: benchCommand,
      });
      const jsonParsed = JSON.parse(logs.join("\n"));
      expect(jsonParsed.server).toBe("demo");
      expect(jsonParsed.p50).toBe(42);
      expect(jsonParsed.p95).toBe(135);
      expect(jsonParsed.summary.fastestServer).toBe("demo");

      const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
        throw new Error("EXIT_1");
      }) as never);
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await expect(
        benchCommand.run?.({
          args: { server: "demo", json: true, markdown: true } as never,
          rawArgs: [],
          cmd: benchCommand,
        }),
      ).rejects.toThrow("EXIT_1");
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errSpy).toHaveBeenCalled();

      exitSpy.mockClear();
      await expect(
        benchCommand.run?.({
          args: {
            server: "demo",
            runs: "3",
            timeout: "5000",
            "max-p95": "100",
            markdown: true,
          } as never,
          rawArgs: [],
          cmd: benchCommand,
        }),
      ).rejects.toThrow("EXIT_1");
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
