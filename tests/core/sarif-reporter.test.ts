import { describe, expect, it } from "vitest";
import {
  exceedsFailThreshold,
  formatAuditSarif,
  parseFailSeverity,
} from "../../src/core/sarif-reporter.js";
import type { SecurityReport } from "../../src/core/security-scanner.js";

function sampleReports(): SecurityReport[] {
  return [
    {
      server: "safe-pkg",
      source: "npm",
      score: 94,
      riskLevel: "LOW",
      vulnerabilities: [],
      metadata: null,
    },
    {
      server: "risky-pkg",
      source: "npm",
      score: 38,
      riskLevel: "HIGH",
      vulnerabilities: [
        {
          severity: "high",
          title: "Prototype pollution via unsanitized merge",
          url: "https://osv.dev/vulnerability/GHSA-0001-0002-0003",
        },
      ],
      metadata: null,
    },
    {
      server: "untrusted-pkg",
      source: "npm",
      score: 48,
      riskLevel: "MEDIUM",
      vulnerabilities: [],
      metadata: null,
    },
  ];
}

describe("sarif-reporter", () => {
  it("formats vulnerabilities and elevated risk warnings into valid SARIF 2.1.0", () => {
    const sarif = formatAuditSarif(sampleReports(), "2.5.0");
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs).toHaveLength(1);
    expect(sarif.runs[0]?.tool.driver.name).toBe("mcpman-audit");
    expect(sarif.runs[0]?.tool.driver.version).toBe("2.5.0");
    expect(sarif.runs[0]?.results).toHaveLength(2);

    const vulnResult = sarif.runs[0]?.results[0];
    expect(vulnResult?.ruleId).toBe("MCPMAN-VULN-HIGH");
    expect(vulnResult?.level).toBe("error");
    expect(vulnResult?.message.text).toContain("risky-pkg");
    expect(vulnResult?.locations[0]?.physicalLocation.artifactLocation.uri).toBe(
      "mcp-servers/risky-pkg",
    );

    const riskResult = sarif.runs[0]?.results[1];
    expect(riskResult?.ruleId).toBe("MCPMAN-RISK-MEDIUM");
    expect(riskResult?.level).toBe("warning");
  });

  it("evaluates --fail-on thresholds across vulnerability severities and risk levels", () => {
    const reports = sampleReports();
    expect(parseFailSeverity("HIGH")).toBe("high");
    expect(() => parseFailSeverity("bogus")).toThrow(/Invalid --fail-on/);
    expect(exceedsFailThreshold(reports, "low")).toBe(true);
    expect(exceedsFailThreshold(reports, "medium")).toBe(true);
    expect(exceedsFailThreshold(reports, "high")).toBe(true);
    expect(exceedsFailThreshold(reports, "critical")).toBe(false);
  });
});
