/**
 * health.ts
 * `mcpman health` — real-time health monitoring dashboard for installed MCP servers.
 *
 * Pings all servers (or a single named server), reports status (healthy/degraded/down),
 * response times, and a per-check breakdown.  Uses nanospinner for progress feedback
 * and picocolors for colour-coded status indicators.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import { createSpinner } from "nanospinner";
import pc from "picocolors";
import { checkServerHealth } from "../core/health-checker.js";
import type { HealthResult, HealthStatus } from "../core/health-checker.js";
import { getInstalledServers } from "../core/server-inventory.js";
import { filterDoctorServers, parseDoctorExcludeList } from "./doctor.js";
import { pad } from "./shared-helpers.js";

// ── Formatting helpers ────────────────────────────────────────────────────────

function statusIcon(status: HealthStatus): string {
  switch (status) {
    case "healthy":
      return pc.green("● healthy");
    case "unhealthy":
      return pc.red("● down");
    default:
      return pc.yellow("● unknown");
  }
}

function checkIcon(passed: boolean, skipped: boolean): string {
  if (skipped) return pc.dim("-");
  return passed ? pc.green("✓") : pc.red("✗");
}

function printDashboard(results: HealthResult[]): void {
  const nameW = Math.max(6, ...results.map((r) => r.serverName.length));

  // Summary header row
  const header = `  ${pad("SERVER", nameW)}  STATUS`;
  console.log(pc.bold("\n  mcpman health\n"));
  console.log(pc.dim(header));
  console.log(pc.dim(`  ${"─".repeat(nameW + 20)}`));

  for (const result of results) {
    const name = pad(result.serverName, nameW);
    console.log(`  ${name}  ${statusIcon(result.status)}`);

    for (const check of result.checks) {
      const icon = checkIcon(check.passed, check.skipped ?? false);
      const msg = check.skipped ? pc.dim(check.message) : check.message;
      console.log(`    ${icon}  ${pc.dim(check.name)}: ${msg}`);
    }
    console.log();
  }
}

export interface HealthSummary {
  total: number;
  healthy: number;
  unhealthy: number;
  unknown: number;
}

export function summarizeHealth(results: HealthResult[]): HealthSummary {
  return {
    total: results.length,
    healthy: results.filter((r) => r.status === "healthy").length,
    unhealthy: results.filter((r) => r.status === "unhealthy").length,
    unknown: results.filter((r) => r.status === "unknown").length,
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Formats server health check results as a GitHub-Flavored Markdown report.
 */
