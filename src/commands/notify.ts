/**
 * notify.ts
 * `mcpman notify` — manage event webhook/shell hooks.
 * Sub-actions: add, remove, list, test
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { addHook, fireEvent, listHooks, removeHook } from "../core/notify-service.js";
import type { HookEvent, HookType, NotifyHook } from "../core/notify-service.js";

const VALID_EVENTS: HookEvent[] = ["install", "remove", "update", "health-fail"];

// ── Sub-commands ──────────────────────────────────────────────────────────────

const addCmd = defineCommand({
  meta: { name: "add", description: "Add a webhook or shell hook for an event" },
  args: {
    event: {
      type: "string",
      description: `Event to hook (${VALID_EVENTS.join(", ")})`,
      required: true,
    },
    webhook: {
      type: "string",
      description: "Webhook URL (POST JSON payload)",
    },
    shell: {
      type: "string",
      description: "Shell command to run",
    },
  },
  run({ args }) {
    const event = args.event as HookEvent;
    if (!VALID_EVENTS.includes(event)) {
      console.error(`${pc.red("✗")} Invalid event "${event}". Valid: ${VALID_EVENTS.join(", ")}`);
      process.exit(1);
    }

    if (!args.webhook && !args.shell) {
      console.error(`${pc.red("✗")} Provide --webhook <url> or --shell <command>`);
      process.exit(1);
    }

    const type: HookType = args.webhook ? "webhook" : "shell";
    const target = (args.webhook ?? args.shell) as string;

    addHook(event, type, target);
    const hooks = listHooks();
    const idx = hooks.length - 1;
    console.log(
      `${pc.green("✓")} Hook [${pc.cyan(String(idx))}] added: ${pc.bold(event)} → ${pc.dim(type)}:${target}`,
    );
  },
});

const removeCmd = defineCommand({
  meta: { name: "remove", description: "Remove a hook by index" },
  args: {
    index: { type: "positional", description: "Hook index (from `notify list`)", required: true },
  },
  run({ args }) {
    const idx = Number(args.index);
    if (Number.isNaN(idx) || idx < 0) {
      console.error(`${pc.red("✗")} Invalid index "${args.index}".`);
      process.exit(1);
    }
    try {
      removeHook(idx);
      console.log(`${pc.green("✓")} Hook [${idx}] removed`);
    } catch (err) {
      console.error(`${pc.red("✗")} ${String(err)}`);
      process.exit(1);
    }
  },
});

export interface NotifyListEntry {
  index: number;
  event: HookEvent;
  type: HookType;
  target: string;
}

export interface NotifyListSummaryStats {
  total: number;
  webhookCount: number;
  shellCount: number;
  eventCount: number;
  events: Record<string, number>;
}

function escapeNotifyMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Parses comma-separated `--exclude` tokens for `mcpman notify list`.
 */
