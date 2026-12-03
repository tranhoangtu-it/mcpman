/**
 * config-secrets-command.test.ts
 * Unit tests for pure JSON list builders added to config and secrets commands in v2.25.0.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildConfigListJson } from "../../src/commands/config.js";
import {
  buildSecretsListJson,
  filterSecretsList,
  formatSecretsListMarkdown,
  parseSecretsExcludes,
  summarizeSecretsList,
  writeSecretsReportFile,
} from "../../src/commands/secrets.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("config & secrets JSON list builders (v2.25.0)", () => {
  it("builds sorted JSON report for CLI config keys", () => {
    expect(APP_VERSION).toBe("2.70.0");
    expect(buildConfigListJson({})).toEqual({ count: 0, config: {} });

    const out = buildConfigListJson({
      vaultTimeout: 15,
      defaultClient: "cursor",
    });
    expect(out.count).toBe(2);
    expect(Object.keys(out.config)).toEqual(["defaultClient", "vaultTimeout"]);
    expect(out.config).toEqual({ defaultClient: "cursor", vaultTimeout: 15 });
  });

  it("builds sorted key-only JSON report for stored vault secrets without exposing values", () => {
    expect(buildSecretsListJson([], "postgres")).toEqual({
      server: "postgres",
      count: 0,
      servers: [],
    });

    const out = buildSecretsListJson([
      { server: "slack", keys: ["SLACK_TOKEN", "SLACK_SIGNING_SECRET"] },
      { server: "github", keys: ["GITHUB_TOKEN"] },
    ]);
    expect(out).toEqual({
      count: 3,
      servers: [
        { server: "github", keyCount: 1, keys: ["GITHUB_TOKEN"] },
        {
          server: "slack",
          keyCount: 2,
          keys: ["SLACK_SIGNING_SECRET", "SLACK_TOKEN"],
        },
      ],
    });
  });

  it("supports --exclude filtering, summary aggregation, Markdown formatting, and report output (v2.69.0)", () => {
    expect(parseSecretsExcludes(undefined)).toEqual([]);
    expect(parseSecretsExcludes(" slack , staging ")).toEqual(["slack", "staging"]);

    const base = buildSecretsListJson([
      { server: "slack-prod", keys: ["SLACK_TOKEN", "SLACK_SIGNING_SECRET"] },
      { server: "github-main", keys: ["GITHUB_TOKEN"] },
      { server: "linear-staging", keys: ["LINEAR_KEY"] },
    ]);

    const filtered = filterSecretsList(base, "slack,staging");
    expect(filtered.count).toBe(1);
    expect(filtered.servers.map((s) => s.server)).toEqual(["github-main"]);

    const summary = summarizeSecretsList(base);
    expect(summary).toEqual({
      serverCount: 3,
      count: 4,
      topServer: "slack-prod",
      topServerKeyCount: 2,
    });

    const mdFull = formatSecretsListMarkdown(filtered);
    expect(mdFull).toContain("## mcpman Vault Secrets Report");
    expect(mdFull).toContain("| `github-main` | `1` | `GITHUB_TOKEN` |");

    const mdSummary = formatSecretsListMarkdown(base, { summaryOnly: true });
    expect(mdSummary).toContain("- **Servers:** `3` | **Keys:** `4`");
    expect(mdSummary).not.toContain("| Server |");

    const tmpDir = mkdtempSync(join(tmpdir(), "mcpman-secrets-md-"));
    try {
      const target = join(tmpDir, "reports", "secrets.md");
      const written = writeSecretsReportFile(target, mdFull);
      expect(readFileSync(written, "utf-8")).toBe(mdFull);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
