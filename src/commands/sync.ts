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
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const exitOnDrift = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const dryRun = Boolean(args["dry-run"] ?? (args as Record<string, unknown>).dryRun);
    const excludeServers = parseDoctorExcludeList(args.exclude as string | undefined);
    const sourceLabel = (args.source as string | undefined) ?? "lockfile";

    if (!asJson) {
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
    const spinner = asJson ? null : p.spinner();
    spinner?.start("Detecting clients and reading configs...");
    const { configs, handlers } = await getClientConfigs();
    spinner?.stop(`Found ${configs.size} client(s)`);

    if (configs.size === 0) {
      if (asJson) {
        console.log(
          JSON.stringify(
            buildSyncJsonReport({ source: sourceLabel, dryRun, actions: [] }),
            null,
            2,
          ),
        );
      } else {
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
      if (!asJson) {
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

    if (!asJson) {
      printDiffTable(actions);
    }

    if (addCount === 0 && removeCount === 0 && extraCount === 0) {
      if (asJson) {
        console.log(
          JSON.stringify(buildSyncJsonReport({ source: sourceLabel, dryRun, actions }), null, 2),
        );
      } else {
        p.outro(pc.green("All clients are in sync."));
      }
      process.exit(0);
    }

    if (!asJson) {
      const parts: string[] = [];
      if (addCount > 0) parts.push(pc.green(`${addCount} to add`));
      if (removeCount > 0) parts.push(pc.red(`${removeCount} to remove`));
      if (extraCount > 0) parts.push(pc.yellow(`${extraCount} extra (informational)`));
      p.log.info(parts.join("  ·  "));
    }

    if (dryRun) {
      if (asJson) {
        console.log(
          JSON.stringify(
            buildSyncJsonReport({ source: sourceLabel, dryRun: true, actions }),
            null,
            2,
          ),
        );
      } else {
        p.outro(pc.dim("Dry run — no changes applied."));
      }
      process.exit(exitOnDrift && (addCount > 0 || removeCount > 0) ? 1 : 0);
    }

    if (addCount === 0 && removeCount === 0) {
      if (asJson) {
        console.log(
          JSON.stringify(
            buildSyncJsonReport({ source: sourceLabel, dryRun: false, actions }),
            null,
            2,
          ),
        );
      } else {
        p.outro(pc.dim("No additions needed. Extra servers left untouched."));
      }
      process.exit(0);
    }

    // Confirm before applying (non-interactive when --yes or --json is set)
    if (!args.yes && !asJson) {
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

    if (asJson) {
      console.log(
        JSON.stringify(
          buildSyncJsonReport({ source: sourceLabel, dryRun: false, actions, result }),
          null,
          2,
        ),
      );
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
