import { describe, expect, it, vi } from "vitest";
import { failInfo } from "../../src/commands/info.js";
import { formatSearchJson } from "../../src/commands/search.js";
import { hasDeadServers } from "../../src/commands/status.js";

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
});
