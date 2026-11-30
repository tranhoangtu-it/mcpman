import path from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import type { ClientType } from "../clients/types.js";
import {
  LOCKFILE_NAME,
  type LockEntry,
  addEntry,
  createEmptyLockfile,
  findLockfile,
} from "../core/lockfile.js";
import { computeIntegrity } from "../core/registry.js";

export interface InitReportJson {
  lockfilePath: string;
  overwritten: boolean;
  detectedClients: number;
  importedClients: string[];
  importedServers: string[];
  importedCount: number;
}

export function buildInitReportJson(opts: {
  lockfilePath: string;
  overwritten: boolean;
  detectedClients: number;
  importedClients: string[];
  importedServers: string[];
  importedCount: number;
}): InitReportJson {
  return {
    lockfilePath: opts.lockfilePath,
    overwritten: opts.overwritten,
    detectedClients: opts.detectedClients,
    importedClients: [...opts.importedClients],
    importedServers: [...opts.importedServers],
    importedCount: opts.importedCount,
  };
}

export default defineCommand({
  meta: {
    name: "init",
    description: "Initialize mcpman.lock in the current project",
  },
  args: {
    yes: {
      type: "boolean",
      alias: "y",
      description: "Auto-import all servers without prompting",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output initialization summary as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const nonInteractive = args.yes || asJson || !process.stdout.isTTY;

    if (!asJson) {
      p.intro("mcpman init");
    }

    const targetPath = path.join(process.cwd(), LOCKFILE_NAME);

    // Check if lockfile already exists
    const existing = findLockfile();
    const overwritten = Boolean(existing);
    if (existing) {
      if (nonInteractive) {
        if (!asJson) {
          p.log.warn(`Lockfile already exists: ${existing} — overwriting (non-interactive).`);
        }
      } else {
        p.log.warn(`Lockfile already exists: ${existing}`);
        const overwrite = await p.confirm({ message: "Overwrite?" });
        if (p.isCancel(overwrite) || !overwrite) {
          p.outro("Cancelled.");
          return;
        }
      }
    }

    // Dynamically load client detector (built by dev-2)
    let clients: import("../clients/types.js").ClientHandler[] = [];
    try {
      const mod = await import("../clients/client-detector.js");
      clients = await mod.getInstalledClients();
    } catch {
      if (!asJson) {
        p.log.warn("Could not detect AI clients — creating empty lockfile.");
      }
    }

    // Collect servers per client
    const clientServers: Array<{
      client: import("../clients/types.js").ClientHandler;
      servers: Record<string, import("../clients/types.js").ServerEntry>;
    }> = [];

    for (const client of clients) {
      try {
        const config = await client.readConfig();
        if (Object.keys(config.servers).length > 0) {
          clientServers.push({ client, servers: config.servers });
        }
      } catch {
        // skip unreadable configs
      }
    }

    // Create empty lockfile first
    createEmptyLockfile(targetPath);

    if (clientServers.length === 0) {
      if (asJson) {
        console.log(
          JSON.stringify(
            buildInitReportJson({
              lockfilePath: targetPath,
              overwritten,
              detectedClients: clients.length,
              importedClients: [],
              importedServers: [],
              importedCount: 0,
            }),
            null,
            2,
          ),
        );
      } else {
        p.log.info("No existing servers found in any client config.");
        p.outro(`Created ${LOCKFILE_NAME} — add it to version control!`);
      }
      return;
    }

    let selected: string[];

    if (nonInteractive) {
      // Auto-select all clients in non-interactive mode
      selected = clientServers.map((cs) => cs.client.type);
      if (!asJson) {
        p.log.info(`Non-interactive mode: importing all ${clientServers.length} client(s).`);
      }
    } else {
      // Prompt which clients to import from
      const options = clientServers.map((cs) => ({
        value: cs.client.type,
        label: `${cs.client.displayName} (${Object.keys(cs.servers).length} servers)`,
      }));

      const toImport = await p.multiselect({
        message: "Import existing servers into lockfile?",
        options,
        required: false,
      });

      if (p.isCancel(toImport)) {
        p.outro(`Created empty ${LOCKFILE_NAME}`);
        return;
      }

      selected = toImport as unknown as string[];
    }

    let importCount = 0;
    const importedClients: string[] = [];
    const importedServers: string[] = [];

    for (const cs of clientServers) {
      if (!selected.includes(cs.client.type)) continue;
      importedClients.push(cs.client.type);
      for (const [name, entry] of Object.entries(cs.servers)) {
        const resolved = `npm:${name}`;
        const lockEntry: LockEntry = {
          version: "unknown",
          source: "npm",
          resolved,
          integrity: computeIntegrity(resolved),
          runtime: "node",
          command: entry.command ?? "npx",
          args: entry.args ?? [],
          envVars: Object.keys(entry.env ?? {}),
          installedAt: new Date().toISOString(),
          clients: [cs.client.type as ClientType],
        };
        addEntry(name, lockEntry, targetPath);
        importedServers.push(name);
        importCount++;
      }
    }

    if (asJson) {
      console.log(
        JSON.stringify(
          buildInitReportJson({
            lockfilePath: targetPath,
            overwritten,
            detectedClients: clients.length,
            importedClients,
            importedServers,
            importedCount: importCount,
          }),
          null,
          2,
        ),
      );
      return;
    }

    p.outro(`Created ${LOCKFILE_NAME} with ${importCount} server(s) — commit to version control!`);
  },
});
