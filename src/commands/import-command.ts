/**
 * import-command.ts
 * CLI command: `mcpman import <file>`
 * Restores mcpman config, lockfile, vault, and plugins from an export bundle,
 * with optional `--server`, `--exclude`, and `--merge` controls.
 */

import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import pc from "picocolors";
import {
  type ExportBundle,
  type ImportSummary,
  filterExportBundle,
  importBundle,
  validateBundle,
} from "../core/export-import-service.js";
import { parseDoctorExcludeList } from "./doctor.js";

export interface ImportCommandReport {
  file: string;
  dryRun: boolean;
  sourceVersion: string;
  exportedAt: string;
  configKeys: number;
  servers: number;
  vaultIncluded: boolean;
  plugins: number;
  applied?: ImportSummary;
}

export function buildImportReport(
  filePath: string,
  bundle: ExportBundle,
  dryRun: boolean,
  applied?: ImportSummary,
): ImportCommandReport {
  return {
    file: filePath,
    dryRun,
    sourceVersion: bundle.mcpmanVersion,
    exportedAt: bundle.exportedAt,
    configKeys: Object.keys(bundle.config).length,
    servers: Object.keys(bundle.lockfile.servers).length,
    vaultIncluded: Boolean(bundle.vault),
    plugins: bundle.plugins?.length ?? 0,
    ...(applied ? { applied } : {}),
  };
}

function failImport(message: string, asJson: boolean): never {
  if (asJson) {
    console.log(JSON.stringify({ error: message }, null, 2));
  } else {
    console.error(`${pc.red("✗")} ${message}`);
  }
  return process.exit(1);
}

export default defineCommand({
  meta: {
    name: "import",
    description: "Import mcpman config, lockfile, vault, and plugins from an export file",
  },
  args: {
    file: {
      type: "positional",
      description: "Path to mcpman export JSON file",
      required: true,
    },
    server: {
      type: "string",
      description: "Comma-separated server name(s) to import from the bundle",
    },
    exclude: {
      type: "string",
      description: "Comma-separated server name(s) to exclude from the import",
    },
    merge: {
      type: "boolean",
      description: "Merge imported entries with existing config, lockfile, and vault",
      default: false,
    },
    yes: {
      type: "boolean",
      description: "Skip confirmation prompts",
      default: false,
    },
    "dry-run": {
      type: "boolean",
      description: "Preview import without applying changes",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output import report or errors as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const filePath = path.resolve(args.file as string);

    if (!fs.existsSync(filePath)) {
      failImport(`File not found: ${filePath}`, asJson);
    }

    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    } catch {
      failImport(`Invalid JSON in ${filePath}`, asJson);
    }

    const error = validateBundle(raw);
    if (error) {
      failImport(`Invalid export bundle: ${error}`, asJson);
    }

    const servers = parseDoctorExcludeList(args.server as string | undefined);
    const excludeServers = parseDoctorExcludeList(args.exclude as string | undefined);
    const merge = Boolean(args.merge);
    const bundle = filterExportBundle(raw as ExportBundle, {
      ...(servers.length > 0 ? { servers } : {}),
      ...(excludeServers.length > 0 ? { excludeServers } : {}),
    });
    const isDryRun = Boolean(args["dry-run"]);
    const baseReport = buildImportReport(filePath, bundle, isDryRun);

    if (!asJson) {
      console.log("");
      console.log(pc.bold(merge ? "Import summary (merge mode):" : "Import summary:"));
      console.log(pc.dim(`  Source version: mcpman ${baseReport.sourceVersion}`));
      console.log(pc.dim(`  Exported at: ${baseReport.exportedAt}`));
      console.log(`  Config keys: ${pc.cyan(String(baseReport.configKeys))}`);
      console.log(`  Servers: ${pc.cyan(String(baseReport.servers))}`);
      console.log(
        `  Vault: ${baseReport.vaultIncluded ? pc.green("included") : pc.dim("not included")}`,
      );
      console.log(`  Plugins: ${pc.cyan(String(baseReport.plugins))}`);
      console.log("");
    }

    if (isDryRun) {
      if (asJson) {
        console.log(JSON.stringify(baseReport, null, 2));
      } else {
        console.log(pc.yellow("  [dry-run] No changes applied."));
      }
      return;
    }

    if (!args.yes) {
      if (asJson) {
        failImport("Pass --yes alongside --json when applying an import", true);
      }
      const confirmed = await p.confirm({
        message: merge
          ? "This will merge imported config and lockfile entries into existing state. Continue?"
          : "This will overwrite existing config and lockfile. Continue?",
        initialValue: false,
      });

      if (p.isCancel(confirmed) || !confirmed) {
        p.cancel("Import cancelled.");
        return;
      }
    }

    const summary = importBundle(bundle, { dryRun: false, merge });
    if (asJson) {
      console.log(JSON.stringify(buildImportReport(filePath, bundle, false, summary), null, 2));
      return;
    }

    console.log(`${pc.green("✓")} Import complete`);
    console.log(pc.dim(`  Config keys restored: ${summary.configKeys}`));
    console.log(pc.dim(`  Servers restored: ${summary.servers}`));
    console.log(pc.dim(`  Vault: ${summary.vaultImported ? "restored" : "skipped"}`));
    console.log(pc.dim(`  Plugins installed: ${summary.pluginsInstalled}`));
  },
});
