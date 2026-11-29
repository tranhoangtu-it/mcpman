/**
 * bench.ts
 * CLI command: `mcpman bench <server>`
 * Benchmarks MCP server latency via JSON-RPC initialize requests.
 */

import { defineCommand } from "citty";
import pc from "picocolors";
import { benchServer } from "../core/bench-service.js";
import { readLockfile } from "../core/lockfile.js";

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
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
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

    if (!asJson) {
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

    if (!asJson) process.stdout.write("\n");

    if (result.error) {
      if (asJson) {
        console.log(JSON.stringify({ server: args.server, error: result.error }, null, 2));
      } else {
        console.error(`\n${pc.red("✗")} Benchmark failed: ${result.error}`);
      }
      process.exit(1);
    }

    const sloFailed = shouldFailBenchSlo(result.p95, timeoutMs, maxP95Ms);

    if (asJson) {
      console.log(
        JSON.stringify(
          {
            server: args.server,
            ...result,
            ...(maxP95Ms !== undefined ? { maxP95Ms, sloPassed: !sloFailed } : {}),
          },
          null,
          2,
        ),
      );
      if (sloFailed) process.exit(1);
      return;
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
