/**
 * group.ts
 * CLI command: `mcpman group <action> <name> [servers...]`
 * Manage named server groups for batch install/run operations.
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import {
  addToGroup,
  deleteGroup,
  getGroup,
  groupExists,
  listGroups,
  removeFromGroup,
} from "../core/group-manager.js";
import { readLockfile } from "../core/lockfile.js";

// ── Sub-commands ──────────────────────────────────────────────────────────────

const addCmd = defineCommand({
  meta: { name: "add", description: "Add servers to a group" },
  args: {
    name: { type: "positional", description: "Group name", required: true },
    servers: { type: "positional", description: "Server name(s)", required: true },
  },
  run({ args }) {
    const servers = Array.isArray(args.servers) ? args.servers : [args.servers];
    addToGroup(args.name, servers);
    console.log(`${pc.green("✓")} Added ${servers.join(", ")} to group ${pc.cyan(args.name)}`);
  },
});

const rmCmd = defineCommand({
  meta: { name: "rm", description: "Remove servers from a group" },
  args: {
    name: { type: "positional", description: "Group name", required: true },
    servers: { type: "positional", description: "Server name(s)", required: true },
  },
  run({ args }) {
    const servers = Array.isArray(args.servers) ? args.servers : [args.servers];
    removeFromGroup(args.name, servers);
    console.log(`${pc.green("✓")} Removed ${servers.join(", ")} from group ${pc.cyan(args.name)}`);
  },
});

export interface GroupEntryJson {
  name: string;
  servers: string[];
}

export interface GroupListJsonReport {
  count: number;
  groups: GroupEntryJson[];
}

export interface GroupSummaryStats {
  total: number;
  totalServers: number;
  uniqueServers: number;
}

function escapeGroupMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Parses a comma-separated `--exclude` string into normalized lowercase tokens.
 */
