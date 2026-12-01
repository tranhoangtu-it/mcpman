import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import { createSpinner } from "nanospinner";
import pc from "picocolors";
import { searchNpm, searchPlugins, searchSmithery } from "../core/registry-search.js";
import type { NpmSearchResult, SmitherySearchResult } from "../core/registry-search.js";
import { pad, truncate } from "./shared-helpers.js";

// Highlight query substring in name using yellow color
function highlightMatch(name: string, query: string): string {
  const idx = name.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return name;
  return (
    name.slice(0, idx) +
    pc.yellow(name.slice(idx, idx + query.length)) +
    name.slice(idx + query.length)
  );
}

// Format weekly download count as readable string
function formatDownloads(n: number | undefined): string {
  if (!n) return pc.dim("—");
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function escapeMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

function isSmitheryResult(
  item: NpmSearchResult | SmitherySearchResult,
): item is SmitherySearchResult {
  return "verified" in item || "useCount" in item;
}

// Print npm results as aligned table
function printNpmResults(results: NpmSearchResult[], query: string): void {
  const nameWidth = Math.max(4, ...results.map((r) => r.name.length), 20);
  const verWidth = Math.max(7, ...results.map((r) => r.version.length));
  const dlWidth = 9;
  const descMax = 50;

  const header = `  ${pad("NAME", nameWidth)}  ${pad("VERSION", verWidth)}  ${pad("DOWNLOADS", dlWidth)}  DESCRIPTION`;
  console.log(pc.dim(header));
  console.log(
    pc.dim(
      `  ${"-".repeat(nameWidth)}  ${"-".repeat(verWidth)}  ${"-".repeat(dlWidth)}  ${"-".repeat(descMax)}`,
    ),
  );

  for (const r of results) {
    const name = highlightMatch(pad(r.name, nameWidth), query);
    const ver = pad(r.version, verWidth);
    const dl = pad(formatDownloads(r.downloads), dlWidth);
    const desc = truncate(r.description || pc.dim("(no description)"), descMax);
    console.log(`  ${name}  ${pc.dim(ver)}  ${dl}  ${desc}`);
  }
}

// Print Smithery results as aligned table
function printSmitheryResults(results: SmitherySearchResult[], query: string): void {
  const nameWidth = Math.max(4, ...results.map((r) => r.name.length), 20);
  const usesWidth = 8;
  const descMax = 50;

  const header = `  ${pad("NAME", nameWidth)}  ${pad("USES", usesWidth)}  DESCRIPTION`;
  console.log(pc.dim(header));
  console.log(
    pc.dim(`  ${"-".repeat(nameWidth)}  ${"-".repeat(usesWidth)}  ${"-".repeat(descMax)}`),
  );

  for (const r of results) {
    const name = highlightMatch(pad(r.name, nameWidth), query);
    const uses = pad(formatDownloads(r.useCount), usesWidth);
    const badge = r.verified ? pc.green(" ✓") : "";
    const desc = truncate(r.description || pc.dim("(no description)"), descMax);
    console.log(`  ${name}${badge}  ${uses}  ${desc}`);
  }
}

export interface SearchJsonPayload {
  query: string;
  registry: string;
  results: Array<NpmSearchResult | SmitherySearchResult>;
  plugins?: unknown[];
}

export interface SearchSummary {
  query: string;
  registry: string;
  totalResults: number;
  verifiedCount: number;
  pluginCount: number;
  topResultName: string | null;
}

export function summarizeSearchPayload(payload: SearchJsonPayload): SearchSummary {
  const verifiedCount = payload.results.filter(
    (item) => isSmitheryResult(item) && Boolean(item.verified),
  ).length;
  return {
    query: payload.query,
    registry: payload.registry,
    totalResults: payload.results.length,
    verifiedCount,
    pluginCount: Array.isArray(payload.plugins) ? payload.plugins.length : 0,
    topResultName: payload.results[0]?.name ?? null,
  };
}

export function formatSearchJson(payload: SearchJsonPayload | SearchSummary): string {
  return JSON.stringify(payload, null, 2);
}

export function formatSearchMarkdown(
  payload: SearchJsonPayload,
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeSearchPayload(payload);
  const lines: string[] = [
    "## mcpman Search Report",
    "",
    `- **Query:** \`${escapeMdCell(summary.query)}\``,
    `- **Registry:** \`${escapeMdCell(summary.registry)}\``,
    `- **Results:** \`${summary.totalResults}\``,
    `- **Verified:** \`${summary.verifiedCount}\``,
  ];
  if (payload.plugins !== undefined) {
    lines.push(`- **Plugin Matches:** \`${summary.pluginCount}\``);
  }
  lines.push("");

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (payload.results.length === 0) {
    lines.push("_No MCP servers found matching the query._", "");
    return `${lines.join("\n")}\n`;
  }

  if (payload.registry === "smithery") {
    lines.push("| Name | Verified | Uses | Description |", "| --- | --- | --- | --- |");
    for (const item of payload.results) {
      const s = item as SmitherySearchResult;
      const verified = s.verified ? "yes" : "no";
      const uses = s.useCount ? String(s.useCount) : "0";
      const desc = escapeMdCell(s.description || "(no description)");
      lines.push(`| \`${escapeMdCell(s.name)}\` | \`${verified}\` | \`${uses}\` | ${desc} |`);
    }
  } else {
    lines.push("| Name | Version | Weekly Downloads | Description |", "| --- | --- | --- | --- |");
    for (const item of payload.results) {
      const n = item as NpmSearchResult;
      const version = escapeMdCell(n.version || "—");
      const downloads = n.downloads ? String(n.downloads) : "0";
      const desc = escapeMdCell(n.description || "(no description)");
      lines.push(`| \`${escapeMdCell(n.name)}\` | \`${version}\` | \`${downloads}\` | ${desc} |`);
    }
  }

  lines.push("");
  return `${lines.join("\n")}\n`;
}

export function writeSearchOutputFile(outputPath: string, content: string): string {
  const resolved = resolve(outputPath);
  mkdirSync(dirname(resolved), { recursive: true });
  writeFileSync(resolved, content.endsWith("\n") ? content : `${content}\n`, "utf-8");
  return resolved;
}

export default defineCommand({
  meta: {
    name: "search",
    description: "Search for MCP servers on npm or Smithery registry",
  },
  args: {
    query: {
      type: "positional",
      description: "Search query",
      required: true,
    },
    registry: {
      type: "string",
      description: "Registry to search: npm or smithery (default: npm)",
      default: "npm",
    },
    limit: {
      type: "string",
      description: "Maximum number of results (default: 20, max: 100)",
      default: "20",
    },
    all: {
      type: "boolean",
      description: "Include plugin registries in search results",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output results as Markdown",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write search report to a file path",
    },
    "summary-only": {
      type: "boolean",
      description: "Emit only aggregate summary counts in JSON or Markdown output",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const query = args.query as string;
    const registry = (args.registry as string).toLowerCase();
    const limit = Math.min(Math.max(1, Number.parseInt(args.limit as string, 10) || 20), 100);
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(args["summary-only"]);
    const rawOutput = args.output;
    const outputPath =
      typeof rawOutput === "string" && rawOutput.trim().length > 0 ? rawOutput.trim() : undefined;

    if (asJson && asMarkdown) {
      console.error(pc.red("  Error: --json and --markdown cannot be used together."));
      process.exit(1);
    }

    if (registry !== "npm" && registry !== "smithery") {
      const msg = `Unknown registry "${registry}". Use "npm" or "smithery".`;
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(`  ${msg}`));
      }
      process.exit(1);
    }

    const spinner =
      asJson || asMarkdown || Boolean(outputPath)
        ? null
        : createSpinner(`Searching ${registry} for "${query}"...`).start();

    const results =
      registry === "npm" ? await searchNpm(query, limit) : await searchSmithery(query, limit);
    spinner?.stop();

    if (asJson || asMarkdown || Boolean(outputPath)) {
      const plugins = args.all ? await searchPlugins(query, limit) : undefined;
      const payload: SearchJsonPayload = {
        query,
        registry,
        results,
        ...(plugins !== undefined ? { plugins } : {}),
      };
      const rendered = asJson
        ? formatSearchJson(summaryOnly ? summarizeSearchPayload(payload) : payload)
        : formatSearchMarkdown(payload, { summaryOnly });

      if (outputPath) {
        const writtenPath = writeSearchOutputFile(outputPath, rendered);
        if (!asJson && !asMarkdown) {
          console.log(pc.green(`  Search report written to ${writtenPath}`));
        }
      } else {
        console.log(rendered);
      }
      return;
    }

    if (results.length === 0) {
      const label = registry === "smithery" ? "Smithery" : "npm";
      console.log(pc.dim(`\n  No results found for "${query}" on ${label}.\n`));
      return;
    }

    const label = registry === "smithery" ? "Smithery" : "npm";
    console.log(
      pc.bold(
        `\n  mcpman search — ${label} (${results.length} result${results.length !== 1 ? "s" : ""})\n`,
      ),
    );
    if (registry === "smithery") {
      printSmitheryResults(results as SmitherySearchResult[], query);
    } else {
      printNpmResults(results as NpmSearchResult[], query);
    }
    console.log(pc.dim("\n  Install with: mcpman install <name>\n"));

    if (args.all) {
      await printPluginResults(query, limit);
    }
  },
});

// Print plugin search results
async function printPluginResults(query: string, limit: number): Promise<void> {
  const pluginResults = await searchPlugins(query, limit);
  if (pluginResults.length === 0) return;

  console.log(
    pc.bold(
      `\n  Plugins (${pluginResults.length} result${pluginResults.length !== 1 ? "s" : ""})\n`,
    ),
  );
  const nameWidth = Math.max(4, ...pluginResults.map((r) => r.name.length), 20);
  const srcWidth = Math.max(6, ...pluginResults.map((r) => r.source.length));
  const descMax = 50;

  const header = `  ${pad("NAME", nameWidth)}  ${pad("SOURCE", srcWidth)}  DESCRIPTION`;
  console.log(pc.dim(header));
  console.log(
    pc.dim(`  ${"-".repeat(nameWidth)}  ${"-".repeat(srcWidth)}  ${"-".repeat(descMax)}`),
  );

  for (const r of pluginResults) {
    const name = highlightMatch(pad(r.name, nameWidth), query);
    const src = pad(r.source, srcWidth);
    const desc = truncate(r.description || pc.dim("(no description)"), descMax);
    console.log(`  ${name}  ${pc.dim(src)}  ${desc}`);
  }
}
