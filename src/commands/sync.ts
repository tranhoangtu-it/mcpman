/**
 * sync.ts
 * `mcpman sync` — detect drift between lockfile and client configs, show diff table, apply fixes.
 *
 * Flags:
 *   --dry-run    Preview only, do not write
 *   --remove     Remove servers in clients that are not in the lockfile
 *   --source     Use a specific client as source of truth instead of lockfile
 *   --yes        Skip confirmation prompt
 *   --exit-code  Exit with code 1 in --dry-run when drift actions (add/remove) are needed
 *   --json       Output structured JSON report
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import pc from "picocolors";
import type { ClientType } from "../clients/types.js";
import { computeDiff, computeDiffFromClient } from "../core/config-diff.js";
import type { SyncAction } from "../core/config-diff.js";
import { readLockfile } from "../core/lockfile.js";
import { type ApplyResult, applySyncActions, getClientConfigs } from "../core/sync-engine.js";
import { parseDoctorExcludeList } from "./doctor.js";
import { CLIENT_DISPLAY, pad } from "./shared-helpers.js";

export interface SyncJsonReport {
  source: string;
  dryRun: boolean;
  inSync: boolean;
  counts: {
    add: number;
    remove: number;
    extra: number;
    ok: number;
  };
  actions: Array<{ server: string; client: ClientType; action: SyncAction["action"] }>;
  applied?: number;
  removed?: number;
  failed?: number;
  errors?: ApplyResult["errors"];
}

/** Filter out sync actions matching any excluded server name. */
export function filterSyncActions(actions: SyncAction[], exclude: string[] = []): SyncAction[] {
  if (exclude.length === 0) return actions;
  const excludeSet = new Set(exclude.map((name) => name.trim()).filter(Boolean));
  if (excludeSet.size === 0) return actions;
  return actions.filter((action) => !excludeSet.has(action.server));
}

/** Build structured JSON payload summarizing sync diff counts and optional apply results. */
export function buildSyncJsonReport(opts: {
  source: string;
  dryRun: boolean;
  actions: SyncAction[];
  result?: ApplyResult;
}): SyncJsonReport {
  const add = opts.actions.filter((a) => a.action === "add").length;
  const remove = opts.actions.filter((a) => a.action === "remove").length;
  const extra = opts.actions.filter((a) => a.action === "extra").length;
  const ok = opts.actions.filter((a) => a.action === "ok").length;

  return {
    source: opts.source,
    dryRun: opts.dryRun,
    inSync: add === 0 && remove === 0 && extra === 0,
    counts: { add, remove, extra, ok },
    actions: opts.actions.map((a) => ({
      server: a.server,
      client: a.client,
      action: a.action,
    })),
    ...(opts.result
      ? {
          applied: opts.result.applied,
          removed: opts.result.removed,
          failed: opts.result.failed,
          errors: opts.result.errors,
        }
      : {}),
  };
}

function escapeSyncMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Formats a sync JSON report as a GitHub-Flavored Markdown report.
 */
