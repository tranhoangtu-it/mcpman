/**
 * alias.ts
 * `mcpman alias` — manage command aliases stored at ~/.mcpman/aliases.json
 * Sub-actions: add, remove, list
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { addAlias, aliasExists, listAliases, removeAlias } from "../core/alias-manager.js";

// ── Sub-commands ──────────────────────────────────────────────────────────────

const addCmd = defineCommand({
  meta: { name: "add", description: "Add a command alias" },
  args: {
    name: { type: "positional", description: "Alias name", required: true },
    command: { type: "positional", description: "Full command string to alias", required: true },
  },
  run({ args }) {
    addAlias(args.name, args.command);
    console.log(
      `${pc.green("✓")} Alias ${pc.cyan(pc.bold(args.name))} → ${pc.dim(args.command)} saved`,
    );
  },
});

const removeCmd = defineCommand({
  meta: { name: "remove", description: "Remove an alias" },
  args: {
    name: { type: "positional", description: "Alias name to remove", required: true },
  },
  run({ args }) {
    if (!aliasExists(args.name)) {
      console.error(`${pc.red("✗")} Alias "${args.name}" does not exist.`);
      process.exit(1);
    }
    removeAlias(args.name);
    console.log(`${pc.green("✓")} Alias ${pc.cyan(args.name)} removed`);
  },
});

export interface AliasEntry {
  name: string;
  command: string;
}

export interface AliasListJsonReport {
  count: number;
  aliases: AliasEntry[];
}

export interface AliasSummaryStats {
  total: number;
  uniqueTargets: number;
}

function escapeAliasMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Parses a comma-separated `--exclude` string into normalized lowercase tokens.
 */
export function parseAliasExcludes(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Filters alias entries by case-insensitive exact alias name or command substring exclusions.
 */
export function filterAliasList<T extends AliasEntry>(aliases: T[], excludeRaw?: string): T[] {
  const excluded = parseAliasExcludes(excludeRaw);
  if (excluded.length === 0) return aliases;
  return aliases.filter((entry) => {
    const nameLower = entry.name.toLowerCase();
    const cmdLower = entry.command.toLowerCase();
    return !excluded.some((token) => nameLower === token || cmdLower.includes(token));
  });
}

/**
 * Summarizes alias counts and distinct target command executables.
 */
export function summarizeAliasList(aliases: AliasEntry[]): AliasSummaryStats {
  const targets = new Set(
    aliases.map((a) => a.command.trim().split(/\s+/)[0]?.toLowerCase() ?? "").filter(Boolean),
  );
  return {
    total: aliases.length,
    uniqueTargets: targets.size,
  };
}

/**
 * Formats command aliases as a GitHub-Flavored Markdown report.
 */
export function formatAliasListMarkdown(
  aliases: AliasEntry[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeAliasList(aliases);
  const lines: string[] = [
    "## mcpman Aliases Report",
    "",
    `- **Total Aliases:** \`${summary.total}\``,
    `- **Distinct Targets:** \`${summary.uniqueTargets}\``,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (aliases.length === 0) {
    lines.push("_No command aliases defined._", "");
    return `${lines.join("\n")}\n`;
  }

  lines.push("| Alias | Command |", "|---|---|");
  for (const a of aliases) {
    lines.push(`| \`${escapeAliasMdCell(a.name)}\` | \`${escapeAliasMdCell(a.command)}\` |`);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Writes an alias report payload to disk, creating missing parent directories.
 */
export function writeAliasReportFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

export function buildAliasListJson(
  aliases: Array<{ name: string; command: string }>,
): AliasListJsonReport {
  return { count: aliases.length, aliases };
}

const listCmd = defineCommand({
  meta: { name: "list", description: "List all aliases" },
  args: {
    exclude: {
      type: "string",
      description: "Comma-separated alias names or command substrings to exclude",
    },
    json: { type: "boolean", description: "Output aliases as JSON", default: false },
    markdown: {
      type: "boolean",
      description: "Output aliases as GitHub-Flavored Markdown report",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Output only aggregate alias counts",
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

    const rawAliases = listAliases();
    const aliases = filterAliasList(rawAliases, args.exclude as string | undefined);

    if (asMarkdown) {
      const md = formatAliasListMarkdown(aliases, { summaryOnly });
      if (outputPath) {
        const written = writeAliasReportFile(outputPath, md);
        console.log(pc.dim(`  Alias Markdown report written to ${written}`));
      } else {
        process.stdout.write(md);
      }
      return;
    }

    if (asJson || summaryOnly) {
      const payload = summaryOnly ? summarizeAliasList(aliases) : buildAliasListJson(aliases);
      const jsonText = JSON.stringify(payload, null, 2);
      if (outputPath) {
        const written = writeAliasReportFile(outputPath, jsonText);
        if (!asJson) {
          console.log(pc.dim(`  Alias summary report written to ${written}`));
          return;
        }
      }
      console.log(jsonText);
      return;
    }

    if (outputPath) {
      const written = writeAliasReportFile(outputPath, formatAliasListMarkdown(aliases));
      console.log(pc.dim(`  Alias Markdown report written to ${written}`));
      return;
    }

    if (aliases.length === 0) {
      console.log(pc.dim("\n  No aliases defined. Use `mcpman alias add <name> <command>`.\n"));
      return;
    }
    const nameW = Math.max(4, ...aliases.map((a) => a.name.length));
    console.log(pc.bold("\n  mcpman aliases\n"));
    console.log(pc.dim(`  ${"─".repeat(nameW + 30)}`));
    for (const { name, command } of aliases) {
      const padded = name.padEnd(nameW);
      console.log(`  ${pc.cyan(pc.bold(padded))}  ${pc.dim("→")}  ${command}`);
    }
    console.log(pc.dim(`  ${"─".repeat(nameW + 30)}\n`));
  },
});

// ── Main command ──────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "alias",
    description: "Manage command aliases",
  },
  subCommands: {
    add: addCmd,
    remove: removeCmd,
    list: listCmd,
  },
});
