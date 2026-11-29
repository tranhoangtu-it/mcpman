/**
 * why.ts
 * Show why a server is installed — source, clients, profiles, env vars.
 * Like `npm why` or `brew uses`. All data from local files, no network calls.
 */

import { defineCommand } from "citty";
import pc from "picocolors";
import {
  type WhyResult,
  formatWhyOutput,
  getAllServerProvenance,
  getServerProvenance,
} from "../core/why-service.js";

function printOrphanedSummary(result: WhyResult): void {
  console.log(pc.yellow(`\n  Server '${result.name}' is orphaned:`));
  console.log(pc.dim("  Found in client config(s) but not in lockfile."));
  console.log(pc.dim(`  Run ${pc.cyan("mcpman sync --remove")} to clean up.\n`));
  const registeredClients = result.clients.filter((c) => c.registered).map((c) => c.type);
  if (registeredClients.length > 0) {
    console.log(`  Registered in: ${registeredClients.join(", ")}`);
  }
}

export default defineCommand({
  meta: {
    name: "why",
    description: "Show why a server is installed (provenance, clients, profiles)",
  },
  args: {
    server: {
      type: "positional",
      description: "Server name to inspect",
      required: false,
    },
    all: {
      type: "boolean",
      description: "Inspect provenance for all installed and orphaned servers",
      default: false,
    },
    orphaned: {
      type: "boolean",
      description: "List only orphaned servers found in client configs but missing from lockfile",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output as JSON for scripting",
      default: false,
    },
  },
  async run({ args }) {
    const serverName = (args.server as string | undefined)?.trim();
    const asJson = Boolean(args.json);
    const orphanedOnly = Boolean(args.orphaned);
    const showAll = Boolean(args.all) || orphanedOnly;

    if (showAll) {
      const results = await getAllServerProvenance(undefined, undefined, orphanedOnly);
      if (asJson) {
        console.log(
          JSON.stringify(
            {
              total: results.length,
              orphaned: results.filter((r) => r.orphaned).length,
              servers: results,
            },
            null,
            2,
          ),
        );
        return;
      }

      if (results.length === 0) {
        console.log(
          pc.dim(
            orphanedOnly
              ? "  No orphaned servers found."
              : "  No installed or orphaned servers found.",
          ),
        );
        return;
      }

      for (const result of results) {
        if (result.orphaned) {
          printOrphanedSummary(result);
        } else {
          console.log();
          console.log(formatWhyOutput(result));
          console.log();
        }
      }
      return;
    }

    if (!serverName) {
      const msg = "Specify a <server> name or pass --all / --orphaned.";
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(`  ${msg}`));
      }
      process.exit(1);
    }

    const result = await getServerProvenance(serverName);

    if (!result) {
      const msg = `Server '${serverName}' not found in lockfile or any client config.`;
      if (asJson) {
        console.log(JSON.stringify({ error: msg }, null, 2));
      } else {
        console.error(pc.red(`  ${msg}`));
        console.error(pc.dim(`  Run ${pc.cyan("mcpman list")} to see installed servers.`));
      }
      process.exit(1);
    }

    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    if (result.orphaned) {
      printOrphanedSummary(result);
      return;
    }

    console.log();
    console.log(formatWhyOutput(result));
    console.log();
  },
});
