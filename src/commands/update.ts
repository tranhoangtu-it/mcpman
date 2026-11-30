import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import pc from "picocolors";
import type { ClientHandler } from "../clients/types.js";
import { readLockfile, resolveLockfilePath } from "../core/lockfile.js";
import { applyServerUpdate } from "../core/server-updater.js";
import { writeUpdateCache } from "../core/update-notifier.js";
import { type UpdateInfo, checkAllVersions } from "../core/version-checker.js";
import { parseDoctorExcludeList } from "./doctor.js";

async function loadClients(): Promise<ClientHandler[]> {
  try {
    const mod = await import("../clients/client-detector.js");
    return mod.getInstalledClients();
  } catch {
    return [];
  }
}

function printTable(updates: UpdateInfo[]): void {
  const NAME_W = 28;
  const VER_W = 10;
  const header = [
    "NAME".padEnd(NAME_W),
    "CURRENT".padEnd(VER_W),
    "LATEST".padEnd(VER_W),
    "STATUS",
  ].join("  ");
  console.log(pc.bold(`\n  ${header}`));
  console.log(pc.dim(`  ${"─".repeat(NAME_W + VER_W * 2 + 20)}`));

  for (const u of updates) {
    const nameCol = u.server.slice(0, NAME_W).padEnd(NAME_W);
    const curCol = u.currentVersion.padEnd(VER_W);
    const latCol = u.latestVersion.padEnd(VER_W);
    const statusCol = u.hasUpdate
      ? pc.yellow(`Update available${u.updateType ? ` [${u.updateType}]` : ""}`)
      : pc.green("Up to date");
    console.log(`  ${nameCol}  ${curCol}  ${latCol}  ${statusCol}`);
  }
  console.log();
}

export function filterUpdateEntries(
  updates: UpdateInfo[],
  onlyOutdated: boolean,
  exclude: string[] = [],
): UpdateInfo[] {
  const excludedSet = new Set(exclude.map((name) => name.trim().toLowerCase()).filter(Boolean));
  return updates.filter((u) => {
    if (excludedSet.has(u.server.toLowerCase())) return false;
    if (onlyOutdated && !u.hasUpdate) return false;
    return true;
  });
}

export function shouldFailUpdateCheck(updates: UpdateInfo[], exitCode: boolean): boolean {
  return exitCode && updates.some((u) => u.hasUpdate);
}

export default defineCommand({
  meta: {
    name: "update",
    description: "Check for and apply updates to installed MCP servers",
  },
  args: {
    server: {
      type: "positional",
      description: "Server name to update (omit to update all)",
      required: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from update checks",
    },
    check: {
      type: "boolean",
      description: "Check only — do not apply updates",
      default: false,
    },
    "only-outdated": {
      type: "boolean",
      description: "Show only servers with available updates",
      default: false,
    },
    "exit-code": {
      type: "boolean",
      description: "Exit 1 in --check/--json mode when updates are available",
      default: false,
    },
    yes: {
      type: "boolean",
      description: "Skip confirmation prompt",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const onlyOutdated = Boolean(
      args["only-outdated"] ?? (args as Record<string, unknown>).onlyOutdated,
    );
    const exitCode = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const lockfile = readLockfile();
    const servers = lockfile.servers;

    // Filter to single server if specified, applying --exclude list
    const excludeList = parseDoctorExcludeList(args.exclude as string | undefined);
    const excludeSet = new Set(excludeList.map((name) => name.toLowerCase()));
    const targetEntries = (
      args.server
        ? Object.entries(servers).filter(([name]) => name === args.server)
        : Object.entries(servers)
    ).filter(([name]) => !excludeSet.has(name.toLowerCase()));

    if (targetEntries.length === 0) {
      const msg =
        Object.keys(servers).length === 0
          ? "No servers installed. Run mcpman install <server> first."
          : args.server
            ? `Server '${args.server}' not found or excluded.`
            : "No servers remain after applying --exclude.";
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else if (args.server || excludeList.length > 0) {
        console.error(msg);
      } else {
        console.log(msg);
      }
      process.exit(1);
    }

    // Check versions with spinner in interactive mode; keep JSON stdout clean.
    const spinner = asJson ? null : p.spinner();
    spinner?.start("Checking versions...");

    let updates: UpdateInfo[];
    try {
      const partialLock = {
        lockfileVersion: 1 as const,
        servers: Object.fromEntries(targetEntries),
      };
      updates = await checkAllVersions(partialLock);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      spinner?.stop("Version check failed");
      if (asJson) {
        console.log(JSON.stringify({ error: message }, null, 2));
      } else {
        console.error(message);
      }
      process.exit(1);
    }
    spinner?.stop(`Checked ${updates.length} server(s)`);

    const visibleUpdates = filterUpdateEntries(updates, onlyOutdated, excludeList);

    // JSON output mode
    if (asJson) {
      console.log(JSON.stringify(visibleUpdates, null, 2));
      if (shouldFailUpdateCheck(updates, exitCode)) {
        process.exit(1);
      }
      return;
    }

    printTable(visibleUpdates);

    const outdated = updates.filter((u) => u.hasUpdate);

    if (outdated.length === 0) {
      console.log(pc.green("  All servers are up to date."));
      return;
    }

    if (args.check) {
      console.log(
        pc.yellow(`  ${outdated.length} update(s) available. Run mcpman update to apply.`),
      );
      if (shouldFailUpdateCheck(updates, exitCode)) {
        process.exit(1);
      }
      return;
    }

    // Confirm before applying
    if (!args.yes) {
      const confirmed = await p.confirm({
        message: `Apply ${outdated.length} update(s)?`,
        initialValue: true,
      });
      if (p.isCancel(confirmed) || !confirmed) {
        p.outro("Cancelled.");
        return;
      }
    }

    // Load clients once
    const clients = await loadClients();

    // Apply updates
    let successCount = 0;
    for (const update of outdated) {
      const s = p.spinner();
      s.start(`Updating ${update.server}...`);
      const result = await applyServerUpdate(update.server, servers[update.server], clients);
      if (result.success) {
        s.stop(`${pc.green("✓")} ${update.server}: ${result.fromVersion} → ${result.toVersion}`);
        successCount++;
      } else {
        s.stop(`${pc.red("✗")} ${update.server}: ${result.error}`);
      }
    }

    // Refresh update cache after applying
    const freshLockfile = readLockfile(resolveLockfilePath());
    const freshUpdates = await checkAllVersions(freshLockfile);
    writeUpdateCache({ lastCheck: new Date().toISOString(), updates: freshUpdates });

    p.outro(`${successCount} of ${outdated.length} server(s) updated.`);
  },
});
