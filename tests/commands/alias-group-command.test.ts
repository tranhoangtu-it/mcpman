/**
 * alias-group-command.test.ts
 * Unit tests for pure JSON list builders added to alias and group commands in v2.20.0.
 */

import { describe, expect, it } from "vitest";
import { buildAliasListJson } from "../../src/commands/alias.js";
import { buildGroupListJson } from "../../src/commands/group.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("alias & group JSON list builders (v2.20.0)", () => {
  it("builds structured JSON report for aliases", () => {
    expect(APP_VERSION).toBe("2.41.0");
    expect(buildAliasListJson([])).toEqual({ count: 0, aliases: [] });
    expect(
      buildAliasListJson([
        { name: "ls", command: "mcpman list --json" },
        { name: "up", command: "mcpman update --all" },
      ]),
    ).toEqual({
      count: 2,
      aliases: [
        { name: "ls", command: "mcpman list --json" },
        { name: "up", command: "mcpman update --all" },
      ],
    });
  });

  it("builds structured JSON report for groups", () => {
    expect(buildGroupListJson([])).toEqual({ count: 0, groups: [] });
    expect(
      buildGroupListJson([
        { name: "core", servers: ["filesystem", "github"] },
        { name: "db", servers: ["postgres"] },
      ]),
    ).toEqual({
      count: 2,
      groups: [
        { name: "core", servers: ["filesystem", "github"] },
        { name: "db", servers: ["postgres"] },
      ],
    });
  });
});
