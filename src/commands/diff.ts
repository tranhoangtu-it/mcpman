/**
 * diff.ts
 * CLI command: `mcpman diff <clientA> <clientB>`
 * Shows visual diff of MCP server configs between two AI clients.
 * Green = added in B, Red = removed from A, Yellow = changed.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import type { ClientType } from "../clients/types.js";
import { diffClientConfigs, loadClientConfig } from "../core/config-differ.js";
import type { ConfigDiff } from "../core/config-differ.js";
import { parseDoctorExcludeList } from "./doctor.js";
import { CLIENT_DISPLAY } from "./shared-helpers.js";

export interface DiffSummaryReport {
  clientA: ClientType;
  clientB: ClientType;
  identical: boolean;
  summary: {
    added: number;
    removed: number;
    changed: number;
    total: number;
  };
  diffs: ConfigDiff[];
}

export function summarizeConfigDiff(
  clientA: ClientType,
  clientB: ClientType,
  diffs: ConfigDiff[],
): DiffSummaryReport {
  const added = diffs.filter((d) => d.change === "added").length;
  const removed = diffs.filter((d) => d.change === "removed").length;
  const changed = diffs.filter((d) => d.change === "changed").length;
  return {
    clientA,
    clientB,
    identical: diffs.length === 0,
    summary: { added, removed, changed, total: diffs.length },
    diffs,
  };
}

export function filterConfigDiffs(diffs: ConfigDiff[], exclude: string[] = []): ConfigDiff[] {
  if (exclude.length === 0) return diffs;
  const excludeSet = new Set(exclude.map((name) => name.trim()).filter(Boolean));
  if (excludeSet.size === 0) return diffs;
  return diffs.filter((d) => !excludeSet.has(d.server));
}

export function shouldFailDiff(diffs: ConfigDiff[], exitCodeFlag: boolean): boolean {
  return Boolean(exitCodeFlag) && diffs.length > 0;
}

function escapeDiffMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

function formatDiffDetailsText(details: unknown): string {
  if (Array.isArray(details)) {
    const items = details.map((item) => String(item).trim()).filter(Boolean);
    return items.length > 0 ? items.join("; ") : "—";
  }
  if (typeof details === "string" && details.trim().length > 0) {
    return details.trim();
  }
  return "—";
}

/**
 * Formats a client config diff summary as a GitHub-Flavored Markdown report.
 */
