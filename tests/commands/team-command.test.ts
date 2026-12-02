/**
 * team-command.test.ts
 * Unit tests for pure JSON builders added to team list & audit commands in v2.26.0.
 */

import { describe, expect, it } from "vitest";
import { buildTeamAuditJson, buildTeamListJson } from "../../src/commands/team.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("team list & audit JSON builders (v2.26.0)", () => {
  it("returns explicit uninitialized summary when team config is missing", () => {
    expect(APP_VERSION).toBe("2.57.0");
    expect(buildTeamListJson(null)).toEqual({
      initialized: false,
      team: null,
      createdAt: null,
      updatedAt: null,
      memberCount: 0,
      serverCount: 0,
      members: [],
      servers: [],
    });
  });

  it("summarizes sorted team members and servers without leaking env secrets", () => {
    const summary = buildTeamListJson({
      name: "platform",
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-11-30T00:00:00Z",
      members: [
        { name: "zoe", role: "viewer", addedAt: "2026-11-02T00:00:00Z" },
        { name: "alice", role: "admin", addedAt: "2026-11-01T00:00:00Z" },
      ],
      servers: {
        github: { command: "npx", env: { GITHUB_TOKEN: "secret-should-not-leak" } },
        context7: { url: "https://mcp.context7.com/mcp", type: "http" },
      },
    });
    expect(summary.initialized).toBe(true);
    expect(summary.memberCount).toBe(2);
    expect(summary.serverCount).toBe(2);
    expect(summary.members.map((m) => m.name)).toEqual(["alice", "zoe"]);
    expect(summary.servers).toEqual([
      { name: "context7", target: "https://mcp.context7.com/mcp", type: "http" },
      { name: "github", target: "npx" },
    ]);
    expect(JSON.stringify(summary)).not.toContain("secret-should-not-leak");
  });

  it("slices team audit log newest-first with positive limit clamping", () => {
    expect(buildTeamAuditJson([], "10")).toEqual({ total: 0, showing: 0, entries: [] });
    const res = buildTeamAuditJson(
      [
        {
          timestamp: "2026-11-28T00:00:00Z",
          actor: "alice",
          action: "add_member",
          target: "bob",
        },
        {
          timestamp: "2026-11-29T00:00:00Z",
          actor: "bob",
          action: "add_server",
          target: "github",
        },
        {
          timestamp: "2026-11-30T00:00:00Z",
          actor: "alice",
          action: "sync",
          target: "lockfile",
        },
      ],
      "2",
    );
    expect(res.total).toBe(3);
    expect(res.showing).toBe(2);
    expect(res.entries.map((e) => e.action)).toEqual(["sync", "add_server"]);
  });
});
