import { describe, expect, it, vi } from "vitest";
import { failInfo } from "../../src/commands/info.js";
import { formatSearchJson } from "../../src/commands/search.js";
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
