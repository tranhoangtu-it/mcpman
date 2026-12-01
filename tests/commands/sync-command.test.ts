import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import syncCommand, {
  buildSyncJsonReport,
  filterSyncActions,
  formatSyncMarkdown,
  writeSyncOutputFile,
} from "../../src/commands/sync.js";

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

  it("filterSyncActions excludes named servers and syncCommand exposes --exclude", async () => {
    expect(syncCommand.args?.exclude?.type).toBe("string");

    const sample = [
      { server: "fetch", client: "cursor" as const, action: "add" as const },
      { server: "ignored", client: "cursor" as const, action: "remove" as const },
    ];
    expect(filterSyncActions(sample, [])).toEqual(sample);
    expect(filterSyncActions(sample, ["  "])).toEqual(sample);
    expect(filterSyncActions(sample, [" ignored "])).toEqual([
      { server: "fetch", client: "cursor", action: "add" },
    ]);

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
        ignored: {
          version: "1.0.0",
          source: "npm",
          resolved: "mcp-server-ignored",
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

    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit:${code}`);
    }) as never);

    try {
      await expect(
        syncCommand.run?.({
          args: {
            "dry-run": true,
            remove: false,
            yes: false,
            "exit-code": false,
            exclude: " ignored ",
            json: true,
            _: [],
          },
        } as never),
      ).rejects.toThrow("exit:0");

      const payload = JSON.parse(logs[0] ?? "{}") as {
        counts: { add: number };
        actions: Array<{ server: string }>;
      };
      expect(payload.counts.add).toBe(1);
      expect(payload.actions.map((a) => a.server)).toEqual(["fetch"]);
    } finally {
      logSpy.mockRestore();
      exitSpy.mockRestore();
    }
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

  it("formats Markdown sync reports, summary-only output, and writes --output cleanly", async () => {
    expect(syncCommand.args?.markdown?.type).toBe("boolean");
    expect(syncCommand.args?.output?.alias).toBe("o");
    expect(syncCommand.args?.["summary-only"]?.type).toBe("boolean");

    const cleanReport = buildSyncJsonReport({
      source: "lockfile",
      dryRun: true,
      actions: [],
    });
    const cleanMd = formatSyncMarkdown(cleanReport);
    expect(cleanMd).toContain("## mcpman Sync Report");
    expect(cleanMd).toContain("- **Status:** `IN_SYNC`");
    expect(cleanMd).toContain("_No sync actions generated._");

    const appliedReport = buildSyncJsonReport({
      source: "cursor",
      dryRun: false,
      actions: [{ server: "fetch|v2", client: "vscode", action: "add" }],
      result: { applied: 1, removed: 0, failed: 0, errors: [] },
    });
    const fullMd = formatSyncMarkdown(appliedReport);
    expect(fullMd).toContain("- **Status:** `DRIFT_DETECTED`");
    expect(fullMd).toContain("- **Applied:** `1` added, `0` removed, `0` failed");
    expect(fullMd).toContain("| `fetch\\|v2` |");

    const summaryOnlyMd = formatSyncMarkdown(appliedReport, { summaryOnly: true });
    expect(summaryOnlyMd).toContain("- **Counts:** `+1` add");
    expect(summaryOnlyMd).not.toContain("| Server | Client |");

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

    const tmpRoot = mkdtempSync(join(tmpdir(), "mcpman-sync-out-"));
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit:${code}`);
    }) as never);

    try {
      const helperPath = writeSyncOutputFile(
        join(tmpRoot, "nested", "helper.txt"),
        "mcpman sync helper",
      );
      expect(readFileSync(helperPath, "utf-8")).toBe("mcpman sync helper\n");

      const outMd = join(tmpRoot, "reports", "sync.md");
      await expect(
        syncCommand.run?.({
          args: {
            "dry-run": true,
            remove: false,
            yes: false,
            "exit-code": true,
            json: false,
            markdown: true,
            output: outMd,
            "summary-only": false,
            _: [],
          },
        } as never),
      ).rejects.toThrow("exit:1");

      const writtenMd = readFileSync(outMd, "utf-8");
      expect(writtenMd).toContain("## mcpman Sync Report");
      expect(writtenMd).toContain("| `fetch` |");

      logs.length = 0;
      await expect(
        syncCommand.run?.({
          args: {
            "dry-run": true,
            remove: false,
            yes: false,
            "exit-code": false,
            json: true,
            markdown: false,
            "summary-only": true,
            _: [],
          },
        } as never),
      ).rejects.toThrow("exit:0");

      const summaryJson = JSON.parse(logs[0] ?? "{}") as {
        inSync: boolean;
        counts: { add: number };
        actions?: unknown;
      };
      expect(summaryJson.inSync).toBe(false);
      expect(summaryJson.counts.add).toBe(1);
      expect(summaryJson.actions).toBeUndefined();
    } finally {
      logSpy.mockRestore();
      exitSpy.mockRestore();
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
