import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import type { CheckResult } from "../core/diagnostics.js";
import { checkServerHealth } from "../core/health-checker.js";
import type { HealthResult } from "../core/health-checker.js";
import { checkPluginHealth } from "../core/plugin-health-checker.js";
import type { PluginHealthSummary } from "../core/plugin-health-checker.js";
import type { InstalledServer } from "../core/server-inventory.js";
import { getInstalledServers } from "../core/server-inventory.js";

export function parseDoctorExcludeList(raw: string | undefined): string[] {
  if (typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function filterDoctorServers(
  servers: InstalledServer[],
  serverName?: string,
  excludeServers: string[] = [],
): InstalledServer[] {
  const target = serverName?.trim();
  const excludeSet = excludeServers.length > 0 ? new Set(excludeServers) : undefined;
  return servers.filter((s) => {
    if (target && s.name !== target) return false;
    if (excludeSet?.has(s.name)) return false;
    return true;
  });
}

export function filterDoctorHealthResults(
  results: HealthResult[],
  unhealthyOnly = false,
): HealthResult[] {
  if (!unhealthyOnly) return results;
  return results.filter((r) => r.status !== "healthy");
}

export function resolveDoctorPluginSummary(
  skipPlugins: boolean,
  unhealthyOnly = false,
  loader: () => PluginHealthSummary = checkPluginHealth,
): { full: PluginHealthSummary; visibleResults: PluginHealthSummary["results"] } {
  const full: PluginHealthSummary = skipPlugins
    ? { total: 0, healthy: 0, unhealthy: 0, results: [] }
    : loader();
  const visibleResults = unhealthyOnly
    ? full.results.filter((r) => !(r.loadable && r.prefixUnique && r.resolvable))
    : full.results;
  return { full, visibleResults };
}

const CHECK_ICON = {
  pass: pc.green("✓"),
  fail: pc.red("✗"),
  skip: pc.dim("-"),
  warn: pc.yellow("⚠"),
};

export interface DoctorJsonReport {
  summary: {
    total: number;
    healthy: number;
    unhealthy: number;
    pluginsTotal: number;
    pluginsHealthy: number;
    pluginsUnhealthy: number;
  };
  servers: HealthResult[];
  plugins: PluginHealthSummary["results"];
}

export function buildDoctorJsonReport(
  results: HealthResult[],
  pluginSummary: PluginHealthSummary,
): DoctorJsonReport {
  const healthy = results.filter((r) => r.status === "healthy").length;
  const unhealthy = results.length - healthy;
  return {
    summary: {
      total: results.length,
      healthy,
      unhealthy,
      pluginsTotal: pluginSummary.total,
      pluginsHealthy: pluginSummary.healthy,
      pluginsUnhealthy: pluginSummary.unhealthy,
    },
    servers: results,
    plugins: pluginSummary.results,
  };
}

function escapeDoctorMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Extracts only the summary counters from a doctor diagnostics report.
 */
export function buildDoctorSummaryOnlyPayload(
  report: DoctorJsonReport,
): Pick<DoctorJsonReport, "summary"> {
  return { summary: { ...report.summary } };
}

/**
 * Formats mcpman doctor server and plugin diagnostics as GitHub-Flavored Markdown.
 */
export function formatDoctorMarkdown(
  report: DoctorJsonReport,
  options: { summaryOnly?: boolean; showFix?: boolean } = {},
): string {
  const { summary, servers, plugins } = report;
  const lines: string[] = [
    "## mcpman Doctor Report",
    "",
    `- **Servers Checked:** \`${summary.total}\` (\`${summary.healthy}\` healthy, \`${summary.unhealthy}\` unhealthy)`,
    `- **Plugins Checked:** \`${summary.pluginsTotal}\` (\`${summary.pluginsHealthy}\` ok, \`${summary.pluginsUnhealthy}\` broken)`,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (servers.length === 0) {
    lines.push("No MCP servers installed or matching the current filter.", "");
  } else {
    lines.push("| Server | Status | Checks | Details |");
    lines.push("|---|---|---|---|");
    for (const r of servers) {
      const passedCount = r.checks.filter((c) => !c.skipped && c.passed).length;
      const activeCount = r.checks.filter((c) => !c.skipped).length;
      const details =
        r.checks.length > 0
          ? r.checks
              .map((c) => {
                const base = `${escapeDoctorMdCell(c.name)}: ${escapeDoctorMdCell(c.message)}`;
                if (options.showFix && !c.passed && !c.skipped && c.fix) {
                  return `${base} (fix: ${escapeDoctorMdCell(c.fix)})`;
                }
                return base;
              })
              .join("; ")
          : "—";
      lines.push(
        `| \`${escapeDoctorMdCell(r.serverName)}\` | \`${r.status}\` | \`${passedCount}/${activeCount}\` | ${details} |`,
      );
    }
    lines.push("");
  }

  if (plugins.length > 0) {
    lines.push("### Plugin Health", "");
    lines.push("| Plugin | Package | Prefix | Status | Notes |");
    lines.push("|---|---|---|---|---|");
    for (const p of plugins) {
      const ok = p.loadable && p.prefixUnique && p.resolvable;
      const notes = p.error ? escapeDoctorMdCell(p.error) : "ok";
      lines.push(
        `| ${escapeDoctorMdCell(p.pluginName ?? "—")} | \`${escapeDoctorMdCell(p.packageName)}\` | \`${escapeDoctorMdCell(p.prefix ?? "—")}\` | \`${ok ? "ok" : "broken"}\` | ${notes} |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Writes formatted doctor report output to disk, creating missing parent directories if needed.
 */
export function writeDoctorOutputFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

function emitStructuredDoctorOutput(opts: {
  asJson: boolean;
  asMarkdown: boolean;
  summaryOnly: boolean;
  showFix: boolean;
  outputPath?: string;
  fullReport: DoctorJsonReport;
  outReport: DoctorJsonReport;
}): boolean {
  const { asJson, asMarkdown, summaryOnly, showFix, outputPath, fullReport, outReport } = opts;
  if (asMarkdown) {
    const md = formatDoctorMarkdown(outReport, { summaryOnly, showFix });
    if (outputPath) {
      const written = writeDoctorOutputFile(outputPath, md);
      console.log(pc.dim(`  Doctor report written to ${written}`));
    } else {
      console.log(md);
    }
    return true;
  }
  if (asJson) {
    const payload = summaryOnly ? buildDoctorSummaryOnlyPayload(fullReport) : outReport;
    const jsonText = JSON.stringify(payload, null, 2);
    if (outputPath) {
      writeDoctorOutputFile(outputPath, jsonText);
    }
    console.log(jsonText);
    return true;
  }
  if (summaryOnly) {
    const summaryText = `Doctor summary: ${fullReport.summary.healthy}/${fullReport.summary.total} server(s) healthy (${fullReport.summary.unhealthy} unhealthy), ${fullReport.summary.pluginsHealthy}/${fullReport.summary.pluginsTotal} plugin(s) ok`;
    if (outputPath) {
      const written = writeDoctorOutputFile(outputPath, summaryText);
      console.log(pc.dim(`  Doctor summary written to ${written}`));
    } else {
      console.log(summaryText);
    }
    return true;
  }
  return false;
}

export default defineCommand({
  meta: {
    name: "doctor",
    description: "Check MCP server health and configuration",
  },
  args: {
    server: {
      type: "string",
      description: "Check a single installed server by name",
    },
    exclude: {
      type: "string",
      description: "Comma-separated server name(s) to exclude from health checks",
    },
    unhealthy: {
      type: "boolean",
      description: "Only display unhealthy server and plugin checks",
      default: false,
    },
    "no-plugins": {
      type: "boolean",
      description: "Skip plugin health checks",
      default: false,
    },
    fix: {
      type: "boolean",
      description: "Show fix suggestions for detected issues",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output health check results as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output health check results as GitHub-Flavored Markdown",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write --json, --markdown, or summary report payload to a file",
    },
    "summary-only": {
      type: "boolean",
      description: "Output only aggregate server and plugin health counts",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath =
      typeof args.output === "string" ? args.output.trim() || undefined : undefined;

    if (asJson && asMarkdown) {
      console.error(pc.red("\n  Cannot combine --json and --markdown.\n"));
      process.exit(1);
    }

    const allServers = await getInstalledServers();
    const targetServer = args.server?.trim() || undefined;
    const excludeServers = parseDoctorExcludeList(args.exclude as string | undefined);
    const unhealthyOnly = Boolean(args.unhealthy);
    const skipPlugins = Boolean(args["no-plugins"] ?? (args as Record<string, unknown>).noPlugins);
    const servers = filterDoctorServers(allServers, targetServer, excludeServers);

    if (servers.length === 0) {
      if (targetServer) {
        const message = `Server "${targetServer}" not found across installed clients.`;
        if (asJson) {
          console.log(JSON.stringify({ error: message }, null, 2));
        } else {
          console.error(pc.red(`\n  ${message}\n`));
        }
        process.exit(1);
      }
      const { full, visibleResults } = resolveDoctorPluginSummary(skipPlugins, unhealthyOnly);
      const emptyFullReport = buildDoctorJsonReport([], full);
      const emptyOutReport: DoctorJsonReport = {
        summary: emptyFullReport.summary,
        servers: [],
        plugins: visibleResults,
      };
      if (
        emitStructuredDoctorOutput({
          asJson,
          asMarkdown,
          summaryOnly,
          showFix: Boolean(args.fix),
          outputPath,
          fullReport: emptyFullReport,
          outReport: emptyOutReport,
        })
      ) {
        if (full.unhealthy > 0) process.exit(1);
        return;
      }
      console.log(pc.bold("\n  mcpman doctor\n"));
      console.log(
        pc.dim("  No MCP servers installed. Run mcpman install <server> to get started."),
      );
      return;
    }

    // Run health checks with concurrency limit of 5
    const tasks = servers.map((s) => () => checkServerHealth(s.name, s.config));
    const results = await runParallel(tasks, 5);
    const { full: pluginSummary, visibleResults: visiblePlugins } = resolveDoctorPluginSummary(
      Boolean(targetServer) || skipPlugins,
      unhealthyOnly,
    );
    const fullReport = buildDoctorJsonReport(results, pluginSummary);
    const visibleServers = filterDoctorHealthResults(results, unhealthyOnly);
    const outReport: DoctorJsonReport = {
      summary: fullReport.summary,
      servers: visibleServers,
      plugins: visiblePlugins,
    };

    if (
      emitStructuredDoctorOutput({
        asJson,
        asMarkdown,
        summaryOnly,
        showFix: Boolean(args.fix),
        outputPath,
        fullReport,
        outReport,
      })
    ) {
      if (fullReport.summary.unhealthy > 0 || pluginSummary.unhealthy > 0) {
        process.exit(1);
      }
      return;
    }

    if (outputPath) {
      const md = formatDoctorMarkdown(outReport, { showFix: Boolean(args.fix) });
      const written = writeDoctorOutputFile(outputPath, md);
      console.log(pc.dim(`  Doctor report written to ${written}`));
    }

    console.log(pc.bold("\n  mcpman doctor\n"));
    const passed = fullReport.summary.healthy;
    const failed = fullReport.summary.unhealthy;

    if (visibleServers.length > 0) {
      for (const result of visibleServers) {
        printServerResult(result, args.fix);
      }
    } else if (unhealthyOnly) {
      console.log(pc.green("  No unhealthy servers found.\n"));
    }

    // Plugin health checks
    if (visiblePlugins.length > 0) {
      printPluginSection({ ...pluginSummary, results: visiblePlugins });
    }

    // Summary
    console.log(pc.dim(`  ${"─".repeat(50)}`));
    const parts: string[] = [];
    if (passed > 0) parts.push(pc.green(`${passed} healthy`));
    if (failed > 0) parts.push(pc.red(`${failed} unhealthy`));
    console.log(`  Summary: ${parts.join(", ")}`);

    if (pluginSummary.total > 0) {
      const pParts: string[] = [];
      if (pluginSummary.healthy > 0) pParts.push(pc.green(`${pluginSummary.healthy} ok`));
      if (pluginSummary.unhealthy > 0) pParts.push(pc.red(`${pluginSummary.unhealthy} broken`));
      console.log(`  Plugins: ${pParts.join(", ")}`);
    }

    if (failed > 0 || pluginSummary.unhealthy > 0) {
      if (!args.fix) {
        console.log(pc.dim(`  Run ${pc.cyan("mcpman doctor --fix")} for fix suggestions.\n`));
      }
      process.exit(1);
    }

    console.log();
  },
});

function printPluginSection(summary: PluginHealthSummary): void {
  console.log(pc.bold(`  Plugins (${summary.total})`));
  for (const r of summary.results) {
    const icon = r.loadable && r.prefixUnique && r.resolvable ? pc.green("✓") : pc.red("✗");
    const label = r.pluginName ? `${r.packageName} (${r.pluginName})` : r.packageName;
    const prefix = r.prefix ? pc.dim(` [${r.prefix}]`) : "";
    console.log(`    ${icon} ${label}${prefix}`);
    if (r.error) {
      console.log(`      ${pc.yellow("→")} ${r.error}`);
    }
  }
  console.log();
}

function printServerResult(result: HealthResult, showFix: boolean): void {
  const icon = result.status === "healthy" ? pc.green("●") : pc.red("●");
  console.log(`  ${icon} ${pc.bold(result.serverName)}`);

  for (const check of result.checks) {
    const checkIcon = check.skipped
      ? CHECK_ICON.skip
      : check.passed
        ? CHECK_ICON.pass
        : CHECK_ICON.fail;

    console.log(`    ${checkIcon} ${check.name}: ${check.message}`);

    if (showFix && !check.passed && !check.skipped && check.fix) {
      console.log(`      ${pc.yellow("→")} Fix: ${pc.cyan(check.fix)}`);
    }
  }

  console.log();
}

async function runParallel<T>(tasks: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
  const results: T[] = [];
  const executing = new Set<Promise<void>>();

  for (const task of tasks) {
    const p = task().then((r) => {
      results.push(r);
      executing.delete(p);
    });
    executing.add(p);
    if (executing.size >= concurrency) {
      await Promise.race(executing);
    }
  }

  await Promise.all(executing);
  return results;
}