export function formatSyncMarkdown(
  report: SyncJsonReport,
  options: { summaryOnly?: boolean } = {},
): string {
  const modeLabel = report.dryRun ? "dry-run" : "apply";
  const statusLabel = report.inSync ? "IN_SYNC" : "DRIFT_DETECTED";
  const lines: string[] = [
    "## mcpman Sync Report",
    "",
    `- **Source:** \`${escapeSyncMdCell(report.source)}\``,
    `- **Mode:** \`${modeLabel}\``,
    `- **Status:** \`${statusLabel}\``,
    `- **Counts:** \`+${report.counts.add}\` add, \`-${report.counts.remove}\` remove, \`?${report.counts.extra}\` extra, \`${report.counts.ok}\` ok`,
  ];
  if (report.applied !== undefined || report.removed !== undefined || report.failed !== undefined) {
    lines.push(
      `- **Applied:** \`${report.applied ?? 0}\` added, \`${report.removed ?? 0}\` removed, \`${report.failed ?? 0}\` failed`,
    );
  }
  lines.push("");

  if (options.summaryOnly) {
    return lines.join("\n");
  }

  if (report.actions.length === 0) {
    lines.push("_No sync actions generated._", "");
    return lines.join("\n");
  }

  lines.push("| Server | Client | Action |");
  lines.push("|---|---|---|");
  for (const act of report.actions) {
    const clientLabel = CLIENT_DISPLAY[act.client] ?? act.client;
    lines.push(
      `| \`${escapeSyncMdCell(act.server)}\` | ${escapeSyncMdCell(clientLabel)} (\`${act.client}\`) | \`${act.action}\` |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * Writes formatted sync report content to disk, creating missing parent directories if needed.
 */
export function writeSyncOutputFile(outputPath: string, content: string): string {
  const resolved = resolve(outputPath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

function buildSyncSummaryOnlyPayload(report: SyncJsonReport): Record<string, unknown> {
  return {
    source: report.source,
    dryRun: report.dryRun,
    inSync: report.inSync,
    counts: report.counts,
    ...(report.applied !== undefined
      ? {
          applied: report.applied,
          removed: report.removed,
          failed: report.failed,
          errors: report.errors,
        }
      : {}),
  };
}

function emitStructuredSyncOutput(opts: {
  asJson: boolean;
  asMarkdown: boolean;
  summaryOnly: boolean;
  outputPath?: string;
  report: SyncJsonReport;
}): boolean {
  const { asJson, asMarkdown, summaryOnly, outputPath, report } = opts;
  if (asMarkdown) {
    const md = formatSyncMarkdown(report, { summaryOnly });
    if (outputPath) {
      const written = writeSyncOutputFile(outputPath, md);
      console.log(pc.dim(`  Sync report written to ${written}`));
    } else {
      console.log(md);
    }
    return true;
  }
  if (asJson) {
    const payload = summaryOnly ? buildSyncSummaryOnlyPayload(report) : report;
    const jsonText = JSON.stringify(payload, null, 2);
    if (outputPath) {
      writeSyncOutputFile(outputPath, jsonText);
    }
    console.log(jsonText);
    return true;
  }
  if (summaryOnly) {
    const { add, remove, extra, ok } = report.counts;
    const modeLabel = report.dryRun ? "dry-run" : "apply";
    const statusLabel = report.inSync ? "IN_SYNC" : "DRIFT_DETECTED";
    const summaryLine = `mcpman sync (${report.source}, ${modeLabel}): ${statusLabel} | +${add} add | -${remove} remove | ?${extra} extra | ${ok} ok`;
    if (outputPath) {
      const written = writeSyncOutputFile(outputPath, summaryLine);
      console.log(pc.dim(`  Sync summary written to ${written}`));
    } else {
      console.log(`\n  ${summaryLine}\n`);
    }
    return true;
  }
  return false;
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
    name: "sync",
    description: "Sync MCP server configs across all detected AI clients",
  },
  args: {
    "dry-run": {
      type: "boolean",
      description: "Preview changes without applying them",
      default: false,
    },
    remove: {
      type: "boolean",
      description: "Remove extra servers not in lockfile",
      default: false,
    },
    source: {
      type: "string",
      description:
        "Use a specific client as source of truth (claude-desktop, cursor, vscode, windsurf, claude-code, roo-code, codex-cli, opencode, continue, zed, gemini-cli)",
    },
    yes: {
      type: "boolean",
      description: "Skip confirmation prompt",
      default: false,
    },
    "exit-code": {
      type: "boolean",
      description: "Exit with code 1 in --dry-run if sync additions or removals are needed",
      default: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from sync",
    },
    json: {
      type: "boolean",
      description: "Output structured JSON report (skips confirmation prompt)",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown sync report (skips confirmation prompt)",
      default: false,
    },
    output: {
      type: "string",
      description: "Write --json, --markdown, or summary report to file",
      alias: "o",
    },
    "summary-only": {
      type: "boolean",
      description: "Output only summary counts without individual action rows",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath =
      typeof args.output === "string" ? args.output.trim() || undefined : undefined;
    const exitOnDrift = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const dryRun = Boolean(args["dry-run"] ?? (args as Record<string, unknown>).dryRun);
    const excludeServers = parseDoctorExcludeList(args.exclude as string | undefined);
    const sourceLabel = (args.source as string | undefined) ?? "lockfile";

    if (asJson && asMarkdown) {
      p.log.error("Cannot combine --json and --markdown.");
      process.exit(1);
    }

    const quietUi = asJson || asMarkdown || summaryOnly;
    if (!quietUi) {
      p.intro(`${pc.cyan("mcpman sync")}`);
    }

    // Validate --source flag if provided
    const sourceClient = args.source as ClientType | undefined;
    if (sourceClient && !VALID_CLIENTS.includes(sourceClient)) {
      const msg = `Invalid --source "${sourceClient}". Must be one of: ${VALID_CLIENTS.join(", ")}`;
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        p.log.error(msg);
      }
      process.exit(1);
    }

    // Read client configs
    const spinner = quietUi ? null : p.spinner();
    spinner?.start("Detecting clients and reading configs...");
    const { configs, handlers } = await getClientConfigs();
    spinner?.stop(`Found ${configs.size} client(s)`);

    if (configs.size === 0) {
      const emptyReport = buildSyncJsonReport({ source: sourceLabel, dryRun, actions: [] });
      if (
        !emitStructuredSyncOutput({
          asJson,
          asMarkdown,
          summaryOnly,
          outputPath,
          report: emptyReport,
        })
      ) {
        p.log.warn(
          "No AI clients detected. Install Claude Desktop, Cursor, VS Code, Windsurf, Claude Code, Roo Code, Codex CLI, OpenCode, Continue, or Zed first.",
        );
      }
      process.exit(0);
    }

    // Compute diff
    const diffOptions = { remove: Boolean(args.remove) };
    let actions: SyncAction[];
    if (sourceClient) {
      if (!configs.has(sourceClient)) {
        const msg = `Source client "${sourceClient}" is not detected or its config is unreadable.`;
        if (asJson) {
          console.log(JSON.stringify({ error: msg }, null, 2));
        } else {
          p.log.error(msg);
        }
        process.exit(1);
      }
      if (!quietUi) {
        p.log.info(`Using ${CLIENT_DISPLAY[sourceClient]} as source of truth`);
      }
      actions = computeDiffFromClient(sourceClient, configs, diffOptions);
    } else {
      const lockfile = readLockfile();
      actions = computeDiff(lockfile, configs, diffOptions);
    }
    actions = filterSyncActions(actions, excludeServers);

    const addCount = actions.filter((a) => a.action === "add").length;
    const extraCount = actions.filter((a) => a.action === "extra").length;
    const removeCount = actions.filter((a) => a.action === "remove").length;

    if (!quietUi) {
      printDiffTable(actions);
    }

    if (addCount === 0 && removeCount === 0 && extraCount === 0) {
      const inSyncReport = buildSyncJsonReport({ source: sourceLabel, dryRun, actions });
      if (
        !emitStructuredSyncOutput({
          asJson,
          asMarkdown,
          summaryOnly,
          outputPath,
          report: inSyncReport,
        })
      ) {
        p.outro(pc.green("All clients are in sync."));
      }
      process.exit(0);
    }

    if (!quietUi) {
      const parts: string[] = [];
      if (addCount > 0) parts.push(pc.green(`${addCount} to add`));
      if (removeCount > 0) parts.push(pc.red(`${removeCount} to remove`));
      if (extraCount > 0) parts.push(pc.yellow(`${extraCount} extra (informational)`));
      p.log.info(parts.join("  ·  "));
    }

    if (dryRun) {
      const dryReport = buildSyncJsonReport({ source: sourceLabel, dryRun: true, actions });
      if (
        !emitStructuredSyncOutput({
          asJson,
          asMarkdown,
          summaryOnly,
          outputPath,
          report: dryReport,
        })
      ) {
        p.outro(pc.dim("Dry run — no changes applied."));
      }
      process.exit(exitOnDrift && (addCount > 0 || removeCount > 0) ? 1 : 0);
    }

    if (addCount === 0 && removeCount === 0) {
      const noAddReport = buildSyncJsonReport({ source: sourceLabel, dryRun: false, actions });
      if (
        !emitStructuredSyncOutput({
          asJson,
          asMarkdown,
          summaryOnly,
          outputPath,
          report: noAddReport,
        })
      ) {
        p.outro(pc.dim("No additions needed. Extra servers left untouched."));
      }
      process.exit(0);
    }

    // Confirm before applying (non-interactive when --yes, --json, --markdown, or --summary-only is set)
    if (!args.yes && !quietUi) {
      const actionParts: string[] = [];
      if (addCount > 0) actionParts.push(`${addCount} addition(s)`);
      if (removeCount > 0) actionParts.push(`${removeCount} removal(s)`);
      const confirmed = await p.confirm({
        message: `Apply ${actionParts.join(" and ")} to client configs?`,
        initialValue: true,
      });
      if (p.isCancel(confirmed) || !confirmed) {
        p.outro(pc.dim("Cancelled — no changes applied."));
        process.exit(0);
      }
    }

    // Apply changes
    spinner?.start("Applying sync changes...");
    const result = await applySyncActions(actions, handlers);
    spinner?.stop("Done");

    const appliedReport = buildSyncJsonReport({
      source: sourceLabel,
      dryRun: false,
      actions,
      result,
    });
    if (
      emitStructuredSyncOutput({
        asJson,
        asMarkdown,
        summaryOnly,
        outputPath,
        report: appliedReport,
      })
    ) {
      process.exit(result.failed > 0 ? 1 : 0);
    }

    if (result.applied > 0) {
      p.log.success(`Added ${result.applied} server(s) to client configs.`);
    }
    if (result.removed > 0) {
      p.log.success(`Removed ${result.removed} server(s) from client configs.`);
    }
    if (result.failed > 0) {
      for (const e of result.errors) {
        p.log.error(`Failed to sync "${e.server}" on ${e.client}: ${e.error}`);
      }
    }

    p.outro(
      result.failed === 0 ? pc.green("Sync complete.") : pc.yellow("Sync complete with errors."),
    );
    process.exit(result.failed > 0 ? 1 : 0);
  },
});

// ---- Helpers ----------------------------------------------------------------

function printDiffTable(actions: SyncAction[]): void {
  if (actions.length === 0) {
    p.log.info("No actions to display.");
    return;
  }

  const nameWidth = Math.max(6, ...actions.map((a) => a.server.length));
  const clientWidth = Math.max(
    6,
    ...actions.map((a) => CLIENT_DISPLAY[a.client]?.length ?? a.client.length),
  );

  const header = `  ${pad("SERVER", nameWidth)}  ${pad("CLIENT", clientWidth)}  STATUS`;
  console.log(pc.dim(header));
  console.log(pc.dim(`  ${"-".repeat(nameWidth)}  ${"-".repeat(clientWidth)}  ------`));

  for (const action of actions) {
    const clientDisplay = CLIENT_DISPLAY[action.client] ?? action.client;
    const [icon, statusText] = formatAction(action.action);
    console.log(
      `  ${pad(action.server, nameWidth)}  ${pad(clientDisplay, clientWidth)}  ${icon} ${statusText}`,
    );
  }
  console.log("");
}

function formatAction(action: "add" | "extra" | "remove" | "ok"): [string, string] {
  switch (action) {
    case "add":
      return [pc.green("+"), pc.green("missing — will add")];
    case "extra":
      return [pc.yellow("?"), pc.yellow("extra (not in lockfile)")];
    case "remove":
      return [pc.red("–"), pc.red("extra — will remove")];
    case "ok":
      return [pc.dim("·"), pc.dim("in sync")];
  }
}
