import { describe, expect, it } from "vitest";
import { parseOptionalPositiveMs, shouldFailBenchSlo } from "../../src/commands/bench.js";
import { filterUpdateEntries, shouldFailUpdateCheck } from "../../src/commands/update.js";
import { buildUpgradeReportJson } from "../../src/commands/upgrade.js";
import { filterValidationResults, summarizeValidation } from "../../src/commands/validate.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("bench SLO helpers, upgrade JSON, and validate filters", () => {
  it("reports v2.30.0 version and builds UpgradeReportJson cleanly", () => {
    expect(APP_VERSION).toBe("2.30.0");
    expect(buildUpgradeReportJson("2.29.0", "2.29.0", true, false)).toEqual({
      currentVersion: "2.29.0",
      latestVersion: "2.29.0",
      updateAvailable: false,
      checkOnly: true,
      upgraded: false,
    });
    expect(buildUpgradeReportJson("2.29.0", "2.30.0", false, true)).toEqual({
      currentVersion: "2.29.0",
      latestVersion: "2.30.0",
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
});
