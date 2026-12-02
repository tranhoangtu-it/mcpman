/**
 * test-command.ts
 * Validate MCP servers by sending JSON-RPC initialize + tools/list.
 * Supports --exclude filtering, --json, --markdown, --summary-only, and -o/--output.
 * Named test-command.ts to avoid conflict with test runner.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { readLockfile } from "../core/lockfile.js";
import { type McpTestResult, testMcpServer, testRemoteMcpServer } from "../core/mcp-tester.js";
import { parseEnvFlags } from "../core/server-resolver.js";
import { APP_VERSION } from "../utils/constants.js";
import { parseDoctorExcludeList } from "./doctor.js";
import { loadVaultSecrets } from "./shared-helpers.js";

export interface ServerTestEntry extends McpTestResult {
  transport: string;
  notInstalled?: boolean;
}

export interface TestSummary {
  total: number;
  passed: number;
  failed: number;
  notInstalled: number;
}

/** Filters server names using a comma-separated exclusion list. */
export function filterTestServerNames(names: string[], excludeCsv?: string): string[] {
  const excluded = new Set(parseDoctorExcludeList(excludeCsv));
  return excluded.size === 0 ? [...names] : names.filter((name) => !excluded.has(name));
}

/** Summarizes connectivity test results across installed, passed, and failed servers. */
export function summarizeTestResults(entries: ServerTestEntry[]): TestSummary {
  let passed = 0;
  let failed = 0;
  let notInstalled = 0;

  for (const entry of entries) {
    if (entry.notInstalled) {
      notInstalled++;
    } else if (entry.passed) {
      passed++;
    } else {
      failed++;
    }
  }

  return {
    total: entries.length,
    passed,
    failed,
    notInstalled,
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replace(/\r?\n/g, " ").trim();
}

/** Formats test results as pretty JSON including version and aggregate summary. */
export function formatTestJson(
  entries: ServerTestEntry[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeTestResults(entries);
  const payload = options.summaryOnly
    ? { version: APP_VERSION, summary }
    : { version: APP_VERSION, summary, servers: entries };
  return JSON.stringify(payload, null, 2);
}

/** Formats connectivity test results as GitHub-Flavored Markdown. */
export function formatTestMarkdown(
  entries: ServerTestEntry[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeTestResults(entries);
  const lines: string[] = [
    "# MCP Connectivity Test Report",
    "",
    `- Version: \`${APP_VERSION}\``,
    `- Total servers: ${summary.total}`,
    `- Passed: ${summary.passed}`,
    `- Failed: ${summary.failed}`,
    `- Not installed: ${summary.notInstalled}`,
  ];

  if (options.summaryOnly) {
    return lines.join("\n");
  }

  lines.push("");

  if (entries.length === 0) {
    lines.push("_No servers tested._");
    return lines.join("\n");
  }

  lines.push("| Server | Transport | Status | Init | Tools List | Tools | Latency (ms) | Error |");
  lines.push("| --- | --- | --- | --- | --- | ---: | ---: | --- |");

  for (const entry of entries) {
    const status = entry.notInstalled ? "not-installed" : entry.passed ? "passed" : "failed";
    const initLabel = entry.notInstalled ? "—" : entry.initializeOk ? "ok" : "fail";
    const toolsListLabel = entry.notInstalled ? "—" : entry.toolsListOk ? "ok" : "fail";
    const toolsCount = entry.notInstalled ? "—" : String(entry.tools.length);
    const latency = entry.notInstalled ? "—" : String(entry.responseTimeMs);
    const err = entry.error ? escapeMarkdownCell(entry.error) : "none";
    lines.push(
      `| ${escapeMarkdownCell(entry.serverName)} | ${escapeMarkdownCell(entry.transport)} | ${status} | ${initLabel} | ${toolsListLabel} | ${toolsCount} | ${latency} | ${err} |`,
    );
  }

  return lines.join("\n");
}

function writeTestOutput(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.replace(/\r\n/g, "\n");
  writeFileSync(resolved, normalized.endsWith("\n") ? normalized : `${normalized}\n`, "utf8");
  return resolved;
}

function logInteractiveTestResult(entry: ServerTestEntry): void {
  if (entry.notInstalled) {
    console.log(`  ${pc.red("✗")} ${pc.bold(entry.serverName)} — not installed`);
    return;
  }

  const isRemote = entry.transport === "http" || entry.transport === "sse";
  const transportBadge = isRemote ? ` ${pc.dim(`[${entry.transport}]`)}` : "";
  const statusIcon = entry.passed ? pc.green("✓") : pc.red("✗");

  console.log(
    `  ${statusIcon} ${pc.bold(entry.serverName)}${transportBadge} ${pc.dim(`(${entry.responseTimeMs}ms)`)}`,
  );

  if (entry.passed) {
    if (entry.tools.length > 0) {
      console.log(pc.dim(`    Tools: ${entry.tools.join(", ")}`));
    }
    return;
  }

  if (entry.error) {
    console.log(`    ${pc.red(entry.error)}`);
  }
  if (!isRemote) {
    console.log(
      `    ${pc.dim("initialize:")} ${entry.initializeOk ? pc.green("ok") : pc.red("fail")}  ${pc.dim("tools/list:")} ${entry.toolsListOk ? pc.green("ok") : pc.red("fail")}`,
    );
  }
}

export default defineCommand({
  meta: {
    name: "test",
    description: "Test MCP server connectivity and capabilities",
  },
  args: {
    server: {
      type: "positional",
      description: "Server name to test (or omit with --all)",
      required: false,
    },
    all: {
      type: "boolean",
      description: "Test all installed servers",
      default: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude when using --all",
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output results as GitHub-Flavored Markdown",
      default: false,
    },
    output: {
      type: "string",
      description: "Write test report to a file path",
      alias: "o",
    },
    "summary-only": {
      type: "boolean",
      description: "Include only aggregate summary counts in output",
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
      console.error(pc.red("Options --json and --markdown cannot be used together."));
      process.exit(1);
    }

    if (!args.all && !args.server) {
      console.error(pc.red("  Error: Specify a server name or use --all."));
      process.exit(1);
    }

    const lockfile = readLockfile();
    const rawNames = args.all ? Object.keys(lockfile.servers) : [args.server as string];
    const excludeArg = typeof args.exclude === "string" ? args.exclude : undefined;
    const serverNames = args.all ? filterTestServerNames(rawNames, excludeArg) : rawNames;
    const structuredOutput = asJson || asMarkdown;

    if (serverNames.length === 0) {
      if (structuredOutput || outputPath) {
        const rendered = asJson
          ? formatTestJson([], { summaryOnly })
          : formatTestMarkdown([], { summaryOnly });
        if (outputPath) {
          writeTestOutput(outputPath, rendered);
          console.log(pc.green(`✓ Test report written to ${outputPath}`));
        } else {
          console.log(rendered);
        }
      } else {
        console.log(pc.dim("  No matching servers to test."));
      }
      return;
    }

    if (!structuredOutput) {
      console.log(pc.bold(`\n  mcpman test — ${serverNames.length} server(s)\n`));
    }

    const entries: ServerTestEntry[] = [];

    for (const name of serverNames) {
      const entry = lockfile.servers[name];
      if (!entry) {
        const missingEntry: ServerTestEntry = {
          serverName: name,
          passed: false,
          initializeOk: false,
          toolsListOk: false,
          tools: [],
          responseTimeMs: 0,
          transport: "unknown",
          notInstalled: true,
          error: "not installed",
        };
        entries.push(missingEntry);
        if (!structuredOutput && !summaryOnly) logInteractiveTestResult(missingEntry);
        continue;
      }

      const transport = entry.transport ?? "stdio";
      let result: McpTestResult;

      if (transport === "http" || transport === "sse") {
        result = await testRemoteMcpServer(name, entry.url ?? entry.resolved, {});
      } else {
        const lockEnv = parseEnvFlags(entry.envVars);
        const vaultEnv = await loadVaultSecrets(name);
        const env = { ...lockEnv, ...vaultEnv };
        result = await testMcpServer(name, entry.command, entry.args, env);
      }

      const fullEntry: ServerTestEntry = { ...result, transport };
      entries.push(fullEntry);
      if (!structuredOutput && !summaryOnly) logInteractiveTestResult(fullEntry);
    }

    const summary = summarizeTestResults(entries);

    if (structuredOutput || outputPath) {
      const rendered = asJson
        ? formatTestJson(entries, { summaryOnly })
        : formatTestMarkdown(entries, { summaryOnly });

      if (outputPath) {
        writeTestOutput(outputPath, rendered);
        console.log(pc.green(`✓ Test report written to ${outputPath}`));
      } else {
        console.log(rendered);
      }
    }

    if (!structuredOutput) {
      console.log(pc.dim(`\n  ${"─".repeat(40)}`));
      const failedTotal = summary.failed + summary.notInstalled;
      const parts: string[] = [];
      if (summary.passed > 0) parts.push(pc.green(`${summary.passed} passed`));
      if (failedTotal > 0) parts.push(pc.red(`${failedTotal} failed`));
      console.log(`  ${parts.join(", ")}\n`);
    }

    if (summary.failed > 0 || summary.notInstalled > 0) {
      process.exit(1);
    }
  },
});
