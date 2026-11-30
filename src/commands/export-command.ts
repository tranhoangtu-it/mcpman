/**
 * export-command.ts
 * CLI command: `mcpman export [output-file]`
 * Creates a portable JSON bundle of mcpman config, lockfile, vault, and plugins
 * or a `.mcp.json` `{ mcpServers }` snapshot with selective server filtering.
 */

import fs from "node:fs";
import path from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import {
  type ExportBundle,
  buildPortableMcpServers,
  createExportBundle,
} from "../core/export-import-service.js";
import { parseDoctorExcludeList } from "./doctor.js";

const DEFAULT_OUTPUT = "mcpman-export.json";
const DEFAULT_MCP_OUTPUT = "mcp-servers.json";

export type ExportFormat = "bundle" | "mcp-servers";

export interface ExportSummary {
  outputFile: string | null;
  serverCount: number;
  configKeys: number;
  includeVault: boolean;
  pluginCount: number;
}

/** Validate and normalize the `--format` value for `mcpman export`. */
export function parseExportFormat(raw?: string): ExportFormat {
  if (!raw || raw.trim() === "") return "bundle";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "bundle" || normalized === "mcp-servers") {
    return normalized;
  }
  throw new Error(`Invalid --format "${raw}". Valid options: bundle, mcp-servers.`);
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
      description: `Output file path (default: ${DEFAULT_OUTPUT} or ${DEFAULT_MCP_OUTPUT})`,
      required: false,
    },
    server: {
      type: "string",
      description: "Comma-separated server name(s) to include in export",
    },
    exclude: {
      type: "string",
      description: "Comma-separated server name(s) to omit from export",
    },
    format: {
      type: "string",
      description: "Export format: bundle (default) or mcp-servers (.mcp.json)",
      default: "bundle",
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
      description: "Write portable JSON output to stdout instead of creating a file",
      default: false,
    },
    "exit-code": {
      type: "boolean",
      description: "Exit with code 1 when zero servers matched the export",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output export summary as machine-readable JSON",
      default: false,
    },
  },
  run({ args }) {
    const asJson = Boolean(args.json);
    const exitOnEmpty = Boolean(args["exit-code"] ?? (args as Record<string, unknown>).exitCode);

    let format: ExportFormat;
    try {
      format = parseExportFormat(args.format as string | undefined);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(`${pc.red("✗")} ${msg}`);
      }
      process.exit(1);
    }

    const servers = parseDoctorExcludeList(args.server as string | undefined);
    const excludeServers = parseDoctorExcludeList(args.exclude as string | undefined);
    const bundle = createExportBundle({
      includeVault: !args["no-vault"],
      includePlugins: !args["no-plugins"],
      ...(servers.length > 0 ? { servers } : {}),
      ...(excludeServers.length > 0 ? { excludeServers } : {}),
    });

    const isPortable = format === "mcp-servers";
    const portable = isPortable ? buildPortableMcpServers(bundle.lockfile) : null;
    const payload = portable ?? bundle;
    const serverCount = portable
      ? Object.keys(portable.mcpServers).length
      : Object.keys(bundle.lockfile.servers).length;

    if (args.stdout) {
      console.log(JSON.stringify(payload, null, 2));
      if (exitOnEmpty && serverCount === 0) process.exitCode = 1;
      return;
    }

    const defaultName = isPortable ? DEFAULT_MCP_OUTPUT : DEFAULT_OUTPUT;
    const outputFile = (args.output as string) || defaultName;
    const outputPath = path.resolve(outputFile);

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf-8");

    if (asJson) {
      const summary = buildExportSummary(bundle, outputPath);
      console.log(JSON.stringify({ ...summary, format }, null, 2));
      if (exitOnEmpty && serverCount === 0) process.exitCode = 1;
      return;
    }

    const summary = buildExportSummary(bundle, outputPath);
    console.log(`${pc.green("✓")} Exported (${format}) to ${pc.bold(outputFile)}`);
    if (!isPortable) {
      console.log(pc.dim(`  Config keys: ${summary.configKeys}`));
    }
    console.log(pc.dim(`  Servers: ${summary.serverCount}`));
    if (!isPortable) {
      console.log(pc.dim(`  Vault: ${summary.includeVault ? "included" : "excluded"}`));
      console.log(pc.dim(`  Plugins: ${summary.pluginCount}`));
    }

    if (exitOnEmpty && serverCount === 0) {
      process.exitCode = 1;
    }
  },
});
