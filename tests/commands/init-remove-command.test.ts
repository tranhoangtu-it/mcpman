/**
 * init-remove-command.test.ts
 * Unit tests for pure JSON builders and --json flags added to init & remove in v2.28.0.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import initCommand, { buildInitReportJson } from "../../src/commands/init.js";
import removeCommand, {
  buildRemoveReportJson,
  formatRemoveMarkdown,
  summarizeRemoveReport,
  writeRemoveOutput,
} from "../../src/commands/remove.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("init & remove JSON builders (v2.28.0)", () => {
  it("builds InitReportJson cleanly without mutating caller arrays", () => {
    expect(APP_VERSION).toBe("2.67.0");
    const clients = ["cursor", "claude-code"];
    const servers = ["filesystem", "github"];
    const report = buildInitReportJson({
      lockfilePath: "/tmp/project/mcpman.lock",
      overwritten: true,
      detectedClients: 2,
      importedClients: clients,
      importedServers: servers,
      importedCount: 2,
    });

    expect(report).toEqual({
      lockfilePath: "/tmp/project/mcpman.lock",
      overwritten: true,
      detectedClients: 2,
      importedClients: ["cursor", "claude-code"],
      importedServers: ["filesystem", "github"],
      importedCount: 2,
    });

    report.importedClients.push("zed");
    report.importedServers.push("postgres");
    expect(clients).toEqual(["cursor", "claude-code"]);
    expect(servers).toEqual(["filesystem", "github"]);
  });

  it("builds RemoveReportJson cleanly for both partial-failure and clean outcomes", () => {
    const targets = ["cursor", "vscode"];
    const removed = ["cursor"];
    const errs = ["VS Code: permission denied"];
    const partial = buildRemoveReportJson({
      server: "postgres",
      found: true,
      targetClients: targets,
      removedFrom: removed,
      errors: errs,
    });

    expect(partial).toEqual({
      server: "postgres",
      found: true,
      targetClients: ["cursor", "vscode"],
      removedFrom: ["cursor"],
      errors: ["VS Code: permission denied"],
    });

    partial.removedFrom.push("vscode");
    expect(removed).toEqual(["cursor"]);
  });

  it("registers boolean --json flags defaulting to false on init and remove", () => {
    const initArgs = initCommand.args as Record<string, { type: string; default?: boolean }>;
    const removeArgs = removeCommand.args as Record<
      string,
      { type: string; default?: boolean; alias?: string }
    >;
    expect(initArgs.json?.type).toBe("boolean");
    expect(initArgs.json?.default).toBe(false);
    expect(removeArgs.json?.type).toBe("boolean");
    expect(removeArgs.json?.default).toBe(false);
    expect(removeArgs.markdown?.type).toBe("boolean");
    expect(removeArgs.markdown?.default).toBe(false);
    expect(removeArgs.output?.type).toBe("string");
    expect(removeArgs.output?.alias).toBe("o");
    expect(removeArgs["summary-only"]?.type).toBe("boolean");
    expect(removeArgs["summary-only"]?.default).toBe(false);
  });

  it("summarizes, formats GFM Markdown (including --summary-only) and writes remove reports cleanly (v2.57.0)", () => {
    const removed = buildRemoveReportJson({
      server: "postgres",
      found: true,
      targetClients: ["cursor", "vscode"],
      removedFrom: ["cursor", "vscode"],
      errors: [],
    });
    expect(summarizeRemoveReport(removed)).toEqual({
      server: "postgres",
      found: true,
      targetCount: 2,
      removedCount: 2,
      errorCount: 0,
      status: "removed",
    });

    const partial = buildRemoveReportJson({
      server: "pipe|srv",
      found: true,
      targetClients: ["cursor", "vscode"],
      removedFrom: ["cursor"],
      errors: ["VS Code: EACCES | locked"],
    });
    expect(summarizeRemoveReport(partial).status).toBe("partial");
    const fullMd = formatRemoveMarkdown(partial);
    expect(fullMd).toContain("## mcpman Remove Report");
    expect(fullMd).toContain("`pipe\\|srv`");
    expect(fullMd).toContain("| `cursor` | `removed` | Removed cleanly |");
    expect(fullMd).toContain("| `vscode` | `failed` | VS Code: EACCES \\| locked |");

    const summaryOnlyMd = formatRemoveMarkdown(partial, { summaryOnly: true });
    expect(summaryOnlyMd).toContain("- **Removed Clients:** `1/2`");
    expect(summaryOnlyMd).not.toContain("| Client |");

    const notFound = buildRemoveReportJson({
      server: "missing",
      found: false,
      targetClients: [],
      removedFrom: [],
      errors: ['Server "missing" is not installed.'],
    });
    expect(summarizeRemoveReport(notFound).status).toBe("not_found");
    expect(formatRemoveMarkdown(notFound)).toContain("### Errors");

    const dir = mkdtempSync(join(tmpdir(), "mcpman-remove-out-"));
    try {
      const outPath = join(dir, "nested", "remove-report.md");
      writeRemoveOutput(outPath, fullMd);
      expect(readFileSync(outPath, "utf-8")).toBe(`${fullMd}\n`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
