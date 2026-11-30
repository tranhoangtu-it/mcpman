/**
 * plugin-registry-command.test.ts
 * Unit tests for pure JSON list builders added to plugin and registry commands in v2.22.0.
 */

import { describe, expect, it } from "vitest";
import { buildPluginListJson } from "../../src/commands/plugin.js";
import { buildRegistryListJson } from "../../src/commands/registry.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("plugin & registry JSON list builders (v2.22.0)", () => {
  it("builds structured JSON report for plugins", () => {
    expect(APP_VERSION).toBe("2.27.0");
    expect(buildPluginListJson([])).toEqual({ count: 0, plugins: [] });
    expect(
      buildPluginListJson([
        {
          package: "@acme/mcpman-plugin-corp",
          loaded: true,
          name: "corp",
          prefix: "corp:",
        },
        {
          package: "broken-plugin",
          loaded: false,
          name: null,
          prefix: null,
        },
      ]),
    ).toEqual({
      count: 2,
      plugins: [
        {
          package: "@acme/mcpman-plugin-corp",
          loaded: true,
          name: "corp",
          prefix: "corp:",
        },
        {
          package: "broken-plugin",
          loaded: false,
          name: null,
          prefix: null,
        },
      ],
    });
  });

  it("builds structured JSON report for registries", () => {
    expect(buildRegistryListJson([], "npm")).toEqual({
      count: 0,
      default: "npm",
      registries: [],
    });
    expect(
      buildRegistryListJson(
        [
          { name: "npm", url: "https://registry.npmjs.org", builtin: true },
          { name: "corp", url: "https://mcp.corp.internal", builtin: false },
        ],
        "corp",
      ),
    ).toEqual({
      count: 2,
      default: "corp",
      registries: [
        {
          name: "npm",
          url: "https://registry.npmjs.org",
          builtin: true,
          isDefault: false,
        },
        {
          name: "corp",
          url: "https://mcp.corp.internal",
          builtin: false,
          isDefault: true,
        },
      ],
    });
  });
});
