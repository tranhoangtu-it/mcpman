import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/core/lockfile.js", () => ({
  readLockfile: vi.fn(),
  resolveLockfilePath: vi.fn(() => "/sandbox/mcpman.lock"),
}));

vi.mock("../../src/core/pin-service.js", () => ({
  getPinnedVersion: vi.fn(),
  isPinned: vi.fn(),
  listPins: vi.fn(),
  pinServer: vi.fn(),
  unpinServer: vi.fn(),
}));

vi.mock("../../src/core/rollback-service.js", () => ({
  listSnapshots: vi.fn(),
  readSnapshot: vi.fn(),
  restoreSnapshot: vi.fn(),
}));

import { readLockfile } from "../../src/core/lockfile.js";
import { getPinnedVersion, listPins, pinServer, unpinServer } from "../../src/core/pin-service.js";
import { listSnapshots, readSnapshot, restoreSnapshot } from "../../src/core/rollback-service.js";
import pinCommand, {
  filterPinList,
  formatPinListJson,
  formatPinListMarkdown,
  parsePinExcludes,
  resolveBatchPinTargets,
  summarizePinList,
  writePinReportOutput,
} from "../../src/commands/pin.js";
import rollbackCommand, {
  buildSnapshotListJson,
  filterSnapshotList,
  formatSnapshotListMarkdown,
  parseRollbackExcludes,
  summarizeSnapshotList,
  writeRollbackReportFile,
} from "../../src/commands/rollback.js";

