import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import { createSpinner } from "nanospinner";
import pc from "picocolors";
import type { ClientHandler } from "../clients/types.js";
import { readLockfile } from "../core/lockfile.js";
import {
  exceedsFailThreshold,
  formatAuditSarif,
  parseFailSeverity,
} from "../core/sarif-reporter.js";
import type { FailSeverity } from "../core/sarif-reporter.js";
import { scanAllServers, scanServer } from "../core/security-scanner.js";
import type { SecurityReport } from "../core/security-scanner.js";
import { applyServerUpdate } from "../core/server-updater.js";
import type { RiskLevel } from "../core/trust-scorer.js";
import { checkVersion } from "../core/version-checker.js";
import { parseDoctorExcludeList } from "./doctor.js";

// Color-code risk level text
function colorRisk(level: RiskLevel | "UNKNOWN", score: number | null): string {
  const label = score !== null ? `${score}/100 (${level})` : level;
  if (level === "LOW") return pc.green(label);
  if (level === "MEDIUM") return pc.yellow(label);
  if (level === "HIGH") return pc.red(label);
  if (level === "CRITICAL") return pc.bold(pc.red(label));
  return pc.dim(label); // UNKNOWN
}

// Format a relative time string from ISO date
function daysAgo(isoDate: string): string {
  const days = Math.floor((Date.now() - new Date(isoDate).getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

// Count vulnerabilities by severity
function countVulns(vulns: SecurityReport["vulnerabilities"]): string {
  const c = { critical: 0, high: 0, moderate: 0, low: 0 };
  for (const v of vulns) c[v.severity]++;
  if (vulns.length === 0) return pc.green("none");
  const parts: string[] = [];
  if (c.critical) parts.push(pc.bold(pc.red(`${c.critical} critical`)));
  if (c.high) parts.push(pc.red(`${c.high} high`));
  if (c.moderate) parts.push(pc.yellow(`${c.moderate} moderate`));
  if (c.low) parts.push(pc.dim(`${c.low} low`));
  return parts.join(", ");
}

export interface AuditSummary {
  total: number;
  npmCount: number;
  nonNpmCount: number;
  withIssues: number;
  vulnerabilities: {
    critical: number;
    high: number;
    moderate: number;
    low: number;
  };
}

export function summarizeAuditReports(reports: SecurityReport[]): AuditSummary {
  const vulnerabilities = { critical: 0, high: 0, moderate: 0, low: 0 };
  let npmCount = 0;
  let withIssues = 0;
  for (const r of reports) {
    if (r.source === "npm") npmCount++;
    if (r.riskLevel !== "LOW" && r.riskLevel !== "UNKNOWN") withIssues++;
    for (const v of r.vulnerabilities) {
      vulnerabilities[v.severity]++;
    }
  }
  return {
    total: reports.length,
    npmCount,
    nonNpmCount: reports.length - npmCount,
    withIssues,
    vulnerabilities,
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Formats security audit reports as a GitHub-Flavored Markdown table.
 */
export function formatAuditMarkdown(
  reports: SecurityReport[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeAuditReports(reports);
  const v = summary.vulnerabilities;
  const totalVulns = v.critical + v.high + v.moderate + v.low;
  const lines: string[] = [
    "## mcpman Security Audit Report",
    "",
    `- **Servers Scanned:** \`${summary.total}\` (\`${summary.npmCount}\` npm, \`${summary.nonNpmCount}\` non-npm)`,
    `- **Servers With Issues:** \`${summary.withIssues}\``,
    `- **Vulnerabilities:** \`${totalVulns}\` (\`${v.critical}\` critical, \`${v.high}\` high, \`${v.moderate}\` moderate, \`${v.low}\` low)`,
    "",
  ];

  if (options.summaryOnly) {
    return lines.join("\n");
  }

  if (reports.length === 0) {
    lines.push("No MCP servers scanned or matching the current filter.", "");
    return lines.join("\n");
  }

  lines.push("| Server | Source | Score | Risk | Vulnerabilities |");
  lines.push("|---|---|---:|---|---|");
  for (const r of reports) {
    const scoreText = r.score !== null ? `${r.score}/100` : "—";
    const vulnText =
      r.source !== "npm"
        ? "non-npm (unverified)"
        : r.vulnerabilities.length > 0
          ? r.vulnerabilities
              .map((vuln) => `[${vuln.severity}] ${escapeMarkdownCell(vuln.title)}`)
              .join("; ")
          : "none";
    lines.push(
      `| \`${escapeMarkdownCell(r.server)}\` | \`${escapeMarkdownCell(r.source)}\` | \`${scoreText}\` | \`${r.riskLevel}\` | ${vulnText} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function writeAuditOutputFile(outputPath: string, content: string): void {
  mkdirSync(dirname(resolve(outputPath)), { recursive: true });
  writeFileSync(outputPath, `${content}\n`, "utf-8");
}

/** Filter audit reports to servers with one or more reported vulnerabilities. */
export function filterVulnerableReports(
  reports: SecurityReport[],
  onlyVulnerable: boolean,
): SecurityReport[] {
  return onlyVulnerable ? reports.filter((r) => r.vulnerabilities.length > 0) : reports;
}

/** Filter lockfile audit server targets by optional exact server name and excluded names. */
export function filterAuditTargets<T>(
  servers: Record<string, T>,
  targetServer?: string,
  excludeServers: string[] = [],
): Record<string, T> {
  const excluded = new Set(excludeServers.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const out: Record<string, T> = {};
  if (targetServer) {
    if (servers[targetServer] && !excluded.has(targetServer.toLowerCase())) {
      out[targetServer] = servers[targetServer];
    }
    return out;
  }
  for (const [name, entry] of Object.entries(servers)) {
    if (!excluded.has(name.toLowerCase())) {
      out[name] = entry;
    }
  }
  return out;
}

// Print a single security report
function printReport(report: SecurityReport): void {
  const riskColored = colorRisk(report.riskLevel, report.score);
  const icon =
    report.riskLevel === "LOW"
      ? pc.green("●")
      : report.riskLevel === "MEDIUM"
        ? pc.yellow("●")
        : report.riskLevel === "UNKNOWN"
          ? pc.dim("○")
          : pc.red("●");

  console.log(`  ${icon} ${pc.bold(report.server)}  Score: ${riskColored}`);

  if (report.source !== "npm") {
    console.log(`    ${pc.dim("Non-npm source — security data unavailable")}`);
    console.log();
    return;
  }

  if (report.metadata) {
    const { weeklyDownloads, packageAge, lastPublish, maintainerCount, deprecated } =
      report.metadata;
    const dlStr = weeklyDownloads.toLocaleString();
    console.log(
      `    ${pc.dim("Downloads:")} ${dlStr}/week  ${pc.dim("|")}  ${pc.dim("Age:")} ${packageAge}d  ${pc.dim("|")}  ${pc.dim("Last publish:")} ${daysAgo(lastPublish)}  ${pc.dim("|")}  ${pc.dim("Maintainers:")} ${maintainerCount}${deprecated ? pc.red("  [DEPRECATED]") : ""}`,
    );
  }

  console.log(`    ${pc.dim("Vulnerabilities:")} ${countVulns(report.vulnerabilities)}`);

  if (report.vulnerabilities.length > 0) {
    for (const v of report.vulnerabilities) {
      const sevColor = v.severity === "critical" || v.severity === "high" ? pc.red : pc.yellow;
      const url = v.url ? pc.dim(` ${v.url}`) : "";
      console.log(`      ${sevColor("▸")} [${v.severity}] ${v.title}${url}`);
    }
  }

  console.log();
}

export const auditCommand = defineCommand({
  meta: {
    name: "audit",
    description: "Scan installed MCP servers for security vulnerabilities and trust scores",
  },
  args: {
    server: {
      type: "positional",
      description: "Specific server to audit (omit to audit all)",
      required: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from audit",
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    sarif: {
      type: "boolean",
      description: "Output SARIF 2.1.0 report for CI code scanning",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown audit report",
      default: false,
    },
    output: {
      type: "string",
      description: "Write --json, --sarif, --markdown, or summary report to file",
      alias: "o",
    },
    "summary-only": {
      type: "boolean",
      description: "Output only summary counts",
      default: false,
    },
    "fail-on": {
      type: "string",
      description: "Exit 1 if any finding meets severity threshold (low|medium|high|critical)",
    },
    "only-vulnerable": {
      type: "boolean",
      description: "Only show servers with reported vulnerabilities",
      default: false,
    },
    fix: {
      type: "boolean",
      description: "Apply updates to fix vulnerable packages",
      default: false,
    },
    yes: {
      type: "boolean",
      description: "Skip confirmation prompt (use with --fix)",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const asSarif = Boolean(args.sarif);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath = (args.output as string | undefined)?.trim();

    if ([asJson, asSarif, asMarkdown].filter(Boolean).length > 1) {
      console.error(pc.red("Options --json, --sarif, and --markdown cannot be used together."));
      process.exit(1);
    }

    const quiet = asJson || asSarif || asMarkdown;
    const failError = (message: string): never => {
      if (asJson) {
        console.log(JSON.stringify({ error: message }, null, 2));
      } else {
        console.error(pc.red(message));
      }
      return process.exit(1);
    };

    const rawFailOn = (args["fail-on"] ?? (args as Record<string, unknown>).failOn) as
      | string
      | undefined;
    let failThreshold: FailSeverity | null = null;
    if (rawFailOn) {
      try {
        failThreshold = parseFailSeverity(rawFailOn);
      } catch (err) {
        return failError(err instanceof Error ? err.message : String(err));
      }
    }

    const lockfile = readLockfile();
    const { servers } = lockfile;

    const emitEmptyAudit = (emptyMessage: string): void => {
      if (asSarif) {
        const sarifPayload = JSON.stringify(formatAuditSarif([]), null, 2);
        if (outputPath) {
          writeAuditOutputFile(outputPath, sarifPayload);
          console.log(pc.green(`✓ Audit report written to ${outputPath}`));
        } else {
          console.log(sarifPayload);
        }
        return;
      }
      if (asJson) {
        const jsonPayload = summaryOnly ? JSON.stringify(summarizeAuditReports([]), null, 2) : "[]";
        if (outputPath) {
          writeAuditOutputFile(outputPath, jsonPayload);
          console.log(pc.green(`✓ Audit report written to ${outputPath}`));
        } else {
          console.log(jsonPayload);
        }
        return;
      }
      if (asMarkdown) {
        const mdPayload = formatAuditMarkdown([], { summaryOnly });
        if (outputPath) {
          writeAuditOutputFile(outputPath, mdPayload);
          console.log(pc.green(`✓ Audit report written to ${outputPath}`));
        } else {
          console.log(mdPayload);
        }
        return;
      }
      if (summaryOnly) {
        const line =
          "Summary: 0 server(s) scanned | 0 with issues | all clear (0 critical, 0 high, 0 moderate, 0 low)";
        if (outputPath) {
          writeAuditOutputFile(outputPath, line);
          console.log(pc.green(`✓ Audit report written to ${outputPath}`));
        } else {
          console.log(line);
        }
        return;
      }
      if (outputPath) {
        writeAuditOutputFile(outputPath, formatAuditMarkdown([]));
        console.log(pc.green(`✓ Audit report written to ${outputPath}`));
      }
      console.log(pc.dim(emptyMessage));
    };

    if (Object.keys(servers).length === 0) {
      emitEmptyAudit("\n  No MCP servers installed. Run mcpman install <server> to get started.\n");
      return;
    }

    // Filter targets by optional explicit server and --exclude CSV
    if (args.server && !servers[args.server]) {
      return failError(`Server "${args.server}" not found in lockfile.`);
    }
    const excludeList = parseDoctorExcludeList(args.exclude as string | undefined);
    const targets = filterAuditTargets(servers, args.server as string | undefined, excludeList);

    if (Object.keys(targets).length === 0) {
      emitEmptyAudit("\n  No MCP servers matched audit filters.\n");
      return;
    }

    const spinner = quiet
      ? null
      : createSpinner(`Scanning ${Object.keys(targets).length} server(s)...`).start();

    let reports: SecurityReport[];
    try {
      reports = args.server
        ? [await scanServer(args.server, targets[args.server])]
        : await scanAllServers(targets);
    } catch (err) {
      spinner?.error({ text: "Scan failed" });
      return failError(err instanceof Error ? err.message : String(err));
    }

    spinner?.success({ text: `Scanned ${reports.length} server(s)` });

    const onlyVulnerable = Boolean(
      args["only-vulnerable"] ?? (args as Record<string, unknown>).onlyVulnerable,
    );
    const shouldFail = Boolean(failThreshold && exceedsFailThreshold(reports, failThreshold));
    const visibleReports = filterVulnerableReports(reports, onlyVulnerable);

    if (asSarif) {
      const sarifPayload = JSON.stringify(formatAuditSarif(visibleReports), null, 2);
      if (outputPath) {
        writeAuditOutputFile(outputPath, sarifPayload);
        console.log(pc.green(`✓ Audit report written to ${outputPath}`));
      } else {
        console.log(sarifPayload);
      }
      if (shouldFail) {
        process.exit(1);
      }
      return;
    }

    if (asJson) {
      const jsonPayload = summaryOnly
        ? JSON.stringify(summarizeAuditReports(visibleReports), null, 2)
        : JSON.stringify(visibleReports, null, 2);
      if (outputPath) {
        writeAuditOutputFile(outputPath, jsonPayload);
        console.log(pc.green(`✓ Audit report written to ${outputPath}`));
      } else {
        console.log(jsonPayload);
      }
      if (shouldFail) {
        process.exit(1);
      }
      return;
    }

    if (asMarkdown) {
      const mdPayload = formatAuditMarkdown(visibleReports, { summaryOnly });
      if (outputPath) {
        writeAuditOutputFile(outputPath, mdPayload);
        console.log(pc.green(`✓ Audit report written to ${outputPath}`));
      } else {
        console.log(mdPayload);
      }
      if (shouldFail) {
        process.exit(1);
      }
      return;
    }

    if (summaryOnly) {
      const s = summarizeAuditReports(visibleReports);
      const v = s.vulnerabilities;
      const line =
        `Summary: ${s.total} server(s) scanned | ${s.withIssues} with issues ` +
        `(${v.critical} critical, ${v.high} high, ${v.moderate} moderate, ${v.low} low)`;
      if (outputPath) {
        writeAuditOutputFile(outputPath, line);
        console.log(pc.green(`✓ Audit report written to ${outputPath}`));
      } else {
        console.log(line);
      }
      if (shouldFail) {
        process.exit(1);
      }
      return;
    }

    if (outputPath) {
      writeAuditOutputFile(outputPath, formatAuditMarkdown(visibleReports));
      console.log(pc.green(`✓ Audit report written to ${outputPath}`));
    }

    console.log(pc.bold("\n  mcpman audit\n"));
    console.log(pc.dim(`  ${"─".repeat(60)}`));

    if (visibleReports.length === 0 && onlyVulnerable) {
      console.log(pc.green("  No vulnerable MCP servers matched.\n"));
    } else {
      for (const report of visibleReports) {
        printReport(report);
      }
    }

    console.log(pc.dim(`  ${"─".repeat(60)}`));

    // Summary
    const summary = summarizeAuditReports(reports);
    const parts: string[] = [];
    parts.push(`${summary.total} server(s) scanned`);
    if (summary.nonNpmCount > 0) {
      parts.push(pc.dim(`${summary.nonNpmCount} non-npm (unverified)`));
    }
    if (summary.withIssues > 0) {
      parts.push(pc.yellow(`${summary.withIssues} with issues`));
    } else {
      parts.push(pc.green("all clear"));
    }
    console.log(`\n  Summary: ${parts.join(" | ")}\n`);

    // --fix: auto-update vulnerable npm servers
    if (args.fix) {
      await runAuditFix(reports, lockfile.servers, args.yes);
    }

    if (shouldFail) {
      process.exit(1);
    }
  },
});

export default auditCommand;

// Load installed clients lazily (same pattern as update.ts)
async function loadClients(): Promise<ClientHandler[]> {
  try {
    const mod = await import("../clients/client-detector.js");
    return mod.getInstalledClients();
  } catch {
    return [];
  }
}

// Handle the --fix flow: check versions, confirm, apply, re-scan
async function runAuditFix(
  reports: SecurityReport[],
  servers: Record<string, import("../core/lockfile.js").LockEntry>,
  skipConfirm: boolean,
): Promise<void> {
  // Only npm sources can be auto-updated
  const npmWithVulns = reports.filter((r) => r.vulnerabilities.length > 0 && r.source === "npm");
  const nonNpmWithVulns = reports.filter((r) => r.vulnerabilities.length > 0 && r.source !== "npm");

  // Notify about non-npm servers that need manual attention
  if (nonNpmWithVulns.length > 0) {
    console.log(pc.yellow("  Non-npm servers require manual update:"));
    for (const r of nonNpmWithVulns) {
      console.log(`    ${pc.dim("→")} ${r.server} (${r.source})`);
    }
    console.log();
  }

  if (npmWithVulns.length === 0) {
    console.log(pc.green("  No fixable vulnerabilities found.\n"));
    return;
  }

  // Check which npm servers actually have an update available
  const versionSpinner = createSpinner("Checking for available updates...").start();
  const versionChecks = await Promise.all(
    npmWithVulns.map((r) => checkVersion(r.server, servers[r.server])),
  );
  versionSpinner.success({ text: "Version check complete" });

  const updatable = versionChecks.filter((u) => u.hasUpdate);

  if (updatable.length === 0) {
    console.log(
      pc.yellow(
        "  Vulnerable servers have no newer versions available yet.\n" +
          "  Allow time for registry to publish fixes.\n",
      ),
    );
    return;
  }

  // Show what will be updated
  console.log(
    pc.bold(`\n  ${updatable.length} server(s) can be updated to fix vulnerabilities:\n`),
  );
  for (const u of updatable) {
    console.log(
      `    ${pc.cyan("→")} ${u.server}  ${pc.dim(u.currentVersion)} → ${pc.green(u.latestVersion)}`,
    );
  }
  console.log();

  // Confirm unless --yes
  if (!skipConfirm) {
    const confirmed = await p.confirm({
      message: `Update ${updatable.length} vulnerable server(s)?`,
      initialValue: true,
    });
    if (p.isCancel(confirmed) || !confirmed) {
      p.outro("Cancelled.");
      return;
    }
  }

  const clients = await loadClients();

  // Apply updates and collect results
  let successCount = 0;
  const results: Array<{ server: string; from: string; to: string; ok: boolean; error?: string }> =
    [];

  for (const u of updatable) {
    const s = createSpinner(`Updating ${u.server}...`).start();
    const result = await applyServerUpdate(u.server, servers[u.server], clients);
    if (result.success) {
      s.success({
        text: `${pc.green("✓")} ${u.server}: ${result.fromVersion} → ${result.toVersion}`,
      });
      successCount++;
    } else {
      s.error({ text: `${pc.red("✗")} ${u.server}: ${result.error}` });
    }
    results.push({
      server: u.server,
      from: result.fromVersion,
      to: result.toVersion,
      ok: result.success,
      error: result.error,
    });
  }

  console.log();

  // Re-scan updated servers to show improvement
  if (successCount > 0) {
    const updatedNames = results.filter((r) => r.ok).map((r) => r.server);
    const freshLockfile = readLockfile();
    const rescanSpinner = createSpinner("Re-scanning updated servers...").start();

    const afterReports = await Promise.all(
      updatedNames.map((name) => scanServer(name, freshLockfile.servers[name])),
    );
    rescanSpinner.success({ text: "Re-scan complete" });

    // Print before/after comparison
    console.log(pc.bold("\n  Before / After:\n"));
    for (const after of afterReports) {
      const before = reports.find((r) => r.server === after.server);
      const beforeVulns = before?.vulnerabilities.length ?? 0;
      const afterVulns = after.vulnerabilities.length;
      const improved = afterVulns < beforeVulns ? pc.green("improved") : pc.yellow("unchanged");
      console.log(
        `    ${pc.bold(after.server)}  vulns: ${beforeVulns} → ${afterVulns}  [${improved}]`,
      );
    }
    console.log();
  }

  console.log(`\n  ${successCount} of ${updatable.length} server(s) updated.\n`);
}
