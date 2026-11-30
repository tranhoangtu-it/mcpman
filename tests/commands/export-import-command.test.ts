/**
 * export-import-command.test.ts
 * Tests pure export/import command report builders added in v2.19.0.
 */

import { describe, expect, it } from "vitest";
import exportCommand, { buildExportSummary, parseExportFormat } from "../../src/commands/export-command.js";
import importCommand, { buildImportReport } from "../../src/commands/import-command.js";
import type { ExportBundle } from "../../src/core/export-import-service.js";

const SAMPLE_BUNDLE: ExportBundle = {
  mcpmanVersion: "2.19.0",
  exportedAt: "2026-11-29T17:30:00.000Z",
  config: { defaultClient: "cursor", logLevel: "info" },
  lockfile: {
    lockfileVersion: 1,
    servers: {
      filesystem: { version: "1.0.0", source: "npm" },
      github: { version: "1.2.0", source: "npm" },
    },
  },
  vault: { version: 1, servers: {} } as unknown as ExportBundle["vault"],
  plugins: [{ name: "custom-reg", url: "https://example.com" }],
};

describe("export/import JSON report helpers (v2.19.0)", () => {
  it("builds export summary cleanly with optional output path", () => {
    const fileSummary = buildExportSummary(SAMPLE_BUNDLE, "/tmp/out.json");
    expect(fileSummary).toEqual({
      outputFile: "/tmp/out.json",
      serverCount: 2,
      configKeys: 2,
      includeVault: true,
      pluginCount: 1,
    });

    const stdoutSummary = buildExportSummary(
      { ...SAMPLE_BUNDLE, vault: undefined, plugins: undefined },
      null,
    );
    expect(stdoutSummary.outputFile).toBeNull();
    expect(stdoutSummary.includeVault).toBe(false);
    expect(stdoutSummary.pluginCount).toBe(0);
  });

  it("builds dry-run and applied import JSON reports cleanly", () => {
    const dryReport = buildImportReport("/tmp/in.json", SAMPLE_BUNDLE, true);
    expect(dryReport).toEqual({
      file: "/tmp/in.json",
      dryRun: true,
      sourceVersion: "2.19.0",
      exportedAt: "2026-11-29T17:30:00.000Z",
      configKeys: 2,
      servers: 2,
      vaultIncluded: true,
      plugins: 1,
    });
    expect(dryReport.applied).toBeUndefined();

    const appliedReport = buildImportReport("/tmp/in.json", SAMPLE_BUNDLE, false, {
      configKeys: 2,
      servers: 2,
      vaultImported: true,
      pluginsInstalled: 1,
    });
    expect(appliedReport.dryRun).toBe(false);
    expect(appliedReport.applied).toEqual({
      configKeys: 2,
      servers: 2,
      vaultImported: true,
      pluginsInstalled: 1,
    });
  });

  it("validates export formats and exposes selective filtering and merge flags", () => {
    expect(parseExportFormat()).toBe("bundle");
    expect(parseExportFormat("MCP-SERVERS")).toBe("mcp-servers");
    expect(() => parseExportFormat("xml")).toThrow(/Invalid --format/);

    expect(exportCommand.args?.server?.type).toBe("string");
    expect(exportCommand.args?.exclude?.type).toBe("string");
    expect(exportCommand.args?.format?.default).toBe("bundle");
    expect(exportCommand.args?.["exit-code"]?.type).toBe("boolean");

    expect(importCommand.args?.server?.type).toBe("string");
    expect(importCommand.args?.exclude?.type).toBe("string");
    expect(importCommand.args?.merge?.type).toBe("boolean");
    expect(importCommand.args?.merge?.default).toBe(false);
  });
});
