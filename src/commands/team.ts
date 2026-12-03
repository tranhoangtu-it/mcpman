/**
 * team.ts
 * CLI command: `mcpman team <init|add|remove|sync|share|audit|list>`
 * Manages shared MCP configurations for teams via .mcpman/team.json (git-tracked).
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import pc from "picocolors";
import {
  addMember,
  getAuditLog,
  initTeam,
  readTeamConfig,
  removeMember,
  shareLocalToTeam,
  syncTeamToLocal,
} from "../core/team-service.js";
import type { TeamAuditEntry, TeamConfig, TeamMember, TeamRole } from "../core/team-types.js";

export interface TeamAuditJson {
  total: number;
  showing: number;
  entries: TeamAuditEntry[];
}

export interface TeamServerSummaryJson {
  name: string;
  target: string;
  type?: "stdio" | "http" | "sse";
}

export interface TeamListJson {
  initialized: boolean;
  team: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  memberCount: number;
  serverCount: number;
  members: TeamMember[];
  servers: TeamServerSummaryJson[];
}

/** Build structured JSON payload summarizing recent team audit log entries (newest first). */
export function buildTeamAuditJson(
  log: TeamAuditEntry[],
  limit: string | number = 20,
): TeamAuditJson {
  const n = Math.max(
    1,
    (typeof limit === "number" ? Math.trunc(limit) : Number.parseInt(limit, 10)) || 20,
  );
  const entries = log.slice(-n).reverse();
  return {
    total: log.length,
    showing: entries.length,
    entries,
  };
}

/** Build structured JSON summary of the shared team config without exposing server env secrets. */
export function buildTeamListJson(config: TeamConfig | null): TeamListJson {
  if (!config) {
    return {
      initialized: false,
      team: null,
      createdAt: null,
      updatedAt: null,
      memberCount: 0,
      serverCount: 0,
      members: [],
      servers: [],
    };
  }
  const members = [...config.members].sort((a, b) => a.name.localeCompare(b.name));
  const servers = Object.entries(config.servers)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, entry]) => ({
      name,
      target: entry.url ?? entry.command ?? "",
      ...(entry.type ? { type: entry.type } : {}),
    }));
  return {
    initialized: true,
    team: config.name,
    createdAt: config.createdAt,
    updatedAt: config.updatedAt,
    memberCount: members.length,
    serverCount: servers.length,
    members,
    servers,
  };
}

export interface TeamListSummaryStats {
  initialized: boolean;
  team: string | null;
  memberCount: number;
  serverCount: number;
  roles: Record<string, number>;
  transports: Record<string, number>;
}

function escapeTeamMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/**
 * Parses a comma-separated `--exclude` string into trimmed lowercase filter tokens.
 */
