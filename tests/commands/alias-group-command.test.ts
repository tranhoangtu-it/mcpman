/**
 * alias-group-command.test.ts
 * Unit tests for pure JSON list builders added to alias and group commands in v2.20.0.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import aliasCommand, {
  buildAliasListJson,
  filterAliasList,
  formatAliasListMarkdown,
  parseAliasExcludes,
  summarizeAliasList,
  writeAliasReportFile,
} from "../../src/commands/alias.js";
import {
  buildGroupListJson,
  default as groupCommand,
  filterGroupList,
  formatGroupListMarkdown,
  parseGroupExcludes,
  summarizeGroupList,
  writeGroupReportFile,
} from "../../src/commands/group.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("alias & group JSON list builders (v2.20.0)", () => {
  it("builds structured JSON report for aliases", () => {
    expect(APP_VERSION).toBe("2.70.0");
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

  it("supports --exclude, --markdown, --summary-only, -o/--output & conflict guard on alias list (v2.63.0)", () => {
    const entries = [
      { name: "ls", command: "mcpman list --json" },
      { name: "doc|check", command: "mcpman doctor --fail-on error" },
      { name: "up", command: "npx phiguard scan" },
    ];

    expect(parseAliasExcludes(" ls, DOCTOR , ")).toEqual(["ls", "doctor"]);
    expect(filterAliasList(entries, "ls, phiguard")).toEqual([entries[1]]);
    expect(summarizeAliasList(entries)).toEqual({ total: 3, uniqueTargets: 2 });

    const listSub = (aliasCommand.subCommands as Record<string, { args?: Record<string, unknown> }>)
      ?.list;
    expect(listSub?.args?.exclude).toBeDefined();
    expect(listSub?.args?.markdown).toBeDefined();
    expect(listSub?.args?.["summary-only"]).toBeDefined();
    expect((listSub?.args?.output as { alias?: string })?.alias).toBe("o");

    const mdFull = formatAliasListMarkdown(entries);
    expect(mdFull).toContain("## mcpman Aliases Report");
    expect(mdFull).toContain("| `doc\\|check` | `mcpman doctor --fail-on error` |");

    const mdSummary = formatAliasListMarkdown(entries, { summaryOnly: true });
    expect(mdSummary).toContain("- **Total Aliases:** `3`");
    expect(mdSummary).not.toContain("| Alias |");

    const mdEmpty = formatAliasListMarkdown([]);
    expect(mdEmpty).toContain("_No command aliases defined._");

    const tmpRoot = mkdtempSync(join(tmpdir(), "mcpman-alias-"));
    try {
      const target = join(tmpRoot, "nested", "aliases.md");
      const written = writeAliasReportFile(target, mdFull.trimEnd());
      expect(readFileSync(written, "utf-8").endsWith("\n")).toBe(true);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("supports --exclude, --markdown, --summary-only, -o/--output & conflict guard on group list (v2.64.0)", () => {
    const groups = [
      { name: "core", servers: ["filesystem", "github"] },
      { name: "db|ops", servers: ["postgres", "sqlite"] },
      { name: "empty", servers: [] },
    ];

    expect(parseGroupExcludes(" CORE, sqlite , ")).toEqual(["core", "sqlite"]);
    expect(filterGroupList(groups, "core, sqlite")).toEqual([groups[2]]);
    expect(summarizeGroupList(groups)).toEqual({
      total: 3,
      totalServers: 4,
      uniqueServers: 4,
    });

    const listSub = (groupCommand.subCommands as Record<string, { args?: Record<string, unknown> }>)
      ?.list;
    expect(listSub?.args?.exclude).toBeDefined();
    expect(listSub?.args?.markdown).toBeDefined();
    expect(listSub?.args?.["summary-only"]).toBeDefined();
    expect((listSub?.args?.output as { alias?: string })?.alias).toBe("o");

    const mdFull = formatGroupListMarkdown(groups);
    expect(mdFull).toContain("## mcpman Groups Report");
    expect(mdFull).toContain("| `db\\|ops` | 2 | `postgres`, `sqlite` |");
    expect(mdFull).toContain("| `empty` | 0 | — |");

    const mdSummary = formatGroupListMarkdown(groups, { summaryOnly: true });
    expect(mdSummary).toContain("- **Total Groups:** `3`");
    expect(mdSummary).toContain("- **Total Memberships:** `4`");
    expect(mdSummary).not.toContain("| Group |");

    const mdEmpty = formatGroupListMarkdown([]);
    expect(mdEmpty).toContain("_No server groups defined._");

    const tmpRoot = mkdtempSync(join(tmpdir(), "mcpman-group-"));
    try {
      const target = join(tmpRoot, "nested", "groups.md");
      const written = writeGroupReportFile(target, mdFull.trimEnd());
      expect(readFileSync(written, "utf-8").endsWith("\n")).toBe(true);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
