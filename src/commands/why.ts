/**
 * why.ts
 * Show why a server is installed — source, clients, profiles, env vars.
 * Like `npm why` or `brew uses`. All data from local files, no network calls.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import {
  type WhyResult,
  formatWhyOutput,
  getAllServerProvenance,
  getServerProvenance,
} from "../core/why-service.js";

export interface WhySummary {
  total: number;
  installed: number;
  orphaned: number;
  registeredClientRefs: number;
}

export function summarizeWhyResults(results: WhyResult[]): WhySummary {
  let installed = 0;
  let orphaned = 0;
  let registeredClientRefs = 0;

  for (const r of results) {
    if (r.orphaned) {
      orphaned += 1;
    } else {
      installed += 1;
    }
    registeredClientRefs += r.clients.filter((c) => c.registered).length;
  }

  return {
    total: results.length,
    installed,
    orphaned,
    registeredClientRefs,
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replace(/\r?\n/g, " ").trim();
}

export interface WhyMarkdownOptions {
  summaryOnly?: boolean;
  clientFilter?: string;
  orphanedOnly?: boolean;
}

export function formatWhyMarkdown(results: WhyResult[], options: WhyMarkdownOptions = {}): string {
  const summary = summarizeWhyResults(results);
  const title = options.orphanedOnly ? "# mcpman Why Report (Orphaned)" : "# mcpman Why Report";
  const lines: string[] = [
    title,
    "",
    `- Total servers: ${summary.total}`,
    `- Installed: ${summary.installed}`,
    `- Orphaned: ${summary.orphaned}`,
    `- Registered client refs: ${summary.registeredClientRefs}`,
  ];

  if (options.clientFilter) {
    lines.push(`- Client filter: ${escapeMarkdownCell(options.clientFilter)}`);
  }

  if (options.summaryOnly) {
    return lines.join("\n");
  }

  lines.push("");

  if (results.length === 0) {
    lines.push(
      options.orphanedOnly
        ? "_No orphaned servers found._"
        : "_No installed or orphaned servers found._",
    );
    return lines.join("\n");
  }

  lines.push("| Server | Status | Version | Source | Clients | Profiles | Env Vars |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");

  for (const r of results) {
    const status = r.orphaned ? "orphaned" : "installed";
    const registeredClients = r.clients.filter((c) => c.registered).map((c) => c.type);
    const clientsCell = registeredClients.length > 0 ? registeredClients.join(", ") : "none";
    const profilesCell = r.profiles.length > 0 ? r.profiles.join(", ") : "none";
    const envCell = r.envVars.length > 0 ? r.envVars.join(", ") : "none";
    lines.push(
      `| ${escapeMarkdownCell(r.name)} | ${status} | ${escapeMarkdownCell(r.version)} | ${escapeMarkdownCell(r.source)} | ${escapeMarkdownCell(clientsCell)} | ${escapeMarkdownCell(profilesCell)} | ${escapeMarkdownCell(envCell)} |`,
    );
  }

  return lines.join("\n");
}

export function writeWhyOutput(outputPath: string, content: string): string {
  const resolved = resolve(outputPath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.replace(/\r\n/g, "\n");
  writeFileSync(resolved, normalized.endsWith("\n") ? normalized : `${normalized}\n`, "utf8");
  return resolved;
}

function formatWhySummaryLine(
  results: WhyResult[],
  options: { orphanedOnly?: boolean } = {},
): string {
  const summary = summarizeWhyResults(results);
  const scope = options.orphanedOnly ? " (orphaned)" : "";
  return `${summary.total} servers${scope}: ${summary.installed} installed, ${summary.orphaned} orphaned, ${summary.registeredClientRefs} registered client refs`;
}

function emitWhyStructuredOutput(
  results: WhyResult[],
  singleResult: WhyResult | undefined,
  opts: {
    asJson: boolean;
    asMarkdown: boolean;
    summaryOnly: boolean;
    outputPath?: string;
    clientFilter?: string;
    orphanedOnly: boolean;
  },
): void {
  let payload: string;
  if (opts.asJson) {
    if (opts.summaryOnly) {
      payload = JSON.stringify(summarizeWhyResults(results), null, 2);
    } else if (singleResult) {
      payload = JSON.stringify(singleResult, null, 2);
    } else {
      payload = JSON.stringify(
        {
          total: results.length,
          orphaned: results.filter((r) => r.orphaned).length,
          servers: results,
        },
        null,
        2,
      );
    }
  } else if (opts.asMarkdown || (opts.outputPath && !opts.summaryOnly)) {
    payload = formatWhyMarkdown(results, {
      summaryOnly: opts.summaryOnly,
      clientFilter: opts.clientFilter,
      orphanedOnly: opts.orphanedOnly,
    });
  } else {
    payload = formatWhySummaryLine(results, { orphanedOnly: opts.orphanedOnly });
  }

  if (opts.outputPath) {
    writeWhyOutput(opts.outputPath, payload);
    console.log(pc.green(`✓ Why report written to ${opts.outputPath}`));
  } else {
    console.log(payload);
  }
}

export function filterWhyResultsByClient(results: WhyResult[], clientFilter?: string): WhyResult[] {
  const needle = clientFilter?.trim().toLowerCase();
  if (!needle) return results;
  return results.filter((r) =>
    r.clients.some((c) => c.registered && c.type.toLowerCase().includes(needle)),
  );
}

export function hasOrphanedServers(results: WhyResult[]): boolean {
  return results.some((r) => r.orphaned);
}

function printOrphanedSummary(result: WhyResult): void {
  console.log(pc.yellow(`\n  Server '${result.name}' is orphaned:`));
  console.log(pc.dim("  Found in client config(s) but not in lockfile."));
  console.log(pc.dim(`  Run ${pc.cyan("mcpman sync --remove")} to clean up.\n`));
  const registeredClients = result.clients.filter((c) => c.registered).map((c) => c.type);
  if (registeredClients.length > 0) {
    console.log(`  Registered in: ${registeredClients.join(", ")}`);
  }
}

export default defineCommand({
  meta: {
    name: "why",
    description: "Show why a server is installed (provenance, clients, profiles)",
  },
  args: {
    server: {
      type: "positional",
      description: "Server name to inspect",
      required: false,
    },
    all: {
      type: "boolean",
      description: "Inspect provenance for all installed and orphaned servers",
      default: false,
    },
    orphaned: {
      type: "boolean",
      description: "List only orphaned servers found in client configs but missing from lockfile",
      default: false,
    },
    client: {
      type: "string",
      description: "Filter provenance results to servers registered in this client",
    },
    "exit-code": {
      type: "boolean",
      description: "Exit 1 when orphaned or missing servers are detected",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output as JSON for scripting",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown provenance report",
      default: false,
    },
    output: {
      type: "string",
      description: "Write --json, --markdown, or summary report to file",
      alias: "o",
    },
    "summary-only": {
      type: "boolean",
      description: "Output only summary counts",
      default: false,
    },
  },
  async run({ args }) {
    const serverName = (args.server as string | undefined)?.trim();
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath = (args.output as string | undefined)?.trim();
    const orphanedOnly = Boolean(args.orphaned);
    const clientFilter = (args.client as string | undefined)?.trim();
    const exitCodeFlag = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const showAll = Boolean(args.all) || orphanedOnly;

    if (asJson && asMarkdown) {
      console.error(pc.red("Options --json and --markdown cannot be used together."));
      process.exit(1);
    }

    const structuredOutput = asJson || asMarkdown || summaryOnly || Boolean(outputPath);

    if (showAll) {
      const rawResults = await getAllServerProvenance(undefined, undefined, orphanedOnly);
      const results = filterWhyResultsByClient(rawResults, clientFilter);
      const orphanedDetected = hasOrphanedServers(results);
      if (structuredOutput) {
        emitWhyStructuredOutput(results, undefined, {
          asJson,
          asMarkdown,
          summaryOnly,
          outputPath,
          clientFilter,
          orphanedOnly,
        });
        if (exitCodeFlag && orphanedDetected) {
          process.exit(1);
        }
        return;
      }

      if (results.length === 0) {
        console.log(
          pc.dim(
            orphanedOnly
              ? "  No orphaned servers found."
              : "  No installed or orphaned servers found.",
          ),
        );
        return;
      }

      for (const result of results) {
        if (result.orphaned) {
          printOrphanedSummary(result);
        } else {
          console.log();
          console.log(formatWhyOutput(result));
          console.log();
        }
      }
      if (exitCodeFlag && orphanedDetected) {
        process.exit(1);
      }
      return;
    }

    if (!serverName) {
      const msg = "Specify a <server> name or pass --all / --orphaned.";
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(`  ${msg}`));
      }
      process.exit(1);
    }

    const result = await getServerProvenance(serverName);

    if (!result) {
      const msg = `Server '${serverName}' not found in lockfile or any client config.`;
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(`  ${msg}`));
        console.error(pc.dim(`  Run ${pc.cyan("mcpman list")} to see installed servers.`));
      }
      process.exit(1);
    }

    if (structuredOutput) {
      emitWhyStructuredOutput([result], result, {
        asJson,
        asMarkdown,
        summaryOnly,
        outputPath,
        clientFilter,
        orphanedOnly: false,
      });
      if (exitCodeFlag && result.orphaned) {
        process.exit(1);
      }
      return;
    }

    if (result.orphaned) {
      printOrphanedSummary(result);
      if (exitCodeFlag) {
        process.exit(1);
      }
      return;
    }

    console.log();
    console.log(formatWhyOutput(result));
    console.log();
  },
});
