/**
 * pin.ts
 * CLI command: `mcpman pin <server> [version]`
 * Pins a server to a specific version, preventing auto-update notifications.
 * Flags: --unpin, --list, --all, --exclude, --markdown, --summary-only, -o/--output, --json
 */

import fs from "node:fs";
import path from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { type LockfileData, readLockfile } from "../core/lockfile.js";
import {
  getPinnedVersion,
  isPinned,
  listPins,
  pinServer,
  unpinServer,
} from "../core/pin-service.js";

export interface PinListEntryJson {
  server: string;
  version: string;
  installedVersion: string | null;
}

export interface PinListJson {
  pinnedCount: number;
  totalServers: number;
  servers: PinListEntryJson[];
}

export interface PinSummaryStats {
  pinnedCount: number;
  totalServers: number;
  unpinnedCount: number;
  driftCount: number;
  missingFromLockfileCount: number;
}

/** Parse comma-separated or repeated server exclusion names into a trimmed set. */
export function parsePinExcludes(raw?: string | string[]): Set<string> {
  const excluded = new Set<string>();
  if (!raw) return excluded;
  const items = Array.isArray(raw) ? raw : [raw];
  for (const item of items) {
    for (const part of item.split(",")) {
      const trimmed = part.trim();
      if (trimmed) excluded.add(trimmed);
    }
  }
  return excluded;
}

/** Filter pin entries by `--exclude` server names. */
export function filterPinList<T extends { server: string }>(
  pins: T[],
  exclude?: string | string[],
): T[] {
  const excluded = parsePinExcludes(exclude);
  if (excluded.size === 0) return pins;
  return pins.filter((entry) => !excluded.has(entry.server));
}

/** Resolve target server names for single-server or `--all` batch pin operations. */
export function resolveBatchPinTargets(
  lockfile: Pick<LockfileData, "servers">,
  opts: { server?: string; all?: boolean; exclude?: string | string[] },
): string[] {
  if (opts.all) {
    const excluded = parsePinExcludes(opts.exclude);
    return Object.keys(lockfile.servers)
      .filter((name) => !excluded.has(name))
      .sort();
  }
  const single = opts.server?.trim();
  return single ? [single] : [];
}

/** Build structured JSON payload summarizing pinned servers and installed lockfile versions. */
export function formatPinListJson(
  lockfile: Pick<LockfileData, "servers">,
  pins: Array<{ server: string; version: string }> = listPins(),
): PinListJson {
  return {
    pinnedCount: pins.length,
    totalServers: Object.keys(lockfile.servers).length,
    servers: pins.map((p) => ({
      server: p.server,
      version: p.version,
      installedVersion: lockfile.servers[p.server]?.version ?? null,
    })),
  };
}

/** Compute aggregate counts across pinned servers vs lockfile state. */
export function summarizePinList(
  lockfile: Pick<LockfileData, "servers">,
  pins: Array<{ server: string; version: string }> = listPins(),
): PinSummaryStats {
  const lockServers = lockfile.servers;
  const pinnedNames = new Set(pins.map((p) => p.server));
  const totalServers = Object.keys(lockServers).length;
  const unpinnedCount = Object.keys(lockServers).filter((name) => !pinnedNames.has(name)).length;
  let driftCount = 0;
  let missingFromLockfileCount = 0;

  for (const p of pins) {
    const installed = lockServers[p.server]?.version ?? null;
    if (installed === null) {
      missingFromLockfileCount += 1;
    } else if (installed !== p.version) {
      driftCount += 1;
    }
  }

  return {
    pinnedCount: pins.length,
    totalServers,
    unpinnedCount,
    driftCount,
    missingFromLockfileCount,
  };
}

/** Format pinned servers and lockfile drift metrics as GitHub-Flavored Markdown. */
export function formatPinListMarkdown(
  lockfile: Pick<LockfileData, "servers">,
  pins: Array<{ server: string; version: string }> = listPins(),
  opts: { summaryOnly?: boolean } = {},
): string {
  const stats = summarizePinList(lockfile, pins);
  const lines = [
    "# MCP Server Pins",
    "",
    `- **Pinned:** ${stats.pinnedCount} / ${stats.totalServers} (${stats.unpinnedCount} unpinned, ${stats.driftCount} drift, ${stats.missingFromLockfileCount} missing from lockfile)`,
  ];

  if (opts.summaryOnly) {
    return lines.join("\n");
  }

  lines.push("");
  if (pins.length === 0) {
    lines.push("_No pinned servers._");
    return lines.join("\n");
  }

  lines.push("| Server | Pinned Version | Installed Version | Status |");
  lines.push("| --- | --- | --- | --- |");
  for (const { server, version } of pins) {
    const installed = lockfile.servers[server]?.version ?? null;
    const status = installed === null ? "missing" : installed === version ? "match" : "drift";
    const installedCell = installed ? `\`${installed}\`` : "_not installed_";
    lines.push(`| \`${server}\` | \`${version}\` | ${installedCell} | ${status} |`);
  }

  return lines.join("\n");
}

/** Write rendered pin report output to disk, creating parent directories as needed. */
export function writePinReportOutput(outputPath: string, content: string): string {
  const resolved = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content.endsWith("\n") ? content : `${content}\n`, "utf8");
  return resolved;
}

