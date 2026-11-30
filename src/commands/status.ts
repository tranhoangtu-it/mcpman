/**
 * status.ts
 * `mcpman status` — live process snapshot for installed MCP servers.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import { createSpinner } from "nanospinner";
import pc from "picocolors";
import { getServerStatuses } from "../core/status-checker.js";
import type { ServerStatus } from "../core/status-checker.js";
import { parseDoctorExcludeList } from "./doctor.js";
import { pad } from "./shared-helpers.js";

function formatStatus(s: ServerStatus): string {
  return s.alive ? pc.green("alive") : pc.red("dead");
}

function formatResponseTime(s: ServerStatus): string {
  if (!s.alive || s.responseTimeMs === null) return pc.dim("—");
  return pc.cyan(`${s.responseTimeMs}ms`);
}

function printTable(statuses: ServerStatus[]): void {
  const nameW = Math.max(6, ...statuses.map((s) => s.name.length));
  const header = `  ${pad("SERVER", nameW)}  ${pad("STATUS", 7)}  ${pad("RESPONSE", 10)}  ERROR`;
  console.log(pc.dim(header));
  console.log(
    pc.dim(`  ${"─".repeat(nameW)}  ${"─".repeat(7)}  ${"─".repeat(10)}  ${"─".repeat(20)}`),
  );

  for (const s of statuses) {
    const errStr = s.error ? pc.dim(s.error) : "";
    console.log(
      `  ${pad(s.name, nameW)}  ${pad(formatStatus(s), 7 + 10 /* color codes */)}  ${pad(formatResponseTime(s), 10 + 10)}  ${errStr}`,
    );
  }
}

export function formatStatusJson(statuses: ServerStatus[]): string {
  return JSON.stringify(statuses, null, 2);
}

export interface StatusSummary {
  totalChecked: number;
  alive: number;
  dead: number;
}

/**
 * Summarizes live/dead server counts from probed status results.
 */
export function summarizeServerStatuses(statuses: ServerStatus[]): StatusSummary {
  let alive = 0;
  let dead = 0;
  for (const s of statuses) {
    if (s.alive) alive += 1;
    else dead += 1;
  }
  return {
    totalChecked: statuses.length,
    alive,
    dead,
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}

/**
 * Formats server process status entries as a GitHub-Flavored Markdown report.
 */
export function formatStatusMarkdown(
  statuses: ServerStatus[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeServerStatuses(statuses);
  const lines: string[] = [
    "## mcpman Status Report",
    "",
    `- **Servers Checked:** \`${summary.totalChecked}\``,
    `- **Alive:** \`${summary.alive}\``,
    `- **Dead:** \`${summary.dead}\``,
    "",
  ];
  if (options.summaryOnly) {
    return lines.join("\n");
  }
  if (statuses.length === 0) {
    lines.push("No MCP servers installed or matching the current filter.", "");
    return lines.join("\n");
  }
  lines.push("| Server | Status | Response | Error |");
  lines.push("|---|---|---|---|");
  for (const s of statuses) {
    const statusText = s.alive ? "alive" : "dead";
    const responseText = s.alive && s.responseTimeMs !== null ? `\`${s.responseTimeMs}ms\`` : "—";
    const errorText = s.error ? escapeMarkdownCell(s.error) : "—";
    lines.push(
      `| \`${escapeMarkdownCell(s.name)}\` | \`${statusText}\` | ${responseText} | ${errorText} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function writeStatusOutputFile(outputPath: string, content: string): void {
  mkdirSync(dirname(resolve(outputPath)), { recursive: true });
  writeFileSync(outputPath, `${content}\n`, "utf-8");
}

export function hasDeadServers(statuses: ServerStatus[]): boolean {
  return statuses.some((s) => !s.alive);
}

export function filterServerStatuses(
  statuses: ServerStatus[],
  options: { exclude?: string[]; onlyDead?: boolean; onlyAlive?: boolean } = {},
): ServerStatus[] {
  if (options.onlyDead && options.onlyAlive) {
    throw new Error("--only-alive and --only-dead cannot be used together.");
  }
  const excludeSet =
    options.exclude && options.exclude.length > 0 ? new Set(options.exclude) : undefined;
  return statuses.filter((s) => {
    if (excludeSet?.has(s.name)) return false;
    if (options.onlyDead && s.alive) return false;
    if (options.onlyAlive && !s.alive) return false;
    return true;
  });
}

// ── Command ────────────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "status",
    description: "Show live process status for installed MCP servers",
  },
  args: {
    server: {
      type: "string",
      description: "Check a specific server by name",
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from status checks",
    },
    "only-dead": {
      type: "boolean",
      description: "Show only dead/unreachable servers in output",
      default: false,
    },
    "only-alive": {
      type: "boolean",
      description: "Show only alive/reachable servers in output",
      default: false,
    },
    "exit-code": {
      type: "boolean",
      description: "Exit with code 1 if any server is dead",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown status report",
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
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath = (args.output as string | undefined)?.trim();
    const exitCode = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const onlyDead = Boolean(args["only-dead"] ?? (args as Record<string, unknown>).onlyDead);
    const onlyAlive = Boolean(args["only-alive"] ?? (args as Record<string, unknown>).onlyAlive);

    if (asJson && asMarkdown) {
      console.error(pc.red("Options --json and --markdown cannot be used together."));
      process.exit(1);
    }

    if (onlyDead && onlyAlive) {
      const msg = "--only-alive and --only-dead cannot be used together.";
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(msg));
      }
      process.exit(1);
    }
    const excludeList = parseDoctorExcludeList(args.exclude as string | undefined);
    const label = args.server ? `Probing ${args.server}...` : "Probing all servers...";
    const spinner = asJson || asMarkdown ? null : createSpinner(label).start();

    let statuses: ServerStatus[];
    try {
      statuses = filterServerStatuses(await getServerStatuses(args.server), {
        exclude: excludeList,
      });
    } catch (err) {
      if (spinner) {
        spinner.error({ text: "Status check failed" });
        console.error(pc.red(String(err)));
      } else if (asJson) {
        console.log(JSON.stringify({ error: String(err) }, null, 2));
      } else {
        console.error(pc.red(String(err)));
      }
      process.exit(1);
    }

    spinner?.success({ text: `Checked ${statuses.length} server(s)` });
    const visibleStatuses = filterServerStatuses(statuses, { onlyDead, onlyAlive });

    if (asJson) {
      const jsonPayload = summaryOnly
        ? JSON.stringify(summarizeServerStatuses(visibleStatuses), null, 2)
        : formatStatusJson(visibleStatuses);
      if (outputPath) {
        writeStatusOutputFile(outputPath, jsonPayload);
        console.log(pc.green(`✓ Status report written to ${outputPath}`));
      } else {
        console.log(jsonPayload);
      }
      if (exitCode && hasDeadServers(statuses)) {
        process.exit(1);
      }
      return;
    }

    if (asMarkdown) {
      const markdown = formatStatusMarkdown(visibleStatuses, { summaryOnly });
      if (outputPath) {
        writeStatusOutputFile(outputPath, markdown);
        console.log(pc.green(`✓ Status report written to ${outputPath}`));
      } else {
        console.log(markdown);
      }
      if (exitCode && hasDeadServers(statuses)) {
        process.exit(1);
      }
      return;
    }

    if (summaryOnly) {
      const summary = summarizeServerStatuses(visibleStatuses);
      const summaryLine = `Summary: ${summary.alive}/${summary.totalChecked} alive, ${summary.dead} dead`;
      if (outputPath) {
        writeStatusOutputFile(outputPath, summaryLine);
        console.log(pc.green(`✓ Status report written to ${outputPath}`));
      } else {
        console.log(summaryLine);
      }
      if (exitCode && hasDeadServers(statuses)) {
        process.exit(1);
      }
      return;
    }

    if (statuses.length === 0) {
      if (outputPath) {
        writeStatusOutputFile(outputPath, "No MCP servers installed.");
        console.log(pc.green(`✓ Status report written to ${outputPath}`));
      } else {
        console.log(pc.dim("\n  No MCP servers installed.\n"));
      }
      return;
    }

    console.log(pc.bold("\n  mcpman status\n"));
    if (visibleStatuses.length > 0) {
      printTable(visibleStatuses);
    } else if (onlyDead) {
      console.log(pc.green("  All checked servers are alive."));
    } else if (onlyAlive) {
      console.log(pc.yellow("  No checked servers are alive."));
    }

    const alive = statuses.filter((s) => s.alive).length;
    const dead = statuses.length - alive;
    const parts: string[] = [];
    if (alive > 0) parts.push(pc.green(`${alive} alive`));
    if (dead > 0) parts.push(pc.red(`${dead} dead`));
    console.log(`\n  ${parts.join("  ·  ")}\n`);

    if (outputPath) {
      const textReport = [
        "mcpman status",
        ...visibleStatuses.map((s) =>
          `  ${s.name}  ${s.alive ? "alive" : "dead"}  ${s.alive && s.responseTimeMs !== null ? `${s.responseTimeMs}ms` : "—"}  ${s.error ?? ""}`.trimEnd(),
        ),
        `Summary: ${alive}/${statuses.length} alive, ${dead} dead`,
      ].join("\n");
      writeStatusOutputFile(outputPath, textReport);
      console.log(pc.green(`✓ Status report written to ${outputPath}`));
    }

    if (exitCode && hasDeadServers(statuses)) {
      process.exit(1);
    }
  },
});
