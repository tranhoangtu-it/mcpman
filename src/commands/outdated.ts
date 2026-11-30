/**
 * outdated.ts
 * `mcpman outdated` — check all installed MCP servers for newer versions on npm registry.
 *
 * Reads the lockfile for current versions, queries npm/smithery/github for latest,
 * then renders a colour-coded table: package | current | latest | status.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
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
export type OutdatedSortField = "name" | "type";

const UPDATE_TYPE_RANK: Record<string, number> = {
  major: 0,
  minor: 1,
  patch: 2,
};

export function parseUpdateTypeFilter(raw: string | undefined): UpdateTypeFilter | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "major" || normalized === "minor" || normalized === "patch") {
    return normalized;
  }
  throw new Error(`Invalid --type value: ${raw}. Expected major, minor, or patch.`);
}

export function parseFailOnUpdateType(raw: string | undefined): UpdateTypeFilter | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "major" || normalized === "minor" || normalized === "patch") {
    return normalized;
  }
  throw new Error(`Invalid --fail-on value: ${raw}. Expected major, minor, or patch.`);
}

export function parseOutdatedSort(raw: string | undefined): OutdatedSortField | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "name" || normalized === "type") {
    return normalized;
  }
  throw new Error(`Invalid --sort value: ${raw}. Expected name or type.`);
}

export function exceedsOutdatedFailOn(
  results: UpdateInfo[],
  threshold: UpdateTypeFilter | undefined,
): boolean {
  if (!threshold) return false;
  for (const r of results) {
    if (!r.hasUpdate) continue;
    if (threshold === "patch") return true;
    if (threshold === "minor" && (r.updateType === "minor" || r.updateType === "major")) {
      return true;
    }
    if (threshold === "major" && r.updateType === "major") {
      return true;
    }
  }
  return false;
}

export function sortOutdatedResults(
  results: UpdateInfo[],
  sortBy: OutdatedSortField | undefined,
): UpdateInfo[] {
  if (!sortBy) return [...results];
  return [...results].sort((a, b) => {
    if (sortBy === "type") {
      const rankA = a.hasUpdate ? (UPDATE_TYPE_RANK[a.updateType ?? ""] ?? 3) : 4;
      const rankB = b.hasUpdate ? (UPDATE_TYPE_RANK[b.updateType ?? ""] ?? 3) : 4;
      if (rankA !== rankB) return rankA - rankB;
    }
    return a.server.localeCompare(b.server);
  });
}

export interface OutdatedFilterOptions {
  server?: string;
  type?: UpdateTypeFilter;
  exclude?: string[];
}

export interface OutdatedSummary {
  totalChecked: number;
  upToDate: number;
  outdated: number;
  major: number;
  minor: number;
  patch: number;
}

export function summarizeOutdatedResults(results: UpdateInfo[]): OutdatedSummary {
  let upToDate = 0;
  let outdated = 0;
  let major = 0;
  let minor = 0;
  let patch = 0;
  for (const item of results) {
    if (!item.hasUpdate) {
      upToDate += 1;
      continue;
    }
    outdated += 1;
    if (item.updateType === "major") major += 1;
    else if (item.updateType === "minor") minor += 1;
    else if (item.updateType === "patch") patch += 1;
  }
  return {
    totalChecked: results.length,
    upToDate,
    outdated,
    major,
    minor,
    patch,
  };
}

export function formatOutdatedMarkdown(
  results: UpdateInfo[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeOutdatedResults(results);
  const lines: string[] = [
    "## mcpman Outdated Report",
    "",
    `- **Servers Checked:** \`${summary.totalChecked}\``,
    `- **Up to Date:** \`${summary.upToDate}\``,
    `- **Updates Available:** \`${summary.outdated}\` (\`${summary.major}\` major, \`${summary.minor}\` minor, \`${summary.patch}\` patch)`,
    "",
  ];
  if (options.summaryOnly) {
    return lines.join("\n");
  }
  if (results.length === 0) {
    lines.push("No servers matching the current filter.", "");
    return lines.join("\n");
  }
  lines.push("| Server | Current | Latest | Update | Source |");
  lines.push("|---|---|---|---|---|");
  for (const r of results) {
    const updateCol = r.hasUpdate ? r.updateType : "up-to-date";
    lines.push(
      `| \`${r.server}\` | \`${r.currentVersion}\` | \`${r.latestVersion}\` | \`${updateCol}\` | ${r.source} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function writeOutdatedOutputFile(outputPath: string, content: string): void {
  mkdirSync(dirname(resolve(outputPath)), { recursive: true });
  writeFileSync(outputPath, `${content}\n`, "utf-8");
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
    sort: {
      type: "string",
      description: "Sort results by server name or update type (name, type)",
    },
    "fail-on": {
      type: "string",
      description: "Exit with code 1 when an update meets severity threshold (major, minor, patch)",
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown update report",
      default: false,
    },
    output: {
      type: "string",
      description: "Write --json, --markdown, or text report to file",
      alias: "o",
    },
    "summary-only": {
      type: "boolean",
      description: "Output only summary update counts",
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
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath = (args.output as string | undefined)?.trim();
    const exitCodeFlag = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const serverFilter = (args.server as string | undefined) || undefined;

    if (asJson && asMarkdown) {
      console.error(pc.red("Options --json and --markdown cannot be used together."));
      process.exit(1);
    }

    let typeFilter: UpdateTypeFilter | undefined;
    let sortField: OutdatedSortField | undefined;
    let failOnThreshold: UpdateTypeFilter | undefined;
    try {
      typeFilter = parseUpdateTypeFilter(args.type as string | undefined);
      sortField = parseOutdatedSort(args.sort as string | undefined);
      failOnThreshold = parseFailOnUpdateType(
        (args["fail-on"] ?? (args as Record<string, unknown>).failOn) as string | undefined,
      );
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
        const emptyJson = summaryOnly
          ? JSON.stringify(summarizeOutdatedResults([]), null, 2)
          : "[]";
        if (outputPath) {
          writeOutdatedOutputFile(outputPath, emptyJson);
        } else {
          console.log(emptyJson);
        }
      } else if (asMarkdown) {
        const emptyMd = formatOutdatedMarkdown([], { summaryOnly });
        if (outputPath) {
          writeOutdatedOutputFile(outputPath, emptyMd);
        } else {
          console.log(emptyMd);
        }
      } else if (outputPath) {
        writeOutdatedOutputFile(outputPath, "No MCP servers installed.");
      } else {
        console.log(pc.dim("\n  No MCP servers installed. Run mcpman install <server> first.\n"));
      }
      return;
    }

    const spinner =
      asJson || asMarkdown || Boolean(outputPath)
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

    // Filter and sort requested server/type/exclude/outdated-only subset
    const excludeList = parseDoctorExcludeList(args.exclude as string | undefined);
    const filtered = filterOutdatedResults(results, Boolean(args.outdated), {
      server: serverFilter,
      type: typeFilter,
      exclude: excludeList,
    });
    const display = sortOutdatedResults(filtered, sortField);
    const scoped = serverFilter || typeFilter || excludeList.length > 0 ? display : results;
    const outdatedCount = scoped.filter((r) => r.hasUpdate).length;
    const failedGate =
      (exitCodeFlag && outdatedCount > 0) || exceedsOutdatedFailOn(scoped, failOnThreshold);

    if (asJson || asMarkdown) {
      const serialized = asJson
        ? JSON.stringify(summaryOnly ? summarizeOutdatedResults(display) : display, null, 2)
        : formatOutdatedMarkdown(display, { summaryOnly });
      if (outputPath) {
        writeOutdatedOutputFile(outputPath, serialized);
        console.log(pc.green(`Outdated report written to ${outputPath}`));
      } else {
        console.log(serialized);
      }
      if (failedGate) {
        process.exit(1);
      }
      return;
    }

    const summary = summarizeOutdatedResults(display);
    const summaryLine = `Summary: ${summary.totalChecked} checked, ${summary.upToDate} up-to-date, ${summary.outdated} outdated (${summary.major} major, ${summary.minor} minor, ${summary.patch} patch)`;

    if (summaryOnly) {
      if (outputPath) {
        writeOutdatedOutputFile(outputPath, summaryLine);
        console.log(pc.green(`Outdated report written to ${outputPath}`));
      } else {
        console.log(summaryLine);
      }
      if (failedGate) {
        process.exit(1);
      }
      return;
    }

    if (outputPath) {
      const lines = [
        summaryLine,
        ...display.map(
          (r) =>
            `${r.server}: ${r.currentVersion} -> ${r.latestVersion} (${r.hasUpdate ? r.updateType : "up-to-date"})`,
        ),
      ];
      writeOutdatedOutputFile(outputPath, lines.join("\n"));
      console.log(pc.green(`Outdated report written to ${outputPath}`));
      if (failedGate) {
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
    if (failedGate) {
      process.exit(1);
    }
  },
});