export function parseTeamExcludes(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Excludes team members (by name or role) and servers (by name, target, or transport) matching comma-separated tokens.
 */
export function filterTeamList(summary: TeamListJson, rawExclude?: string): TeamListJson {
  const excluded = parseTeamExcludes(rawExclude);
  if (excluded.length === 0) return summary;

  const members = summary.members.filter((m) => {
    const name = m.name.toLowerCase();
    const role = m.role.toLowerCase();
    return !excluded.some((tok) => name.includes(tok) || role === tok);
  });
  const servers = summary.servers.filter((s) => {
    const name = s.name.toLowerCase();
    const target = s.target.toLowerCase();
    const kind = (s.type ?? "stdio").toLowerCase();
    return !excluded.some((tok) => name.includes(tok) || target.includes(tok) || kind === tok);
  });

  return {
    ...summary,
    memberCount: members.length,
    serverCount: servers.length,
    members,
    servers,
  };
}

/**
 * Computes aggregate role and transport tallies for a shared team snapshot.
 */
export function summarizeTeamList(summary: TeamListJson): TeamListSummaryStats {
  const roles: Record<string, number> = {};
  for (const m of summary.members) {
    roles[m.role] = (roles[m.role] ?? 0) + 1;
  }
  const transports: Record<string, number> = {};
  for (const s of summary.servers) {
    const kind = s.type ?? "stdio";
    transports[kind] = (transports[kind] ?? 0) + 1;
  }
  return {
    initialized: summary.initialized,
    team: summary.team,
    memberCount: summary.memberCount,
    serverCount: summary.serverCount,
    roles,
    transports,
  };
}

/**
 * Formats a shared team configuration snapshot as GitHub-Flavored Markdown.
 */
export function formatTeamListMarkdown(
  summary: TeamListJson,
  options: { summaryOnly?: boolean } = {},
): string {
  const stats = summarizeTeamList(summary);
  const roleParts = Object.entries(stats.roles)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([role, count]) => `${role}=${count}`)
    .join(", ");
  const transportParts = Object.entries(stats.transports)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, count]) => `${kind}=${count}`)
    .join(", ");

  const lines: string[] = [
    "## mcpman Team Configuration Report",
    "",
    `- **Initialized:** \`${stats.initialized}\`${stats.team ? ` | **Team:** \`${escapeTeamMdCell(stats.team)}\`` : ""}`,
    `- **Members:** \`${stats.memberCount}\`${roleParts ? ` (${roleParts})` : ""} | **Servers:** \`${stats.serverCount}\`${transportParts ? ` (${transportParts})` : ""}`,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (!summary.initialized) {
    lines.push("_No team config found. Run `mcpman team init <name>` first._", "");
    return `${lines.join("\n")}\n`;
  }

  if (summary.members.length > 0) {
    lines.push("| Member | Role |", "|---|---|");
    for (const m of summary.members) {
      lines.push(`| \`${escapeTeamMdCell(m.name)}\` | \`${escapeTeamMdCell(m.role)}\` |`);
    }
    lines.push("");
  }

  if (summary.servers.length > 0) {
    lines.push("| Server | Transport | Target |", "|---|---|---|");
    for (const s of summary.servers) {
      lines.push(
        `| \`${escapeTeamMdCell(s.name)}\` | \`${escapeTeamMdCell(s.type ?? "stdio")}\` | \`${escapeTeamMdCell(s.target)}\` |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Writes a team report payload to disk, creating missing parent directories.
 */
export function writeTeamReportFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

// ── Sub-command: init ─────────────────────────────────────────────────────────

const initCommand = defineCommand({
  meta: { name: "init", description: "Initialize a team config in current project" },
  args: {
    name: { type: "positional", description: "Team name", required: true },
  },
  run({ args }) {
    p.intro(pc.cyan("mcpman team init"));
    try {
      const config = initTeam(args.name);
      p.log.success(`Team ${pc.bold(config.name)} created in ${pc.dim(".mcpman/team.json")}`);
      p.outro(pc.dim("Commit .mcpman/team.json to share with your team."));
    } catch (err) {
      p.log.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  },
});

// ── Sub-command: add ──────────────────────────────────────────────────────────

const addCommand = defineCommand({
  meta: { name: "add", description: "Add a team member" },
  args: {
    member: { type: "positional", description: "Member username", required: true },
    role: { type: "string", description: "Role: admin | member | viewer", default: "member" },
  },
  run({ args }) {
    const validRoles: TeamRole[] = ["admin", "member", "viewer"];
    if (!validRoles.includes(args.role as TeamRole)) {
      p.log.error(`Invalid role "${args.role}". Must be: ${validRoles.join(", ")}`);
      process.exit(1);
    }
    try {
      addMember(args.member, args.role as TeamRole);
      p.log.success(`Added ${pc.bold(args.member)} as ${pc.cyan(args.role)}`);
    } catch (err) {
      p.log.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  },
});

// ── Sub-command: remove ───────────────────────────────────────────────────────

const removeCommand = defineCommand({
  meta: { name: "remove", description: "Remove a team member" },
  args: {
    member: { type: "positional", description: "Member username to remove", required: true },
  },
  run({ args }) {
    try {
      removeMember(args.member);
      p.log.success(`Removed ${pc.bold(args.member)} from team`);
    } catch (err) {
      p.log.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  },
});

// ── Sub-command: sync ─────────────────────────────────────────────────────────

const syncCommand = defineCommand({
  meta: { name: "sync", description: "Pull team servers into local lockfile" },
  run() {
    p.intro(pc.cyan("mcpman team sync"));
    try {
      const result = syncTeamToLocal();
      if (result.added.length)
        p.log.step(`Added: ${result.added.map((s) => pc.green(s)).join(", ")}`);
      if (result.updated.length)
        p.log.step(`Updated: ${result.updated.map((s) => pc.cyan(s)).join(", ")}`);
      if (!result.added.length && !result.updated.length)
        p.log.info("Local lockfile already up to date.");
      p.outro(pc.dim(`${result.added.length + result.updated.length} server(s) synced.`));
    } catch (err) {
      p.log.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  },
});

// ── Sub-command: share ────────────────────────────────────────────────────────

const shareCommand = defineCommand({
  meta: { name: "share", description: "Push local servers to team config" },
  args: {
    servers: {
      type: "positional",
      description: "Server name(s) to share (comma-separated)",
      required: false,
    },
  },
  run({ args }) {
    p.intro(pc.cyan("mcpman team share"));
    const names = args.servers
      ? args.servers
          .split(",")
          .map((s: string) => s.trim())
          .filter(Boolean)
      : [];
    if (!names.length) {
      p.log.error(
        "Provide server name(s) to share, e.g.: mcpman team share my-server,other-server",
      );
      process.exit(1);
    }
    try {
      shareLocalToTeam(names);
      p.log.success(`Shared: ${names.map((n: string) => pc.cyan(n)).join(", ")}`);
      p.outro(pc.dim("Commit .mcpman/team.json to share with your team."));
    } catch (err) {
      p.log.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  },
});

// ── Sub-command: audit ────────────────────────────────────────────────────────

const auditCommand = defineCommand({
  meta: { name: "audit", description: "Show team audit log" },
  args: {
    limit: {
      type: "string",
      description: "Number of entries to show (default: 20)",
      default: "20",
    },
    json: {
      type: "boolean",
      description: "Output as JSON",
      default: false,
    },
  },
  run({ args }) {
    const log = getAuditLog();
    const report = buildTeamAuditJson(log, args.limit);
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    if (!report.total) {
      console.log(pc.dim("No audit entries found."));
      return;
    }
    console.log("");
    for (const entry of report.entries) {
      const ts = pc.dim(new Date(entry.timestamp).toLocaleString());
      console.log(
        `  ${ts}  ${pc.cyan(entry.actor)}  ${pc.bold(entry.action)}  ${pc.yellow(entry.target)}${entry.details ? pc.dim(` (${entry.details})`) : ""}`,
      );
    }
    console.log("");
    console.log(pc.dim(`  Showing ${report.showing} of ${report.total} entries`));
  },
});

// ── Sub-command: list ─────────────────────────────────────────────────────────

export const listCommand = defineCommand({
  meta: { name: "list", description: "Show team info, members, and servers" },
  args: {
    exclude: {
      type: "string",
      description: "Comma-separated member/server names, roles, targets, or transports to exclude",
    },
    json: {
      type: "boolean",
      description: "Output as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output as GitHub-Flavored Markdown report",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Output only aggregate role and transport tallies",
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

    const config = readTeamConfig();
    const summary = filterTeamList(buildTeamListJson(config), args.exclude as string | undefined);

    if (asMarkdown) {
      const md = formatTeamListMarkdown(summary, { summaryOnly });
      if (outputPath) {
        const written = writeTeamReportFile(outputPath, md);
        console.log(pc.dim(`  Team Markdown report written to ${written}`));
      } else {
        process.stdout.write(md);
      }
      return;
    }

    if (asJson || summaryOnly) {
      const payload = summaryOnly ? summarizeTeamList(summary) : summary;
      const jsonText = JSON.stringify(payload, null, 2);
      if (outputPath) {
        const written = writeTeamReportFile(outputPath, jsonText);
        if (!asJson) {
          console.log(pc.dim(`  Team summary report written to ${written}`));
          return;
        }
      }
      console.log(jsonText);
      return;
    }

    if (outputPath) {
      const written = writeTeamReportFile(outputPath, formatTeamListMarkdown(summary));
      console.log(pc.dim(`  Team Markdown report written to ${written}`));
      return;
    }

    if (!summary.initialized || !config) {
      console.log(pc.yellow("No team config found. Run `mcpman team init <name>` first."));
      return;
    }

    console.log("");
    console.log(`  ${pc.bold("Team:")} ${pc.cyan(config.name)}`);
    console.log(`  ${pc.dim("Created:")} ${new Date(config.createdAt).toLocaleDateString()}`);
    console.log(`  ${pc.dim("Updated:")} ${new Date(config.updatedAt).toLocaleDateString()}`);
    console.log("");

    if (summary.members.length) {
      console.log(`  ${pc.bold("Members")} (${summary.members.length})`);
      for (const m of summary.members) {
        const roleColor = m.role === "admin" ? pc.red : m.role === "member" ? pc.green : pc.dim;
        console.log(`    ${pc.cyan(m.name.padEnd(20))} ${roleColor(m.role)}`);
      }
    }

    if (summary.servers.length) {
      console.log("");
      console.log(`  ${pc.bold("Servers")} (${summary.servers.length})`);
      for (const entry of summary.servers) {
        console.log(`    ${pc.cyan(entry.name.padEnd(20))} ${pc.dim(entry.target)}`);
      }
    }

    console.log("");
  },
});

// ── Main command ──────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "team",
    description: "Manage shared MCP configurations for teams (.mcpman/team.json)",
  },
  subCommands: {
    init: initCommand,
    add: addCommand,
    remove: removeCommand,
    sync: syncCommand,
    share: shareCommand,
    audit: auditCommand,
    list: listCommand,
  },
});
