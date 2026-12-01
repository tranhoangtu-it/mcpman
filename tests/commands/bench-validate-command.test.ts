import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { filterVulnerableReports } from "../../src/commands/audit.js";
import { parseOptionalPositiveMs, shouldFailBenchSlo } from "../../src/commands/bench.js";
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
  it("reports v2.50.0 version and builds UpgradeReportJson cleanly", () => {
    expect(APP_VERSION).toBe("2.50.0");
    expect(buildUpgradeReportJson("2.30.0", "2.30.0", true, false)).toEqual({
      currentVersion: "2.30.0",
      latestVersion: "2.30.0",
      updateAvailable: false,
      checkOnly: true,
      upgraded: false,
    });
    expect(buildUpgradeReportJson("2.30.0", "2.50.0", false, true)).toEqual({
      currentVersion: "2.30.0",
      latestVersion: "2.50.0",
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
});