export function parseGroupExcludes(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Filters group entries by case-insensitive exact group name or member server substring exclusions.
 */
export function filterGroupList<T extends GroupEntryJson>(groups: T[], excludeRaw?: string): T[] {
  const excluded = parseGroupExcludes(excludeRaw);
  if (excluded.length === 0) return groups;
  return groups.filter((entry) => {
    const groupLower = entry.name.toLowerCase();
    const serversLower = entry.servers.map((s) => s.toLowerCase());
    return !excluded.some(
      (token) => groupLower === token || serversLower.some((srv) => srv.includes(token)),
    );
  });
}

/**
 * Summarizes group counts, total server memberships, and distinct servers.
 */
export function summarizeGroupList(groups: GroupEntryJson[]): GroupSummaryStats {
  let totalServers = 0;
  const unique = new Set<string>();
  for (const g of groups) {
    totalServers += g.servers.length;
    for (const srv of g.servers) {
      const normalized = srv.trim().toLowerCase();
      if (normalized) unique.add(normalized);
    }
  }
  return {
    total: groups.length,
    totalServers,
    uniqueServers: unique.size,
  };
}

/**
 * Formats server groups as a GitHub-Flavored Markdown report.
 */
export function formatGroupListMarkdown(
  groups: GroupEntryJson[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeGroupList(groups);
  const lines: string[] = [
    "## mcpman Groups Report",
    "",
    `- **Total Groups:** \`${summary.total}\``,
    `- **Total Memberships:** \`${summary.totalServers}\``,
    `- **Unique Servers:** \`${summary.uniqueServers}\``,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (groups.length === 0) {
    lines.push("_No server groups defined._", "");
    return `${lines.join("\n")}\n`;
  }

  lines.push("| Group | Count | Servers |", "|---|---:|---|");
  for (const g of groups) {
    const joined =
      g.servers.length > 0 ? g.servers.map((s) => `\`${escapeGroupMdCell(s)}\``).join(", ") : "—";
    lines.push(`| \`${escapeGroupMdCell(g.name)}\` | ${g.servers.length} | ${joined} |`);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Writes a group report payload to disk, creating missing parent directories.
 */
export function writeGroupReportFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

export function buildGroupListJson(groups: GroupEntryJson[]): GroupListJsonReport {
  return { count: groups.length, groups };
}

const listCmd = defineCommand({
  meta: { name: "list", description: "List all groups (or members of a group)" },
  args: {
    name: { type: "positional", description: "Group name (optional)", required: false },
    exclude: {
      type: "string",
      description: "Comma-separated group names or server substrings to exclude",
    },
    json: { type: "boolean", description: "Output groups as JSON", default: false },
    markdown: {
      type: "boolean",
      description: "Output groups as GitHub-Flavored Markdown report",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Output only aggregate group and server counts",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write JSON, Markdown, or summary report to a file",
    },
  },
  run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath =
      typeof args.output === "string" ? args.output.trim() || undefined : undefined;

    if (asJson && asMarkdown) {
      console.error(`${pc.red("✗")} Cannot combine --json and --markdown.`);
      process.exit(1);
    }

    const rawEntries: GroupEntryJson[] = args.name
      ? groupExists(args.name)
        ? [{ name: args.name, servers: getGroup(args.name) }]
        : []
      : listGroups().map((g) => ({ name: g, servers: getGroup(g) }));
    const entries = filterGroupList(rawEntries, args.exclude as string | undefined);

    if (asMarkdown) {
      const md = formatGroupListMarkdown(entries, { summaryOnly });
      if (outputPath) {
        const written = writeGroupReportFile(outputPath, md);
        console.log(pc.dim(`  Group Markdown report written to ${written}`));
      } else {
        process.stdout.write(md);
      }
      return;
    }

    if (asJson || summaryOnly) {
      const payload = summaryOnly ? summarizeGroupList(entries) : buildGroupListJson(entries);
      const jsonText = JSON.stringify(payload, null, 2);
      if (outputPath) {
        const written = writeGroupReportFile(outputPath, jsonText);
        if (!asJson) {
          console.log(pc.dim(`  Group summary report written to ${written}`));
          return;
        }
      }
      console.log(jsonText);
      return;
    }

    if (outputPath) {
      const written = writeGroupReportFile(outputPath, formatGroupListMarkdown(entries));
      console.log(pc.dim(`  Group Markdown report written to ${written}`));
      return;
    }

    if (args.name) {
      const entry = entries[0];
      if (!entry || entry.servers.length === 0) {
        console.log(pc.dim(`Group "${args.name}" is empty or does not exist.`));
        return;
      }
      console.log(`\n${pc.bold(pc.cyan(entry.name))}`);
      for (const s of entry.servers) console.log(`  ${pc.green("●")} ${s}`);
      console.log("");
    } else {
      if (entries.length === 0) {
        console.log(pc.dim("No groups defined. Use `mcpman group add <name> <server>`."));
        return;
      }
      console.log("");
      for (const entry of entries) {
        console.log(
          `  ${pc.cyan(pc.bold(entry.name))}  ${pc.dim(`(${entry.servers.length} server${entry.servers.length !== 1 ? "s" : ""})`)}`,
        );
        for (const s of entry.servers) console.log(`    ${pc.dim("·")} ${s}`);
      }
      console.log("");
    }
  },
});

const deleteCmd = defineCommand({
  meta: { name: "delete", description: "Delete an entire group" },
  args: {
    name: { type: "positional", description: "Group name", required: true },
  },
  run({ args }) {
    if (!groupExists(args.name)) {
      console.error(`${pc.red("✗")} Group "${args.name}" does not exist.`);
      process.exit(1);
    }
    deleteGroup(args.name);
    console.log(`${pc.green("✓")} Deleted group ${pc.cyan(args.name)}`);
  },
});

const installCmd = defineCommand({
  meta: { name: "install", description: "Install all servers in a group" },
  args: {
    name: { type: "positional", description: "Group name", required: true },
  },
  async run({ args }) {
    const members = getGroup(args.name);
    if (members.length === 0) {
      console.error(`${pc.red("✗")} Group "${args.name}" is empty or does not exist.`);
      process.exit(1);
    }
    console.log(
      `${pc.cyan("Installing")} group ${pc.bold(args.name)} (${members.length} servers)...`,
    );
    for (const server of members) {
      console.log(`\n  ${pc.dim("→")} Installing ${pc.bold(server)}...`);
      await runInstall(server);
    }
    console.log(`\n${pc.green("✓")} Group install complete.`);
  },
});

const runCmd = defineCommand({
  meta: { name: "run", description: "Run all servers in a group concurrently" },
  args: {
    name: { type: "positional", description: "Group name", required: true },
  },
  run({ args }) {
    const members = getGroup(args.name);
    if (members.length === 0) {
      console.error(`${pc.red("✗")} Group "${args.name}" is empty or does not exist.`);
      process.exit(1);
    }

    const lockfile = readLockfile();
    console.log(
      `${pc.cyan("Spawning")} group ${pc.bold(args.name)} (${members.length} servers)...\n`,
    );

    for (const server of members) {
      const entry = lockfile.servers[server];
      if (!entry) {
        console.warn(`  ${pc.yellow("!")} ${server} not in lockfile — skipping`);
        continue;
      }
      const child = spawn(entry.command, entry.args ?? [], {
        env: process.env,
        stdio: "inherit",
        detached: false,
      });
      child.on("error", (err) => {
        console.error(`  ${pc.red("✗")} ${server}: ${err.message}`);
      });
      console.log(`  ${pc.green("✓")} Spawned ${pc.bold(server)} (pid ${child.pid ?? "?"})`);
    }
  },
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function runInstall(server: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("mcpman", ["install", server], { stdio: "inherit" });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`install exited with code ${code}`));
    });
    child.on("error", reject);
  });
}

// ── Main command ──────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "group",
    description: "Manage named server groups",
  },
  subCommands: {
    add: addCmd,
    rm: rmCmd,
    list: listCmd,
    delete: deleteCmd,
    install: installCmd,
    run: runCmd,
  },
});
