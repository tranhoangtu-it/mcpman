/**
 * export-command.ts
 * CLI command: `mcpman export [output-file]`
 * Creates a portable JSON bundle of mcpman config, lockfile, vault, and plugins.
 */

import fs from "node:fs";
import path from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { type ExportBundle, createExportBundle } from "../core/export-import-service.js";

const DEFAULT_OUTPUT = "mcpman-export.json";

export interface ExportSummary {
  outputFile: string | null;
  serverCount: number;
  configKeys: number;
  includeVault: boolean;
  pluginCount: number;
}

export function buildExportSummary(
  bundle: ExportBundle,
  outputFile: string | null = null,
): ExportSummary {
  return {
    outputFile,
    serverCount: Object.keys(bundle.lockfile.servers).length,
    configKeys: Object.keys(bundle.config).length,
    includeVault: Boolean(bundle.vault),
    pluginCount: bundle.plugins?.length ?? 0,
  };
}

export default defineCommand({
  meta: {
    name: "export",
    description: "Export mcpman config, lockfile, vault, and plugins to a portable JSON file",
  },
  args: {
    output: {
      type: "positional",
      description: `Output file path (default: ${DEFAULT_OUTPUT})`,
      required: false,
    },
    "no-vault": {
      type: "boolean",
      description: "Exclude encrypted vault from export",
      default: false,
    },
    "no-plugins": {
      type: "boolean",
      description: "Exclude plugin list from export",
      default: false,
    },
    stdout: {
      type: "boolean",
      description: "Write portable JSON bundle to stdout instead of creating a file",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output export summary as machine-readable JSON",
      default: false,
    },
  },
  run({ args }) {
    const bundle = createExportBundle({
      includeVault: !args["no-vault"],
      includePlugins: !args["no-plugins"],
    });

    if (args.stdout) {
      console.log(JSON.stringify(bundle, null, 2));
      return;
    }

    const outputFile = (args.output as string) || DEFAULT_OUTPUT;
    const outputPath = path.resolve(outputFile);
    const summary = buildExportSummary(bundle, outputPath);

    fs.writeFileSync(outputPath, JSON.stringify(bundle, null, 2), "utf-8");

    if (args.json) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }

    console.log(`${pc.green("✓")} Exported to ${pc.bold(outputFile)}`);
    console.log(pc.dim(`  Config keys: ${summary.configKeys}`));
    console.log(pc.dim(`  Servers: ${summary.serverCount}`));
    console.log(pc.dim(`  Vault: ${summary.includeVault ? "included" : "excluded"}`));
    console.log(pc.dim(`  Plugins: ${summary.pluginCount}`));
  },
});
