/**
 * continue-format.ts
 * Format adapter for Continue — generates .continue/rules/*.md files.
 * Each rule becomes its own Markdown file with YAML frontmatter.
 */

import type { SkillRule } from "../../core/skill-types.js";
import type { FormatOutput } from "./claude-code-format.js";

function buildFrontmatter(rule: SkillRule): string {
  const lines: string[] = ["---", `name: ${JSON.stringify(rule.name)}`];

  if (rule.description) {
    lines.push(`description: ${JSON.stringify(rule.description)}`);
  }
  if (rule.globs && rule.globs.length > 0) {
    lines.push(`globs: ${JSON.stringify(rule.globs)}`);
  }
  if (rule.alwaysApply !== undefined) {
    lines.push(`alwaysApply: ${rule.alwaysApply}`);
  }

  lines.push("---");
  return lines.join("\n");
}

/**
 * Formats skill rules into .continue/rules/*.md files.
 * One file per rule, each with YAML frontmatter + Markdown content.
 */
export function formatRules(rules: SkillRule[]): FormatOutput[] {
  if (rules.length === 0) return [];
  return rules.map((rule) => {
    const content = [buildFrontmatter(rule), "", rule.content.trim(), ""].join("\n");
    return {
      filename: `.continue/rules/${rule.name}.md`,
      content,
    };
  });
}
