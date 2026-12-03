/**
 * rollback.ts
 * CLI command: `mcpman rollback [index]`
 * Restore a previous lockfile snapshot from ~/.mcpman/rollback/
 * Flags: --list (show history), --exclude, --markdown, --summary-only, -o/--output, --json
 */

import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import pc from "picocolors";
import { resolveLockfilePath } from "../core/lockfile.js";
import {
  type SnapshotMeta,
  listSnapshots,
  readSnapshot,
  restoreSnapshot,
} from "../core/rollback-service.js";

export interface SnapshotListJsonEntry {
  index: number;
  timestamp: string;
  filename: string;
  sizeBytes: number;
}

export interface SnapshotListJson {
  count: number;
  snapshots: SnapshotListJsonEntry[];
}

export interface RollbackSummaryStats {
  count: number;
  totalSizeBytes: number;
  latestTimestamp: string | null;
  oldestTimestamp: string | null;
}

/** Parse comma-separated or repeated snapshot exclusion tokens (`index` or filename substring). */
export function parseRollbackExcludes(raw?: string | string[]): Set<string> {
  const excluded = new Set<string>();
  if (!raw) return excluded;
  const items = Array.isArray(raw) ? raw : [raw];
  for (const item of items) {
    for (const part of item.split(",")) {
      const trimmed = part.trim().toLowerCase();
      if (trimmed) excluded.add(trimmed);
    }
  }
  return excluded;
}

/** Filter snapshot entries by `--exclude` tokens matching snapshot index or filename. */
export function filterSnapshotList(
  snapshots: SnapshotMeta[],
  exclude?: string | string[],
): SnapshotMeta[] {
  const excluded = parseRollbackExcludes(exclude);
  if (excluded.size === 0) return snapshots;
  return snapshots.filter((snap) => {
    const idxStr = String(snap.index);
    const fnameLower = snap.filename.toLowerCase();
    for (const token of excluded) {
      if (/^\d+$/.test(token)) {
        if (idxStr === token) return false;
      } else if (fnameLower === token || fnameLower.includes(token)) {
        return false;
      }
    }
    return true;
  });
}

/** Compute aggregate counts and timestamps across lockfile rollback snapshots. */
export function summarizeSnapshotList(snapshots: SnapshotMeta[]): RollbackSummaryStats {
  if (snapshots.length === 0) {
    return {
      count: 0,
      totalSizeBytes: 0,
      latestTimestamp: null,
      oldestTimestamp: null,
    };
  }
  let totalSizeBytes = 0;
  const timestamps: string[] = [];
  for (const snap of snapshots) {
    totalSizeBytes += snap.sizeBytes;
    if (snap.createdAt) timestamps.push(snap.createdAt);
  }
  timestamps.sort();
  return {
    count: snapshots.length,
    totalSizeBytes,
    latestTimestamp: timestamps.length > 0 ? (timestamps[timestamps.length - 1] ?? null) : null,
    oldestTimestamp: timestamps.length > 0 ? (timestamps[0] ?? null) : null,
  };
}

/** Format lockfile rollback snapshots as GitHub-Flavored Markdown. */
export function formatSnapshotListMarkdown(
  snapshots: SnapshotMeta[],
  opts: { summaryOnly?: boolean } = {},
): string {
  const stats = summarizeSnapshotList(snapshots);
  const totalKb = Math.ceil(stats.totalSizeBytes / 1024);
  const lines = [
    "# Lockfile Rollback Snapshots",
    "",
    `- **Snapshots:** ${stats.count} (${totalKb}KB total, latest: ${stats.latestTimestamp ?? "none"})`,
  ];

  if (opts.summaryOnly) {
    return lines.join("\n");
  }

  lines.push("");
  if (snapshots.length === 0) {
    lines.push("_No rollback snapshots available._");
    return lines.join("\n");
  }

  lines.push("| Index | Timestamp | Filename | Size |");
  lines.push("| --- | --- | --- | --- |");
  for (const snap of snapshots) {
    const sizeKb = `${Math.ceil(snap.sizeBytes / 1024)}KB`;
    const safeFile = snap.filename.replaceAll("|", "\\|");
    const safeTs = (snap.createdAt || "unknown").replaceAll("|", "\\|");
    lines.push(`| \`${snap.index}\` | \`${safeTs}\` | \`${safeFile}\` | ${sizeKb} |`);
  }

  return lines.join("\n");
}

/** Write rendered rollback report output to disk, creating parent directories as needed. */
export function writeRollbackReportFile(outputPath: string, content: string): string {
  const resolved = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content.endsWith("\n") ? content : `${content}\n`, "utf8");
  return resolved;
}

/** Build structured JSON summary of available lockfile rollback snapshots. */
export function buildSnapshotListJson(snapshots: SnapshotMeta[]): SnapshotListJson {
  return {
    count: snapshots.length,
    snapshots: snapshots.map((s) => ({
      index: s.index,
      timestamp: s.createdAt,
      filename: s.filename,
      sizeBytes: s.sizeBytes,
    })),
  };
}