export function formatHealthMarkdown(
  results: HealthResult[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeHealth(results);
  const lines: string[] = [
    "## mcpman Health Report",
    "",
    `- **Servers Checked:** \`${summary.total}\``,
    `- **Healthy:** \`${summary.healthy}\``,
    `- **Unhealthy:** \`${summary.unhealthy}\``,
    `- **Unknown:** \`${summary.unknown}\``,
    "",
  ];

  if (options.summaryOnly) {
    return lines.join("\n");
  }

  if (results.length === 0) {
    lines.push("No MCP servers installed or matching the current filter.", "");
    return lines.join("\n");
  }

  lines.push("| Server | Status | Checks Passed | Details |");
  lines.push("|---|---|---|---|");
  for (const r of results) {
    const activeChecks = r.checks.filter((c) => !c.skipped);
    const passedCount = activeChecks.filter((c) => c.passed).length;
    const checksPassed = `${passedCount}/${activeChecks.length}`;
    const details =
      r.checks.length > 0
        ? r.checks
            .map((c) => `${escapeMarkdownCell(c.name)}: ${escapeMarkdownCell(c.message)}`)
            .join("; ")
        : "—";
    lines.push(
      `| \`${escapeMarkdownCell(r.serverName)}\` | \`${r.status}\` | \`${checksPassed}\` | ${details} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function writeHealthOutputFile(outputPath: string, content: string): void {
  mkdirSync(dirname(resolve(outputPath)), { recursive: true });
  writeFileSync(outputPath, `${content}\n`, "utf-8");
}

function printSummaryLine(results: HealthResult[]): void {
  const { healthy, unhealthy, unknown } = summarizeHealth(results);

  const parts: string[] = [];
  if (healthy > 0) parts.push(pc.green(`${healthy} healthy`));
  if (unhealthy > 0) parts.push(pc.red(`${unhealthy} down`));
  if (unknown > 0) parts.push(pc.yellow(`${unknown} unknown`));

  console.log(`  ${parts.join("  ·  ")}\n`);
}

// ── Concurrency runner ────────────────────────────────────────────────────────

async function runParallel<T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<T[]> {
  const results: T[] = [];
  const executing = new Set<Promise<void>>();

  for (const task of tasks) {
    const p = task().then((r) => {
      results.push(r);
      executing.delete(p);
    });
    executing.add(p);
    if (executing.size >= concurrency) {
      await Promise.race(executing);
    }
  }

  await Promise.all(executing);
  return results;
}

// ── Helpers & Command ─────────────────────────────────────────────────────────

/**
 * Parses `--concurrency` (`1`..`50`, defaults to `5` when omitted/blank).
 */
export function parseConcurrency(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 5;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid --concurrency value: ${raw}. Expected an integer between 1 and 50.`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 50) {
    throw new Error(`Invalid --concurrency value: ${raw}. Expected an integer between 1 and 50.`);
  }
  return parsed;
}

/**
 * Optionally narrows health results to unhealthy servers only.
 */
export function filterHealthResults(
  results: HealthResult[],
  onlyUnhealthy: boolean,
): HealthResult[] {
  return onlyUnhealthy ? results.filter((r) => r.status === "unhealthy") : results;
}

export default defineCommand({
  meta: {
    name: "health",
    description: "Real-time health monitoring dashboard for installed MCP servers",
  },
  args: {
    server: {
      type: "string",
      description: "Check a specific server by name",
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from health checks",
    },
    unhealthy: {
      type: "boolean",
      description: "Show only unhealthy servers in output",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown health report",
      default: false,
    },
    output: {
      type: "string",
      description: "Write --json, --markdown, or summary report to file",
      alias: "o",
    },
    "summary-only": {
      type: "boolean",
      description: "Output only summary counts",
      default: false,
    },
    "exit-code": {
      type: "boolean",
      description: "Exit with code 1 when any server is unhealthy (including with --json)",
      default: false,
    },
    concurrency: {
      type: "string",
      description: "Max parallel health checks (default: 5, range: 1..50)",
      default: "5",
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath = (args.output as string | undefined)?.trim();
    const exitCodeFlag = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const onlyUnhealthy = Boolean(args.unhealthy);

    if (asJson && asMarkdown) {
      console.error(pc.red("Options --json and --markdown cannot be used together."));
      process.exit(1);
    }

    let concurrency: number;
    try {
      concurrency = parseConcurrency(args.concurrency as string | undefined);
    } catch (err) {
      const msg = (err as Error).message;
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(msg));
      }
      process.exit(1);
    }

    const label = args.server ? `Checking ${args.server}...` : "Checking all servers...";
    const spinner = asJson || asMarkdown ? null : createSpinner(label).start();

    // Fetch installed servers from client configs
    let servers = await getInstalledServers();

    if (args.server) {
      servers = servers.filter((s) => s.name === args.server);
      if (servers.length === 0) {
        const msg = `Server "${args.server}" not found in any client config.`;
        if (asJson) {
          console.log(JSON.stringify({ error: msg }, null, 2));
        } else {
          spinner?.error({ text: msg });
        }
        process.exit(1);
      }
    }

    const excludeList = parseDoctorExcludeList(args.exclude as string | undefined);
    if (excludeList.length > 0) {
      servers = filterDoctorServers(servers, undefined, excludeList);
    }

    if (servers.length === 0) {
      if (asJson) {
        const payload = summaryOnly ? JSON.stringify(summarizeHealth([]), null, 2) : "[]";
        if (outputPath) {
          writeHealthOutputFile(outputPath, payload);
          console.log(pc.green(`✓ Health report written to ${outputPath}`));
        } else {
          console.log(payload);
        }
        return;
      }
      if (asMarkdown) {
        const markdown = formatHealthMarkdown([], { summaryOnly });
        if (outputPath) {
          writeHealthOutputFile(outputPath, markdown);
          console.log(pc.green(`✓ Health report written to ${outputPath}`));
        } else {
          console.log(markdown);
        }
        return;
      }
      if (summaryOnly) {
        spinner?.stop();
        const line = "Summary: 0/0 healthy, 0 down, 0 unknown";
        if (outputPath) {
          writeHealthOutputFile(outputPath, line);
          console.log(pc.green(`✓ Health report written to ${outputPath}`));
        } else {
          console.log(line);
        }
        return;
      }
      spinner?.warn({ text: "No MCP servers installed." });
      console.log(pc.dim("\n  Run mcpman install <server> to get started.\n"));
      return;
    }

    const tasks = servers.map((s) => () => checkServerHealth(s.name, s.config));

    let results: HealthResult[];
    try {
      results = await runParallel(tasks, concurrency);
    } catch (err) {
      if (asJson) {
        console.log(JSON.stringify({ error: String(err) }, null, 2));
      } else {
        spinner?.error({ text: "Health check failed" });
        console.error(pc.red(String(err)));
      }
      process.exit(1);
    }

    // Sort: unhealthy first so issues are immediately visible
    results.sort((a, b) => {
      const order: Record<HealthStatus, number> = { unhealthy: 0, unknown: 1, healthy: 2 };
      return order[a.status] - order[b.status];
    });

    const unhealthyCount = results.filter((r) => r.status === "unhealthy").length;
    const display = filterHealthResults(results, onlyUnhealthy);
    spinner?.success({ text: `Checked ${results.length} server(s)` });

    if (asJson) {
      const payload = summaryOnly
        ? JSON.stringify(summarizeHealth(display), null, 2)
        : JSON.stringify(display, null, 2);
      if (outputPath) {
        writeHealthOutputFile(outputPath, payload);
        console.log(pc.green(`✓ Health report written to ${outputPath}`));
      } else {
        console.log(payload);
      }
      if (exitCodeFlag && unhealthyCount > 0) {
        process.exit(1);
      }
      return;
    }

    if (asMarkdown) {
      const markdown = formatHealthMarkdown(display, { summaryOnly });
      if (outputPath) {
        writeHealthOutputFile(outputPath, markdown);
        console.log(pc.green(`✓ Health report written to ${outputPath}`));
      } else {
        console.log(markdown);
      }
      if (exitCodeFlag && unhealthyCount > 0) {
        process.exit(1);
      }
      return;
    }

    if (summaryOnly) {
      const s = summarizeHealth(display);
      const line = `Summary: ${s.healthy}/${s.total} healthy, ${s.unhealthy} down, ${s.unknown} unknown`;
      if (outputPath) {
        writeHealthOutputFile(outputPath, line);
        console.log(pc.green(`✓ Health report written to ${outputPath}`));
      } else {
        console.log(line);
      }
      if ((exitCodeFlag || !outputPath) && unhealthyCount > 0) {
        process.exit(1);
      }
      return;
    }

    if (outputPath) {
      writeHealthOutputFile(outputPath, formatHealthMarkdown(display));
      console.log(pc.green(`✓ Health report written to ${outputPath}`));
    }

    if (display.length > 0) {
      printDashboard(display);
    } else if (onlyUnhealthy) {
      console.log(pc.green("\n  No unhealthy servers found.\n"));
    }
    printSummaryLine(results);

    if (unhealthyCount > 0) {
      console.log(
        pc.dim(`  Run ${pc.cyan("mcpman doctor --fix")} for detailed fix suggestions.\n`),
      );
      process.exit(1);
    }
  },
});
