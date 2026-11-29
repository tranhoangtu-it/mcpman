/**
 * pin.ts
 * CLI command: `mcpman pin <server> [version]`
 * Pins a server to a specific version, preventing auto-update notifications.
 * Flags: --unpin, --list, --all, --json
 */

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

/** Resolve target server names for single-server or `--all` batch pin operations. */
export function resolveBatchPinTargets(
  lockfile: Pick<LockfileData, "servers">,
  opts: { server?: string; all?: boolean },
): string[] {
  if (opts.all) {
    return Object.keys(lockfile.servers).sort();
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
    json: {
      type: "boolean",
      description: "Output structured JSON",
      default: false,
    },
  },
  run({ args }) {
    const lockfile = readLockfile();

    // --list: show all pins
    if (args.list) {
      const pins = listPins();
      if (args.json) {
        console.log(JSON.stringify(formatPinListJson(lockfile, pins), null, 2));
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
        const pins = listPins();
        const unpinned: string[] = [];
        for (const p of pins) {
          unpinServer(p.server);
          unpinned.push(p.server);
        }
        if (args.json) {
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
      }
      if (!isPinned(args.server)) {
        if (args.json) {
          console.log(
            JSON.stringify({ action: "unpin", server: args.server, unpinned: false }, null, 2),
          );
        } else {
          console.log(pc.dim(`"${args.server}" is not pinned.`));
        }
        return;
      }
      unpinServer(args.server);
      if (args.json) {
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
      const targets = resolveBatchPinTargets(lockfile, { all: true });
      if (targets.length === 0) {
        console.error(`${pc.red("✗")} No servers found in lockfile.`);
        process.exit(1);
      }
      const pinned: Array<{ server: string; version: string; previous: string | null }> = [];
      for (const srv of targets) {
        const ver = args.version ?? lockfile.servers[srv]?.version;
        if (!ver) continue;
        const previous = getPinnedVersion(srv);
        pinServer(srv, ver);
        pinned.push({ server: srv, version: ver, previous });
      }
      if (args.json) {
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
      }
    }

    const prev = getPinnedVersion(args.server);
    pinServer(args.server, version);

    if (args.json) {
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
