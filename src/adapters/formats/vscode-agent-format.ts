/**
 * vscode-agent-format.ts
 * Format adapter for VS Code Copilot custom agents — generates .github/agents/{name}.agent.md files.
 */

import type { AgentSpec } from "../../core/skill-types.js";
import type { FormatOutput } from "./claude-code-agent-format.js";

/**
 * Shared frontmatter agent formatter used by VS Code Copilot, Cursor, and Windsurf adapters.
 */
export function formatFrontmatterAgents(
  agents: AgentSpec[],
  buildFilename: (name: string) => string,
): FormatOutput[] {
  return agents.map((agent) => {
    const frontmatter: string[] = ["---", `name: ${agent.name}`];
    if (agent.description) {
      frontmatter.push(`description: ${agent.description}`);
    }
    if (agent.tools && agent.tools.length > 0) {
      frontmatter.push(`tools: [${agent.tools.join(", ")}]`);
    }
    frontmatter.push("---");

    const bodyParts: string[] = [agent.role.trim()];
    if (agent.instructions) {
      bodyParts.push("", agent.instructions.trim());
    }

    const content = [frontmatter.join("\n"), "", ...bodyParts, ""].join("\n");
    return {
      filename: buildFilename(agent.name),
      content,
    };
  });
}

/**
 * Formats agent specs into VS Code Copilot .github/agents/{name}.agent.md files.
 */
export function formatAgents(agents: AgentSpec[]): FormatOutput[] {
  return formatFrontmatterAgents(agents, (name) => `.github/agents/${name}.agent.md`);
}
