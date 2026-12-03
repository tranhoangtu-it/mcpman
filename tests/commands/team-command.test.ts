/**
 * team-command.test.ts
 * Unit tests for pure JSON builders added to team list & audit commands in v2.26.0.
 */

import { describe, expect, it, vi } from "vitest";
import teamCommand, {
  buildTeamAuditJson,
  buildTeamListJson,
  filterTeamList,
  formatTeamListMarkdown,
  parseTeamExcludes,
  summarizeTeamList,
  writeTeamReportFile,
} from "../../src/commands/team.js";
import * as teamService from "../../src/core/team-service.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("team list & audit JSON builders (v2.26.0)", () => {
  it("returns explicit uninitialized summary when team config is missing", () => {
    expect(APP_VERSION).toBe("2.69.0");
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

  it("supports --exclude, --markdown, --summary-only, -o/--output & conflict guard in team list (v2.68.0)", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");

    const sampleConfig = {
      name: "clinical-ops",
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-12-03T00:00:00Z",
      members: [
        { name: "alice", role: "admin" as const, addedAt: "2026-11-01T00:00:00Z" },
        { name: "bob", role: "viewer" as const, addedAt: "2026-11-02T00:00:00Z" },
      ],
      servers: {
        phiguard: { command: "npx", args: ["-y", "phiguard", "mcp"] },
        context7: { url: "https://mcp.context7.com/mcp", type: "http" as const },
      },
    };

    const full = buildTeamListJson(sampleConfig);
    expect(parseTeamExcludes(" viewer , CONTEXT7 ")).toEqual(["viewer", "context7"]);

    const filtered = filterTeamList(full, "viewer,context7");
    expect(filtered.memberCount).toBe(1);
    expect(filtered.members.map((m) => m.name)).toEqual(["alice"]);
    expect(filtered.serverCount).toBe(1);
    expect(filtered.servers.map((s) => s.name)).toEqual(["phiguard"]);

    expect(summarizeTeamList(full)).toEqual({
      initialized: true,
      team: "clinical-ops",
      memberCount: 2,
      serverCount: 2,
      roles: { admin: 1, viewer: 1 },
      transports: { http: 1, stdio: 1 },
    });

    const md = formatTeamListMarkdown(full);
    expect(md).toContain("## mcpman Team Configuration Report");
    expect(md).toContain("| `alice` | `admin` |");
    expect(md).toContain("| `phiguard` | `stdio` | `npx` |");
    expect(formatTeamListMarkdown(full, { summaryOnly: true })).not.toContain("| Member |");

    const listSub = teamCommand.subCommands?.list as {
      run: (ctx: { args: Record<string, unknown> }) => void;
    };
    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => {
        throw new Error("process.exit(1)");
      }) as never);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => listSub.run({ args: { json: true, markdown: true } })).toThrow("process.exit(1)");
    errSpy.mockRestore();
    exitSpy.mockRestore();

    vi.spyOn(teamService, "readTeamConfig").mockReturnValue(sampleConfig);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-team-v268-"));
    try {
      const mdOut = path.join(tmpDir, "reports", "team.md");
      const jsonOut = path.join(tmpDir, "reports", "summary.json");
      const writtenDirect = writeTeamReportFile(
        path.join(tmpDir, "direct.md"),
        formatTeamListMarkdown(full),
      );
      expect(fs.existsSync(writtenDirect)).toBe(true);

      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      listSub.run({
        args: { exclude: "viewer,context7", markdown: true, output: mdOut },
      });
      const mdText = fs.readFileSync(mdOut, "utf-8");
      expect(mdText).toContain("| `alice` | `admin` |");
      expect(mdText).not.toContain("bob");
      expect(mdText).not.toContain("context7");

      listSub.run({
        args: { exclude: "bob", "summary-only": true, output: jsonOut },
      });
      const parsedSummary = JSON.parse(fs.readFileSync(jsonOut, "utf-8")) as {
        memberCount: number;
        serverCount: number;
      };
      expect(parsedSummary.memberCount).toBe(1);
      expect(parsedSummary.serverCount).toBe(2);
      logSpy.mockRestore();
    } finally {
      vi.restoreAllMocks();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
