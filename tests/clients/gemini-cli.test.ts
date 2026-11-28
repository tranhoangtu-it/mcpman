import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GeminiCliHandler } from "../../src/clients/gemini-cli.js";

describe("GeminiCliHandler", () => {
  let tmpHome: string;

  beforeEach(() => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-gemini-"));
    vi.spyOn(os, "homedir").mockReturnValue(tmpHome);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  it("exposes correct type, displayName, and ~/.gemini/settings.json path", () => {
    const handler = new GeminiCliHandler();
    expect(handler.type).toBe("gemini-cli");
    expect(handler.displayName).toBe("Gemini CLI");
    expect(handler.getConfigPath()).toBe(path.join(tmpHome, ".gemini", "settings.json"));
  });

  it("adds, reads, and removes servers while preserving existing settings keys", async () => {
    const settingsDir = path.join(tmpHome, ".gemini");
    fs.mkdirSync(settingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(settingsDir, "settings.json"),
      JSON.stringify({ theme: "dark" }, null, 2),
      "utf-8",
    );

    const handler = new GeminiCliHandler();
    expect(await handler.isInstalled()).toBe(true);

    await handler.addServer("filesystem", {
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
    });

    const raw = JSON.parse(fs.readFileSync(handler.getConfigPath(), "utf-8"));
    expect(raw.theme).toBe("dark");
    expect(raw.mcpServers.filesystem.command).toBe("npx");

    const cfg = await handler.readConfig();
    expect(cfg.servers.filesystem.args).toContain("/tmp");

    await handler.removeServer("filesystem");
    const afterRemove = await handler.readConfig();
    expect(afterRemove.servers.filesystem).toBeUndefined();
  });
});
