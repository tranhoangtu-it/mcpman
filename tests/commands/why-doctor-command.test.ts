import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import doctorCommand, {
  buildDoctorJsonReport,
  buildDoctorSummaryOnlyPayload,
  filterDoctorHealthResults,
  filterDoctorServers,
  formatDoctorMarkdown,
  parseDoctorExcludeList,
  resolveDoctorPluginSummary,
  writeDoctorOutputFile,
} from "../../src/commands/doctor.js";
import { APP_VERSION } from "../../src/utils/constants.js";
import { filterServerStatuses, hasDeadServers } from "../../src/commands/status.js";
import healthCommand, { summarizeHealth } from "../../src/commands/health.js";
import { filterWhyResultsByClient, hasOrphanedServers } from "../../src/commands/why.js";
import type { PluginHealthSummary } from "../../src/core/plugin-health-checker.js";
import type { WhyResult } from "../../src/core/why-service.js";

describe("why and doctor command helpers", () => {
  it("filterWhyResultsByClient and hasOrphanedServers handle client and orphan checks", () => {
    const sample: WhyResult[] = [
      {
        name: "github",
        version: "1.0.0",
        source: "npm",
        resolved: "https://registry.npmjs.org/...",
        integrity: "sha512-...",
        installedAt: "2026-11-29T00:00:00Z",
        clients: [
          { type: "cursor", registered: true },
          { type: "vscode", registered: false },
        ],
        profiles: [],
        envVars: [],
        orphaned: false,
      },
      {
        name: "legacy",
        version: "unknown",
        source: "unknown",
        resolved: "",
        integrity: "",
        installedAt: "",
        clients: [
          { type: "cursor", registered: false },
          { type: "claude-code", registered: true },
        ],
        profiles: [],
        envVars: [],
        orphaned: true,
      },
    ];

    expect(filterWhyResultsByClient(sample, undefined)).toHaveLength(2);
    expect(filterWhyResultsByClient(sample, "CURSOR").map((r) => r.name)).toEqual(["github"]);
    expect(filterWhyResultsByClient(sample, "claude").map((r) => r.name)).toEqual(["legacy"]);
    expect(hasOrphanedServers(sample)).toBe(true);
    expect(hasOrphanedServers(filterWhyResultsByClient(sample, "cursor"))).toBe(false);
  });

  it("filterDoctorHealthResults and resolveDoctorPluginSummary handle --unhealthy and --no-plugins", () => {
    const serverResults = [
      {
        serverName: "ok-srv",
        status: "healthy" as const,
        checks: [],
        checkedAt: "2026-11-29T00:00:00Z",
      },
      {
        serverName: "bad-srv",
        status: "unhealthy" as const,
        checks: [],
        checkedAt: "2026-11-29T00:00:00Z",
      },
    ];

    expect(filterDoctorHealthResults(serverResults, false)).toHaveLength(2);
    expect(filterDoctorHealthResults(serverResults, true).map((r) => r.serverName)).toEqual([
      "bad-srv",
    ]);

    const pluginPayload: PluginHealthSummary = {
      total: 2,
      healthy: 1,
      unhealthy: 1,
      results: [
        {
          packageName: "mcpman-plugin-ok",
          loadable: true,
          prefixUnique: true,
          resolvable: true,
          pluginName: "ok",
          prefix: "ok",
        },
        {
          packageName: "mcpman-plugin-broken",
          loadable: false,
          prefixUnique: true,
          resolvable: false,
          error: "module missing",
        },
      ],
    };
    const loader = vi.fn(() => pluginPayload);

    const skipped = resolveDoctorPluginSummary(true, false, loader);
    expect(loader).not.toHaveBeenCalled();
    expect(skipped.full.total).toBe(0);

    const unhealthyOnly = resolveDoctorPluginSummary(false, true, loader);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(unhealthyOnly.full.total).toBe(2);
    expect(unhealthyOnly.visibleResults.map((p) => p.packageName)).toEqual([
      "mcpman-plugin-broken",
    ]);

    const jsonReport = buildDoctorJsonReport(serverResults, unhealthyOnly.full);
    expect(jsonReport.summary.unhealthy).toBe(1);
    expect(jsonReport.summary.pluginsUnhealthy).toBe(1);
  });

  it("parseDoctorExcludeList and filterDoctorServers filter target and excluded servers cleanly", () => {
    expect(parseDoctorExcludeList(" memory , , github ")).toEqual(["memory", "github"]);
    expect(parseDoctorExcludeList(undefined)).toEqual([]);

    const installed = [
      {
        name: "github",
        client: "cursor" as const,
        config: { command: "npx", args: ["-y", "server-github"] },
      },
      {
        name: "memory",
        client: "cursor" as const,
        config: { command: "npx", args: ["-y", "server-memory"] },
      },
      {
        name: "postgres",
        client: "claude-code" as const,
        config: { command: "npx", args: ["-y", "server-postgres"] },
      },
    ];

    expect(filterDoctorServers(installed, undefined, ["memory"]).map((s) => s.name)).toEqual([
      "github",
      "postgres",
    ]);
    expect(filterDoctorServers(installed, "github", ["github"])).toEqual([]);
    expect(filterDoctorServers(installed, "postgres", ["memory"]).map((s) => s.name)).toEqual([
      "postgres",
    ]);
  });

  it("filterServerStatuses and hasDeadServers support --exclude and --only-dead cleanly", () => {
    const sample = [
      { name: "github", alive: true, pid: 101, uptimeMs: 1200, responseTimeMs: 12 },
      { name: "memory", alive: false, pid: null, uptimeMs: null, responseTimeMs: null, error: "exited" },
      { name: "postgres", alive: false, pid: null, uptimeMs: null, responseTimeMs: null, error: "timeout" },
    ];

    const remaining = filterServerStatuses(sample, { exclude: ["postgres"] });
    expect(remaining.map((s) => s.name)).toEqual(["github", "memory"]);
    expect(hasDeadServers(remaining)).toBe(true);

    const deadOnly = filterServerStatuses(remaining, { onlyDead: true });
    expect(deadOnly.map((s) => s.name)).toEqual(["memory"]);

    const healthyOnly = filterServerStatuses(sample, { exclude: ["memory", "postgres"] });
    expect(hasDeadServers(healthyOnly)).toBe(false);
    expect(filterServerStatuses(healthyOnly, { onlyDead: true })).toEqual([]);

    const aliveOnly = filterServerStatuses(sample, { onlyAlive: true });
    expect(aliveOnly.map((s) => s.name)).toEqual(["github"]);
    expect(() => filterServerStatuses(sample, { onlyDead: true, onlyAlive: true })).toThrow(
      /--only-alive and --only-dead/,
    );
  });

  it("health command exposes --exclude and pairs cleanly with filterDoctorServers and summarizeHealth", () => {
    expect(healthCommand.args?.exclude?.type).toBe("string");
    const excluded = parseDoctorExcludeList(" memory , postgres ");
    expect(excluded).toEqual(["memory", "postgres"]);

    const summary = summarizeHealth([
      { serverName: "github", status: "healthy", checks: [] },
      { serverName: "fetch", status: "unknown", checks: [] },
    ]);
    expect(summary).toEqual({ total: 2, healthy: 1, unhealthy: 0, unknown: 1 });
  });

  it("formatDoctorMarkdown, buildDoctorSummaryOnlyPayload, writeDoctorOutputFile, and doctorCommand support --markdown, -o/--output, and --summary-only", () => {
    expect(APP_VERSION).toBe("2.69.0");
    expect(doctorCommand.args?.markdown?.type).toBe("boolean");
    expect(doctorCommand.args?.output?.alias).toBe("o");
    expect(doctorCommand.args?.["summary-only"]?.type).toBe("boolean");

    const sampleReport = {
      summary: {
        total: 2,
        healthy: 1,
        unhealthy: 1,
        pluginsTotal: 2,
        pluginsHealthy: 1,
        pluginsUnhealthy: 1,
      },
      servers: [
        {
          serverName: "github|enterprise",
          status: "healthy" as const,
          checks: [
            { name: "binary", passed: true, message: "npx found" },
            { name: "env", passed: true, skipped: true, message: "optional" },
          ],
          checkedAt: "2026-12-01T00:00:00Z",
        },
        {
          serverName: "broken-srv",
          status: "unhealthy" as const,
          checks: [
            {
              name: "connect|stdio",
              passed: false,
              message: "spawn ENOENT\nmissing",
              fix: "npm i -g broken-srv",
            },
          ],
          checkedAt: "2026-12-01T00:00:00Z",
        },
      ],
      plugins: [
        {
          packageName: "mcpman-plugin-ok",
          pluginName: "OkPlugin",
          prefix: "ok",
          loadable: true,
          prefixUnique: true,
          resolvable: true,
        },
        {
          packageName: "mcpman-plugin-bad",
          loadable: false,
          prefixUnique: true,
          resolvable: false,
          error: "missing entry | failed",
        },
      ],
    };

    expect(buildDoctorSummaryOnlyPayload(sampleReport)).toEqual({
      summary: sampleReport.summary,
    });

    const mdFull = formatDoctorMarkdown(sampleReport, { showFix: true });
    expect(mdFull).toContain("## mcpman Doctor Report");
    expect(mdFull).toContain("- **Servers Checked:** `2` (`1` healthy, `1` unhealthy)");
    expect(mdFull).toContain("- **Plugins Checked:** `2` (`1` ok, `1` broken)");
    expect(mdFull).toContain("`github\\|enterprise`");
    expect(mdFull).toContain(
      "connect\\|stdio: spawn ENOENT missing (fix: npm i -g broken-srv)",
    );
    expect(mdFull).toContain("### Plugin Health");
    expect(mdFull).toContain("missing entry \\| failed");

    const mdSummaryOnly = formatDoctorMarkdown(sampleReport, { summaryOnly: true });
    expect(mdSummaryOnly).toContain("- **Servers Checked:** `2`");
    expect(mdSummaryOnly).not.toContain("| Server | Status |");

    const emptyMd = formatDoctorMarkdown({
      summary: {
        total: 0,
        healthy: 0,
        unhealthy: 0,
        pluginsTotal: 0,
        pluginsHealthy: 0,
        pluginsUnhealthy: 0,
      },
      servers: [],
      plugins: [],
    });
    expect(emptyMd).toContain("No MCP servers installed or matching the current filter.");

    const tmpDir = mkdtempSync(join(tmpdir(), "mcpman-doctor-md-"));
    try {
      const writtenPath = writeDoctorOutputFile(join(tmpDir, "reports", "doctor.md"), mdFull);
      const readBack = readFileSync(writtenPath, "utf-8");
      expect(readBack).toContain("## mcpman Doctor Report");
      expect(readBack.endsWith("\n")).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
