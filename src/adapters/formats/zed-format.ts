/**
 * zed-format.ts
 * Format adapter for Zed — generates a single .rules file at the project root.
 */

import type { SkillRule } from "../../core/skill-types.js";
import { type FormatOutput, formatSingleMarkdownFile } from "./claude-code-format.js";

/**
 * Formats skill rules into a combined .rules Markdown file for Zed.
 */
export function formatRules(rules: SkillRule[]): FormatOutput[] {
  return formatSingleMarkdownFile(rules, ".rules");
}
