/**
 * template.ts
 * `mcpman template` — install templates saved at ~/.mcpman/templates/
 * Sub-actions: save, apply, list, delete
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import {
  applyTemplate,
  deleteTemplate,
  listTemplates,
  loadTemplate,
  saveTemplate,
} from "../core/template-service.js";

// ── Sub-commands ──────────────────────────────────────────────────────────────

const saveCmd = defineCommand({
  meta: { name: "save", description: "Save current lockfile servers as a named template" },
  args: {
    name: { type: "positional", description: "Template name", required: true },
    description: {
      type: "string",
      description: "Optional description for the template",
    },
  },
  run({ args }) {
    try {
      saveTemplate(args.name, { description: args.description });
      const tmpl = loadTemplate(args.name);
      const count = tmpl?.servers.length ?? 0;
      console.log(
        `${pc.green("✓")} Template ${pc.cyan(pc.bold(args.name))} saved (${count} server${count !== 1 ? "s" : ""})`,
      );
    } catch (err) {
      console.error(`${pc.red("✗")} ${String(err)}`);
      process.exit(1);
    }
  },
});

const applyCmd = defineCommand({
  meta: { name: "apply", description: "Print install commands for a template" },
  args: {
    name: { type: "positional", description: "Template name", required: true },
  },
  run({ args }) {
    let commands: string[];
    try {
      commands = applyTemplate(args.name);
    } catch (err) {
      console.error(`${pc.red("✗")} ${String(err)}`);
      process.exit(1);
    }

    if (commands.length === 0) {
      console.log(pc.dim(`\n  Template "${args.name}" has no servers.\n`));
      return;
    }

    console.log(pc.bold(`\n  Template: ${pc.cyan(args.name)}\n`));
    console.log(pc.dim("  Run the following commands to install all servers:\n"));
    for (const cmd of commands) {
      console.log(`  ${pc.green("$")} ${cmd}`);
    }
    console.log();
  },
});

export interface TemplateListEntry {
  name: string;
  description: string;
  serverCount: number;
  servers: string[];
}

export interface TemplateListItemInput {
  name: string;
  description?: string;
  servers?: Array<{ name: string }>;
}

export interface TemplateListSummaryStats {
  total: number;
  totalServers: number;
  uniqueServers: number;
}

function escapeTemplateMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Parses a comma-separated `--exclude` string into normalized lowercase tokens.
 */
