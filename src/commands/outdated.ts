/**
 * outdated.ts
 * `mcpman outdated` — check all installed MCP servers for newer versions on npm registry.
 *
 * Reads the lockfile for current versions, queries npm/smithery/github for latest,
 * then renders a colour-coded table: package | current | latest | status.
 */

import { defineCommand } from "citty";
import { createSpinner } from "nanospinner";
import pc from "picocolors";
import { readLockfile } from "../core/lockfile.js";
import { type UpdateInfo, checkAllVersions } from "../core/version-checker.js";
import { parseDoctorExcludeList } from "./doctor.js";
import { pad } from "./shared-helpers.js";

// ── Table rendering ───────────────────────────────────────────────────────────

function statusLabel(info: UpdateInfo): string {
  if (!info.hasUpdate) return pc.green("up-to-date");
  switch (info.updateType) {
    case "major":
      return pc.red("major");
    case "minor":
      return pc.yellow("minor");
    case "patch":
      return pc.cyan("patch");
    default:
      return pc.yellow("outdated");
  }
}

function printTable(results: UpdateInfo[]): void {
  if (results.length === 0) {
    console.log(pc.dim("\n  No servers to check.\n"));
    return;
  }

  const nameW = Math.max(7, ...results.map((r) => r.server.length));
  const curW = Math.max(7, ...results.map((r) => r.currentVersion.length));
  const latW = Math.max(6, ...results.map((r) => r.latestVersion.length));

  const header = [pad("PACKAGE", nameW), pad("CURRENT", curW), pad("LATEST", latW), "STATUS"].join(
    "  ",
  );

  console.log(pc.bold(`\n  ${header}`));
  console.log(pc.dim(`  ${"─".repeat(nameW + curW + latW + 20)}`));

  for (const r of results) {
    const name = pad(r.server, nameW);
    const cur = pad(r.currentVersion, curW);
    const lat = pad(r.latestVersion, latW);
    const status = statusLabel(r);
    console.log(`  ${name}  ${cur}  ${lat}  ${status}`);
  }
  console.log();
}

export type UpdateTypeFilter = "major" | "minor" | "patch";

export function parseUpdateTypeFilter(raw: string | undefined): UpdateTypeFilter | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "major" || normalized === "minor" || normalized === "patch") {
    return normalized;
  }
  throw new Error(`Invalid --type value: ${raw}. Expected major, minor, or patch.`);
}

export interface OutdatedFilterOptions {
  server?: string;
  type?: UpdateTypeFilter;
  exclude?: string[];
}

export function filterOutdatedResults(
  results: UpdateInfo[],
  onlyOutdated: boolean,
  opts: OutdatedFilterOptions = {},
): UpdateInfo[] {
  const excludedSet = new Set(
    (opts.exclude ?? []).map((name) => name.trim().toLowerCase()).filter(Boolean),
  );
  return results.filter((r) => {
    if (excludedSet.has(r.server.toLowerCase())) return false;
    if (opts.server && r.server !== opts.server) return false;
    if (opts.type && (!r.hasUpdate || r.updateType !== opts.type)) return false;
    if (onlyOutdated && !r.hasUpdate) return false;
    return true;
  });
}

// ── Command ───────────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "outdated",
    description: "Check installed MCP servers for newer versions available on the registry",
  },
  args: {
    server: {
      type: "string",
      description: "Check updates for a specific installed server",
    },
    type: {
      type: "string",
      description: "Filter updates by semver bump level (major, minor, patch)",
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from outdated checks",
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    outdated: {
      type: "boolean",
      description: "Show only packages that have updates available",
      default: false,
    },
    "exit-code": {
      type: "boolean",
      description: "Exit with code 1 when any installed server has an update available",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const exitCodeFlag = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const serverFilter = (args.server as string | undefined) || undefined;

    let typeFilter: UpdateTypeFilter | undefined;
    try {
      typeFilter = parseUpdateTypeFilter(args.type as string | undefined);
    } catch (err) {
      const msg = (err as Error).message;
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(msg));
      }
      process.exit(1);
    }

    const lockfile = readLockfile();
    if (serverFilter && !Object.hasOwn(lockfile.servers, serverFilter)) {
      const msg = `Server "${serverFilter}" is not installed in mcpman lockfile.`;
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(msg));
      }
      process.exit(1);
    }

    const entries = Object.entries(lockfile.servers);

    if (entries.length === 0) {
      if (asJson) {
        console.log("[]");
      } else {
        console.log(pc.dim("\n  No MCP servers installed. Run mcpman install <server> first.\n"));
      }
      return;
    }

    const spinner = asJson
      ? null
      : createSpinner(`Checking ${entries.length} server(s) for updates...`).start();

    let results: UpdateInfo[];
    try {
      results = await checkAllVersions(lockfile);
    } catch (err) {
      if (asJson) {
        console.log(JSON.stringify({ error: String(err) }, null, 2));
      } else {
        spinner?.error({ text: "Version check failed" });
        console.error(pc.red(String(err)));
      }
      process.exit(1);
    }

    spinner?.success({ text: `Checked ${results.length} server(s)` });

    // Filter to requested server/type/exclude/outdated-only subset
    const excludeList = parseDoctorExcludeList(args.exclude as string | undefined);
    const display = filterOutdatedResults(results, Boolean(args.outdated), {
      server: serverFilter,
      type: typeFilter,
      exclude: excludeList,
    });
    const scoped = serverFilter || typeFilter || excludeList.length > 0 ? display : results;
    const outdatedCount = scoped.filter((r) => r.hasUpdate).length;

    if (asJson) {
      console.log(JSON.stringify(display, null, 2));
      if (exitCodeFlag && outdatedCount > 0) {
        process.exit(1);
      }
      return;
    }

    printTable(display);

    if (outdatedCount === 0) {
      console.log(pc.green("  All servers are up to date."));
    } else {
      console.log(
        pc.yellow(`  ${outdatedCount} server(s) have updates available.`) +
          pc.dim(" Run mcpman update to apply."),
      );
    }
    console.log();
    if (exitCodeFlag && outdatedCount > 0) {
      process.exit(1);
    }
  },
});
