import { describe, expect, it } from "vitest";
import {
  auditCommand,
  filterAuditTargets,
  formatAuditMarkdown,
  summarizeAuditReports,
} from "../../src/commands/audit.js";
import { filterDoctorServers, parseDoctorExcludeList } from "../../src/commands/doctor.js";
import type { SecurityReport } from "../../src/core/security-scanner.js";
import type { InstalledServer } from "../../src/core/server-inventory.js";

function makeReport(overrides: Partial<SecurityReport>): SecurityReport {
  return {
    server: "srv",
    source: "npm",
    score: 90,
    riskLevel: "LOW",
    vulnerabilities: [],
    metadata: null,
    ...overrides,
  };
}

describe("summarizeAuditReports", () => {
  it("counts npm vs non-npm sources, risky servers, and vulnerability severities", () => {
    const summary = summarizeAuditReports([
      makeReport({ server: "safe-npm", source: "npm", riskLevel: "LOW" }),
      makeReport({
        server: "risky-npm",
        source: "npm",
        riskLevel: "HIGH",
        vulnerabilities: [
          { severity: "critical", title: "RCE" },
          { severity: "moderate", title: "ReDoS" },
        ],
      }),
      makeReport({ server: "local-py", source: "local", riskLevel: "UNKNOWN" }),
    ]);

    expect(summary).toEqual({
      total: 3,
      npmCount: 2,
      nonNpmCount: 1,
      withIssues: 1,
      vulnerabilities: {
        critical: 1,
        high: 0,
        moderate: 1,
        low: 0,
      },
    });
  });
});

describe("filterDoctorServers", () => {
  const sample: InstalledServer[] = [
    { name: "github", clients: ["cursor"], config: { command: "npx", args: [] }, status: "healthy" },
    { name: "fetch", clients: ["claude-code"], config: { command: "uvx", args: [] }, status: "healthy" },
  ];

  it("returns all servers when filter is omitted and narrows to exact match when provided", () => {
    expect(filterDoctorServers(sample)).toHaveLength(2);
    expect(filterDoctorServers(sample, "  fetch ")).toEqual([sample[1]]);
    expect(filterDoctorServers(sample, "missing")).toEqual([]);
  });
});

describe("filterAuditTargets and audit --exclude", () => {
  const lockServers = {
    github: { source: "npm" as const, resolved: "@modelcontextprotocol/server-github" },
    memory: { source: "npm" as const, resolved: "@modelcontextprotocol/server-memory" },
    postgres: { source: "npm" as const, resolved: "@modelcontextprotocol/server-postgres" },
  };

  it("excludes servers case-insensitively and exposes auditCommand.args.exclude", () => {
    expect("exclude" in (auditCommand.args ?? {})).toBe(true);
    const excludeList = parseDoctorExcludeList(" MEMORY , , missing ");
    expect(excludeList).toEqual(["MEMORY", "missing"]);

    const remaining = filterAuditTargets(lockServers, undefined, excludeList);
    expect(Object.keys(remaining)).toEqual(["github", "postgres"]);
    expect(filterAuditTargets(lockServers, "memory", excludeList)).toEqual({});
    expect(Object.keys(filterAuditTargets(lockServers, "github", excludeList))).toEqual(["github"]);
  });
});

describe("audit — formatAuditMarkdown", () => {
  it("formats Markdown table escaping pipes/newlines and handles non-npm sources", () => {
    const md = formatAuditMarkdown([
      makeReport({
        server: "edge|npm",
        source: "npm",
        score: 40,
        riskLevel: "HIGH",
        vulnerabilities: [
          { severity: "critical", title: "Prototype\nPollution | CVE-1" },
          { severity: "moderate", title: "ReDoS" },
        ],
      }),
      makeReport({
        server: "local-py",
        source: "local",
        score: null,
        riskLevel: "UNKNOWN",
        vulnerabilities: [],
      }),
      makeReport({
        server: "safe-srv",
        source: "npm",
        score: 95,
        riskLevel: "LOW",
        vulnerabilities: [],
      }),
    ]);

    expect(md).toContain("## mcpman Security Audit Report");
    expect(md).toContain("- **Servers Scanned:** `3` (`2` npm, `1` non-npm)");
    expect(md).toContain("- **Servers With Issues:** `1`");
    expect(md).toContain(
      "- **Vulnerabilities:** `2` (`1` critical, `0` high, `1` moderate, `0` low)",
    );
    expect(md).toContain("| Server | Source | Score | Risk | Vulnerabilities |");
    expect(md).toContain(
      "| `edge\\|npm` | `npm` | `40/100` | `HIGH` | [critical] Prototype Pollution \\| CVE-1; [moderate] ReDoS |",
    );
    expect(md).toContain("| `local-py` | `local` | `—` | `UNKNOWN` | non-npm (unverified) |");
    expect(md).toContain("| `safe-srv` | `npm` | `95/100` | `LOW` | none |");
  });

  it("supports summaryOnly mode without table and handles empty reports", () => {
    const summaryMd = formatAuditMarkdown([makeReport({ server: "a" })], { summaryOnly: true });
    expect(summaryMd).toContain("## mcpman Security Audit Report");
    expect(summaryMd).toContain("- **Servers Scanned:** `1` (`1` npm, `0` non-npm)");
    expect(summaryMd).not.toContain("| Server | Source |");

    const emptyMd = formatAuditMarkdown([]);
    expect(emptyMd).toContain("- **Servers Scanned:** `0` (`0` npm, `0` non-npm)");
    expect(emptyMd).toContain("No MCP servers scanned or matching the current filter.");
  });

  it("exposes markdown, output, and summary-only CLI flags on auditCommand", () => {
    expect("markdown" in (auditCommand.args ?? {})).toBe(true);
    expect("output" in (auditCommand.args ?? {})).toBe(true);
    expect("summary-only" in (auditCommand.args ?? {})).toBe(true);
  });
});
