/**
 * diff.ts
 * CLI command: `mcpman diff <clientA> <clientB>`
 * Shows visual diff of MCP server configs between two AI clients.
 * Green = added in B, Red = removed from A, Yellow = changed.
 */

import { defineCommand } from "citty";
import pc from "picocolors";
import type { ClientType } from "../clients/types.js";
import { diffClientConfigs, loadClientConfig } from "../core/config-differ.js";
import type { ConfigDiff } from "../core/config-differ.js";
import { parseDoctorExcludeList } from "./doctor.js";
import { CLIENT_DISPLAY } from "./shared-helpers.js";

export interface DiffSummaryReport {
  clientA: ClientType;
  clientB: ClientType;
  identical: boolean;
  summary: {
    added: number;
    removed: number;
    changed: number;
    total: number;
  };
  diffs: ConfigDiff[];
}

export function summarizeConfigDiff(
  clientA: ClientType,
  clientB: ClientType,
  diffs: ConfigDiff[],
): DiffSummaryReport {
  const added = diffs.filter((d) => d.change === "added").length;
  const removed = diffs.filter((d) => d.change === "removed").length;
  const changed = diffs.filter((d) => d.change === "changed").length;
  return {
    clientA,
    clientB,
    identical: diffs.length === 0,
    summary: { added, removed, changed, total: diffs.length },
    diffs,
  };
}

export function filterConfigDiffs(diffs: ConfigDiff[], exclude: string[] = []): ConfigDiff[] {
  if (exclude.length === 0) return diffs;
  const excludeSet = new Set(exclude.map((name) => name.trim()).filter(Boolean));
  if (excludeSet.size === 0) return diffs;
  return diffs.filter((d) => !excludeSet.has(d.server));
}

export function shouldFailDiff(diffs: ConfigDiff[], exitCodeFlag: boolean): boolean {
  return Boolean(exitCodeFlag) && diffs.length > 0;
}

function failDiff(message: string, asJson: boolean): never {
  if (asJson) {
    console.log(JSON.stringify({ error: message }, null, 2));
  } else {
    console.error(`${pc.red("✗")} ${message}`);
  }
  return process.exit(1);
}

const VALID_CLIENTS: ClientType[] = [
  "claude-desktop",
  "cursor",
  "vscode",
  "windsurf",
  "claude-code",
  "roo-code",
  "codex-cli",
  "opencode",
  "continue",
  "zed",
  "gemini-cli",
];

export default defineCommand({
  meta: {
    name: "diff",
    description: "Show config diff between two AI clients",
  },
  args: {
    clientA: {
      type: "positional",
      description: `Source client (${VALID_CLIENTS.join("|")})`,
      required: true,
    },
    clientB: {
      type: "positional",
      description: `Target client (${VALID_CLIENTS.join("|")})`,
      required: true,
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    "exit-code": {
      type: "boolean",
      description: "Exit with code 1 when config drift is detected",
      default: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from diff output",
    },
  },
  async run({ args }) {
    const clientA = args.clientA as ClientType;
    const clientB = args.clientB as ClientType;
    const isJson = Boolean(args.json);
    const exitCodeFlag = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);
    const excludeServers = parseDoctorExcludeList(args.exclude as string | undefined);

    if (!VALID_CLIENTS.includes(clientA)) {
      return failDiff(`Unknown client "${clientA}". Valid: ${VALID_CLIENTS.join(", ")}`, isJson);
    }
    if (!VALID_CLIENTS.includes(clientB)) {
      return failDiff(`Unknown client "${clientB}". Valid: ${VALID_CLIENTS.join(", ")}`, isJson);
    }
    if (clientA === clientB) {
      return failDiff("clientA and clientB must be different.", isJson);
    }

    const [configA, configB] = await Promise.all([
      loadClientConfig(clientA),
      loadClientConfig(clientB),
    ]);

    if (!configA) {
      return failDiff(`Could not read config for ${CLIENT_DISPLAY[clientA]}.`, isJson);
    }
    if (!configB) {
      return failDiff(`Could not read config for ${CLIENT_DISPLAY[clientB]}.`, isJson);
    }

    const rawDiffs = diffClientConfigs(configA, configB);
    const diffs = filterConfigDiffs(rawDiffs, excludeServers);
    const report = summarizeConfigDiff(clientA, clientB, diffs);

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
      if (shouldFailDiff(diffs, exitCodeFlag)) {
        process.exit(1);
      }
      return;
    }

    const labelA = CLIENT_DISPLAY[clientA];
    const labelB = CLIENT_DISPLAY[clientB];

    console.log(`\n${pc.bold("mcpman diff")}  ${pc.cyan(labelA)} → ${pc.cyan(labelB)}\n`);

    if (diffs.length === 0) {
      console.log(pc.green("  ✓ No differences — configs are identical."));
      console.log("");
      return;
    }

    for (const d of diffs) {
      if (d.change === "added") {
        console.log(`  ${pc.green("+")} ${pc.bold(d.server)}  ${pc.dim(`(only in ${labelB})`)}`);
      } else if (d.change === "removed") {
        console.log(`  ${pc.red("-")} ${pc.bold(d.server)}  ${pc.dim(`(only in ${labelA})`)}`);
      } else {
        console.log(`  ${pc.yellow("~")} ${pc.bold(d.server)}  ${pc.dim("(changed)")}`);
        for (const detail of d.details ?? []) {
          console.log(`      ${pc.dim(detail)}`);
        }
      }
    }

    const { added, removed, changed } = report.summary;

    const parts: string[] = [];
    if (added > 0) parts.push(pc.green(`+${added} added`));
    if (removed > 0) parts.push(pc.red(`-${removed} removed`));
    if (changed > 0) parts.push(pc.yellow(`~${changed} changed`));

    console.log(`\n  ${parts.join("  ")}\n`);
    if (shouldFailDiff(diffs, exitCodeFlag)) {
      process.exit(1);
    }
  },
});