describe("pin and rollback command enhancements (v2.17.0)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolveBatchPinTargets resolves sorted lockfile keys for --all or single server", () => {
    const lockfile = {
      servers: {
        zeta: { version: "2.0.0" },
        alpha: { version: "1.0.0" },
      },
    };
    expect(resolveBatchPinTargets(lockfile, { all: true })).toEqual(["alpha", "zeta"]);
    expect(resolveBatchPinTargets(lockfile, { server: " zeta " })).toEqual(["zeta"]);
    expect(resolveBatchPinTargets(lockfile, {})).toEqual([]);
  });

  it("formatPinListJson summarizes pinnedCount, totalServers, and installed versions", () => {
    const payload = formatPinListJson(
      { servers: { alpha: { version: "1.0.0" }, beta: { version: "2.1.0" } } },
      [{ server: "alpha", version: "1.0.0" }],
    );
    expect(payload).toEqual({
      pinnedCount: 1,
      totalServers: 2,
      servers: [{ server: "alpha", version: "1.0.0", installedVersion: "1.0.0" }],
    });
  });

  it("pin command supports --all --json, --list --json, and --unpin --all --json", async () => {
    vi.mocked(readLockfile).mockReturnValue({
      lockfileVersion: 1,
      servers: {
        github: { version: "1.2.0", source: "npm", resolved: "", envVars: [], installedAt: "" },
        fetch: { version: "0.9.0", source: "npm", resolved: "", envVars: [], installedAt: "" },
      },
    });
    vi.mocked(getPinnedVersion).mockReturnValue(null);
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });

    try {
      await pinCommand.run?.({
        args: { all: true, json: true, list: false, unpin: false, _: [] },
      } as never);
      expect(pinServer).toHaveBeenCalledWith("fetch", "0.9.0");
      expect(pinServer).toHaveBeenCalledWith("github", "1.2.0");
      const batchRes = JSON.parse(logs[0] ?? "{}") as {
        action: string;
        all: boolean;
        pinned: Array<{ server: string; version: string }>;
      };
      expect(batchRes.action).toBe("pin");
      expect(batchRes.all).toBe(true);
      expect(batchRes.pinned.map((p) => p.server)).toEqual(["fetch", "github"]);

      vi.mocked(listPins).mockReturnValue([{ server: "fetch", version: "0.9.0" }]);
      await pinCommand.run?.({
        args: { all: false, json: true, list: true, unpin: false, _: [] },
      } as never);
      const listRes = JSON.parse(logs[1] ?? "{}") as { pinnedCount: number; totalServers: number };
      expect(listRes.pinnedCount).toBe(1);
      expect(listRes.totalServers).toBe(2);

      await pinCommand.run?.({
        args: { all: true, json: true, list: false, unpin: true, _: [] },
      } as never);
      expect(unpinServer).toHaveBeenCalledWith("fetch");
      const unpinRes = JSON.parse(logs[2] ?? "{}") as { action: string; unpinned: string[] };
      expect(unpinRes.action).toBe("unpin");
      expect(unpinRes.unpinned).toEqual(["fetch"]);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("buildSnapshotListJson and rollback --list/--to --json emit structured JSON", async () => {
    const snapshots = [
      {
        index: 0,
        filename: "2026-11-29T00-00-00Z.json",
        createdAt: "2026-11-29T00:00:00Z",
        sizeBytes: 2048,
      },
    ];
    expect(buildSnapshotListJson(snapshots)).toEqual({
      count: 1,
      snapshots: [
        {
          index: 0,
          timestamp: "2026-11-29T00:00:00Z",
          filename: "2026-11-29T00-00-00Z.json",
          sizeBytes: 2048,
        },
      ],
    });

    vi.mocked(listSnapshots).mockReturnValue(snapshots);
    vi.mocked(readSnapshot).mockReturnValue(JSON.stringify({ lockfileVersion: 1, servers: {} }));
    vi.mocked(restoreSnapshot).mockReturnValue(true);

    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });
    try {
      await rollbackCommand.run?.({
        args: { list: true, yes: false, json: true, _: [] },
      } as never);
      const listed = JSON.parse(logs[0] ?? "{}") as { count: number };
      expect(listed.count).toBe(1);

      await rollbackCommand.run?.({
        args: { to: "0", list: false, yes: true, json: true, _: [] },
      } as never);
      expect(restoreSnapshot).toHaveBeenCalledWith(0, "/sandbox/mcpman.lock");
      const restored = JSON.parse(logs[1] ?? "{}") as { restored: boolean; index: number };
      expect(restored.restored).toBe(true);
      expect(restored.index).toBe(0);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("pin command supports --exclude, --markdown, --summary-only, -o/--output & conflict guard (v2.61.0)", async () => {
    expect([...parsePinExcludes(" alpha , , beta ")]).toEqual(["alpha", "beta"]);
    expect([...parsePinExcludes(["alpha,gamma", " beta "])]).toEqual(["alpha", "gamma", "beta"]);

    const lockfile = {
      servers: {
        alpha: { version: "1.0.0", source: "npm" as const, resolved: "", envVars: [], installedAt: "" },
        beta: { version: "2.1.0", source: "npm" as const, resolved: "", envVars: [], installedAt: "" },
        gamma: { version: "3.0.0", source: "npm" as const, resolved: "", envVars: [], installedAt: "" },
      },
    };
    expect(resolveBatchPinTargets(lockfile, { all: true, exclude: "beta" })).toEqual([
      "alpha",
      "gamma",
    ]);

    const rawPins = [
      { server: "alpha", version: "1.0.0" },
      { server: "beta", version: "2.0.0" },
      { server: "orphan", version: "0.5.0" },
    ];
    const filtered = filterPinList(rawPins, "orphan");
    expect(filtered.map((p) => p.server)).toEqual(["alpha", "beta"]);

    expect(summarizePinList(lockfile, rawPins)).toEqual({
      pinnedCount: 3,
      totalServers: 3,
      unpinnedCount: 1,
      driftCount: 1,
      missingFromLockfileCount: 1,
    });

    const mdFull = formatPinListMarkdown(lockfile, rawPins);
    expect(mdFull).toContain("# MCP Server Pins");
    expect(mdFull).toContain("| `beta` | `2.0.0` | `2.1.0` | drift |");
    expect(mdFull).toContain("| `orphan` | `0.5.0` | _not installed_ | missing |");

    const mdSummary = formatPinListMarkdown(lockfile, rawPins, { summaryOnly: true });
    expect(mdSummary).toContain("- **Pinned:** 3 / 3 (1 unpinned, 1 drift, 1 missing from lockfile)");
    expect(mdSummary).not.toContain("| Server |");

    vi.mocked(readLockfile).mockReturnValue({
      lockfileVersion: 1,
      servers: lockfile.servers,
    });
    vi.mocked(listPins).mockReturnValue(rawPins);
    vi.mocked(getPinnedVersion).mockReturnValue(null);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-pin-v261-"));
    const outFile = path.join(tmpDir, "reports", "pins.md");
    const logs: string[] = [];
    const errors: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation((msg) => {
      errors.push(String(msg));
    });
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

    try {
      await pinCommand.run?.({
        args: {
          list: true,
          markdown: true,
          exclude: "orphan",
          output: outFile,
          unpin: false,
          all: false,
          json: false,
          "summary-only": false,
          _: [],
        },
      } as never);
      expect(fs.existsSync(outFile)).toBe(true);
      const writtenMd = fs.readFileSync(outFile, "utf8");
      expect(writtenMd).toContain("| `alpha` | `1.0.0` | `1.0.0` | match |");
      expect(writtenMd).not.toContain("orphan");
      expect(logs[0]).toContain("Pin report written to");

      const directPath = writePinReportOutput(path.join(tmpDir, "extra.txt"), "ok");
      expect(fs.readFileSync(directPath, "utf8")).toBe("ok\n");

      await pinCommand.run?.({
        args: {
          list: true,
          json: true,
          "summary-only": true,
          unpin: false,
          all: false,
          markdown: false,
          _: [],
        },
      } as never);
      const sumJson = JSON.parse(logs[1] ?? "{}") as {
        pinnedCount: number;
        driftCount: number;
        missingFromLockfileCount: number;
      };
      expect(sumJson.pinnedCount).toBe(3);
      expect(sumJson.driftCount).toBe(1);
      expect(sumJson.missingFromLockfileCount).toBe(1);

      await pinCommand.run?.({
        args: { all: true, exclude: "beta", json: true, list: false, unpin: false, _: [] },
      } as never);
      expect(pinServer).toHaveBeenCalledWith("alpha", "1.0.0");
      expect(pinServer).toHaveBeenCalledWith("gamma", "3.0.0");
      expect(pinServer).not.toHaveBeenCalledWith("beta", expect.anything());

      await pinCommand.run?.({
        args: { all: true, unpin: true, exclude: "alpha,orphan", json: true, list: false, _: [] },
      } as never);
      expect(unpinServer).toHaveBeenCalledWith("beta");
      expect(unpinServer).not.toHaveBeenCalledWith("alpha");

      await pinCommand.run?.({
        args: { list: true, json: true, markdown: true, unpin: false, all: false, _: [] },
      } as never);
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errors[0]).toContain("cannot be used together");
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      exitSpy.mockRestore();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rollback command supports --exclude, --markdown, --summary-only, -o/--output & conflict guard (v2.62.0)", async () => {
    expect([...parseRollbackExcludes(" 0 , , snap-a ")]).toEqual(["0", "snap-a"]);

    const snapshots = [
      {
        index: 0,
        filename: "2026-12-03T06-00-00Z.json",
        createdAt: "2026-12-03T06:00:00Z",
        sizeBytes: 3072,
      },
      {
        index: 1,
        filename: "2026-12-02T12-00-00Z.json",
        createdAt: "2026-12-02T12:00:00Z",
        sizeBytes: 1024,
      },
      {
        index: 2,
        filename: "2026-12-01T09-00-00Z-corrupt.json",
        createdAt: "2026-12-01T09:00:00Z",
        sizeBytes: 512,
      },
    ];

    const filtered = filterSnapshotList(snapshots, "2,2026-12-02");
    expect(filtered.map((s) => s.index)).toEqual([0]);

    expect(summarizeSnapshotList(snapshots)).toEqual({
      count: 3,
      totalSizeBytes: 4608,
      latestTimestamp: "2026-12-03T06:00:00Z",
      oldestTimestamp: "2026-12-01T09:00:00Z",
    });
    expect(summarizeSnapshotList([])).toEqual({
      count: 0,
      totalSizeBytes: 0,
      latestTimestamp: null,
      oldestTimestamp: null,
    });

    const mdFull = formatSnapshotListMarkdown(snapshots);
    expect(mdFull).toContain("# Lockfile Rollback Snapshots");
    expect(mdFull).toContain("| `0` | `2026-12-03T06:00:00Z` | `2026-12-03T06-00-00Z.json` | 3KB |");
    const mdSummary = formatSnapshotListMarkdown(snapshots, { summaryOnly: true });
    expect(mdSummary).toContain("- **Snapshots:** 3 (5KB total, latest: 2026-12-03T06:00:00Z)");
    expect(mdSummary).not.toContain("| Index |");
    expect(formatSnapshotListMarkdown([])).toContain("_No rollback snapshots available._");

    vi.mocked(listSnapshots).mockReturnValue(snapshots);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-rollback-v262-"));
    const outMd = path.join(tmpDir, "reports", "rollback.md");
    const logs: string[] = [];
    const errors: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation((msg) => {
      errors.push(String(msg));
    });
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

    try {
      await rollbackCommand.run?.({
        args: {
          list: true,
          markdown: true,
          exclude: "corrupt",
          output: outMd,
          yes: false,
          json: false,
          "summary-only": false,
          _: [],
        },
      } as never);
      expect(fs.existsSync(outMd)).toBe(true);
      const written = fs.readFileSync(outMd, "utf8");
      expect(written).toContain("2026-12-03T06-00-00Z.json");
      expect(written).not.toContain("corrupt");
      expect(logs[0]).toContain("Rollback report written to");

      const rawPath = writeRollbackReportFile(path.join(tmpDir, "extra.txt"), "ok");
      expect(fs.readFileSync(rawPath, "utf8")).toBe("ok\n");

      await rollbackCommand.run?.({
        args: {
          list: true,
          json: true,
          "summary-only": true,
          exclude: "2",
          yes: false,
          markdown: false,
          _: [],
        },
      } as never);
      const sumJson = JSON.parse(logs[1] ?? "{}") as { count: number; totalSizeBytes: number };
      expect(sumJson.count).toBe(2);
      expect(sumJson.totalSizeBytes).toBe(4096);

      await rollbackCommand.run?.({
        args: { list: true, json: true, markdown: true, yes: false, _: [] },
      } as never);
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errors[0]).toContain("cannot be used together");
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      exitSpy.mockRestore();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
