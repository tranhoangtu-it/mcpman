/**
 * validate.ts
 * `mcpman validate` — validate lockfile and client configs against schema.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { validateAll, validateClientConfig, validateLockfile } from "../core/config-validator.js";
import type { ValidationResult } from "../core/config-validator.js";

// ── Helpers ────────────────────────────────────────────────────────────────────

function printResult(r: ValidationResult): void {
  const icon = r.valid ? pc.green("✓") : pc.red("✗");
  const status = r.valid ? pc.green("PASS") : pc.red("FAIL");
  console.log(`  ${icon} ${pc.bold(r.file)}  ${status}`);
  if (!r.valid) {
    for (const err of r.errors) {
      console.log(`      ${pc.dim("·")} ${pc.yellow(err)}`);
    }
  }
}

export function summarizeValidation(results: ValidationResult[]): {
  total: number;
  passed: number;
  failed: number;
  valid: boolean;
} {
  const passed = results.filter((r) => r.valid).length;
  const failed = results.length - passed;
  return {
    total: results.length,
    passed,
    failed,
    valid: failed === 0,
  };
}

export function filterValidationResults(
  results: ValidationResult[],
  onlyFailed: boolean,
): ValidationResult[] {
  return onlyFailed ? results.filter((r) => !r.valid) : results;
}

function escapeValidateMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

/**
 * Formats lockfile and client schema validation results as a GitHub-Flavored Markdown report.
 */
export function formatValidateMarkdown(
  results: ValidationResult[],
  options: { summaryOnly?: boolean; allResults?: ValidationResult[] } = {},
): string {
  const summary = summarizeValidation(options.allResults ?? results);
  const lines: string[] = [
    "## mcpman Validation Report",
    "",
    `- **Files Checked:** \`${summary.total}\``,
    `- **Passed:** \`${summary.passed}\``,
    `- **Failed:** \`${summary.failed}\``,
    `- **Status:** \`${summary.valid ? "VALID" : "INVALID"}\``,
    "",
  ];
  if (options.summaryOnly) {
    return lines.join("\n");
  }
  if (results.length === 0) {
    lines.push("No validation entries matched the current filter.", "");
    return lines.join("\n");
  }
  lines.push("| Target | Status | Errors |");
  lines.push("|---|---|---|");
  for (const r of results) {
    const statusText = r.valid ? "PASS" : "FAIL";
    const errText =
      r.valid || r.errors.length === 0 ? "—" : r.errors.map(escapeValidateMdCell).join("; ");
    lines.push(`| \`${escapeValidateMdCell(r.file)}\` | \`${statusText}\` | ${errText} |`);
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * Writes formatted validation output to disk, creating parent directories if needed.
 */
export function writeValidateOutputFile(outputPath: string, content: string): void {
  mkdirSync(dirname(resolve(outputPath)), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(outputPath, normalized, "utf-8");
}

// ── Command ────────────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "validate",
    description: "Validate lockfile and client configs against expected schema",
  },
  args: {
    client: {
      type: "string",
      description:
        "Validate a specific client config (claude-desktop, cursor, vscode, windsurf, claude-code, roo-code, codex-cli, opencode, continue, zed, gemini-cli)",
    },
    "lockfile-only": {
      type: "boolean",
      description: "Validate only mcpman.lock without checking AI client configs",
      default: false,
    },
    "only-failed": {
      type: "boolean",
      description: "Show only failed validation entries",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown validation report",
      default: false,
    },
    output: {
      type: "string",
      description: "Write --json, --markdown, or summary report to file",
      alias: "o",
    },
    "summary-only": {
      type: "boolean",
      description: "Output only summary counts",
      default: false,
    },
  },
  run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const lockfileOnly = Boolean(
      args["lockfile-only"] ?? (args as Record<string, unknown>).lockfileOnly,
    );
    const onlyFailed = Boolean(args["only-failed"] ?? (args as Record<string, unknown>).onlyFailed);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath =
      typeof args.output === "string" ? args.output.trim() || undefined : undefined;

    if (asJson && asMarkdown) {
      console.error(pc.red("  Error: --json and --markdown cannot be used together."));
      process.exit(1);
    }

    if (args.client && lockfileOnly) {
      const msg = "Cannot combine --client and --lockfile-only.";
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(`  ${msg}`));
      }
      process.exit(1);
    }

    let results: ValidationResult[];

    if (lockfileOnly) {
      results = [validateLockfile()];
    } else if (args.client) {
      results = [validateClientConfig(args.client)];
    } else {
      results = validateAll();
    }

    const summary = summarizeValidation(results);
    const displayResults = filterValidationResults(results, onlyFailed);

    if (asMarkdown) {
      const mdOutput = formatValidateMarkdown(displayResults, {
        summaryOnly,
        allResults: results,
      });
      if (outputPath) {
        writeValidateOutputFile(outputPath, mdOutput);
        console.log(pc.dim(`  Validation report written to ${outputPath}`));
      } else {
        console.log(mdOutput);
      }
      if (!summary.valid) process.exit(1);
      return;
    }

    if (asJson) {
      const payload = summaryOnly ? summary : displayResults;
      const jsonOutput = JSON.stringify(payload, null, 2);
      if (outputPath) {
        writeValidateOutputFile(outputPath, jsonOutput);
        console.log(pc.dim(`  Validation report written to ${outputPath}`));
      } else {
        console.log(jsonOutput);
      }
      if (!summary.valid) process.exit(1);
      return;
    }

    if (summaryOnly) {
      const summaryLine = `  Checked: ${summary.total} | Passed: ${summary.passed} | Failed: ${summary.failed}`;
      if (outputPath) {
        writeValidateOutputFile(outputPath, summaryLine.trim());
        console.log(pc.dim(`  Validation report written to ${outputPath}`));
      } else {
        console.log(`\n${summaryLine}\n`);
      }
      if (!summary.valid) process.exit(1);
      return;
    }

    console.log(pc.bold("\n  mcpman validate\n"));
    console.log(pc.dim(`  ${"─".repeat(60)}`));

    for (const r of displayResults) {
      printResult(r);
    }

    console.log(pc.dim(`\n  ${"─".repeat(60)}`));

    if (summary.valid) {
      console.log(`\n  ${pc.green("All files valid")} (${summary.passed} checked)\n`);
    } else {
      console.log(
        `\n  ${pc.red(`${summary.failed} file(s) failed`)}  ${pc.dim("·")}  ${pc.green(`${summary.passed} passed`)}\n`,
      );
      process.exit(1);
    }
  },
});
