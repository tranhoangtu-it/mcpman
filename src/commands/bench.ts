/**
 * bench.ts
 * CLI command: `mcpman bench <server>`
 * Benchmarks MCP server latency via JSON-RPC initialize requests.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { type BenchResult, benchServer } from "../core/bench-service.js";
import { readLockfile } from "../core/lockfile.js";

export interface BenchServerEntry {
  server: string;
  runs: number;
  minMs: number;
  maxMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  timeoutMs?: number;
  error?: string;
}

export interface BenchReport {
  server?: string;
  runs?: number;
  timeoutMs?: number;
  maxP95Ms?: number;
  results: BenchServerEntry[];
}

export interface BenchSummary {
  totalServers: number;
  okServers: number;
  failedServers: number;
  sloTargetMs: number | null;
  sloBreaches: number;
  fastestServer: string | null;
  fastestP50Ms: number | null;
  slowestServer: string | null;
  slowestP95Ms: number | null;
}

export function summarizeBenchResult(report: BenchReport): BenchSummary {
  const okEntries = report.results.filter((entry) => !entry.error);
  const maxP95 = report.maxP95Ms;
  const sloTargetMs = maxP95 ?? null;
  const sloBreaches =
    maxP95 === undefined ? 0 : okEntries.filter((entry) => entry.p95Ms > maxP95).length;

  let fastest: BenchServerEntry | null = null;
  let slowest: BenchServerEntry | null = null;
  for (const entry of okEntries) {
    if (fastest === null || entry.p50Ms < fastest.p50Ms) {
      fastest = entry;
    }
    if (slowest === null || entry.p95Ms > slowest.p95Ms) {
      slowest = entry;
    }
  }

  return {
    totalServers: report.results.length,
    okServers: okEntries.length,
    failedServers: report.results.length - okEntries.length,
    sloTargetMs,
    sloBreaches,
    fastestServer: fastest ? fastest.server : null,
    fastestP50Ms: fastest ? fastest.p50Ms : null,
    slowestServer: slowest ? slowest.server : null,
    slowestP95Ms: slowest ? slowest.p95Ms : null,
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatBenchMarkdown(
  report: BenchReport,
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeBenchResult(report);
  const lines: string[] = [
    "# MCP Benchmark Report",
    "",
    `- Total servers: ${summary.totalServers}`,
    `- OK servers: ${summary.okServers}`,
    `- Failed servers: ${summary.failedServers}`,
    `- SLO target (p95): ${summary.sloTargetMs !== null ? `${summary.sloTargetMs}ms` : "none"}`,
    `- SLO breaches: ${summary.sloBreaches}`,
    `- Fastest server (p50): ${
      summary.fastestServer !== null && summary.fastestP50Ms !== null
        ? `${escapeMarkdownCell(summary.fastestServer)} (${summary.fastestP50Ms}ms)`
        : "none"
    }`,
    `- Slowest server (p95): ${
      summary.slowestServer !== null && summary.slowestP95Ms !== null
        ? `${escapeMarkdownCell(summary.slowestServer)} (${summary.slowestP95Ms}ms)`
        : "none"
    }`,
  ];

  if (report.runs !== undefined) {
    lines.push(`- Runs per server: ${report.runs}`);
  }
  if (report.timeoutMs !== undefined) {
    lines.push(`- Timeout: ${report.timeoutMs}ms`);
  }

  const maxP95 = report.maxP95Ms;
  if (summary.sloBreaches > 0 && maxP95 !== undefined) {
    const breached = report.results
      .filter((entry) => !entry.error && entry.p95Ms > maxP95)
      .map((entry) => `${escapeMarkdownCell(entry.server)} (${entry.p95Ms}ms > ${maxP95}ms)`);
    lines.push(
      "",
      `> **SLO Breach Summary:** ${summary.sloBreaches} server(s) exceeded p95 threshold ${maxP95}ms (${breached.join(", ")}).`,
    );
  }

  if (options.summaryOnly) {
    return lines.join("\n");
  }

  lines.push("");

  if (report.results.length === 0) {
    lines.push("_No benchmark results recorded._");
    return lines.join("\n");
  }

  lines.push(
    "| Server | Status | Runs | Min (ms) | Avg (ms) | p50 (ms) | p95 (ms) | Max (ms) | SLO | Error |",
  );
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |");

  for (const entry of report.results) {
    const status = entry.error ? "fail" : "ok";
    const sloLabel = entry.error
      ? "fail"
      : report.maxP95Ms !== undefined
        ? entry.p95Ms > report.maxP95Ms
          ? "breach"
          : "pass"
        : entry.timeoutMs !== undefined && entry.p95Ms > entry.timeoutMs
          ? "breach"
          : "—";
    lines.push(
      `| ${escapeMarkdownCell(entry.server)} | ${status} | ${entry.runs} | ${entry.error ? "—" : entry.minMs} | ${entry.error ? "—" : entry.avgMs} | ${entry.error ? "—" : entry.p50Ms} | ${entry.error ? "—" : entry.p95Ms} | ${entry.error ? "—" : entry.maxMs} | ${sloLabel} | ${entry.error ? escapeMarkdownCell(entry.error) : "none"} |`,
    );
  }

  return lines.join("\n");
}

export function writeBenchOutput(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.replace(/\r\n/g, "\n");
  writeFileSync(resolved, normalized.endsWith("\n") ? normalized : `${normalized}\n`, "utf8");
  return resolved;
}

function formatBenchSummaryLine(summary: BenchSummary): string {
  const fastest =
    summary.fastestServer !== null && summary.fastestP50Ms !== null
      ? `${summary.fastestServer} p50=${summary.fastestP50Ms}ms`
      : "none";
  const slowest =
    summary.slowestServer !== null && summary.slowestP95Ms !== null
      ? `${summary.slowestServer} p95=${summary.slowestP95Ms}ms`
      : "none";
  return `${summary.totalServers} server(s): ${summary.okServers} ok, ${summary.failedServers} failed, fastest ${fastest}, slowest ${slowest}, sloBreaches=${summary.sloBreaches}`;
}

function emitBenchStructuredOutput(
  server: string,
  result: BenchResult,
  report: BenchReport,
  summary: BenchSummary,
  sloFailed: boolean,
  opts: {
    asJson: boolean;
    asMarkdown: boolean;
    summaryOnly: boolean;
    outputPath?: string;
    maxP95Ms?: number;
  },
): void {
  let rendered: string;
  if (opts.asJson) {
    const payload = result.error
      ? { server, error: result.error, summary }
      : opts.summaryOnly
        ? {
            server,
            runs: result.runs,
            timeoutMs: report.timeoutMs,
            ...(opts.maxP95Ms !== undefined
              ? { maxP95Ms: opts.maxP95Ms, sloPassed: !sloFailed }
              : {}),
            summary,
          }
        : {
            server,
            ...result,
            ...(opts.maxP95Ms !== undefined
              ? { maxP95Ms: opts.maxP95Ms, sloPassed: !sloFailed }
              : {}),
            summary,
          };
    rendered = JSON.stringify(payload, null, 2);
  } else if (opts.asMarkdown || (opts.outputPath && !opts.summaryOnly)) {
    rendered = formatBenchMarkdown(report, { summaryOnly: opts.summaryOnly });
  } else {
    rendered = formatBenchSummaryLine(summary);
  }

  if (opts.outputPath) {
    writeBenchOutput(opts.outputPath, rendered);
    console.log(pc.green(`✓ Benchmark report written to ${opts.outputPath}`));
  } else {
    console.log(rendered);
  }
}

function buildBenchReportFromSingle(
  server: string,
  runs: number,
  timeoutMs: number,
  result: BenchResult,
  maxP95Ms?: number,
): BenchReport {
  return {
    server,
    runs,
    timeoutMs,
    ...(maxP95Ms !== undefined ? { maxP95Ms } : {}),
    results: [
      {
        server,
        runs: result.runs,
        minMs: result.min,
        maxMs: result.max,
        avgMs: result.avg,
        p50Ms: result.p50,
        p95Ms: result.p95,
        timeoutMs,
        ...(result.error ? { error: result.error } : {}),
      },
    ],
  };
}

export function parseOptionalPositiveMs(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid --max-p95 value: ${raw}. Expected a positive integer in ms.`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid --max-p95 value: ${raw}. Expected a positive integer in ms.`);
  }
  return parsed;
}

export function shouldFailBenchSlo(p95: number, timeoutMs: number, maxP95Ms?: number): boolean {
  return p95 > timeoutMs || (maxP95Ms !== undefined && p95 > maxP95Ms);
}

export default defineCommand({
  meta: {
    name: "bench",
    description: "Benchmark MCP server latency (JSON-RPC initialize)",
  },
  args: {
    server: {
      type: "positional",
      description: "Server name as stored in lockfile",
      required: true,
    },
    runs: {
      type: "string",
      description: "Number of benchmark runs (default: 5)",
      default: "5",
    },
    timeout: {
      type: "string",
      description: "Per-run timeout in ms (default: 10000)",
      default: "10000",
    },
    "max-p95": {
      type: "string",
      description: "Fail with exit code 1 if p95 latency exceeds threshold in ms",
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output benchmark report as GitHub-Flavored Markdown",
      default: false,
    },
    output: {
      type: "string",
      description: "Write benchmark report to a file path",
      alias: "o",
    },
    "summary-only": {
      type: "boolean",
      description: "Include only aggregate summary metrics (omit per-server rows)",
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

    const structuredOutput = asJson || asMarkdown || summaryOnly || Boolean(outputPath);

    const rawMaxP95 = (args["max-p95"] ?? (args as Record<string, unknown>).maxP95) as
      | string
      | undefined;
    let maxP95Ms: number | undefined;
    try {
      maxP95Ms = parseOptionalPositiveMs(rawMaxP95);
    } catch (err) {
      const msg = (err as Error).message;
      if (asJson) {
        console.log(JSON.stringify({ server: args.server, error: msg }, null, 2));
      } else {
        console.error(`${pc.red("✗")} ${msg}`);
      }
      process.exit(1);
    }

    const lockfile = readLockfile();
    const entry = lockfile.servers[args.server];

    if (!entry) {
      const msg = `Server "${args.server}" not found in lockfile.`;
      if (asJson) {
        console.log(JSON.stringify({ server: args.server, error: msg }, null, 2));
      } else {
        console.error(`${pc.red("✗")} ${msg}`);
        console.error(pc.dim("Run `mcpman list` to see installed servers."));
      }
      process.exit(1);
    }

    const runs = Math.max(1, Number.parseInt(args.runs, 10) || 5);
    const timeoutMs = Math.max(1000, Number.parseInt(args.timeout, 10) || 10000);

    if (!structuredOutput) {
      console.log(`\n${pc.cyan("mcpman bench")} — ${pc.bold(args.server)}`);
      console.log(pc.dim(`  Command: ${entry.command} ${(entry.args ?? []).join(" ")}`));
      console.log(pc.dim(`  Runs: ${runs}  Timeout: ${timeoutMs}ms\n`));
      process.stdout.write(pc.dim("  Running"));
    }

    // Build env from lockfile envVars (KEY=VALUE format)
    const env: Record<string, string> = {};
    for (const ev of entry.envVars ?? []) {
      const idx = ev.indexOf("=");
      if (idx > 0) env[ev.slice(0, idx)] = ev.slice(idx + 1);
    }

    const result = await benchServer(entry.command, entry.args ?? [], env, runs, timeoutMs);

    if (!structuredOutput) process.stdout.write("\n");

    const report = buildBenchReportFromSingle(args.server, runs, timeoutMs, result, maxP95Ms);
    const summary = summarizeBenchResult(report);
    const sloFailed = result.error ? true : shouldFailBenchSlo(result.p95, timeoutMs, maxP95Ms);

    if (structuredOutput) {
      emitBenchStructuredOutput(args.server, result, report, summary, sloFailed, {
        asJson,
        asMarkdown,
        summaryOnly,
        outputPath,
        maxP95Ms,
      });
      if (sloFailed) process.exit(1);
      return;
    }

    if (result.error) {
      console.error(`\n${pc.red("✗")} Benchmark failed: ${result.error}`);
      process.exit(1);
    }

    // Human-readable table
    const pad = (s: string, w: number) => s.padEnd(w);
    const ms = (n: number) => `${n}ms`;

    console.log(`\n  ${pc.bold("Latency statistics")} for ${pc.cyan(args.server)}`);
    console.log(pc.dim("  ─────────────────────────────"));
    console.log(`  ${pad("min", 8)} ${pc.green(ms(result.min))}`);
    console.log(`  ${pad("avg", 8)} ${ms(result.avg)}`);
    console.log(`  ${pad("p50", 8)} ${ms(result.p50)}`);
    console.log(
      `  ${pad("p95", 8)} ${sloFailed ? pc.red(ms(result.p95)) : pc.yellow(ms(result.p95))}`,
    );
    console.log(`  ${pad("max", 8)} ${ms(result.max)}`);
    console.log(`  ${pad("runs", 8)} ${result.runs}`);
    console.log("");

    if (sloFailed) {
      const limitLabel =
        maxP95Ms !== undefined && result.p95 > maxP95Ms
          ? `--max-p95 (${maxP95Ms}ms)`
          : `timeout (${timeoutMs}ms)`;
      console.error(pc.red(`  ✗ p95 (${result.p95}ms) exceeds ${limitLabel}`));
      process.exit(1);
    }

    console.log(pc.green("  ✓ Benchmark complete"));
  },
});
