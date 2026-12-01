import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { failInfo } from "../../src/commands/info.js";
import searchCommand, {
  formatSearchJson,
  formatSearchMarkdown,
  summarizeSearchPayload,
  writeSearchOutputFile,
} from "../../src/commands/search.js";
import {
  formatStatusMarkdown,
  hasDeadServers,
  summarizeServerStatuses,
} from "../../src/commands/status.js";

describe("info, search, and status command helpers", () => {
  it("failInfo emits JSON error in --json mode and exits 1", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);

    try {
      expect(() => failInfo("Package not found: nope", true)).toThrow("exit");
      expect(logSpy).toHaveBeenCalledWith(
        JSON.stringify({ error: "Package not found: nope" }, null, 2),
      );
      expect(errSpy).not.toHaveBeenCalled();

      expect(() => failInfo("Boom", false)).toThrow("exit");
      expect(errSpy).toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });

  it("formatSearchJson formats search results and optional plugins cleanly", () => {
    const parsed = JSON.parse(
      formatSearchJson({
        query: "fetch",
        registry: "npm",
        results: [
          {
            name: "mcp-fetch",
            version: "1.0.0",
            description: "Fetch server",
            downloads: 1200,
          },
        ],
        plugins: [{ name: "extra", source: "curated", description: "Extra" }],
      }),
    );
    expect(parsed.query).toBe("fetch");
    expect(parsed.registry).toBe("npm");
    expect(parsed.results).toHaveLength(1);
    expect(parsed.plugins).toHaveLength(1);
  });

  it("summarizeSearchPayload, formatSearchMarkdown, and writeSearchOutputFile handle npm and Smithery reports", () => {
    const npmPayload = {
      query: "dicom|fhir",
      registry: "npm",
      results: [
        {
          name: "dicomguard",
          version: "0.2.0",
          description: "DICOM Part 10\nanonymizer | offline",
          date: "2026-12-01",
          downloads: 420,
          keywords: ["dicom"],
        },
      ],
      plugins: [{ name: "phiguard", source: "curated", description: "PHI" }],
    };

    expect(summarizeSearchPayload(npmPayload)).toEqual({
      query: "dicom|fhir",
      registry: "npm",
      totalResults: 1,
      verifiedCount: 0,
      pluginCount: 1,
      topResultName: "dicomguard",
    });

    const npmMd = formatSearchMarkdown(npmPayload);
    expect(npmMd).toContain("## mcpman Search Report");
    expect(npmMd).toContain("- **Query:** `dicom\\|fhir`");
    expect(npmMd).toContain("| `dicomguard` | `0.2.0` | `420` | DICOM Part 10 anonymizer \\| offline |");

    const smitheryMd = formatSearchMarkdown({
      query: "github",
      registry: "smithery",
      results: [
        {
          name: "github-mcp",
          description: "GitHub MCP",
          useCount: 9500,
          verified: true,
          homepage: "https://example.com",
        },
      ],
    });
    expect(smitheryMd).toContain("| `github-mcp` | `yes` | `9500` | GitHub MCP |");

    const summaryOnlyMd = formatSearchMarkdown(npmPayload, { summaryOnly: true });
    expect(summaryOnlyMd).not.toContain("| Name |");
    expect(
      formatSearchMarkdown({ query: "none", registry: "npm", results: [] }),
    ).toContain("_No MCP servers found matching the query._");

    const dir = mkdtempSync(join(tmpdir(), "mcpman-search-"));
    try {
      const outPath = join(dir, "nested", "search.md");
      const written = writeSearchOutputFile(outPath, npmMd);
      expect(existsSync(written)).toBe(true);
      expect(readFileSync(written, "utf-8")).toContain("## mcpman Search Report");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const args = searchCommand.args as Record<string, { type?: string; alias?: string }>;
    expect(args.markdown?.type).toBe("boolean");
    expect(args.output?.alias).toBe("o");
    expect(args["summary-only"]?.type).toBe("boolean");
  });

  it("hasDeadServers detects any dead server accurately", () => {
    expect(
      hasDeadServers([
        { name: "a", alive: true, responseTimeMs: 12 },
        { name: "b", alive: false, responseTimeMs: null, error: "timeout" },
      ]),
    ).toBe(true);
    expect(
      hasDeadServers([{ name: "a", alive: true, responseTimeMs: 10 }]),
    ).toBe(false);
    expect(hasDeadServers([])).toBe(false);
  });

  it("summarizeServerStatuses and formatStatusMarkdown render Markdown status reports", () => {
    const sample = [
      { name: "alpha|edge", alive: true, responseTimeMs: 18 },
      { name: "beta", alive: false, responseTimeMs: null, error: "spawn|enoent\nmissing" },
    ];

    expect(summarizeServerStatuses(sample)).toEqual({
      totalChecked: 2,
      alive: 1,
      dead: 1,
    });

    const fullMd = formatStatusMarkdown(sample);
    expect(fullMd).toContain("## mcpman Status Report");
    expect(fullMd).toContain("- **Servers Checked:** `2`");
    expect(fullMd).toContain("- **Alive:** `1`");
    expect(fullMd).toContain("- **Dead:** `1`");
    expect(fullMd).toContain("| `alpha\\|edge` | `alive` | `18ms` | — |");
    expect(fullMd).toContain("| `beta` | `dead` | — | spawn\\|enoent missing |");

    const summaryMd = formatStatusMarkdown(sample, { summaryOnly: true });
    expect(summaryMd).toContain("## mcpman Status Report");
    expect(summaryMd).not.toContain("| Server | Status |");

    const emptyMd = formatStatusMarkdown([]);
    expect(emptyMd).toContain("No MCP servers installed or matching the current filter.");
  });
});
