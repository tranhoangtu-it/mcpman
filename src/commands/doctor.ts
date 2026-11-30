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
  },
  async run({ args }) {
    const allServers = await getInstalledServers();
    const targetServer = args.server?.trim() || undefined;
    const excludeServers = parseDoctorExcludeList(args.exclude as string | undefined);
    const unhealthyOnly = Boolean(args.unhealthy);
    const skipPlugins = Boolean(args["no-plugins"] ?? (args as Record<string, unknown>).noPlugins);
    const servers = filterDoctorServers(allServers, targetServer, excludeServers);

    if (servers.length === 0) {
      if (targetServer) {
        const message = `Server "${targetServer}" not found across installed clients.`;
        if (args.json) {
          console.log(JSON.stringify({ error: message }, null, 2));
        } else {
          console.error(pc.red(`\n  ${message}\n`));
        }
        process.exit(1);
      }
      if (args.json) {
        const { full, visibleResults } = resolveDoctorPluginSummary(skipPlugins, unhealthyOnly);
        const report = buildDoctorJsonReport([], full);
        report.plugins = visibleResults;
        console.log(JSON.stringify(report, null, 2));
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

    if (args.json) {
      const outReport: DoctorJsonReport = {
        summary: fullReport.summary,
        servers: visibleServers,
        plugins: visiblePlugins,
      };
      console.log(JSON.stringify(outReport, null, 2));
      if (fullReport.summary.unhealthy > 0 || pluginSummary.unhealthy > 0) {
        process.exit(1);
      }
      return;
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
