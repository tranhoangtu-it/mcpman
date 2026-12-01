/**
 * template-notify-command.test.ts
 * Unit tests for pure JSON list builders added to template and notify commands in v2.21.0.
 */

import { describe, expect, it } from "vitest";
import { buildNotifyListJson } from "../../src/commands/notify.js";
import { buildTemplateListJson } from "../../src/commands/template.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("template & notify JSON list builders (v2.21.0)", () => {
  it("builds structured JSON report for templates", () => {
    expect(APP_VERSION).toBe("2.51.0");
    expect(buildTemplateListJson([])).toEqual({ count: 0, templates: [] });
    expect(
      buildTemplateListJson([
        {
          name: "ai-dev",
          description: "Core AI dev tools",
          servers: [{ name: "filesystem" }, { name: "github" }],
        },
        {
          name: "empty",
        },
      ]),
    ).toEqual({
      count: 2,
      templates: [
        {
          name: "ai-dev",
          description: "Core AI dev tools",
          serverCount: 2,
          servers: ["filesystem", "github"],
        },
        {
          name: "empty",
          description: "",
          serverCount: 0,
          servers: [],
        },
      ],
    });
  });

  it("builds structured JSON report for notify hooks", () => {
    expect(buildNotifyListJson([])).toEqual({ count: 0, hooks: [] });
    expect(
      buildNotifyListJson([
        { event: "install", type: "webhook", target: "https://hooks.example.test/mcp" },
        { event: "health-fail", type: "shell", target: "notify-send fail" },
      ]),
    ).toEqual({
      count: 2,
      hooks: [
        {
          index: 0,
          event: "install",
          type: "webhook",
          target: "https://hooks.example.test/mcp",
        },
        {
          index: 1,
          event: "health-fail",
          type: "shell",
          target: "notify-send fail",
        },
      ],
    });
  });
});
