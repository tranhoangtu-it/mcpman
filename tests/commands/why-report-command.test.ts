import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import whyCommand, {
  formatWhyMarkdown,
  summarizeWhyResults,
  writeWhyOutput,
} from "../../src/commands/why.js";
import * as whyService from "../../src/core/why-service.js";
import type { WhyResult } from "../../src/core/why-service.js";

function makeSampleResults(): WhyResult[] {
  return [
    {
      name: "alpha-mcp",
      version: "1.2.3",
      source: "npm|scoped",
      resolved: "https://registry.npmjs.org/alpha-mcp",
      integrity: "sha512-abc",
      installedAt: "2026-01-01T00:00:00.000Z",
      clients: [
        { type: "claude-desktop", registered: true },
        { type: "cursor", registered: true },
      ],
      profiles: ["work", "dev"],
      envVars: ["ALPHA_KEY"],
      orphaned: false,
    },
    {
      name: "orphan-mcp",
      version: "0.9.0",
      source: "unknown\nline",
      resolved: "",
      integrity: "",
      installedAt: "2026-01-02T00:00:00.000Z",
      clients: [{ type: "vscode", registered: true }],
      profiles: [],
      envVars: [],
      orphaned: true,
    },
  ];
}

describe("why command reporting helpers and flags", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "mcpman-why-report-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("summarizeWhyResults computes total, installed, orphaned, and registeredClientRefs", () => {
    const summary = summarizeWhyResults(makeSampleResults());
    expect(summary).toEqual({
      total: 2,
      installed: 1,
      orphaned: 1,
      registeredClientRefs: 3,
    });
  });

  it("formatWhyMarkdown renders escaped Markdown table, summary-only view, and empty list", () => {
    const results = makeSampleResults();
    const md = formatWhyMarkdown(results, { clientFilter: "claude|vscode" });
    expect(md).toContain("# mcpman Why Report");
    expect(md).toContain("- Total servers: 2");
    expect(md).toContain("- Client filter: claude\\|vscode");
    expect(md).toContain("| alpha-mcp | installed | 1.2.3 | npm\\|scoped | claude-desktop, cursor | work, dev | ALPHA_KEY |");
    expect(md).toContain("| orphan-mcp | orphaned | 0.9.0 | unknown line | vscode | none | none |");

    const summaryMd = formatWhyMarkdown(results, { summaryOnly: true, orphanedOnly: true });
    expect(summaryMd).toContain("# mcpman Why Report (Orphaned)");
    expect(summaryMd).toContain("- Registered client refs: 3");
    expect(summaryMd).not.toContain("| Server |");

    const emptyMd = formatWhyMarkdown([], { orphanedOnly: true });
    expect(emptyMd).toContain("_No orphaned servers found._");
  });

  it("writeWhyOutput creates parent directories and writes LF-normalized content", () => {
    const outPath = join(tempDir, "nested", "dir", "why-report.md");
    const resolved = writeWhyOutput(outPath, "# Title\r\nLine 2");
    expect(existsSync(resolved)).toBe(true);
    const saved = readFileSync(resolved, "utf8");
    expect(saved).toBe("# Title\nLine 2\n");
  });

  it("whyCommand --all --markdown writes clean table and respects -o --summary-only", async () => {
    const samples = makeSampleResults();
    vi.spyOn(whyService, "getAllServerProvenance").mockResolvedValue(samples);
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });

    await whyCommand.run?.({
      args: { all: true, markdown: true } as never,
      rawArgs: [],
      cmd: whyCommand,
    });
    expect(logs.join("\n")).toContain("| alpha-mcp | installed |");

    logs.length = 0;
    const jsonOut = join(tempDir, "summary.json");
    await whyCommand.run?.({
      args: { all: true, json: true, "summary-only": true, output: jsonOut } as never,
      rawArgs: [],
      cmd: whyCommand,
    });
    const parsed = JSON.parse(readFileSync(jsonOut, "utf8"));
    expect(parsed).toEqual({
      total: 2,
      installed: 1,
      orphaned: 1,
      registeredClientRefs: 3,
    });
    expect(logs.join("\n")).toContain("Why report written to");
  });

  it("whyCommand handles single server --markdown and rejects --json + --markdown", async () => {
    const single = makeSampleResults()[0];
    vi.spyOn(whyService, "getServerProvenance").mockResolvedValue(single);
    const mdOut = join(tempDir, "single.md");
    vi.spyOn(console, "log").mockImplementation(() => {});

    await whyCommand.run?.({
      args: { server: "alpha-mcp", markdown: true, output: mdOut } as never,
      rawArgs: [],
      cmd: whyCommand,
    });
    expect(readFileSync(mdOut, "utf8")).toContain("| alpha-mcp | installed | 1.2.3 |");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("EXIT_1");
    }) as never);
    await expect(
      whyCommand.run?.({
        args: { server: "alpha-mcp", json: true, markdown: true } as never,
        rawArgs: [],
        cmd: whyCommand,
      }),
    ).rejects.toThrow("EXIT_1");
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errSpy).toHaveBeenCalled();
  });
});
