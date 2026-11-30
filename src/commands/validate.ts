/**
 * validate.ts
 * `mcpman validate` — validate lockfile and client configs against schema.
 */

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
  },
  run({ args }) {
    const asJson = Boolean(args.json);
    const lockfileOnly = Boolean(
      args["lockfile-only"] ?? (args as Record<string, unknown>).lockfileOnly,
    );
    const onlyFailed = Boolean(args["only-failed"] ?? (args as Record<string, unknown>).onlyFailed);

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

    if (asJson) {
      console.log(JSON.stringify(displayResults, null, 2));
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
