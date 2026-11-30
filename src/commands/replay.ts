/**
 * replay.ts
 * `mcpman replay` — CLI history playback.
 * --list  Show last 20 commands
 * [index] Re-run command at index (0 = most recent)
 */

import { defineCommand } from "citty";
import pc from "picocolors";
import { getHistory, replayCommand } from "../core/history-service.js";
import type { HistoryEntry } from "../core/history-service.js";

export interface ReplayHistoryJsonEntry {
  index: number;
  command: string;
  args: string[];
  fullCommand: string;
  timestamp: string;
}

export interface ReplayHistoryJson {
  count: number;
  limit: number;
  entries: ReplayHistoryJsonEntry[];
}

export function buildReplayListJson(
  history: HistoryEntry[],
  limit: string | number = 20,
): ReplayHistoryJson {
  const n = Math.max(
    1,
    (typeof limit === "number" ? Math.trunc(limit) : Number.parseInt(limit, 10)) || 20,
  );
  const entries = [...history]
    .reverse()
    .slice(0, n)
    .map((entry, index) => ({
      index,
      command: entry.command,
      args: [...entry.args],
      fullCommand: [entry.command, ...entry.args].filter(Boolean).join(" "),
      timestamp: entry.timestamp,
    }));
  return { count: entries.length, limit: n, entries };
}

export default defineCommand({
  meta: {
    name: "replay",
    description: "Replay a previous mcpman command from history",
  },
  args: {
    index: {
      type: "positional",
      description: "History index to replay (0 = most recent)",
      required: false,
    },
    list: {
      type: "boolean",
      description: "Show last 20 history entries",
      default: false,
    },
    limit: {
      type: "string",
      description: "Number of history entries to show (default: 20)",
      default: "20",
    },
    json: {
      type: "boolean",
      description: "Output as JSON",
      default: false,
    },
  },
  run({ args }) {
    const history = getHistory();

    if (args.list || args.index === undefined) {
      const report = buildReplayListJson(history, args.limit);
      if (args.json) {
        console.log(JSON.stringify(report, null, 2));
        return;
      }

      if (history.length === 0) {
        console.log(pc.dim("\n  No command history found.\n"));
        return;
      }

      console.log(pc.bold("\n  mcpman history\n"));
      console.log(pc.dim(`  ${"─".repeat(50)}`));
      for (const entry of report.entries) {
        const ts = new Date(entry.timestamp).toLocaleString();
        console.log(
          `  ${pc.cyan(String(entry.index).padStart(2))}  ${pc.bold(entry.fullCommand)}  ${pc.dim(ts)}`,
        );
      }
      console.log(pc.dim(`  ${"─".repeat(50)}\n`));
      if (!args.list) {
        console.log(pc.dim("  Usage: mcpman replay <index> | mcpman replay --list\n"));
      }
      return;
    }

    const idx = Number(args.index);
    if (Number.isNaN(idx) || idx < 0) {
      console.error(pc.red(`\n  Invalid index "${args.index}". Must be a non-negative number.\n`));
      process.exit(1);
    }

    const reversed = [...history].reverse();
    if (idx >= reversed.length) {
      console.error(
        pc.red(`\n  Index ${idx} out of range. History has ${reversed.length} entries.\n`),
      );
      process.exit(1);
    }

    const entry = reversed[idx];
    const cmdParts = [entry.command, ...entry.args].filter(Boolean).join(" ");
    console.log(pc.cyan(`\n  Replaying: mcpman ${cmdParts}\n`));

    try {
      replayCommand(idx);
    } catch (err) {
      console.error(pc.red(`  ${String(err)}`));
      process.exit(1);
    }
  },
});
