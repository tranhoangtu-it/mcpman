/**
 * opencode-agent-format.ts
 * Format adapter for OpenCode custom agents — generates .opencode/agent/{name}.md files.
 */

import type { AgentSpec } from "../../core/skill-types.js";
import type { FormatOutput } from "./claude-code-agent-format.js";

const MODEL_MAP: Record<NonNullable<AgentSpec["model"]>, string> = {
  fast: "anthropic/claude-haiku-4-5",
  balanced: "anthropic/claude-sonnet-4-5",
  powerful: "anthropic/claude-opus-4-5",
};

/**
 * Formats agent specs into OpenCode .opencode/agent/{name}.md files.
 */
export function formatAgents(agents: AgentSpec[]): FormatOutput[] {
  return agents.map((agent) => {
    const frontmatter: string[] = ["---"];
    if (agent.description) {
      frontmatter.push(`description: ${agent.description}`);
    }
    frontmatter.push("mode: subagent");
    if (agent.model) {
      frontmatter.push(`model: ${MODEL_MAP[agent.model]}`);
    }
    frontmatter.push("---");

    const bodyParts: string[] = [agent.role.trim()];
    if (agent.instructions) {
      bodyParts.push("", agent.instructions.trim());
    }

    const content = [frontmatter.join("\n"), "", ...bodyParts, ""].join("\n");
    return {
      filename: `.opencode/agent/${agent.name}.md`,
      content,
    };
  });
}
