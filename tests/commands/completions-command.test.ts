/**
 * completions-command.test.ts
 * Tests for completion-generator: command list, server names, and shell scripts.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateBashCompletion,
  generateFishCompletion,
  generatePowerShellCompletion,
  generateZshCompletion,
  getCommandList,
  getServerNames,
} from "../../src/core/completion-generator.js";
import { buildDoctorJsonReport } from "../../src/commands/doctor.js";
import { resolveShellInstallTarget } from "../../src/commands/completions.js";
import { formatStatusJson } from "../../src/commands/status.js";

// ── Mock lockfile ──────────────────────────────────────────────────────────────

vi.mock("../../src/core/lockfile.js", () => ({
  readLockfile: vi.fn().mockReturnValue({
    lockfileVersion: 1,
    servers: {
      "server-a": { version: "1.0.0", source: "npm" },
      "server-b": { version: "2.0.0", source: "local" },
    },
  }),
  resolveLockfilePath: vi.fn().mockReturnValue("/tmp/mcpman.lock"),
  findLockfile: vi.fn().mockReturnValue(null),
  getGlobalLockfilePath: vi.fn().mockReturnValue("/tmp/mcpman.lock"),
}));

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-completions-test-"));
  vi.stubGlobal("process", {
    ...process,
    exit: vi.fn((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }),
    on: process.on.bind(process),
    env: process.env,
    stdout: process.stdout,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

// ── getCommandList ─────────────────────────────────────────────────────────────

describe("getCommandList", () => {
  it("returns all subcommands", () => {
    const cmds = getCommandList();
    expect(cmds.length).toBe(45);
    expect(cmds).toContain("health");
  });

  it("includes all v0.8 new commands", () => {
    const cmds = getCommandList();
    expect(cmds).toContain("env");
    expect(cmds).toContain("bench");
    expect(cmds).toContain("diff");
    expect(cmds).toContain("group");
    expect(cmds).toContain("pin");
    expect(cmds).toContain("rollback");
  });

  it("includes all v0.7 new commands", () => {
    const cmds = getCommandList();
    expect(cmds).toContain("create");
    expect(cmds).toContain("link");
    expect(cmds).toContain("watch");
    expect(cmds).toContain("registry");
    expect(cmds).toContain("completions");
    expect(cmds).toContain("why");
  });

  it("includes all v0.6 existing commands", () => {
    const cmds = getCommandList();
    expect(cmds).toContain("install");
    expect(cmds).toContain("list");
    expect(cmds).toContain("remove");
    expect(cmds).toContain("run");
    expect(cmds).toContain("profiles");
    expect(cmds).toContain("plugin");
  });
});

// ── getServerNames ─────────────────────────────────────────────────────────────

describe("getServerNames", () => {
  it("returns server names from lockfile", () => {
    const names = getServerNames();
    expect(names).toContain("server-a");
    expect(names).toContain("server-b");
  });
});

// ── generateBashCompletion ─────────────────────────────────────────────────────

describe("generateBashCompletion", () => {
  it("contains complete -F directive", () => {
    const script = generateBashCompletion();
    expect(script).toContain("complete -F _mcpman_completions mcpman");
  });

  it("calls --list-commands for dynamic completion", () => {
    const script = generateBashCompletion();
    expect(script).toContain("--list-commands");
  });

  it("calls --list-servers for server arg commands", () => {
    const script = generateBashCompletion();
    expect(script).toContain("--list-servers");
  });

  it("includes client type completions", () => {
    const script = generateBashCompletion();
    expect(script).toContain("claude-desktop");
    expect(script).toContain("cursor");
  });
});

// ── generateZshCompletion ──────────────────────────────────────────────────────

describe("generateZshCompletion", () => {
  it("contains compdef directive", () => {
    const script = generateZshCompletion();
    expect(script).toContain("compdef _mcpman mcpman");
  });

  it("calls --list-commands", () => {
    const script = generateZshCompletion();
    expect(script).toContain("--list-commands");
  });

  it("calls --list-servers", () => {
    const script = generateZshCompletion();
    expect(script).toContain("--list-servers");
  });
});

// ── generateFishCompletion ─────────────────────────────────────────────────────

describe("generateFishCompletion", () => {
  it("contains complete -c mcpman directive", () => {
    const script = generateFishCompletion();
    expect(script).toContain("complete -c mcpman");
  });

  it("calls --list-commands", () => {
    const script = generateFishCompletion();
    expect(script).toContain("--list-commands");
  });

  it("calls --list-servers", () => {
    const script = generateFishCompletion();
    expect(script).toContain("--list-servers");
  });

  it("disables default file completion", () => {
    const script = generateFishCompletion();
    expect(script).toContain("-f");
  });
});

// ── generatePowerShellCompletion & doctor JSON report ──────────────────────────

describe("generatePowerShellCompletion", () => {
  it("registers native argument completer with commands, servers, and clients", () => {
    const script = generatePowerShellCompletion();
    expect(script).toContain("Register-ArgumentCompleter -Native -CommandName mcpman");
    expect(script).toContain("--list-commands");
    expect(script).toContain("--list-servers");
    expect(script).toContain("gemini-cli");
    expect(script).toContain("continue");
  });
});

describe("buildDoctorJsonReport", () => {
  it("summarizes healthy and unhealthy servers plus plugin counts", () => {
    const report = buildDoctorJsonReport(
      [
        {
          serverName: "github",
          checks: [{ name: "binary", passed: true, message: "found" }],
          status: "healthy",
        },
        {
          serverName: "broken",
          checks: [{ name: "binary", passed: false, message: "missing" }],
          status: "unhealthy",
        },
      ],
      {
        total: 1,
        healthy: 1,
        unhealthy: 0,
        results: [{ packageName: "mcpman-plugin-example", loadable: true, prefixUnique: true, resolvable: true }],
      },
    );
    expect(report.summary).toEqual({
      total: 2,
      healthy: 1,
      unhealthy: 1,
      pluginsTotal: 1,
      pluginsHealthy: 1,
      pluginsUnhealthy: 0,
    });
    expect(report.servers).toHaveLength(2);
  });
});

describe("resolveShellInstallTarget & formatStatusJson", () => {
  it("detects zsh, bash, fish, and PowerShell targets cleanly", () => {
    const home = "/tmp/fake-home";
    const zsh = resolveShellInstallTarget({ SHELL: "/bin/zsh" }, "darwin", home);
    expect(zsh?.shell).toBe("zsh");
    expect(zsh?.rcFile).toBe(path.join(home, ".zshrc"));

    const fish = resolveShellInstallTarget({ SHELL: "/usr/bin/fish" }, "linux", home);
    expect(fish?.shell).toBe("fish");
    expect(fish?.rcFile).toBe(path.join(home, ".config", "fish", "completions", "mcpman.fish"));

    const bash = resolveShellInstallTarget({ SHELL: "/bin/bash" }, "linux", home);
    expect(bash?.shell).toBe("bash");
    expect(bash?.rcFile).toBe(path.join(home, ".bashrc"));

    const pwsh = resolveShellInstallTarget({}, "win32", home);
    expect(pwsh?.shell).toBe("powershell");
    expect(pwsh?.rcFile).toBe(
      path.join(home, "Documents", "PowerShell", "Microsoft.PowerShell_profile.ps1"),
    );
    expect(pwsh?.snippet).toContain("mcpman completions powershell");

    const customProfile = resolveShellInstallTarget(
      { PROFILE: "/tmp/custom_profile.ps1" },
      "win32",
      home,
    );
    expect(customProfile?.rcFile).toBe("/tmp/custom_profile.ps1");

    const unknown = resolveShellInstallTarget({ SHELL: "/bin/csh" }, "linux", home);
    expect(unknown).toBeNull();
  });

  it("formats empty and populated status JSON arrays cleanly", () => {
    expect(JSON.parse(formatStatusJson([]))).toEqual([]);
    const out = JSON.parse(
      formatStatusJson([
        { name: "github", alive: true, responseTimeMs: 12 },
        { name: "broken", alive: false, responseTimeMs: null, error: "ENOENT" },
      ]),
    );
    expect(out).toHaveLength(2);
    expect(out[0]?.name).toBe("github");
    expect(out[1]?.alive).toBe(false);
  });
});
