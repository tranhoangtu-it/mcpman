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
import pinCommand, { formatPinListJson, resolveBatchPinTargets } from "../../src/commands/pin.js";
import rollbackCommand, { buildSnapshotListJson } from "../../src/commands/rollback.js";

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
});
