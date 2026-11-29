import { describe, expect, it } from "vitest";
import { parseOptionalPositiveMs, shouldFailBenchSlo } from "../../src/commands/bench.js";
import { summarizeValidation } from "../../src/commands/validate.js";

describe("bench SLO helpers and validate summary", () => {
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