export default defineCommand({
  meta: {
    name: "pin",
    description: "Pin a server to a specific version",
  },
  args: {
    server: {
      type: "positional",
      description: "Server name to pin/unpin",
      required: false,
    },
    version: {
      type: "positional",
      description: "Version to pin to (defaults to currently installed version)",
      required: false,
    },
    unpin: {
      type: "boolean",
      description: "Remove the pin for a server",
      default: false,
    },
    list: {
      type: "boolean",
      description: "List all pinned servers",
      default: false,
    },
    all: {
      type: "boolean",
      description: "Pin or unpin all installed servers in lockfile",
      default: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude from --list, --all, or --unpin --all",
    },
    markdown: {
      type: "boolean",
      description: "Output GitHub-Flavored Markdown report (with --list)",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Show aggregate pin counts only (with --list)",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write --list JSON/Markdown output to file path",
    },
    json: {
      type: "boolean",
      description: "Output structured JSON",
      default: false,
    },
  },
  run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath = typeof args.output === "string" ? args.output : undefined;
    const excludeArg = typeof args.exclude === "string" ? args.exclude : undefined;

    if (asJson && asMarkdown) {
      console.error(pc.red("✗ Options --json and --markdown cannot be used together."));
      process.exit(1);
      return;
    }

    const lockfile = readLockfile();

    // --list: show all pins
    if (args.list) {
      const pins = filterPinList(listPins(), excludeArg);

      if (asJson || asMarkdown || summaryOnly || outputPath) {
        let rendered: string;
        if (asJson) {
          const payload = summaryOnly
            ? summarizePinList(lockfile, pins)
            : formatPinListJson(lockfile, pins);
          rendered = JSON.stringify(payload, null, 2);
        } else if (asMarkdown || (outputPath && !summaryOnly)) {
          rendered = formatPinListMarkdown(lockfile, pins, { summaryOnly });
        } else {
          const stats = summarizePinList(lockfile, pins);
          rendered = `Pinned: ${stats.pinnedCount}/${stats.totalServers} (${stats.unpinnedCount} unpinned, ${stats.driftCount} drift, ${stats.missingFromLockfileCount} missing)`;
        }

        if (outputPath) {
          writePinReportOutput(outputPath, rendered);
          console.log(pc.green(`✓ Pin report written to ${outputPath}`));
        } else {
          console.log(rendered);
        }
        return;
      }

      if (pins.length === 0) {
        console.log(pc.dim("No servers are pinned."));
        return;
      }
      console.log(`\n  ${pc.bold("Pinned servers")}\n`);
      for (const { server, version } of pins) {
        console.log(`  ${pc.cyan(pc.bold(server))}  ${pc.dim("@")}${pc.green(version)}`);
      }
      console.log("");
      return;
    }

    // --unpin: remove pin(s)
    if (args.unpin) {
      if (args.all) {
        const pins = filterPinList(listPins(), excludeArg);
        const unpinned: string[] = [];
        for (const p of pins) {
          unpinServer(p.server);
          unpinned.push(p.server);
        }
        if (asJson) {
          console.log(JSON.stringify({ action: "unpin", all: true, unpinned }, null, 2));
        } else if (unpinned.length === 0) {
          console.log(pc.dim("No servers are pinned."));
        } else {
          console.log(`${pc.green("✓")} Unpinned ${unpinned.length} server(s).`);
        }
        return;
      }

      if (!args.server) {
        console.error(`${pc.red("✗")} Specify a server name to unpin.`);
        process.exit(1);
        return;
      }
      if (!isPinned(args.server)) {
        if (asJson) {
          console.log(
            JSON.stringify({ action: "unpin", server: args.server, unpinned: false }, null, 2),
          );
        } else {
          console.log(pc.dim(`"${args.server}" is not pinned.`));
        }
        return;
      }
      unpinServer(args.server);
      if (asJson) {
        console.log(
          JSON.stringify({ action: "unpin", server: args.server, unpinned: true }, null, 2),
        );
      } else {
        console.log(`${pc.green("✓")} Unpinned ${pc.cyan(args.server)}`);
      }
      return;
    }

    // --all: batch-pin all servers in lockfile
    if (args.all) {
      const targets = resolveBatchPinTargets(lockfile, { all: true, exclude: excludeArg });
      if (targets.length === 0) {
        console.error(`${pc.red("✗")} No servers found in lockfile.`);
        process.exit(1);
        return;
      }
      const pinned: Array<{ server: string; version: string; previous: string | null }> = [];
      for (const srv of targets) {
        const ver = args.version ?? lockfile.servers[srv]?.version;
        if (!ver) continue;
        const previous = getPinnedVersion(srv);
        pinServer(srv, ver);
        pinned.push({ server: srv, version: ver, previous });
      }
      if (asJson) {
        console.log(JSON.stringify({ action: "pin", all: true, pinned }, null, 2));
      } else {
        console.log(`${pc.green("✓")} Pinned ${pinned.length} server(s).`);
      }
      return;
    }

    // pin <server> [version]
    if (!args.server) {
      console.error(`${pc.red("✗")} Specify a server name to pin. Use --list to see pins.`);
      process.exit(1);
      return;
    }

    // Determine version: explicit arg or read from lockfile
    let version = args.version;
    if (!version) {
      version = lockfile.servers[args.server]?.version;
      if (!version) {
        console.error(
          `${pc.red("✗")} "${args.server}" not found in lockfile. Specify a version explicitly.`,
        );
        process.exit(1);
        return;
      }
    }

    const prev = getPinnedVersion(args.server);
    pinServer(args.server, version);

    if (asJson) {
      console.log(
        JSON.stringify(
          { action: "pin", server: args.server, version, previous: prev ?? null },
          null,
          2,
        ),
      );
      return;
    }

    if (prev && prev !== version) {
      console.log(
        `${pc.green("✓")} Re-pinned ${pc.cyan(args.server)} ${pc.dim(prev)} → ${pc.green(version)}`,
      );
    } else {
      console.log(`${pc.green("✓")} Pinned ${pc.cyan(args.server)} @ ${pc.green(version)}`);
    }
    console.log(pc.dim("  Update notifications will be suppressed for this server."));
  },
});
