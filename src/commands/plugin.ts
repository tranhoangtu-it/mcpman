/**
 * plugin.ts
 * CLI command: `mcpman plugin <add|remove|list>`
 * Manages mcpman plugin packages for custom registries.
 */

import fs from "node:fs";
import path from "node:path";
import { defineCommand } from "citty";
import { createSpinner } from "nanospinner";
import pc from "picocolors";
import {
  installPluginPackage,
  listPluginPackages,
  loadPlugin,
  removePluginPackage,
} from "../core/plugin-loader.js";

// ── Sub-command: add ───────────────────────────────────────────────────────

const addCommand = defineCommand({
  meta: { name: "add", description: "Install a plugin package" },
  args: {
    package: {
      type: "positional",
      description: "npm package name of the plugin",
      required: true,
    },
  },
  async run({ args }) {
    const pkg = args.package as string;
    const spinner = createSpinner(`Installing plugin ${pkg}...`).start();

    try {
      installPluginPackage(pkg);
      const loaded = loadPlugin(pkg);
      spinner.stop();

      if (loaded) {
        console.log(
          `${pc.green("✓")} Plugin ${pc.bold(loaded.name)} installed (prefix: ${pc.cyan(loaded.prefix)})`,
        );
      } else {
        console.log(
          `${pc.yellow("⚠")} Package ${pc.bold(pkg)} installed but does not export a valid mcpman plugin.`,
        );
      }
    } catch (err) {
      spinner.stop();
      console.error(
        `${pc.red("✗")} Failed to install plugin: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    }
  },
});

// ── Sub-command: remove ────────────────────────────────────────────────────

const removeCommand = defineCommand({
  meta: { name: "remove", description: "Uninstall a plugin package" },
  args: {
    package: {
      type: "positional",
      description: "npm package name of the plugin",
      required: true,
    },
  },
  run({ args }) {
    const pkg = args.package as string;
    const installed = listPluginPackages();

    if (!installed.includes(pkg)) {
      console.log(pc.dim(`Plugin "${pkg}" is not installed.`));
      return;
    }

    try {
      removePluginPackage(pkg);
      console.log(`${pc.green("✓")} Plugin ${pc.bold(pkg)} removed.`);
    } catch (err) {
      console.error(
        `${pc.red("✗")} Failed to remove plugin: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    }
  },
});

// ── Sub-command: list ──────────────────────────────────────────────────────

export interface PluginListEntry {
  package: string;
  loaded: boolean;
  name: string | null;
  prefix: string | null;
}

export interface PluginListSummaryStats {
  total: number;
  loaded: number;
  failed: number;
  uniquePrefixes: number;
  excluded: number;
}

export interface PluginListJsonPayload {
  count: number;
  summary: PluginListSummaryStats;
  plugins?: PluginListEntry[];
}

export function buildPluginListJson(entries: PluginListEntry[]): {
  count: number;
  plugins: PluginListEntry[];
} {
  return {
    count: entries.length,
    plugins: entries.map((e) => ({ ...e })),
  };
}

export function parsePluginExcludes(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  for (const part of raw.split(",")) {
    const clean = part.trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

export function filterPluginList(
  entries: PluginListEntry[],
  excludes: Set<string>,
): PluginListEntry[] {
  if (excludes.size === 0) return entries.map((e) => ({ ...e }));
  return entries
    .filter((entry) => {
      const pkg = entry.package.trim().toLowerCase();
      const name = entry.name?.trim().toLowerCase() ?? "";
      const prefix = entry.prefix?.trim().toLowerCase() ?? "";
      return (
        !excludes.has(pkg) && (!name || !excludes.has(name)) && (!prefix || !excludes.has(prefix))
      );
    })
    .map((e) => ({ ...e }));
}

export function summarizePluginList(
  entries: PluginListEntry[],
  excludedCount = 0,
): PluginListSummaryStats {
  const loaded = entries.filter((e) => e.loaded).length;
  const failed = entries.length - loaded;
  const uniquePrefixes = new Set(entries.map((e) => e.prefix?.trim().toLowerCase()).filter(Boolean))
    .size;
  return {
    total: entries.length,
    loaded,
    failed,
    uniquePrefixes,
    excluded: excludedCount,
  };
}

export function buildPluginListPayload(
  entries: PluginListEntry[],
  options: { summaryOnly?: boolean; excluded?: number } = {},
): PluginListJsonPayload {
  const summary = summarizePluginList(entries, options.excluded ?? 0);
  if (options.summaryOnly) {
    return {
      count: entries.length,
      summary,
    };
  }
  return {
    count: entries.length,
    summary,
    plugins: entries.map((e) => ({ ...e })),
  };
}

function escapePluginMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatPluginListMarkdown(
  entries: PluginListEntry[],
  summary: PluginListSummaryStats,
  options: { summaryOnly?: boolean } = {},
): string {
  const lines = [
    "## MCPMan Installed Plugins",
    "",
    `- **Total:** \`${summary.total}\` | **Loaded:** \`${summary.loaded}\` | **Failed:** \`${summary.failed}\` | **Prefixes:** \`${summary.uniquePrefixes}\`${summary.excluded > 0 ? ` | **Excluded:** \`${summary.excluded}\`` : ""}`,
  ];

  if (!options.summaryOnly && entries.length > 0) {
    lines.push("");
    lines.push("| Package | Status | Name | Prefix |");
    lines.push("| --- | --- | --- | --- |");
    for (const entry of entries) {
      const status = entry.loaded ? "loaded" : "failed";
      const name = entry.name ?? "-";
      const prefix = entry.prefix ?? "-";
      lines.push(
        `| \`${escapePluginMdCell(entry.package)}\` | \`${status}\` | \`${escapePluginMdCell(name)}\` | \`${escapePluginMdCell(prefix)}\` |`,
      );
    }
  }

  return lines.join("\n");
}

