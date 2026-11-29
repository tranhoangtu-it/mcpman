/**
 * windsurf-agent-format.ts
 * Format adapter for Windsurf agent workflows — generates .windsurf/workflows/{name}.md files.
 */

import type { AgentSpec } from "../../core/skill-types.js";
import type { FormatOutput } from "./claude-code-agent-format.js";
import { formatFrontmatterAgents } from "./vscode-agent-format.js";

/**
 * Formats agent specs into Windsurf .windsurf/workflows/{name}.md files.
 */
export function formatAgents(agents: AgentSpec[]): FormatOutput[] {
  return formatFrontmatterAgents(agents, (name) => `.windsurf/workflows/${name}.md`);
}
