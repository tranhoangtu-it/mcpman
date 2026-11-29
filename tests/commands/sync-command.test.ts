import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clack/prompts", () => ({
  intro: vi.fn(),
  outro: vi.fn(),
  spinner: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
  confirm: vi.fn(),
  isCancel: vi.fn(() => false),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() },
}));

vi.mock("../../src/core/lockfile.js", () => ({
  readLockfile: vi.fn(),
}));

vi.mock("../../src/core/sync-engine.js", () => ({
  getClientConfigs: vi.fn(),
  applySyncActions: vi.fn(),
}));

import { readLockfile } from "../../src/core/lockfile.js";
import { applySyncActions, getClientConfigs } from "../../src/core/sync-engine.js";
import syncCommand, { buildSyncJsonReport } from "../../src/commands/sync.js";

describe("sync command --json and --exit-code enhancements (v2.18.0)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("buildSyncJsonReport summarizes action counts and inSync status cleanly", () => {
    const clean = buildSyncJsonReport({
      source: "lockfile",
      dryRun: true,
      actions: [{ server: "fetch", client: "cursor", action: "ok" }],
    });
    expect(clean.inSync).toBe(true);
    expect(clean.counts).toEqual({ add: 0, remove: 0, extra: 0, ok: 1 });

    const drifted = buildSyncJsonReport({
      source: "cursor",
      dryRun: false,
      actions: [
        { server: "fetch", client: "vscode", action: "add" },
        { server: "old", client: "vscode", action: "remove" },
      ],
      result: { applied: 1, removed: 1, failed: 0, errors: [] },
    });
    expect(drifted.inSync).toBe(false);
    expect(drifted.counts).toEqual({ add: 1, remove: 1, extra: 0, ok: 0 });
    expect(drifted.applied).toBe(1);
    expect(drifted.removed).toBe(1);
  });

  it("emits clean JSON for --dry-run --json --exit-code and applies --json non-interactively", async () => {
    vi.mocked(readLockfile).mockReturnValue({
      lockfileVersion: 1,
      servers: {
        fetch: {
          version: "1.0.0",
          source: "npm",
          resolved: "mcp-server-fetch",
          envVars: [],
          installedAt: "",
          clients: ["cursor"],
        },
      },
    });
    vi.mocked(getClientConfigs).mockResolvedValue({
      configs: new Map([["cursor", { servers: {} }]]),
      handlers: new Map(),
    });
    vi.mocked(applySyncActions).mockResolvedValue({
      applied: 1,
      removed: 0,
      failed: 0,
      errors: [],
    });

    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });
    const exitCodes: Array<number | undefined> = [];
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      exitCodes.push(code);
      throw new Error(`exit:${code}`);
    }) as never);

    try {
      await expect(
        syncCommand.run?.({
          args: { "dry-run": true, remove: false, yes: false, "exit-code": true, json: true, _: [] },
        } as never),
      ).rejects.toThrow("exit:1");

      const dryPayload = JSON.parse(logs[0] ?? "{}") as {
        dryRun: boolean;
        inSync: boolean;
        counts: { add: number };
      };
      expect(dryPayload.dryRun).toBe(true);
      expect(dryPayload.inSync).toBe(false);
      expect(dryPayload.counts.add).toBe(1);

      await expect(
        syncCommand.run?.({
          args: {
            "dry-run": false,
            remove: false,
            yes: false,
            "exit-code": false,
            json: true,
            _: [],
          },
        } as never),
      ).rejects.toThrow("exit:0");

      const applyPayload = JSON.parse(logs[1] ?? "{}") as { applied: number; failed: number };
      expect(applyPayload.applied).toBe(1);
      expect(applyPayload.failed).toBe(0);
      expect(exitCodes).toEqual([1, 0]);
    } finally {
      logSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });
});
