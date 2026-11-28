import os from "node:os";
import path from "node:path";
import type { ClientType } from "../clients/types.js";

export function getHomedir(): string {
  return os.homedir();
}

/** Returns mcpman data dir: ~/.mcpman */
export function getMcpmanDir(): string {
  return path.join(os.homedir(), ".mcpman");
}

/** Returns mcpman config file path: ~/.mcpman/config.json */
export function getConfigPath(): string {
  return path.join(getMcpmanDir(), "config.json");
}

/** Returns mcpman plugins dir: ~/.mcpman/plugins */
export function getPluginDir(): string {
  return path.join(getMcpmanDir(), "plugins");
}

/** Returns mcpman profiles dir: ~/.mcpman/profiles */
export function getProfilesDir(): string {
  return path.join(getMcpmanDir(), "profiles");
}

/** Returns per-server env var store dir: ~/.mcpman/env */
export function getEnvDir(): string {
  return path.join(getMcpmanDir(), "env");
}

/** Returns groups file path: ~/.mcpman/groups.json */
export function getGroupsFile(): string {
  return path.join(getMcpmanDir(), "groups.json");
}

/** Returns pins file path: ~/.mcpman/pins.json */
export function getPinsFile(): string {
  return path.join(getMcpmanDir(), "pins.json");
}

/** Returns rollback snapshots dir: ~/.mcpman/rollback */
export function getRollbackDir(): string {
  return path.join(getMcpmanDir(), "rollback");
}

/** Returns history file path: ~/.mcpman/history.json */
export function getHistoryFile(): string {
  return path.join(getMcpmanDir(), "history.json");
}

/** Returns aliases file path: ~/.mcpman/aliases.json */
export function getAliasesFile(): string {
  return path.join(getMcpmanDir(), "aliases.json");
}

/** Returns templates dir: ~/.mcpman/templates */
export function getTemplatesDir(): string {
  return path.join(getMcpmanDir(), "templates");
}

/** Returns notify hooks file path: ~/.mcpman/notify.json */
export function getNotifyFile(): string {
  return path.join(getMcpmanDir(), "notify.json");
}

/** Returns platform app data dir: ~/Library/Application Support (mac), ~/.config (linux), %APPDATA% (win) */
export function getAppDataDir(): string {
  const home = getHomedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support");
  }
  if (process.platform === "win32") {
    return process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
  }
  // Linux
  return process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
}

/** Returns full config file path for a given client on current platform */
export function resolveConfigPath(client: ClientType): string {
  const appData = getAppDataDir();
  const home = getHomedir();

  switch (client) {
    case "claude-desktop":
      return path.join(appData, "Claude", "claude_desktop_config.json");

    case "cursor":
      return path.join(appData, "Cursor", "User", "globalStorage", "cursor.mcp", "mcp.json");

    case "windsurf":
      return path.join(
        appData,
        "Windsurf",
        "User",
        "globalStorage",
        "windsurf.mcpConfigJson",
        "mcp.json",
      );

    case "vscode":
      // Use global user-level settings.json (not workspace .vscode/mcp.json)
      if (process.platform === "darwin") {
        return path.join(appData, "Code", "User", "settings.json");
      }
      if (process.platform === "win32") {
        return path.join(appData, "Code", "User", "settings.json");
      }
      return path.join(home, ".config", "Code", "User", "settings.json");

    case "claude-code":
      // Claude Code CLI uses ~/.claude/.mcp.json (user-level global)
      return path.join(home, ".claude", ".mcp.json");

    case "roo-code":
      // Roo Code stores MCP config in VS Code extension globalStorage
      // appData already resolves per-platform via getAppDataDir()
      return path.join(
        appData,
        "Code",
        "User",
        "globalStorage",
        "rooveterinaryinc.roo-cline",
        "settings",
        "mcp_settings.json",
      );

    case "codex-cli":
      // OpenAI Codex CLI uses ~/.codex/config.toml
      return path.join(home, ".codex", "config.toml");

    case "opencode":
      // OpenCode follows XDG on all platforms (uses ~/.config even on macOS)
      return path.join(home, ".config", "opencode", "opencode.json");

    case "continue":
      // Continue uses ~/.continue/config.yaml
      return path.join(home, ".continue", "config.yaml");

    case "zed":
      // Zed on macOS uses ~/Library/Application Support/Zed/settings.json
      // On Linux uses ~/.config/zed/settings.json
      if (process.platform === "darwin") {
        return path.join(home, "Library", "Application Support", "Zed", "settings.json");
      }
      return path.join(home, ".config", "zed", "settings.json");

    case "gemini-cli":
      // Gemini CLI uses ~/.gemini/settings.json
      return path.join(home, ".gemini", "settings.json");
  }
}
