/**
 * profiles-env-command.test.ts
 * Unit tests for pure JSON list builders added to profiles and env commands in v2.23.0.
 */

import { describe, expect, it } from "vitest";
import { buildEnvListJson } from "../../src/commands/env.js";
import { buildProfilesListJson } from "../../src/commands/profiles.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("profiles & env JSON list builders (v2.23.0)", () => {
  it("builds structured JSON report for profiles", () => {
    expect(APP_VERSION).toBe("2.70.0");
    expect(buildProfilesListJson([])).toEqual({ count: 0, profiles: [] });

    const out = buildProfilesListJson([
      {
        name: "work",
        description: "Work MCP stack",
        createdAt: "2026-11-30T00:00:00Z",
        servers: {
          postgres: { version: "1.0.0", source: "npm" } as never,
          github: { version: "2.0.0", source: "npm" } as never,
        },
      },
    ]);
    expect(out).toEqual({
      count: 1,
      profiles: [
        {
          name: "work",
          description: "Work MCP stack",
          createdAt: "2026-11-30T00:00:00Z",
          serverCount: 2,
          servers: ["github", "postgres"],
        },
      ],
    });
  });

  it("builds structured JSON report for env vars and masks sensitive keys by default", () => {
    expect(buildEnvListJson({}, { server: "empty-srv" })).toEqual({
      server: "empty-srv",
      count: 0,
      servers: {},
    });

    const sample = {
      github: {
        LOG_LEVEL: "info",
        API_TOKEN: "gh_demo_secret_value",
        AUTH_SECRET: "s3cr3t",
      },
      alpha: {
        MODE: "strict",
      },
    };

    const masked = buildEnvListJson(sample);
    expect(masked).toEqual({
      count: 2,
      servers: {
        alpha: {
          keys: ["MODE"],
          values: { MODE: "strict" },
        },
        github: {
          keys: ["API_TOKEN", "AUTH_SECRET", "LOG_LEVEL"],
          values: {
            API_TOKEN: "****",
            AUTH_SECRET: "****",
            LOG_LEVEL: "info",
          },
        },
      },
    });
    expect(JSON.stringify(masked)).not.toContain("gh_demo_secret_value");

    const revealed = buildEnvListJson(sample, { server: "github", reveal: true });
    expect(revealed).toEqual({
      server: "github",
      count: 2,
      servers: {
        alpha: {
          keys: ["MODE"],
          values: { MODE: "strict" },
        },
        github: {
          keys: ["API_TOKEN", "AUTH_SECRET", "LOG_LEVEL"],
          values: {
            API_TOKEN: "gh_demo_secret_value",
            AUTH_SECRET: "s3cr3t",
            LOG_LEVEL: "info",
          },
        },
      },
    });
  });
});
