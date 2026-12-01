import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import { createSpinner } from "nanospinner";
import pc from "picocolors";
import { getPackageInfo } from "../core/package-info.js";
import type { PackageInfo } from "../core/package-info.js";

export interface InfoSummary {
  name: string;
  version: string;
  source: string;
  runtime: string;
  isInstalled: boolean;
  installedClientCount: number;
  envVarCount: number;
  trustScore: number | null;
  riskLevel: string;
  deprecated: boolean;
}

function escapeMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

export function summarizePackageInfo(info: PackageInfo): InfoSummary {
  return {
    name: info.name,
    version: info.version,
    source: info.source,
    runtime: info.runtime,
    isInstalled: info.isInstalled,
    installedClientCount: info.installedClients.length,
    envVarCount: info.envVars.length,
    trustScore: info.trustScore,
    riskLevel: info.riskLevel,
    deprecated: info.deprecated,
  };
}

export function formatInfoMarkdown(
  info: PackageInfo,
  options: { summaryOnly?: boolean } = {},
): string {
  const s = summarizePackageInfo(info);
  const lines: string[] = [
    `## mcpman Package Info: \`${escapeMdCell(s.name)}\``,
    "",
    "| Field | Value |",
    "| --- | --- |",
    `| Version | \`${escapeMdCell(s.version)}\` |`,
    `| Source | \`${escapeMdCell(s.source)}\` |`,
    `| Runtime | \`${escapeMdCell(s.runtime)}\` |`,
    `| Installed | \`${s.isInstalled ? "yes" : "no"}\` (${s.installedClientCount} client(s)) |`,
    `| Trust Score | \`${s.trustScore !== null ? `${s.trustScore}/100` : "n/a"}\` (${escapeMdCell(s.riskLevel)}) |`,
    `| Env Vars Required | \`${s.envVarCount}\` |`,
    `| Deprecated | \`${s.deprecated ? "yes" : "no"}\` |`,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (info.description) {
    lines.push(`> ${escapeMdCell(info.description)}`, "");
  }

  lines.push("### Environment Variables", "");
  if (info.envVars.length === 0) {
    lines.push("_None required._", "");
  } else {
    lines.push("| Variable |", "| --- |");
    for (const env of info.envVars) {
      lines.push(`| \`${escapeMdCell(env)}\` |`);
    }
    lines.push("");
  }

  lines.push("### Installed Clients", "");
  if (info.installedClients.length === 0) {
    lines.push("_Not installed in any client._", "");
  } else {
    lines.push("| Client |", "| --- |");
    for (const client of info.installedClients) {
      lines.push(`| \`${escapeMdCell(client)}\` |`);
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

export function writeInfoOutput(outputPath: string, content: string): string {
  const full = resolve(outputPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf-8");
  return full;
}

// Color-code trust score + risk level
function colorRisk(score: number | null, riskLevel: string): string {
  const label = score !== null ? `${score}/100 (${riskLevel})` : riskLevel;
  if (riskLevel === "LOW") return pc.green(label);
  if (riskLevel === "MEDIUM") return pc.yellow(label);
  if (riskLevel === "HIGH") return pc.red(label);
  if (riskLevel === "CRITICAL") return pc.bold(pc.red(label));
  return pc.dim(label); // UNKNOWN
}

// Format days as human-readable relative time
function formatDaysAgo(isoDate: string): string {
  if (!isoDate) return "unknown";
  const days = Math.floor((Date.now() - new Date(isoDate).getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

// Print formatted info panel for a package
function printInfo(info: PackageInfo): void {
  const installedBadge = info.isInstalled ? pc.green(" [installed]") : pc.dim(" [not installed]");
  console.log();
  console.log(pc.bold(`  ${info.name}@${info.version}`) + installedBadge);
  console.log(pc.dim(`  ${"─".repeat(60)}`));

  // Basic fields
  console.log(`  ${pc.dim("Source:")}   ${info.source}`);
  console.log(`  ${pc.dim("Runtime:")}  ${info.runtime}`);

  if (info.description) {
    console.log(`  ${pc.dim("Description:")} ${info.description}`);
  }

  if (info.deprecated) {
    console.log(`  ${pc.red("[DEPRECATED]")} This package is deprecated`);
  }

  console.log();

  // Trust score section
  console.log(`  ${pc.bold("Trust & Security")}`);
  console.log(`  ${pc.dim("Trust score:")}   ${colorRisk(info.trustScore, info.riskLevel)}`);

  if (info.source === "npm") {
    console.log(
      `  ${pc.dim("Downloads:")}    ${info.weeklyDownloads.toLocaleString()}/week  ` +
        `${pc.dim("|")}  ${pc.dim("Age:")} ${info.packageAge}d  ` +
        `${pc.dim("|")}  ${pc.dim("Maintainers:")} ${info.maintainerCount}`,
    );
    if (info.lastPublish) {
      console.log(`  ${pc.dim("Last publish:")} ${formatDaysAgo(info.lastPublish)}`);
    }
  } else {
    console.log(pc.dim("  (Trust data available for npm packages only)"));
  }

  console.log();

  // Env vars
  console.log(`  ${pc.bold("Environment Variables")}`);
  if (info.envVars.length > 0) {
    for (const env of info.envVars) {
      console.log(`    ${pc.cyan("•")} ${env}`);
    }
  } else {
    console.log(pc.dim("    none required"));
  }

  console.log();

  // Installed clients
  console.log(`  ${pc.bold("Installed Clients")}`);
  if (info.installedClients.length > 0) {
    for (const client of info.installedClients) {
      console.log(`    ${pc.green("✓")} ${client}`);
    }
  } else {
    console.log(pc.dim("    Not installed in any client"));
  }

  console.log();
  console.log(pc.dim(`  ${"─".repeat(60)}`));
  console.log();
}

export function failInfo(message: string, asJson: boolean): never {
  if (asJson) {
    console.log(JSON.stringify({ error: message }, null, 2));
  } else {
    console.error(pc.red(`  ${message}`));
  }
  process.exit(1);
}

export default defineCommand({
  meta: {
    name: "info",
    description: "Show detailed metadata for an MCP server (installed or from registry)",
  },
  args: {
    server: {
      type: "positional",
      description: "Server name (e.g. @modelcontextprotocol/server-filesystem)",
      required: true,
    },
    markdown: {
      type: "boolean",
      description: "Output package metadata as GitHub-Flavored Markdown",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write info report to a file path",
    },
    "summary-only": {
      type: "boolean",
      description: "Emit only summary metadata in JSON or Markdown output",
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
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(args["summary-only"]);
    const rawOutput = args.output;
    const outputPath =
      typeof rawOutput === "string" && rawOutput.trim().length > 0 ? rawOutput.trim() : undefined;

    if (asJson && asMarkdown) {
      console.error(pc.red("  Error: --json and --markdown cannot be used together."));
      process.exit(1);
    }

    const spinner =
      asJson || asMarkdown || Boolean(outputPath) || summaryOnly
        ? null
        : createSpinner(`Fetching info for ${args.server}...`).start();

    let info: Awaited<ReturnType<typeof getPackageInfo>> | undefined;
    try {
      info = await getPackageInfo(args.server);
    } catch (err) {
      spinner?.error({ text: "Failed to fetch package info" });
      failInfo(String(err), asJson);
    }

    if (!info) {
      spinner?.error({ text: `Package not found: ${args.server}` });
      if (!asJson && !asMarkdown && !outputPath && !summaryOnly) {
        console.log(
          pc.dim(`\n  "${args.server}" was not found in the npm registry or your lockfile.\n`),
        );
      }
      failInfo(`Package not found: ${args.server}`, asJson);
    }

    spinner?.success({ text: `Found ${args.server}` });

    if (asJson || asMarkdown || Boolean(outputPath) || summaryOnly) {
      const useJson = asJson || Boolean(outputPath && !asMarkdown && !outputPath.endsWith(".md"));
      const payload = summaryOnly ? { summary: summarizePackageInfo(info) } : info;
      const rendered = useJson
        ? `${JSON.stringify(payload, null, 2)}\n`
        : formatInfoMarkdown(info, { summaryOnly });

      if (outputPath) {
        const written = writeInfoOutput(outputPath, rendered);
        if (!asJson && !asMarkdown) {
          console.log(pc.green(`  Info report written to ${written}`));
        }
      } else {
        console.log(rendered.trimEnd());
      }
      return;
    }

    printInfo(info);
  },
});