export function writePluginReportFile(filePath: string, content: string): string {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content.endsWith("\n") ? content : `${content}\n`, "utf-8");
  return resolved;
}

export const pluginListCommand = defineCommand({
  meta: { name: "list", description: "List installed plugins" },
  args: {
    exclude: {
      type: "string",
      description: "Comma-separated plugin packages, names, or prefixes to exclude",
    },
    "summary-only": {
      type: "boolean",
      description: "Emit only aggregate summary counts",
      default: false,
    },
    json: { type: "boolean", description: "Output as JSON", default: false },
    markdown: {
      type: "boolean",
      description: "Output as GitHub-Flavored Markdown",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write report to file path",
    },
  },
  run({ args }) {
    if (args.json && args.markdown) {
      console.error(`${pc.red("✗")} Cannot combine --json and --markdown. Choose one format.`);
      process.exit(1);
    }

    const packages = listPluginPackages();
    const allEntries: PluginListEntry[] = packages.map((pkg) => {
      const loaded = loadPlugin(pkg);
      return loaded
        ? { package: pkg, loaded: true, name: loaded.name, prefix: loaded.prefix }
        : { package: pkg, loaded: false, name: null, prefix: null };
    });

    const excludes = parsePluginExcludes(args.exclude);
    const filtered = filterPluginList(allEntries, excludes);
    const excludedCount = allEntries.length - filtered.length;
    const summary = summarizePluginList(filtered, excludedCount);

    if (args.markdown) {
      const md = formatPluginListMarkdown(filtered, summary, {
        summaryOnly: Boolean(args["summary-only"]),
      });
      if (args.output) {
        const written = writePluginReportFile(args.output, md);
        console.log(`${pc.green("✓")} Wrote plugin report to ${written}`);
      } else {
        console.log(md);
      }
      return;
    }

    if (args.json) {
      const payload =
        args["summary-only"] || excludes.size > 0
          ? buildPluginListPayload(filtered, {
              summaryOnly: Boolean(args["summary-only"]),
              excluded: excludedCount,
            })
          : buildPluginListJson(filtered);
      const serialized = JSON.stringify(payload, null, 2);
      if (args.output) {
        const written = writePluginReportFile(args.output, serialized);
        console.log(`${pc.green("✓")} Wrote plugin report to ${written}`);
      } else {
        console.log(serialized);
      }
      return;
    }

    if (args["summary-only"]) {
      const text = `Plugins: ${summary.total} total | ${summary.loaded} loaded | ${summary.failed} failed | ${summary.uniquePrefixes} prefixes`;
      if (args.output) {
        const written = writePluginReportFile(args.output, text);
        console.log(`${pc.green("✓")} Wrote plugin report to ${written}`);
      } else {
        console.log(text);
      }
      return;
    }

    if (filtered.length === 0) {
      console.log(pc.dim("No plugins installed. Use `mcpman plugin add <package>`."));
      return;
    }

    console.log("");
    console.log(pc.bold("Installed plugins:"));
    console.log("");

    for (const entry of filtered) {
      if (entry.loaded) {
        console.log(
          `  ${pc.green("●")} ${pc.bold(entry.name)}  prefix: ${pc.cyan(entry.prefix)}  pkg: ${pc.dim(entry.package)}`,
        );
      } else {
        console.log(
          `  ${pc.yellow("●")} ${pc.dim(entry.package)}  ${pc.yellow("(failed to load)")}`,
        );
      }
    }

    console.log("");
    console.log(pc.dim(`  ${filtered.length} plugin${filtered.length !== 1 ? "s" : ""} installed`));
  },
});

const listCommand = pluginListCommand;

// ── Main command ───────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "plugin",
    description: "Manage mcpman plugins for custom registries",
  },
  subCommands: {
    add: addCommand,
    remove: removeCommand,
    list: listCommand,
  },
});
