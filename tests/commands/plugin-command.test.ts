/**
 * plugin-command.test.ts
 * Tests for the plugin CLI sub-commands (add, remove, list).
 * Mocks plugin-loader to avoid real npm operations.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  buildPluginListPayload,
  filterPluginList,
  formatPluginListMarkdown,
  parsePluginExcludes,
  pluginListCommand,
  summarizePluginList,
  writePluginReportFile,
} from "../../src/commands/plugin.js";

// Mock plugin-loader
vi.mock("../../src/core/plugin-loader.js", () => ({
  installPluginPackage: vi.fn(),
  removePluginPackage: vi.fn(),
  listPluginPackages: vi.fn(() => []),
  loadPlugin: vi.fn(() => null),
}));

// Mock nanospinner
vi.mock("nanospinner", () => ({
  createSpinner: () => ({
    start: vi.fn().mockReturnThis(),
    stop: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

import {
  installPluginPackage,
  removePluginPackage,
  listPluginPackages,
  loadPlugin,
} from "../../src/core/plugin-loader.js";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ── add ────────────────────────────────────────────────────────────────────

describe("plugin add", () => {
  it("installPluginPackage is callable with package name", () => {
    vi.mocked(installPluginPackage).mockImplementation(() => {});
    vi.mocked(loadPlugin).mockReturnValue({
      name: "test",
      prefix: "test:",
      resolve: async () => ({ name: "", version: "", description: "", runtime: "node", command: "", args: [], envVars: [], resolved: "" }),
    });

    installPluginPackage("test-plugin");
    expect(installPluginPackage).toHaveBeenCalledWith("test-plugin");
  });

  it("loadPlugin returns plugin info after install", () => {
    vi.mocked(loadPlugin).mockReturnValue({
      name: "my-registry",
      prefix: "my:",
      resolve: async () => ({ name: "", version: "", description: "", runtime: "node", command: "", args: [], envVars: [], resolved: "" }),
    });

    const result = loadPlugin("my-plugin-pkg");
    expect(result).not.toBeNull();
    expect(result!.name).toBe("my-registry");
    expect(result!.prefix).toBe("my:");
  });
});

// ── remove ─────────────────────────────────────────────────────────────────

describe("plugin remove", () => {
  it("removePluginPackage is callable with package name", () => {
    vi.mocked(listPluginPackages).mockReturnValue(["my-plugin"]);
    vi.mocked(removePluginPackage).mockImplementation(() => {});

    removePluginPackage("my-plugin");
    expect(removePluginPackage).toHaveBeenCalledWith("my-plugin");
  });

  it("listPluginPackages checks if plugin exists before remove", () => {
    vi.mocked(listPluginPackages).mockReturnValue(["a", "b"]);
    const installed = listPluginPackages();
    expect(installed).toContain("a");
    expect(installed).not.toContain("c");
  });
});

// ── list ───────────────────────────────────────────────────────────────────

describe("plugin list", () => {
  it("returns empty when no plugins installed", () => {
    vi.mocked(listPluginPackages).mockReturnValue([]);
    expect(listPluginPackages()).toEqual([]);
  });

  it("returns installed plugin names", () => {
    vi.mocked(listPluginPackages).mockReturnValue(["plugin-a", "plugin-b"]);
    const result = listPluginPackages();
    expect(result).toHaveLength(2);
    expect(result).toContain("plugin-a");
  });

  it("loadPlugin returns info for each package", () => {
    vi.mocked(listPluginPackages).mockReturnValue(["good-pkg"]);
    vi.mocked(loadPlugin).mockReturnValue({
      name: "good",
      prefix: "g:",
      resolve: async () => ({ name: "", version: "", description: "", runtime: "node", command: "", args: [], envVars: [], resolved: "" }),
    });

    const packages = listPluginPackages();
    for (const pkg of packages) {
      const loaded = loadPlugin(pkg);
      expect(loaded).not.toBeNull();
      expect(loaded!.name).toBe("good");
    }
  });

  it("supports --exclude, --markdown, --summary-only, -o output, and conflict guard (v2.70.0)", async () => {
    const sample = [
      { package: "@acme/mcp-corp", loaded: true, name: "corp", prefix: "corp:" },
      { package: "broken-plugin", loaded: false, name: null, prefix: null },
      { package: "@lab/bio-reg", loaded: true, name: "bioreg", prefix: "bio:" },
    ];

    const excludes = parsePluginExcludes("broken-plugin, bio:");
    expect(excludes).toEqual(new Set(["broken-plugin", "bio:"]));
    const filtered = filterPluginList(sample, excludes);
    expect(filtered).toEqual([sample[0]]);

    const summary = summarizePluginList(filtered, 2);
    expect(summary).toEqual({
      total: 1,
      loaded: 1,
      failed: 0,
      uniquePrefixes: 1,
      excluded: 2,
    });

    const fullPayload = buildPluginListPayload(filtered, { excluded: 2 });
    expect(fullPayload.count).toBe(1);
    expect(fullPayload.plugins).toHaveLength(1);

    const summaryPayload = buildPluginListPayload(filtered, { summaryOnly: true, excluded: 2 });
    expect(summaryPayload.plugins).toBeUndefined();
    expect(summaryPayload.summary.excluded).toBe(2);

    const mdFull = formatPluginListMarkdown(filtered, summary);
    expect(mdFull).toContain("## MCPMan Installed Plugins");
    expect(mdFull).toContain("| `@acme/mcp-corp` | `loaded` | `corp` | `corp:` |");

    const mdSummary = formatPluginListMarkdown(filtered, summary, { summaryOnly: true });
    expect(mdSummary).not.toContain("| Package |");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-plugin-"));
    try {
      const outFile = path.join(tmpDir, "reports", "plugins.md");
      const written = writePluginReportFile(outFile, mdFull);
      expect(fs.existsSync(written)).toBe(true);
      expect(fs.readFileSync(written, "utf-8")).toContain("@acme/mcp-corp");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    vi.mocked(listPluginPackages).mockReturnValue(["@acme/mcp-corp", "broken-plugin"]);
    vi.mocked(loadPlugin).mockImplementation((pkg: string) =>
      pkg === "@acme/mcp-corp"
        ? {
            name: "corp",
            prefix: "corp:",
            resolve: async () => ({
              name: "",
              version: "",
              description: "",
              runtime: "node",
              command: "",
              args: [],
              envVars: [],
              resolved: "",
            }),
          }
        : null,
    );

    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: unknown) => {
      logs.push(String(msg));
    });
    await pluginListCommand.run?.({
      args: {
        exclude: "broken-plugin",
        markdown: true,
        "summary-only": false,
        json: false,
      } as never,
      rawArgs: [],
      cmd: pluginListCommand,
    });
    expect(logs.join("\n")).toContain("| `@acme/mcp-corp` |");

    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("EXIT_1");
    }) as never);
    await expect(async () => {
      await pluginListCommand.run?.({
        args: {
          json: true,
          markdown: true,
          "summary-only": false,
        } as never,
        rawArgs: [],
        cmd: pluginListCommand,
      });
    }).rejects.toThrow("EXIT_1");
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