export function parseTemplateExcludes(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Filters templates by case-insensitive exact template name or member server substring exclusions.
 */
export function filterTemplateList<T extends TemplateListItemInput>(
  templates: T[],
  excludeRaw?: string,
): T[] {
  const excluded = parseTemplateExcludes(excludeRaw);
  if (excluded.length === 0) return templates;
  return templates.filter((t) => {
    const nameLower = t.name.toLowerCase();
    const serversLower = (t.servers ?? []).map((s) => s.name.toLowerCase());
    return !excluded.some(
      (token) => nameLower === token || serversLower.some((srv) => srv.includes(token)),
    );
  });
}

/**
 * Summarizes template counts, total server assignments, and distinct servers.
 */
export function summarizeTemplateList(
  templates: TemplateListItemInput[],
): TemplateListSummaryStats {
  let totalServers = 0;
  const unique = new Set<string>();
  for (const t of templates) {
    const list = t.servers ?? [];
    totalServers += list.length;
    for (const s of list) {
      const normalized = s.name.trim().toLowerCase();
      if (normalized) unique.add(normalized);
    }
  }
  return {
    total: templates.length,
    totalServers,
    uniqueServers: unique.size,
  };
}

/**
 * Formats templates as a GitHub-Flavored Markdown report.
 */
export function formatTemplateListMarkdown(
  templates: TemplateListItemInput[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeTemplateList(templates);
  const lines: string[] = [
    "## mcpman Templates Report",
    "",
    `- **Total Templates:** \`${summary.total}\``,
    `- **Total Server Assignments:** \`${summary.totalServers}\``,
    `- **Unique Servers:** \`${summary.uniqueServers}\``,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (templates.length === 0) {
    lines.push("_No templates saved._", "");
    return `${lines.join("\n")}\n`;
  }

  lines.push("| Template | Servers | Description | Members |", "|---|---:|---|---|");
  for (const t of templates) {
    const members = (t.servers ?? []).map((s) => s.name).sort();
    const joined =
      members.length > 0 ? members.map((s) => `\`${escapeTemplateMdCell(s)}\``).join(", ") : "—";
    const desc = t.description ? escapeTemplateMdCell(t.description) : "—";
    lines.push(`| \`${escapeTemplateMdCell(t.name)}\` | ${members.length} | ${desc} | ${joined} |`);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Writes a template report payload to disk, creating missing parent directories.
 */
export function writeTemplateReportFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

export function buildTemplateListJson(templates: TemplateListItemInput[]): {
  count: number;
  templates: TemplateListEntry[];
} {
  return {
    count: templates.length,
    templates: templates.map((t) => ({
      name: t.name,
      description: t.description ?? "",
      serverCount: t.servers?.length ?? 0,
      servers: (t.servers ?? []).map((s) => s.name),
    })),
  };
}

const listCmd = defineCommand({
  meta: { name: "list", description: "List all saved templates" },
  args: {
    exclude: {
      type: "string",
      description: "Comma-separated template names or server substrings to exclude",
    },
    json: { type: "boolean", description: "Output as JSON", default: false },
    markdown: {
      type: "boolean",
      description: "Output as GitHub-Flavored Markdown report",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Output only aggregate template and server counts",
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

    const loaded = listTemplates().map((name) => {
      const tmpl = loadTemplate(name);
      return tmpl ?? { name, description: "", servers: [] };
    });
    const templates = filterTemplateList(loaded, args.exclude as string | undefined);

    if (asMarkdown) {
      const md = formatTemplateListMarkdown(templates, { summaryOnly });
      if (outputPath) {
        const written = writeTemplateReportFile(outputPath, md);
        console.log(pc.dim(`  Template Markdown report written to ${written}`));
      } else {
        process.stdout.write(md);
      }
      return;
    }

    if (asJson || summaryOnly) {
      const payload = summaryOnly
        ? summarizeTemplateList(templates)
        : buildTemplateListJson(templates);
      const jsonText = JSON.stringify(payload, null, 2);
      if (outputPath) {
        const written = writeTemplateReportFile(outputPath, jsonText);
        if (!asJson) {
          console.log(pc.dim(`  Template summary report written to ${written}`));
          return;
        }
      }
      console.log(jsonText);
      return;
    }

    if (outputPath) {
      const written = writeTemplateReportFile(outputPath, formatTemplateListMarkdown(templates));
      console.log(pc.dim(`  Template Markdown report written to ${written}`));
      return;
    }

    if (templates.length === 0) {
      console.log(pc.dim("\n  No templates saved. Use `mcpman template save <name>`.\n"));
      return;
    }
    console.log(pc.bold("\n  mcpman templates\n"));
    console.log(pc.dim(`  ${"─".repeat(50)}`));
    for (const tmpl of templates) {
      const count = tmpl.servers.length;
      const desc = tmpl.description ? pc.dim(`  — ${tmpl.description}`) : "";
      console.log(
        `  ${pc.cyan(pc.bold(tmpl.name.padEnd(20)))}  ${pc.dim(`${count} server${count !== 1 ? "s" : ""}`)}${desc}`,
      );
    }
    console.log(pc.dim(`  ${"─".repeat(50)}\n`));
  },
});

const deleteCmd = defineCommand({
  meta: { name: "delete", description: "Delete a saved template" },
  args: {
    name: { type: "positional", description: "Template name", required: true },
  },
  run({ args }) {
    const existing = listTemplates();
    if (!existing.includes(args.name)) {
      console.error(`${pc.red("✗")} Template "${args.name}" does not exist.`);
      process.exit(1);
    }
    deleteTemplate(args.name);
    console.log(`${pc.green("✓")} Template ${pc.cyan(args.name)} deleted`);
  },
});

// ── Main command ──────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "template",
    description: "Manage install templates",
  },
  subCommands: {
    save: saveCmd,
    apply: applyCmd,
    list: listCmd,
    delete: deleteCmd,
  },
});
