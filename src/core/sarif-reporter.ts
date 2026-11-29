import type { SecurityReport } from "./security-scanner.js";

export type FailSeverity = "low" | "medium" | "high" | "critical";

const SEVERITY_RANK: Record<string, number> = {
  low: 1,
  moderate: 2,
  medium: 2,
  high: 3,
  critical: 4,
};

const VALID_FAIL_LEVELS = new Set<FailSeverity>(["low", "medium", "high", "critical"]);

export interface SarifResult {
  ruleId: string;
  level: "note" | "warning" | "error";
  message: { text: string };
  locations: Array<{
    physicalLocation: {
      artifactLocation: { uri: string };
    };
  }>;
  properties?: Record<string, unknown>;
}

export interface SarifReport {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: Array<{
          id: string;
          name: string;
          shortDescription: { text: string };
        }>;
      };
    };
    results: SarifResult[];
  }>;
}

/** Validates `--fail-on` severity flag values cleanly. */
export function parseFailSeverity(value: string): FailSeverity {
  const normalized = value.trim().toLowerCase() as FailSeverity;
  if (!VALID_FAIL_LEVELS.has(normalized)) {
    throw new Error(
      `Invalid --fail-on severity "${value}". Valid values: low, medium, high, critical.`,
    );
  }
  return normalized;
}

function toSarifLevel(severity: string): "note" | "warning" | "error" {
  const rank = SEVERITY_RANK[severity.toLowerCase()] ?? 1;
  if (rank >= 3) return "error";
  if (rank === 2) return "warning";
  return "note";
}

/**
 * Returns true if any audited server has a vulnerability or overall risk level
 * meeting or exceeding `threshold`.
 */
export function exceedsFailThreshold(reports: SecurityReport[], threshold: FailSeverity): boolean {
  const limit = SEVERITY_RANK[threshold];
  for (const report of reports) {
    const riskRank = SEVERITY_RANK[report.riskLevel.toLowerCase()] ?? 0;
    if (riskRank >= limit) {
      return true;
    }
    for (const vuln of report.vulnerabilities) {
      const vulnRank = SEVERITY_RANK[vuln.severity.toLowerCase()] ?? 0;
      if (vulnRank >= limit) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Formats security audit reports as a SARIF 2.1.0 document for GitHub Code Scanning
 * and CI security gates.
 */
export function formatAuditSarif(reports: SecurityReport[], toolVersion = "2.5.0"): SarifReport {
  const results: SarifResult[] = [];

  for (const report of reports) {
    const uri = `mcp-servers/${report.server}`;
    if (report.vulnerabilities.length > 0) {
      for (const vuln of report.vulnerabilities) {
        const suffix = vuln.url ? ` (${vuln.url})` : "";
        results.push({
          ruleId: `MCPMAN-VULN-${vuln.severity.toUpperCase()}`,
          level: toSarifLevel(vuln.severity),
          message: {
            text: `[${report.server}] ${vuln.severity}: ${vuln.title}${suffix}`,
          },
          locations: [{ physicalLocation: { artifactLocation: { uri } } }],
          properties: {
            server: report.server,
            source: report.source,
            riskLevel: report.riskLevel,
            score: report.score,
          },
        });
      }
      continue;
    }

    if (report.riskLevel !== "LOW" && report.riskLevel !== "UNKNOWN") {
      results.push({
        ruleId: `MCPMAN-RISK-${report.riskLevel}`,
        level: toSarifLevel(report.riskLevel),
        message: {
          text: `[${report.server}] elevated trust risk level ${report.riskLevel} (score: ${report.score ?? "n/a"}/100)`,
        },
        locations: [{ physicalLocation: { artifactLocation: { uri } } }],
        properties: {
          server: report.server,
          source: report.source,
          riskLevel: report.riskLevel,
          score: report.score,
        },
      });
    }
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "mcpman-audit",
            version: toolVersion,
            informationUri: "https://github.com/tranhoangtu-it/mcpman",
            rules: [
              {
                id: "MCPMAN-VULN-CRITICAL",
                name: "CriticalVulnerability",
                shortDescription: { text: "Critical vulnerability in installed MCP server" },
              },
              {
                id: "MCPMAN-VULN-HIGH",
                name: "HighVulnerability",
                shortDescription: { text: "High-severity vulnerability in installed MCP server" },
              },
              {
                id: "MCPMAN-VULN-MODERATE",
                name: "ModerateVulnerability",
                shortDescription: {
                  text: "Moderate-severity vulnerability in installed MCP server",
                },
              },
              {
                id: "MCPMAN-RISK-HIGH",
                name: "HighTrustRisk",
                shortDescription: { text: "Low package trust score on installed MCP server" },
              },
            ],
          },
        },
        results,
      },
    ],
  };
}
