import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import pc from "picocolors";
import { getInstalledClients } from "../clients/client-detector.js";
import type { ClientType } from "../clients/types.js";
import { getInstalledServers } from "../core/server-inventory.js";
import { CLIENT_DISPLAY } from "./shared-helpers.js";

function clientDisplayName(type: string): string {
  return CLIENT_DISPLAY[type] ?? type;
}

export interface RemoveReportJson {
  server: string;
  found: boolean;
  targetClients: string[];
  removedFrom: string[];
  errors: string[];
}

export interface RemoveSummary {
  server: string;
  found: boolean;
  targetCount: number;
  removedCount: number;
  errorCount: number;
  status: "removed" | "partial" | "not_found" | "failed";
}

export function buildRemoveReportJson(opts: {
  server: string;
  found: boolean;
  targetClients: string[];
  removedFrom: string[];
  errors: string[];
}): RemoveReportJson {
  return {
    server: opts.server,
    found: opts.found,
    targetClients: [...opts.targetClients],
    removedFrom: [...opts.removedFrom],
    errors: [...opts.errors],
  };
}

/**
 * Computes machine-readable removal status counts and terminal classification.
 */
export function summarizeRemoveReport(report: RemoveReportJson): RemoveSummary {
  let status: RemoveSummary["status"] = "failed";
  if (!report.found) {
    status = "not_found";
  } else if (report.errors.length === 0 && report.removedFrom.length > 0) {
    status = "removed";
  } else if (report.removedFrom.length > 0 && report.errors.length > 0) {
    status = "partial";
  }

  return {
    server: report.server,
    found: report.found,
    targetCount: report.targetClients.length,
    removedCount: report.removedFrom.length,
    errorCount: report.errors.length,
    status,
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}

/**
 * Formats an MCP server removal result as a GitHub-Flavored Markdown report.
 */
export function formatRemoveMarkdown(
  report: RemoveReportJson,
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeRemoveReport(report);
  const lines: string[] = [
    "## mcpman Remove Report",
    "",
    `- **Server:** \`${escapeMarkdownCell(report.server)}\``,
    `- **Status:** \`${summary.status}\``,
    `- **Found:** \`${report.found}\``,
    `- **Removed Clients:** \`${summary.removedCount}/${summary.targetCount}\``,
    `- **Errors:** \`${summary.errorCount}\``,
    "",
  ];
  if (options.summaryOnly) {
    return lines.join("\n");
  }

  if (report.targetClients.length > 0) {
    lines.push("| Client | Status | Details |");
    lines.push("|---|---|---|");
    const removedSet = new Set(report.removedFrom);
    for (const client of report.targetClients) {
      const ok = removedSet.has(client);
      const displayName = clientDisplayName(client as ClientType).toLowerCase();
      const matchedErr = report.errors.find((e) => {
        const lower = e.toLowerCase();
        return lower.includes(client.toLowerCase()) || lower.includes(displayName);
      });
      const clientErr = ok
        ? "Removed cleanly"
        : escapeMarkdownCell(
            matchedErr ?? (report.errors.length === 1 ? (report.errors[0] ?? "Failed") : "Failed"),
          );
      lines.push(
        `| \`${escapeMarkdownCell(client)}\` | \`${ok ? "removed" : "failed"}\` | ${clientErr} |`,
      );
    }
    lines.push("");
  }

  if (report.errors.length > 0 && report.targetClients.length === 0) {
    lines.push("### Errors", "");
    for (const err of report.errors) {
      lines.push(`- ${escapeMarkdownCell(err)}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function writeRemoveOutput(outputPath: string, content: string): void {
  mkdirSync(dirname(resolve(outputPath)), { recursive: true });
  writeFileSync(outputPath, `${content}\n`, "utf-8");
}

function formatRemoveSummaryLine(report: RemoveReportJson): string {
  const summary = summarizeRemoveReport(report);
  return `Summary: server=${report.server}, status=${summary.status}, removed=${summary.removedCount}/${summary.targetCount}, errors=${summary.errorCount}`;
}

function emitRemoveReport(
  report: RemoveReportJson,
  opts: { asJson: boolean; asMarkdown: boolean; summaryOnly: boolean; outputPath?: string },
): void {
  let payload: string;
  if (opts.asJson) {
    payload = JSON.stringify(opts.summaryOnly ? summarizeRemoveReport(report) : report, null, 2);
  } else if (opts.asMarkdown || (opts.outputPath && !opts.summaryOnly)) {
    payload = formatRemoveMarkdown(report, { summaryOnly: opts.summaryOnly });
  } else {
    payload = formatRemoveSummaryLine(report);
  }

  if (opts.outputPath) {
    writeRemoveOutput(opts.outputPath, payload);
    console.log(pc.green(`✓ Remove report written to ${opts.outputPath}`));
  } else {
    console.log(payload);
  }
}

export default defineCommand({
  meta: {
    name: "remove",
    description: "Remove an MCP server from one or more AI clients",
  },
  args: {
    server: {
      type: "positional",
      description: "Server name to remove",
      required: true,
    },
    client: {
      type: "string",
      description: "Target client (claude, cursor, vscode, windsurf)",
    },
    all: {
      type: "boolean",
      description: "Remove from all clients",
      default: false,
    },
    yes: {
      type: "boolean",
      description: "Skip confirmation prompt",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output removal summary as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown removal report",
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

    if (asJson && asMarkdown) {
      console.error(pc.red("Options --json and --markdown cannot be used together."));
      process.exit(1);
    }

    const machineOutput = asJson || asMarkdown || summaryOnly || Boolean(outputPath);
    if (!machineOutput) {
      p.intro(pc.bold("mcpman remove"));
    }

    const serverName = args.server;
    const servers = await getInstalledServers();
    const match = servers.find((s) => s.name === serverName);

    if (!match) {
      if (machineOutput) {
        emitRemoveReport(
          buildRemoveReportJson({
            server: serverName,
            found: false,
            targetClients: [],
            removedFrom: [],
            errors: [`Server "${serverName}" is not installed.`],
          }),
          { asJson, asMarkdown, summaryOnly, outputPath },
        );
        process.exit(1);
      }
      p.log.warn(`Server "${serverName}" is not installed.`);
      // Suggest similar names
      const similar = servers.filter(
        (s) => s.name.includes(serverName) || serverName.includes(s.name),
      );
      if (similar.length > 0) {
        p.log.info(`Did you mean: ${similar.map((s) => pc.cyan(s.name)).join(", ")}?`);
      }
      p.outro("Nothing to remove.");
      return;
    }

    // Determine target clients
    let targetClients: ClientType[];

    if (args.all) {
      targetClients = match.clients;
    } else if (args.client) {
      if (!match.clients.includes(args.client as ClientType)) {
        if (machineOutput) {
          emitRemoveReport(
            buildRemoveReportJson({
              server: serverName,
              found: true,
              targetClients: [],
              removedFrom: [],
              errors: [`Server "${serverName}" is not installed in client "${args.client}".`],
            }),
            { asJson, asMarkdown, summaryOnly, outputPath },
          );
          process.exit(1);
        }
        p.log.warn(`Server "${serverName}" is not installed in client "${args.client}".`);
        p.outro("Nothing to remove.");
        return;
      }
      targetClients = [args.client as ClientType];
    } else if (match.clients.length === 1) {
      targetClients = match.clients;
    } else {
      if (machineOutput) {
        emitRemoveReport(
          buildRemoveReportJson({
            server: serverName,
            found: true,
            targetClients: [],
            removedFrom: [],
            errors: [
              "Ambiguous target: pass --all or --client <name> when using non-interactive report flags.",
            ],
          }),
          { asJson, asMarkdown, summaryOnly, outputPath },
        );
        process.exit(1);
      }
      // Multiple clients — let user pick
      const selected = await p.multiselect({
        message: `Remove "${serverName}" from which clients?`,
        options: match.clients.map((c) => ({
          value: c,
          label: clientDisplayName(c),
        })),
        required: true,
      });

      if (p.isCancel(selected)) {
        p.outro("Cancelled.");
        process.exit(0);
      }
      targetClients = selected as ClientType[];
    }

    // Confirm unless --yes or non-interactive report mode
    if (!args.yes && !machineOutput) {
      const clientNames = targetClients.map(clientDisplayName).join(", ");
      const confirmed = await p.confirm({
        message: `Remove ${pc.cyan(serverName)} from ${pc.yellow(clientNames)}?`,
      });

      if (p.isCancel(confirmed) || !confirmed) {
        p.outro("Cancelled.");
        return;
      }
    }

    // Perform removal
    const installedClients = await getInstalledClients();
    const removedFrom: string[] = [];
    const errors: string[] = [];

    for (const clientType of targetClients) {
      const handler = installedClients.find((c) => c.type === clientType);
      if (!handler) {
        errors.push(`Client "${clientType}" not found`);
        continue;
      }
      try {
        await handler.removeServer(serverName);
        removedFrom.push(clientType);
        if (!machineOutput) {
          p.log.success(`Removed from ${clientDisplayName(clientType)}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${clientDisplayName(clientType)}: ${msg}`);
      }
    }

    if (machineOutput) {
      emitRemoveReport(
        buildRemoveReportJson({
          server: serverName,
          found: true,
          targetClients,
          removedFrom,
          errors,
        }),
        { asJson, asMarkdown, summaryOnly, outputPath },
      );
      if (errors.length > 0) {
        process.exit(1);
      }
      return;
    }

    if (errors.length > 0) {
      for (const e of errors) p.log.error(e);
      p.outro(pc.red("Completed with errors."));
      process.exit(1);
    }

    p.outro(pc.green(`Removed "${serverName}" successfully.`));
  },
});
