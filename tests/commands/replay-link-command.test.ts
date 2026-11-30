/**
 * replay-link-command.test.ts
 * Unit tests for pure JSON builders added to replay & link commands in v2.27.0.
 */

import { describe, expect, it } from "vitest";
import { buildLinkResultJson } from "../../src/commands/link.js";
import { buildReplayListJson } from "../../src/commands/replay.js";
import type { HistoryEntry } from "../../src/core/history-service.js";
import type { LinkResult } from "../../src/core/link-service.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("replay & link JSON builders (v2.27.0)", () => {
  it("handles empty history and falls back cleanly on invalid or zero limit", () => {
    expect(APP_VERSION).toBe("2.40.0");
    expect(buildReplayListJson([])).toEqual({
      count: 0,
      limit: 20,
      entries: [],
    });
    expect(buildReplayListJson([], "0")).toEqual({
      count: 0,
      limit: 20,
      entries: [],
    });
    expect(buildReplayListJson([], "not-a-number")).toEqual({
      count: 0,
      limit: 20,
      entries: [],
    });
  });

  it("orders history most-recent-first, formats fullCommand, respects limit, and avoids mutating input", () => {
    const args1 = ["--json"];
    const args2 = ["filesystem", "--client", "cursor"];
    const args3 = ["list"];
    const history: HistoryEntry[] = [
      { command: "doctor", args: args1, timestamp: "2026-11-30T00:01:00Z" },
      { command: "install", args: args2, timestamp: "2026-11-30T00:02:00Z" },
      { command: "status", args: args3, timestamp: "2026-11-30T00:03:00Z" },
    ];
    const snapshot = structuredClone(history);

    const limited = buildReplayListJson(history, "2");
    expect(limited).toEqual({
      count: 2,
      limit: 2,
      entries: [
        {
          index: 0,
          command: "status",
          args: ["list"],
          fullCommand: "status list",
          timestamp: "2026-11-30T00:03:00Z",
        },
        {
          index: 1,
          command: "install",
          args: ["filesystem", "--client", "cursor"],
          fullCommand: "install filesystem --client cursor",
          timestamp: "2026-11-30T00:02:00Z",
        },
      ],
    });

    const numeric = buildReplayListJson(history, 1);
    expect(numeric.count).toBe(1);
    expect(numeric.limit).toBe(1);
    expect(numeric.entries[0]?.fullCommand).toBe("status list");

    limited.entries[0].args.push("--mutated");
    expect(history).toEqual(snapshot);
  });

  it("builds Node and Python LinkResult JSON payloads with name override and defensive array copies", () => {
    const nodeResult: LinkResult = {
      name: "my-node-mcp",
      version: "0.4.2",
      runtime: "node",
      command: "node",
      args: ["dist/index.js", "--stdio"],
      envVars: ["API_KEY"],
      absolutePath: "/tmp/my-node-mcp",
    };
    const clients = ["cursor", "claude-code"];

    const nodeJson = buildLinkResultJson("custom-node-name", nodeResult, clients);
    expect(nodeJson).toEqual({
      name: "custom-node-name",
      version: "0.4.2",
      runtime: "node",
      command: "node",
      args: ["dist/index.js", "--stdio"],
      envVars: ["API_KEY"],
      absolutePath: "/tmp/my-node-mcp",
      registeredClients: ["cursor", "claude-code"],
    });

    nodeJson.args.push("--extra");
    nodeJson.envVars.push("EXTRA");
    nodeJson.registeredClients.push("zed");
    expect(nodeResult.args).toEqual(["dist/index.js", "--stdio"]);
    expect(nodeResult.envVars).toEqual(["API_KEY"]);
    expect(clients).toEqual(["cursor", "claude-code"]);

    const pythonResult: LinkResult = {
      name: "py-server",
      version: "1.0.0",
      runtime: "python",
      command: "uv",
      args: ["run", "py-server"],
      envVars: [],
      absolutePath: "/tmp/py-server",
    };
    expect(buildLinkResultJson("py-server", pythonResult, [])).toEqual({
      name: "py-server",
      version: "1.0.0",
      runtime: "python",
      command: "uv",
      args: ["run", "py-server"],
      envVars: [],
      absolutePath: "/tmp/py-server",
      registeredClients: [],
    });
  });
});
