/**
 * outdated-command.test.ts
 * Tests for the `mcpman outdated` command logic via its underlying service layer.
 * We test version-checker integration (already unit-tested in update.test.ts)
 * plus the table-formatting and filtering behaviour specific to outdated.ts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import outdatedCommand, {
  exceedsOutdatedFailOn,
  filterOutdatedResults,
  formatOutdatedMarkdown,
  parseFailOnUpdateType,
  parseOutdatedSort,
  sortOutdatedResults,
  summarizeOutdatedResults,
} from "../../src/commands/outdated.js";
import { checkAllVersions, compareVersions } from "../../src/core/version-checker.js";
import type { LockfileData } from "../../src/core/lockfile.js";

// ── compareVersions sanity (already in update.test.ts, kept light here) ──────

describe("compareVersions used by outdated", () => {
  it("identifies an outdated package (current < latest)", () => {
    expect(compareVersions("1.0.0", "1.1.0")).toBe(-1);
  });

  it("identifies an up-to-date package", () => {
    expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
  });
});

// ── checkAllVersions — outdated filtering ─────────────────────────────────────

describe("checkAllVersions for outdated display", () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  const makeLockfile = (
    servers: Record<string, { version: string; source: "npm" | "smithery" | "github" | "local" | "mcpman" }>,
  ): LockfileData => ({
    lockfileVersion: 1,
    servers: Object.fromEntries(
      Object.entries(servers).map(([name, { version, source }]) => [
        name,
        {
          version,
          source,
          resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
          integrity: "sha512-abc",
          runtime: "node" as const,
          command: "npx",
          args: ["-y", name],
          envVars: [],
          installedAt: new Date().toISOString(),
          clients: ["claude-desktop" as const],
        },
      ]),
    ),
  });

  it("returns hasUpdate=true for outdated npm package", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ version: "2.0.0" }),
    });

    const lockfile = makeLockfile({ "my-server": { version: "1.0.0", source: "npm" } });
    const results = await checkAllVersions(lockfile);

    expect(results).toHaveLength(1);
    expect(results[0].hasUpdate).toBe(true);
    expect(results[0].latestVersion).toBe("2.0.0");
    expect(results[0].updateType).toBe("major");
  });

  it("returns hasUpdate=false for up-to-date package", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ version: "1.0.0" }),
    });

    const lockfile = makeLockfile({ "my-server": { version: "1.0.0", source: "npm" } });
    const results = await checkAllVersions(lockfile);

    expect(results[0].hasUpdate).toBe(false);
  });

  it("separates outdated from up-to-date in mixed lockfile", async () => {
    // server-a has update; server-b is current
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ version: "3.0.0" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ version: "0.5.0" }) });

    const lockfile = makeLockfile({
      "server-a": { version: "1.0.0", source: "npm" },
      "server-b": { version: "0.5.0", source: "npm" },
    });

    const results = await checkAllVersions(lockfile);
    const outdated = results.filter((r) => r.hasUpdate);
    const current = results.filter((r) => !r.hasUpdate);

    expect(outdated).toHaveLength(1);
    expect(outdated[0].server).toBe("server-a");
    expect(current).toHaveLength(1);
    expect(current[0].server).toBe("server-b");
  });

  it("handles network error gracefully (treats as up-to-date)", async () => {
    mockFetch.mockRejectedValueOnce(new Error("ENOTFOUND"));

    const lockfile = makeLockfile({ "my-server": { version: "1.0.0", source: "npm" } });
    const results = await checkAllVersions(lockfile);

    expect(results[0].hasUpdate).toBe(false);
    expect(results[0].latestVersion).toBe("1.0.0");
  });

  it("returns empty array for empty lockfile", async () => {
    const lockfile: LockfileData = { lockfileVersion: 1, servers: {} };
    const results = await checkAllVersions(lockfile);
    expect(results).toHaveLength(0);
  });

  it("detects minor update type", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ version: "1.2.0" }),
    });

    const lockfile = makeLockfile({ "my-server": { version: "1.1.0", source: "npm" } });
    const results = await checkAllVersions(lockfile);

    expect(results[0].updateType).toBe("minor");
  });

  it("detects patch update type", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ version: "1.0.5" }),
    });

    const lockfile = makeLockfile({ "my-server": { version: "1.0.0", source: "npm" } });
    const results = await checkAllVersions(lockfile);

    expect(results[0].updateType).toBe("patch");
  });
});

describe("filterOutdatedResults helper", () => {
  it("filters only packages with available updates when onlyOutdated=true", () => {
    const sample = [
      {
        server: "a",
        source: "npm",
        currentVersion: "1.0.0",
        latestVersion: "1.1.0",
        hasUpdate: true,
        updateType: "minor",
      },
      {
        server: "b",
        source: "npm",
        currentVersion: "2.0.0",
        latestVersion: "2.0.0",
        hasUpdate: false,
        updateType: "none",
      },
    ];
    expect(filterOutdatedResults(sample, false)).toHaveLength(2);
    expect(filterOutdatedResults(sample, true).map((r) => r.server)).toEqual(["a"]);
  });

  it("excludes servers case-insensitively and combines with type and onlyOutdated", () => {
    const sample = [
      {
        server: "legacy-srv",
        source: "npm" as const,
        currentVersion: "1.0.0",
        latestVersion: "2.0.0",
        hasUpdate: true,
        updateType: "major" as const,
      },
      {
        server: "api-srv",
        source: "npm" as const,
        currentVersion: "1.0.0",
        latestVersion: "1.2.0",
        hasUpdate: true,
        updateType: "minor" as const,
      },
      {
        server: "clean-srv",
        source: "npm" as const,
        currentVersion: "3.0.0",
        latestVersion: "3.0.0",
        hasUpdate: false,
        updateType: "none" as const,
      },
    ];

    expect(
      filterOutdatedResults(sample, false, { exclude: [" LEGACY-SRV ", ""] }).map(
        (r) => r.server,
      ),
    ).toEqual(["api-srv", "clean-srv"]);
    expect(
      filterOutdatedResults(sample, true, {
        exclude: ["legacy-srv"],
        type: "minor",
      }).map((r) => r.server),
    ).toEqual(["api-srv"]);
  });

  it("sorts outdated results by type severity or name and evaluates --fail-on gates", () => {
    expect(parseOutdatedSort(undefined)).toBeUndefined();
    expect(parseOutdatedSort("type")).toBe("type");
    expect(parseOutdatedSort("NAME")).toBe("name");
    expect(() => parseOutdatedSort("invalid")).toThrow("Invalid --sort value");

    expect(parseFailOnUpdateType(undefined)).toBeUndefined();
    expect(parseFailOnUpdateType("MINOR")).toBe("minor");
    expect(() => parseFailOnUpdateType("critical")).toThrow("Invalid --fail-on value");

    const entries = [
      {
        server: "zeta",
        source: "npm" as const,
        currentVersion: "1.0.0",
        latestVersion: "1.0.1",
        hasUpdate: true,
        updateType: "patch" as const,
      },
      {
        server: "alpha",
        source: "npm" as const,
        currentVersion: "2.0.0",
        latestVersion: "2.0.0",
        hasUpdate: false,
        updateType: "none" as const,
      },
      {
        server: "beta",
        source: "npm" as const,
        currentVersion: "1.0.0",
        latestVersion: "2.0.0",
        hasUpdate: true,
        updateType: "major" as const,
      },
      {
        server: "gamma",
        source: "npm" as const,
        currentVersion: "1.0.0",
        latestVersion: "1.2.0",
        hasUpdate: true,
        updateType: "minor" as const,
      },
    ];

    expect(sortOutdatedResults(entries, "type").map((r) => r.server)).toEqual([
      "beta",
      "gamma",
      "zeta",
      "alpha",
    ]);
    expect(sortOutdatedResults(entries, "name").map((r) => r.server)).toEqual([
      "alpha",
      "beta",
      "gamma",
      "zeta",
    ]);

    expect(exceedsOutdatedFailOn(entries, "major")).toBe(true);
    expect(exceedsOutdatedFailOn([entries[3], entries[0]], "major")).toBe(false);
    expect(exceedsOutdatedFailOn([entries[3], entries[0]], "minor")).toBe(true);
    expect(exceedsOutdatedFailOn([entries[0], entries[1]], "minor")).toBe(false);
    expect(exceedsOutdatedFailOn([entries[0], entries[1]], "patch")).toBe(true);
    expect(exceedsOutdatedFailOn([entries[1]], "patch")).toBe(false);
  });

  it("summarizes outdated counts and renders markdown report and summary-only output", () => {
    const sample = [
      {
        server: "zeta",
        source: "npm" as const,
        currentVersion: "1.0.0",
        latestVersion: "1.0.1",
        hasUpdate: true,
        updateType: "patch" as const,
      },
      {
        server: "beta",
        source: "npm" as const,
        currentVersion: "1.0.0",
        latestVersion: "2.0.0",
        hasUpdate: true,
        updateType: "major" as const,
      },
      {
        server: "gamma",
        source: "smithery" as const,
        currentVersion: "1.0.0",
        latestVersion: "1.2.0",
        hasUpdate: true,
        updateType: "minor" as const,
      },
      {
        server: "alpha",
        source: "npm" as const,
        currentVersion: "2.0.0",
        latestVersion: "2.0.0",
        hasUpdate: false,
        updateType: "none" as const,
      },
    ];

    expect(summarizeOutdatedResults(sample)).toEqual({
      totalChecked: 4,
      upToDate: 1,
      outdated: 3,
      major: 1,
      minor: 1,
      patch: 1,
    });

    const mdFull = formatOutdatedMarkdown(sample);
    expect(mdFull).toContain("## mcpman Outdated Report");
    expect(mdFull).toContain("- **Servers Checked:** `4`");
    expect(mdFull).toContain("- **Up to Date:** `1`");
    expect(mdFull).toContain("- **Updates Available:** `3` (`1` major, `1` minor, `1` patch)");
    expect(mdFull).toContain("| `beta` | `1.0.0` | `2.0.0` | `major` | npm |");
    expect(mdFull).toContain("| `alpha` | `2.0.0` | `2.0.0` | `up-to-date` | npm |");

    const mdSummary = formatOutdatedMarkdown(sample, { summaryOnly: true });
    expect(mdSummary).toContain("## mcpman Outdated Report");
    expect(mdSummary).not.toContain("| Server | Current |");

    const mdEmpty = formatOutdatedMarkdown([]);
    expect(mdEmpty).toContain("No servers matching the current filter.");

    expect(outdatedCommand.args).toHaveProperty("markdown");
    expect(outdatedCommand.args).toHaveProperty("output");
    expect(outdatedCommand.args).toHaveProperty("summary-only");
  });
});