export function parseNotifyExcludes(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Filters notification hooks by case-insensitive slot index, event, hook type, or target substring exclusions.
 */
export function filterNotifyList<T extends NotifyHook & { index?: number }>(
  hooks: T[],
  excludeRaw?: string,
): T[] {
  const excluded = parseNotifyExcludes(excludeRaw);
  if (excluded.length === 0) return hooks;
  return hooks.filter((h, fallbackIdx) => {
    const idxStr = String(h.index ?? fallbackIdx).toLowerCase();
    const eventLower = h.event.toLowerCase();
    const typeLower = h.type.toLowerCase();
    const targetLower = h.target.toLowerCase();
    return !excluded.some(
      (token) =>
        idxStr === token ||
        eventLower === token ||
        typeLower === token ||
        targetLower.includes(token),
    );
  });
}

/**
 * Computes aggregate counts of configured webhook and shell hooks grouped by event.
 */
export function summarizeNotifyList(hooks: NotifyHook[]): NotifyListSummaryStats {
  let webhookCount = 0;
  let shellCount = 0;
  const events: Record<string, number> = {};
  for (const h of hooks) {
    if (h.type === "webhook") webhookCount += 1;
    else shellCount += 1;
    events[h.event] = (events[h.event] ?? 0) + 1;
  }
  return {
    total: hooks.length,
    webhookCount,
    shellCount,
    eventCount: Object.keys(events).length,
    events,
  };
}

/**
 * Formats notification hooks as a GitHub-Flavored Markdown report.
 */
export function formatNotifyListMarkdown(
  hooks: Array<NotifyHook & { index?: number }>,
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeNotifyList(hooks);
  const lines: string[] = [
    "## mcpman Notification Hooks Report",
    "",
    `- **Total Hooks:** \`${summary.total}\``,
    `- **Webhooks:** \`${summary.webhookCount}\``,
    `- **Shell Hooks:** \`${summary.shellCount}\``,
    `- **Distinct Events:** \`${summary.eventCount}\``,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (hooks.length === 0) {
    lines.push("_No hooks configured._", "");
    return `${lines.join("\n")}\n`;
  }

  lines.push("| Index | Event | Type | Target |", "|---:|---|---|---|");
  hooks.forEach((h, idx) => {
    const slot = h.index ?? idx;
    lines.push(
      `| \`${slot}\` | \`${escapeNotifyMdCell(h.event)}\` | \`${escapeNotifyMdCell(h.type)}\` | \`${escapeNotifyMdCell(h.target)}\` |`,
    );
  });
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Writes a notify list report payload to disk, creating missing parent directories.
 */
export function writeNotifyReportFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

export function buildNotifyListJson(hooks: Array<NotifyHook & { index?: number }>): {
  count: number;
  hooks: NotifyListEntry[];
} {
  return {
    count: hooks.length,
    hooks: hooks.map((h, idx) => ({
      index: h.index ?? idx,
      event: h.event,
      type: h.type,
      target: h.target,
    })),
  };
}

const listCmd = defineCommand({
  meta: { name: "list", description: "List all configured hooks" },
  args: {
    exclude: {
      type: "string",
      description: "Comma-separated indices, events, types, or target substrings to exclude",
    },
    json: { type: "boolean", description: "Output as JSON", default: false },
    markdown: {
      type: "boolean",
      description: "Output as GitHub-Flavored Markdown report",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Output only aggregate webhook/shell counts",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write JSON, Markdown, or summary report to a file",
    },
  },
  run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath =
      typeof args.output === "string" ? args.output.trim() || undefined : undefined;

    if (asJson && asMarkdown) {
      console.error(`${pc.red("✗")} Cannot combine --json and --markdown.`);
      process.exit(1);
    }

    const indexed: NotifyListEntry[] = listHooks().map((h, index) => ({
      index,
      event: h.event,
      type: h.type,
      target: h.target,
    }));
    const hooks = filterNotifyList(indexed, args.exclude as string | undefined);

    if (asMarkdown) {
      const md = formatNotifyListMarkdown(hooks, { summaryOnly });
      if (outputPath) {
        const written = writeNotifyReportFile(outputPath, md);
        console.log(pc.dim(`  Notify Markdown report written to ${written}`));
      } else {
        process.stdout.write(md);
      }
      return;
    }

    if (asJson || summaryOnly) {
      const payload = summaryOnly ? summarizeNotifyList(hooks) : buildNotifyListJson(hooks);
      const jsonText = JSON.stringify(payload, null, 2);
      if (outputPath) {
        const written = writeNotifyReportFile(outputPath, jsonText);
        if (!asJson) {
          console.log(pc.dim(`  Notify summary report written to ${written}`));
          return;
        }
      }
      console.log(jsonText);
      return;
    }

    if (outputPath) {
      const written = writeNotifyReportFile(outputPath, formatNotifyListMarkdown(hooks));
      console.log(pc.dim(`  Notify Markdown report written to ${written}`));
      return;
    }

    if (hooks.length === 0) {
      console.log(
        pc.dim(
          "\n  No hooks configured. Use `mcpman notify add --event <event> --webhook <url>`.\n",
        ),
      );
      return;
    }
    console.log(pc.bold("\n  mcpman notify hooks\n"));
    console.log(pc.dim(`  ${"─".repeat(60)}`));
    for (const h of hooks) {
      const typeLabel = h.type === "webhook" ? pc.blue("webhook") : pc.magenta("shell");
      console.log(
        `  ${pc.dim(`[${h.index}]`)}  ${pc.bold(h.event.padEnd(12))}  ${typeLabel}  ${pc.dim(h.target)}`,
      );
    }
    console.log(pc.dim(`  ${"─".repeat(60)}\n`));
  },
});

const testCmd = defineCommand({
  meta: { name: "test", description: "Fire a test event to all matching hooks" },
  args: {
    event: {
      type: "positional",
      description: `Event to test (${VALID_EVENTS.join(", ")})`,
      required: true,
    },
  },
  async run({ args }) {
    const event = args.event as HookEvent;
    if (!VALID_EVENTS.includes(event)) {
      console.error(`${pc.red("✗")} Invalid event "${event}". Valid: ${VALID_EVENTS.join(", ")}`);
      process.exit(1);
    }

    const hooks = listHooks().filter((h) => h.event === event);
    if (hooks.length === 0) {
      console.log(pc.dim(`\n  No hooks configured for event "${event}".\n`));
      return;
    }

    console.log(pc.cyan(`\n  Firing test event: ${pc.bold(event)} (${hooks.length} hook(s))...\n`));

    try {
      await fireEvent(event, { test: true, timestamp: new Date().toISOString() });
      console.log(`${pc.green("✓")} Test event fired\n`);
    } catch (err) {
      console.error(`${pc.red("✗")} ${String(err)}`);
      process.exit(1);
    }
  },
});

// ── Main command ──────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "notify",
    description: "Manage event webhooks and shell hooks",
  },
  subCommands: {
    add: addCmd,
    remove: removeCmd,
    list: listCmd,
    test: testCmd,
  },
});
