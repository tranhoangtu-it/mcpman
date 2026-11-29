/**
 * vscode-format.ts
 * Format adapter for VS Code Copilot — generates .github/instructions/*.instructions.md files.
 */

import type { SkillRule } from "../../core/skill-types.js";
import type { FormatOutput } from "./claude-code-format.js";

function buildFrontmatter(rule: SkillRule): string {
  const lines: string[] = ["---"];
  if (rule.description) {
    lines.push(`description: "${rule.description.replace(/"/g, '\\"')}"`);
  }
  if (rule.globs && rule.globs.length > 0) {
    lines.push(`applyTo: "${rule.globs.join(", ")}"`);
  } else if (rule.alwaysApply) {
    lines.push('applyTo: "**"');
  }
  lines.push("---");
  return lines.join("\n");
}

/**
 * Formats skill rules into VS Code Copilot instruction files.
 */
export function formatRules(rules: SkillRule[]): FormatOutput[] {
  return rules.map((rule) => {
    const frontmatter = buildFrontmatter(rule);
    const body =
      frontmatter === "---\n---" ? rule.content.trim() : `${frontmatter}\n\n${rule.content.trim()}`;
    return {
      filename: `.github/instructions/${rule.name}.instructions.md`,
      content: `${body}\n`,
    };
  });
}
