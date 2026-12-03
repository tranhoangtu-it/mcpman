/**
 * profiles.ts
 * Manage named server configuration profiles.
 * Sub-commands: create, switch, list, delete
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { writeLockfile } from "../core/lockfile.js";
import type { LockfileData } from "../core/lockfile.js";
import {
  type Profile,
  createProfile,
  deleteProfile,
  listProfiles,
  loadProfile,
} from "../core/profile-service.js";

export interface ProfilesListJsonItem {
  name: string;
  description: string;
  createdAt: string;
  serverCount: number;
  servers: string[];
}

export interface ProfilesListJsonResult {
  count: number;
  profiles: ProfilesListJsonItem[];
}

export interface ProfileListSummaryStats {
  total: number;
  totalServers: number;
  uniqueServers: number;
}

function escapeProfileMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Parses a comma-separated `--exclude` string into normalized lowercase tokens.
 */
export function parseProfileExcludes(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Filters profile entries by case-insensitive exact profile name or member server substring exclusions.
 */
export function filterProfileList(profiles: Profile[], excludeRaw?: string): Profile[] {
  const excluded = parseProfileExcludes(excludeRaw);
  if (excluded.length === 0) return profiles;
  return profiles.filter((p) => {
    const profileLower = p.name.toLowerCase();
    const serversLower = Object.keys(p.servers ?? {}).map((s) => s.toLowerCase());
    return !excluded.some(
      (token) => profileLower === token || serversLower.some((srv) => srv.includes(token)),
    );
  });
}

/**
 * Summarizes profile counts, total server assignments, and distinct servers.
 */
export function summarizeProfileList(profiles: Profile[]): ProfileListSummaryStats {
  let totalServers = 0;
  const unique = new Set<string>();
  for (const p of profiles) {
    const names = Object.keys(p.servers ?? {});
    totalServers += names.length;
    for (const srv of names) {
      const normalized = srv.trim().toLowerCase();
      if (normalized) unique.add(normalized);
    }
  }
  return {
    total: profiles.length,
    totalServers,
    uniqueServers: unique.size,
  };
}

/**
 * Formats named profiles as a GitHub-Flavored Markdown report.
 */
export function formatProfileListMarkdown(
  profiles: Profile[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeProfileList(profiles);
  const lines: string[] = [
    "## mcpman Profiles Report",
    "",
    `- **Total Profiles:** \`${summary.total}\``,
    `- **Total Server Assignments:** \`${summary.totalServers}\``,
    `- **Unique Servers:** \`${summary.uniqueServers}\``,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (profiles.length === 0) {
    lines.push("_No profiles saved._", "");
    return `${lines.join("\n")}\n`;
  }

  lines.push("| Profile | Servers | Description | Members |", "|---|---:|---|---|");
  for (const p of profiles) {
    const members = Object.keys(p.servers ?? {}).sort();
    const joined =
      members.length > 0 ? members.map((s) => `\`${escapeProfileMdCell(s)}\``).join(", ") : "—";
    const desc = p.description ? escapeProfileMdCell(p.description) : "—";
    lines.push(`| \`${escapeProfileMdCell(p.name)}\` | ${members.length} | ${desc} | ${joined} |`);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Writes a profile report payload to disk, creating missing parent directories.
 */
export function writeProfileReportFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

/** Build structured JSON payload for `mcpman profiles list --json`. */
export function buildProfilesListJson(profiles: Profile[]): ProfilesListJsonResult {
  return {
    count: profiles.length,
    profiles: profiles.map((p) => {
      const servers = Object.keys(p.servers ?? {}).sort();
      return {
        name: p.name,
        description: p.description,
        createdAt: p.createdAt,
        serverCount: servers.length,
        servers,
      };
    }),
  };
}

export default defineCommand({
  meta: {
    name: "profiles",
    description: "Manage named server configuration profiles",
  },
  args: {
    action: {
      type: "positional",
      description: "Action: create, switch, list, or delete",
      required: true,
    },
    name: {
      type: "positional",
      description: "Profile name (required for create/switch/delete)",
      required: false,
    },
    description: {
      type: "string",
      description: "Profile description (for create)",
      alias: "d",
    },
    exclude: {
      type: "string",
      description: "Comma-separated profile names or server substrings to exclude (for list)",
    },
    json: {
      type: "boolean",
      description: "Output as JSON (for list)",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output as GitHub-Flavored Markdown report (for list)",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Output only aggregate profile and server counts (for list)",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write JSON, Markdown, or summary report to a file (for list)",
    },
  },
  async run({ args }) {
    const action = (args.action as string).toLowerCase();
    const name = args.name as string | undefined;

    switch (action) {
      case "create": {
        if (!name) {
          console.error(
            pc.red("  Error: Profile name required. Usage: mcpman profiles create <name>"),
          );
          process.exit(1);
        }
        try {
          const profile = createProfile(name, (args.description as string) ?? "");
          const count = Object.keys(profile.servers).length;
          console.log(pc.green(`  ✓ Profile '${name}' created with ${count} server(s).`));
        } catch (err) {
          console.error(pc.red(`  Error: ${err instanceof Error ? err.message : String(err)}`));
          process.exit(1);
        }
        break;
      }

      case "switch": {
        if (!name) {
          console.error(
            pc.red("  Error: Profile name required. Usage: mcpman profiles switch <name>"),
          );
          process.exit(1);
        }
        const profile = loadProfile(name);
        if (!profile) {
          console.error(pc.red(`  Error: Profile '${name}' not found.`));
          process.exit(1);
        }
        const lockData: LockfileData = { lockfileVersion: 1, servers: profile.servers };
        writeLockfile(lockData);
        const count = Object.keys(profile.servers).length;
        console.log(pc.green(`  ✓ Switched to profile '${name}' (${count} servers).`));
        console.log(pc.dim("  Run mcpman sync to apply to all clients."));
        break;
      }

      case "list": {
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

        const profiles = filterProfileList(listProfiles(), args.exclude as string | undefined);

        if (asMarkdown) {
          const md = formatProfileListMarkdown(profiles, { summaryOnly });
          if (outputPath) {
            const written = writeProfileReportFile(outputPath, md);
            console.log(pc.dim(`  Profile Markdown report written to ${written}`));
          } else {
            process.stdout.write(md);
          }
          return;
        }

        if (asJson || summaryOnly) {
          const payload = summaryOnly
            ? summarizeProfileList(profiles)
            : buildProfilesListJson(profiles);
          const jsonText = JSON.stringify(payload, null, 2);
          if (outputPath) {
            const written = writeProfileReportFile(outputPath, jsonText);
            if (!asJson) {
              console.log(pc.dim(`  Profile summary report written to ${written}`));
              return;
            }
          }
          console.log(jsonText);
          return;
        }

        if (outputPath) {
          const written = writeProfileReportFile(outputPath, formatProfileListMarkdown(profiles));
          console.log(pc.dim(`  Profile Markdown report written to ${written}`));
          return;
        }

        if (profiles.length === 0) {
          console.log(
            pc.dim("  No profiles saved. Create one with: mcpman profiles create <name>"),
          );
          return;
        }
        console.log(pc.bold(`\n  Profiles (${profiles.length})\n`));
        for (const p of profiles) {
          const count = Object.keys(p.servers).length;
          const desc = p.description ? pc.dim(` — ${p.description}`) : "";
          console.log(
            `  ${pc.cyan("●")} ${pc.bold(p.name)}  ${pc.dim(`${count} server(s)`)}${desc}`,
          );
        }
        console.log();
        break;
      }

      case "delete": {
        if (!name) {
          console.error(
            pc.red("  Error: Profile name required. Usage: mcpman profiles delete <name>"),
          );
          process.exit(1);
        }
        const deleted = deleteProfile(name);
        if (deleted) {
          console.log(pc.green(`  ✓ Profile '${name}' deleted.`));
        } else {
          console.error(pc.red(`  Error: Profile '${name}' not found.`));
          process.exit(1);
        }
        break;
      }

      default:
        console.error(
          pc.red(`  Unknown action '${action}'. Use: create, switch, list, or delete.`),
        );
        process.exit(1);
    }
  },
});
