/**
 * cursor-agent-format.ts
 * Format adapter for Cursor custom agents — generates .cursor/agents/{name}.md files.
 */

import type { AgentSpec } from "../../core/skill-types.js";
import type { FormatOutput } from "./claude-code-agent-format.js";
import { formatFrontmatterAgents } from "./vscode-agent-format.js";

/**
 * Formats agent specs into Cursor .cursor/agents/{name}.md files.
 */
export function formatAgents(agents: AgentSpec[]): FormatOutput[] {
  return formatFrontmatterAgents(agents, (name) => `.cursor/agents/${name}.md`);
}