export default defineCommand({
  meta: {
    name: "rollback",
    description: "Restore a previous lockfile snapshot",
  },
  args: {
    index: {
      type: "positional",
      description: "Snapshot index to restore (0 = most recent). Omit to use --list.",
      required: false,
    },
    to: {
      type: "string",
      description: "Snapshot index to restore cleanly without positional ambiguity",
      required: false,
    },
    list: {
      type: "boolean",
      description: "List available snapshots",
      default: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated snapshot indices or filename substrings to exclude",
    },
    markdown: {
      type: "boolean",
      description: "Output GitHub-Flavored Markdown report (with --list)",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Show aggregate snapshot counts only (with --list)",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write --list JSON/Markdown output to file path",
    },
    yes: {
      type: "boolean",
      description: "Skip confirmation prompt",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output structured JSON",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath = typeof args.output === "string" ? args.output : undefined;
    const excludeArg = typeof args.exclude === "string" ? args.exclude : undefined;

    if (asJson && asMarkdown) {
      console.error(pc.red("✗ Options --json and --markdown cannot be used together."));
      process.exit(1);
      return;
    }

    const snapshots = listSnapshots();
    const filteredSnapshots = filterSnapshotList(snapshots, excludeArg);
    const targetRaw = args.to ?? args.index;

    // --list: display snapshot history
    if (args.list || targetRaw === undefined) {
      if (asJson || asMarkdown || summaryOnly || outputPath) {
        let rendered: string;
        if (asJson) {
          const payload = summaryOnly
            ? summarizeSnapshotList(filteredSnapshots)
            : buildSnapshotListJson(filteredSnapshots);
          rendered = JSON.stringify(payload, null, 2);
        } else {
          rendered = formatSnapshotListMarkdown(filteredSnapshots, { summaryOnly });
        }

        if (outputPath) {
          const savedPath = writeRollbackReportFile(outputPath, rendered);
          if (asJson) {
            console.log(rendered);
          } else {
            console.log(`${pc.green("✓")} Rollback report written to ${pc.cyan(savedPath)}`);
          }
        } else {
          console.log(rendered);
        }

        if (targetRaw === undefined) return;
      } else {
        if (filteredSnapshots.length === 0) {
          console.log(
            pc.dim("No snapshots available. Snapshots are created on each lockfile write."),
          );
          return;
        }

        console.log(
          `\n  ${pc.bold("Lockfile snapshots")}  ${pc.dim(`(${filteredSnapshots.length} available, 0 = most recent)`)}\n`,
        );
        for (const snap of filteredSnapshots) {
          const size = `${Math.ceil(snap.sizeBytes / 1024)}KB`;
          const date = snap.createdAt ? new Date(snap.createdAt).toLocaleString() : "unknown";
          console.log(`  ${pc.cyan(`[${snap.index}]`)}  ${pc.dim(date)}  ${pc.dim(size)}`);
        }
        console.log("");

        if (targetRaw === undefined) return;
      }
    }

    const idx = Number.parseInt(String(targetRaw), 10);
    if (Number.isNaN(idx) || idx < 0) {
      console.error(`${pc.red("✗")} Invalid index "${targetRaw}". Must be a non-negative integer.`);
      process.exit(1);
    }

    const snap = snapshots[idx];
    if (!snap) {
      console.error(
        `${pc.red("✗")} Snapshot [${idx}] does not exist. Use --list to see available snapshots.`,
      );
      process.exit(1);
    }

    // Show diff preview
    const content = readSnapshot(idx);
    if (!content) {
      console.error(`${pc.red("✗")} Could not read snapshot [${idx}].`);
      process.exit(1);
    }

    if (!args.json) {
      const date = snap.createdAt ? new Date(snap.createdAt).toLocaleString() : "unknown";
      console.log(`\n  ${pc.bold("Restoring snapshot")} ${pc.cyan(`[${idx}]`)}  ${pc.dim(date)}\n`);

      try {
        const parsed = JSON.parse(content) as { servers?: Record<string, unknown> };
        const count = Object.keys(parsed.servers ?? {}).length;
        console.log(`  ${pc.dim(`Preview: ${count} server(s) in snapshot`)}\n`);
      } catch {
        /* ignore parse error */
      }
    }

    const lockfilePath = resolveLockfilePath();

    if (!args.yes) {
      const confirmed = await p.confirm({
        message: `Restore snapshot [${idx}] to ${lockfilePath}?`,
        initialValue: false,
      });
      if (p.isCancel(confirmed) || !confirmed) {
        p.cancel("Cancelled.");
        return;
      }
    }

    const restored = restoreSnapshot(idx, lockfilePath);
    if (!restored) {
      console.error(`${pc.red("✗")} Restore failed.`);
      process.exit(1);
    }

    if (args.json) {
      console.log(
        JSON.stringify(
          {
            restored: true,
            index: idx,
            filename: snap.filename,
            timestamp: snap.createdAt,
            lockfilePath,
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log(`\n${pc.green("✓")} Lockfile restored from snapshot [${idx}].`);
    console.log(pc.dim(`  Written to: ${lockfilePath}`));
  },
});