export function formatDiffMarkdown(
  report: DiffSummaryReport,
  options: { summaryOnly?: boolean } = {},
): string {
  const labelA = CLIENT_DISPLAY[report.clientA] ?? report.clientA;
  const labelB = CLIENT_DISPLAY[report.clientB] ?? report.clientB;
  const status = report.identical ? "IDENTICAL" : "DRIFT_DETECTED";
  const lines: string[] = [
    "## mcpman Config Diff Report",
    "",
    `- **Source:** ${escapeDiffMdCell(labelA)} (\`${report.clientA}\`)`,
    `- **Target:** ${escapeDiffMdCell(labelB)} (\`${report.clientB}\`)`,
    `- **Total Differences:** \`${report.summary.total}\``,
    `- **Changes:** \`+${report.summary.added}\` added, \`-${report.summary.removed}\` removed, \`~${report.summary.changed}\` changed`,
    `- **Status:** \`${status}\``,
    "",
  ];

  if (options.summaryOnly) {
    return lines.join("\n");
  }

  if (report.diffs.length === 0) {
    lines.push("_Configurations are identical._", "");
    return lines.join("\n");
  }

  lines.push("| Server | Change | Details |");
  lines.push("|---|---|---|");
  for (const d of report.diffs) {
    const detailText = escapeDiffMdCell(
      formatDiffDetailsText((d as { details?: unknown }).details),
    );
    lines.push(`| \`${escapeDiffMdCell(d.server)}\` | \`${d.change}\` | ${detailText} |`);
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * Writes formatted diff output to disk, creating missing parent directories if needed.
 */
export function writeDiffOutputFile(outputPath: string, content: string): string {
  const resolved = resolve(outputPath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

function failDiff(message: string, asJson: boolean): never {
  if (asJson) {
    console.log(JSON.stringify({ error: message }, null, 2));
  } else {
    console.error(`${pc.red("✗")} ${message}`);
  }
  return process.exit(1);
}

const VALID_CLIENTS: ClientType[] = [
  "claude-desktop",
  "cursor",
  "vscode",
  "windsurf",
  "claude-code",
  "roo-code",
  "codex-cli",
  "opencode",
  "continue",
  "zed",
  "gemini-cli",
];

export default defineCommand({
  meta: {
    name: "diff",
    description: "Show config diff between two AI clients",
  },
  args: {
    clientA: {
      type: "positional",
      description: `Source client (${VALID_CLIENTS.join("|")})`,
      required: true,
    },
    clientB: {
      type: "positional",
      description: `Target client (${VALID_CLIENTS.join("|")})`,
      required: true,
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown diff report",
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
      description: "Exit with code 1 when config drift is detected",
      default: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from diff output",
    },
  },
  async run({ args }) {
    const clientA = args.clientA as ClientType;
    const clientB = args.clientB as ClientType;
    const isJson = Boolean(args.json);
    const isMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath =
      typeof args.output === "string" ? args.output.trim() || undefined : undefined;
    const exitCodeFlag = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const excludeServers = parseDoctorExcludeList(args.exclude as string | undefined);

    if (isJson && isMarkdown) {
      failDiff("Cannot combine --json and --markdown.", false);
    }

    if (!VALID_CLIENTS.includes(clientA)) {
      return failDiff(`Unknown client "${clientA}". Valid: ${VALID_CLIENTS.join(", ")}`, isJson);
    }
    if (!VALID_CLIENTS.includes(clientB)) {
      return failDiff(`Unknown client "${clientB}". Valid: ${VALID_CLIENTS.join(", ")}`, isJson);
    }
    if (clientA === clientB) {
      return failDiff("clientA and clientB must be different.", isJson);
    }

    const [configA, configB] = await Promise.all([
      loadClientConfig(clientA),
      loadClientConfig(clientB),
    ]);

    if (!configA) {
      return failDiff(`Could not read config for ${CLIENT_DISPLAY[clientA]}.`, isJson);
    }
    if (!configB) {
      return failDiff(`Could not read config for ${CLIENT_DISPLAY[clientB]}.`, isJson);
    }

    const rawDiffs = diffClientConfigs(configA, configB);
    const diffs = filterConfigDiffs(rawDiffs, excludeServers);
    const report = summarizeConfigDiff(clientA, clientB, diffs);

    if (isMarkdown) {
      const mdOutput = formatDiffMarkdown(report, { summaryOnly });
      if (outputPath) {
        const written = writeDiffOutputFile(outputPath, mdOutput);
        console.log(pc.dim(`  Diff report written to ${written}`));
      } else {
        console.log(mdOutput);
      }
      if (shouldFailDiff(diffs, exitCodeFlag)) {
        process.exit(1);
      }
      return;
    }

    if (isJson) {
      const payload = summaryOnly
        ? {
            clientA: report.clientA,
            clientB: report.clientB,
            identical: report.identical,
            summary: report.summary,
          }
        : report;
      const jsonOutput = JSON.stringify(payload, null, 2);
      if (outputPath) {
        writeDiffOutputFile(outputPath, jsonOutput);
      }
      console.log(jsonOutput);
      if (shouldFailDiff(diffs, exitCodeFlag)) {
        process.exit(1);
      }
      return;
    }

    const labelA = CLIENT_DISPLAY[clientA];
    const labelB = CLIENT_DISPLAY[clientB];
    const { added, removed, changed, total } = report.summary;

    if (summaryOnly) {
      const summaryLine = `mcpman diff ${labelA} (${clientA}) -> ${labelB} (${clientB}) | total=${total} | +${added} added | -${removed} removed | ~${changed} changed`;
      if (outputPath) {
        const written = writeDiffOutputFile(outputPath, summaryLine);
        console.log(pc.dim(`  Diff summary written to ${written}`));
      } else {
        console.log(`\n  ${summaryLine}\n`);
      }
      if (shouldFailDiff(diffs, exitCodeFlag)) {
        process.exit(1);
      }
      return;
    }

    const plainLines: string[] = [`mcpman diff ${labelA} -> ${labelB}`];
    console.log(`\n${pc.bold("mcpman diff")}  ${pc.cyan(labelA)} → ${pc.cyan(labelB)}\n`);

    if (diffs.length === 0) {
      plainLines.push("No differences — configs are identical.");
      console.log(pc.green("  ✓ No differences — configs are identical."));
      if (outputPath) {
        writeDiffOutputFile(outputPath, plainLines.join("\n"));
      }
      console.log("");
      return;
    }

    for (const d of diffs) {
      if (d.change === "added") {
        plainLines.push(`+ ${d.server} (only in ${labelB})`);
        console.log(`  ${pc.green("+")} ${pc.bold(d.server)}  ${pc.dim(`(only in ${labelB})`)}`);
      } else if (d.change === "removed") {
        plainLines.push(`- ${d.server} (only in ${labelA})`);
        console.log(`  ${pc.red("-")} ${pc.bold(d.server)}  ${pc.dim(`(only in ${labelA})`)}`);
      } else {
        plainLines.push(`~ ${d.server} (changed)`);
        console.log(`  ${pc.yellow("~")} ${pc.bold(d.server)}  ${pc.dim("(changed)")}`);
        for (const detail of d.details ?? []) {
          plainLines.push(`    ${detail}`);
          console.log(`      ${pc.dim(detail)}`);
        }
      }
    }

    const parts: string[] = [];
    if (added > 0) parts.push(pc.green(`+${added} added`));
    if (removed > 0) parts.push(pc.red(`-${removed} removed`));
    if (changed > 0) parts.push(pc.yellow(`~${changed} changed`));
    plainLines.push(`Summary: +${added} added, -${removed} removed, ~${changed} changed`);

    if (outputPath) {
      writeDiffOutputFile(outputPath, plainLines.join("\n"));
    }
    console.log(`\n  ${parts.join("  ")}\n`);
    if (shouldFailDiff(diffs, exitCodeFlag)) {
      process.exit(1);
    }
  },
});
