/**
 * gemini-cli-agent-format.ts
 * Format adapter for Gemini CLI agents — generates .gemini/agents/{name}.md files.
 *
 * Model mapping: fast -> gemini-2.5-flash-lite, balanced -> gemini-2.5-flash, powerful -> gemini-2.5-pro
 */

import type { AgentSpec } from "../../core/skill-types.js";
import type { FormatOutput } from "./claude-code-agent-format.js";

/** Maps abstract model tiers to Gemini CLI model IDs */
const MODEL_MAP: Record<NonNullable<AgentSpec["model"]>, string> = {
  fast: "gemini-2.5-flash-lite",
  balanced: "gemini-2.5-flash",
  powerful: "gemini-2.5-pro",
};

/**
 * Formats agent specs into .gemini/agents/{name}.md files.
 * Returns one file per agent with YAML frontmatter.
 */
export function formatAgents(agents: AgentSpec[]): FormatOutput[] {
  return agents.map((agent) => {
    const frontmatterLines: string[] = ["---", `name: ${agent.name}`];

    if (agent.description) {
      frontmatterLines.push(`description: ${agent.description}`);
    }

    if (agent.model) {
      frontmatterLines.push(`model: ${MODEL_MAP[agent.model]}`);
    }

    if (agent.tools && agent.tools.length > 0) {
      frontmatterLines.push(`tools: [${agent.tools.join(", ")}]`);
    }

    if (agent.deniedTools && agent.deniedTools.length > 0) {
      frontmatterLines.push(`denied_tools: [${agent.deniedTools.join(", ")}]`);
    }

    frontmatterLines.push("---");

    const bodyParts: string[] = [agent.role.trim()];

    if (agent.instructions) {
      bodyParts.push("", agent.instructions.trim());
    }

    const content = [frontmatterLines.join("\n"), "", ...bodyParts, ""].join("\n");

    return {
      filename: `.gemini/agents/${agent.name}.md`,
      content,
    };
  });
}
