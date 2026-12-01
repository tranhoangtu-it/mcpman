/**
 * config-secrets-command.test.ts
 * Unit tests for pure JSON list builders added to config and secrets commands in v2.25.0.
 */

import { describe, expect, it } from "vitest";
import { buildConfigListJson } from "../../src/commands/config.js";
import { buildSecretsListJson } from "../../src/commands/secrets.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("config & secrets JSON list builders (v2.25.0)", () => {
  it("builds sorted JSON report for CLI config keys", () => {
    expect(APP_VERSION).toBe("2.52.0");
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
});
