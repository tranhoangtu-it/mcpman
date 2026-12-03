/**
 * template-notify-command.test.ts
 * Unit tests for pure JSON list builders added to template and notify commands in v2.21.0.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import notifyCommand, {
  buildNotifyListJson,
  filterNotifyList,
  formatNotifyListMarkdown,
  parseNotifyExcludes,
  summarizeNotifyList,
  writeNotifyReportFile,
} from "../../src/commands/notify.js";
import templateCommand, {
  buildTemplateListJson,
  filterTemplateList,
  formatTemplateListMarkdown,
  parseTemplateExcludes,
  summarizeTemplateList,
  writeTemplateReportFile,
} from "../../src/commands/template.js";
import * as notifyService from "../../src/core/notify-service.js";
import * as templateService from "../../src/core/template-service.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("template & notify JSON list builders (v2.21.0)", () => {
  it("builds structured JSON report for templates", () => {
    expect(APP_VERSION).toBe("2.67.0");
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

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("supports --exclude, --markdown, --summary-only, -o/--output & conflict guard in template list (v2.66.0)", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");

    const tAi = {
      name: "ai-dev",
      description: "Core AI dev",
      createdAt: "2026-01-01T00:00:00.000Z",
      servers: [
        { name: "filesystem", source: "npm" as const },
        { name: "github", source: "npm" as const },
      ],
    };
    const tData = {
      name: "data-ops",
      description: "DB tooling",
      createdAt: "2026-01-01T00:00:00.000Z",
      servers: [
        { name: "postgres", source: "npm" as const },
        { name: "github", source: "npm" as const },
        { name: "sqlite", source: "npm" as const },
      ],
    };
    const tMin = {
      name: "minimal",
      description: "",
      createdAt: "2026-01-01T00:00:00.000Z",
      servers: [{ name: "memory", source: "npm" as const }],
    };

    expect(parseTemplateExcludes("minimal, postgres")).toEqual(["minimal", "postgres"]);
    const filtered = filterTemplateList([tAi, tData, tMin], "minimal,postgres");
    expect(filtered.map((t) => t.name)).toEqual(["ai-dev"]);

    const summary = summarizeTemplateList([tAi, tData]);
    expect(summary).toEqual({ total: 2, totalServers: 5, uniqueServers: 4 });

    const mdFull = formatTemplateListMarkdown([tAi]);
    expect(mdFull).toContain("## mcpman Templates Report");
    expect(mdFull).toContain("| `ai-dev` | 2 | Core AI dev | `filesystem`, `github` |");

    const mdSummary = formatTemplateListMarkdown([tAi], { summaryOnly: true });
    expect(mdSummary).toContain("- **Total Templates:** `1`");
    expect(mdSummary).not.toContain("| Template |");

    const mdEmpty = formatTemplateListMarkdown([]);
    expect(mdEmpty).toContain("_No templates saved._");

    vi.spyOn(templateService, "listTemplates").mockReturnValue(["ai-dev", "data-ops", "minimal"]);
    vi.spyOn(templateService, "loadTemplate").mockImplementation((name: string) => {
      if (name === "ai-dev") return tAi;
      if (name === "data-ops") return tData;
      if (name === "minimal") return tMin;
      return null;
    });

    const listSub = (templateCommand.subCommands as Record<string, unknown>).list as {
      run: (ctx: { args: Record<string, unknown> }) => void;
    };

    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => {
        throw new Error("process.exit(1)");
      }) as never);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => listSub.run({ args: { json: true, markdown: true } })).toThrow("process.exit(1)");
    errSpy.mockRestore();
    exitSpy.mockRestore();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-template-v266-"));
    try {
      const mdOut = path.join(tmpDir, "reports", "templates.md");
      const jsonOut = path.join(tmpDir, "reports", "summary.json");
      const writtenDirect = writeTemplateReportFile(
        path.join(tmpDir, "direct.md"),
        formatTemplateListMarkdown([tMin]),
      );
      expect(fs.existsSync(writtenDirect)).toBe(true);

      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      listSub.run({
        args: { exclude: "postgres", markdown: true, output: mdOut },
      });
      const mdText = fs.readFileSync(mdOut, "utf-8");
      expect(mdText).toContain("| `ai-dev` |");
      expect(mdText).toContain("| `minimal` |");
      expect(mdText).not.toContain("| `data-ops` |");

      listSub.run({
        args: { exclude: "minimal", "summary-only": true, output: jsonOut },
      });
      const parsedSummary = JSON.parse(fs.readFileSync(jsonOut, "utf-8")) as {
        total: number;
        totalServers: number;
        uniqueServers: number;
      };
      expect(parsedSummary).toEqual({ total: 2, totalServers: 5, uniqueServers: 4 });
      logSpy.mockRestore();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports --exclude, --markdown, --summary-only, -o/--output & conflict guard in notify list (v2.67.0)", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");

    const hooks = [
      { index: 0, event: "install" as const, type: "webhook" as const, target: "https://hooks.example.test/install" },
      { index: 1, event: "health-fail" as const, type: "shell" as const, target: "notify-send fail" },
      { index: 2, event: "update" as const, type: "webhook" as const, target: "https://slack.example.test/update" },
    ];

    expect(parseNotifyExcludes(" shell , UPDATE ")).toEqual(["shell", "update"]);
    expect(filterNotifyList(hooks, "slack,1").map((h) => h.index)).toEqual([0]);
    expect(summarizeNotifyList(hooks)).toEqual({
      total: 3,
      webhookCount: 2,
      shellCount: 1,
      eventCount: 3,
      events: { install: 1, "health-fail": 1, update: 1 },
    });

    const mdSample = formatNotifyListMarkdown(hooks);
    expect(mdSample).toContain("## mcpman Notification Hooks Report");
    expect(mdSample).toContain("| `0` | `install` | `webhook` |");
    expect(formatNotifyListMarkdown(hooks, { summaryOnly: true })).not.toContain("| Index |");

    vi.spyOn(notifyService, "listHooks").mockReturnValue(hooks);
    const listSub = notifyCommand.subCommands?.list as {
      run: (ctx: { args: Record<string, unknown> }) => void;
    };

    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => {
        throw new Error("process.exit(1)");
      }) as never);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => listSub.run({ args: { json: true, markdown: true } })).toThrow("process.exit(1)");
    errSpy.mockRestore();
    exitSpy.mockRestore();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-notify-v267-"));
    try {
      const mdOut = path.join(tmpDir, "reports", "notify.md");
      const jsonOut = path.join(tmpDir, "reports", "summary.json");
      const writtenDirect = writeNotifyReportFile(
        path.join(tmpDir, "direct.md"),
        formatNotifyListMarkdown([hooks[0]]),
      );
      expect(fs.existsSync(writtenDirect)).toBe(true);

      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      listSub.run({
        args: { exclude: "shell", markdown: true, output: mdOut },
      });
      const mdText = fs.readFileSync(mdOut, "utf-8");
      expect(mdText).toContain("| `0` | `install` |");
      expect(mdText).toContain("| `2` | `update` |");
      expect(mdText).not.toContain("health-fail");

      listSub.run({
        args: { exclude: "slack", "summary-only": true, output: jsonOut },
      });
      const parsedSummary = JSON.parse(fs.readFileSync(jsonOut, "utf-8")) as {
        total: number;
        webhookCount: number;
        shellCount: number;
      };
      expect(parsedSummary).toEqual({
        total: 2,
        webhookCount: 1,
        shellCount: 1,
        eventCount: 2,
        events: { install: 1, "health-fail": 1 },
      });
      logSpy.mockRestore();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
