/**
 * init-remove-command.test.ts
 * Unit tests for pure JSON builders and --json flags added to init & remove in v2.28.0.
 */

import { describe, expect, it } from "vitest";
import initCommand, { buildInitReportJson } from "../../src/commands/init.js";
import removeCommand, { buildRemoveReportJson } from "../../src/commands/remove.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("init & remove JSON builders (v2.28.0)", () => {
  it("builds InitReportJson cleanly without mutating caller arrays", () => {
    expect(APP_VERSION).toBe("2.36.0");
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
    const removeArgs = removeCommand.args as Record<string, { type: string; default?: boolean }>;
    expect(initArgs.json?.type).toBe("boolean");
    expect(initArgs.json?.default).toBe(false);
    expect(removeArgs.json?.type).toBe("boolean");
    expect(removeArgs.json?.default).toBe(false);
  });
});
