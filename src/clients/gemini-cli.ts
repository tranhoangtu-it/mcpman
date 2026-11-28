import { resolveConfigPath } from "../utils/paths.js";
import { BaseClientHandler } from "./base-client-handler.js";
import type { ClientType } from "./types.js";

/**
 * Gemini CLI stores MCP servers in ~/.gemini/settings.json.
 * Format: { "mcpServers": { "name": { "command": "...", "args": [...], "env": {...} } } }
 */
export class GeminiCliHandler extends BaseClientHandler {
  type: ClientType = "gemini-cli";
  displayName = "Gemini CLI";

  getConfigPath(): string {
    return resolveConfigPath("gemini-cli");
  }
}
