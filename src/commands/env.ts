/**
 * env.ts
 * CLI command: `mcpman env <action> <server> [key[=value]...]`
 * Per-server plain env var CRUD. For sensitive values, use `mcpman secrets`.
 */

import { defineCommand } from "citty";
import pc from "picocolors";
import {
  clearEnv,
  deleteEnv,
  getEnv,
  listEnv,
  listEnvServers,
  setEnv,
} from "../core/env-manager.js";

export const SENSITIVE_ENV_KEY_RE =
  /(secret|token|password|passwd|api[_-]?key|private[_-]?key|auth)/i;

export interface EnvListJsonServerEntry {
  keys: string[];
  values: Record<string, string>;
}

export interface EnvListJsonResult {
  server?: string;
  count: number;
  servers: Record<string, EnvListJsonServerEntry>;
}

/**
 * Build structured JSON payload for `mcpman env list --json`, masking sensitive-looking values
 * unless `reveal` is explicitly true.
 */
export function buildEnvListJson(
  stores: Record<string, Record<string, string>>,
  opts?: { server?: string; reveal?: boolean },
): EnvListJsonResult {
  const reveal = Boolean(opts?.reveal);
  const serverNames = Object.keys(stores).sort();
  const servers: Record<string, EnvListJsonServerEntry> = {};

  for (const srv of serverNames) {
    const raw = stores[srv] ?? {};
    const keys = Object.keys(raw).sort();
    const values: Record<string, string> = {};
    for (const k of keys) {
      values[k] = !reveal && SENSITIVE_ENV_KEY_RE.test(k) ? "****" : (raw[k] ?? "");
    }
    servers[srv] = { keys, values };
  }

  return {
    ...(opts?.server ? { server: opts.server } : {}),
    count: serverNames.length,
    servers,
  };
}

// ── Sub-commands ──────────────────────────────────────────────────────────────

const setCmd = defineCommand({
  meta: { name: "set", description: "Set env var(s) for a server" },
  args: {
    server: { type: "positional", description: "Server name", required: true },
    pairs: { type: "positional", description: "KEY=VALUE pair(s)", required: true },
  },
  run({ args }) {
    const pairs = Array.isArray(args.pairs) ? args.pairs : [args.pairs];
    for (const pair of pairs) {
      const idx = pair.indexOf("=");
      if (idx <= 0) {
        console.error(`${pc.red("✗")} Invalid format: "${pair}". Expected KEY=VALUE`);
        process.exit(1);
      }
      const key = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      setEnv(args.server, key, value);
      console.log(
        `${pc.green("✓")} Set ${pc.bold(key)}=${pc.dim(value)} for ${pc.cyan(args.server)}`,
      );
    }
  },
});

const getCmd = defineCommand({
  meta: { name: "get", description: "Get an env var for a server" },
  args: {
    server: { type: "positional", description: "Server name", required: true },
    key: { type: "positional", description: "Variable name", required: true },
  },
  run({ args }) {
    const value = getEnv(args.server, args.key);
    if (value === null) {
      console.error(`${pc.red("✗")} No env var "${args.key}" for ${pc.cyan(args.server)}`);
      process.exit(1);
    }
    console.log(value);
  },
});

const listCmd = defineCommand({
  meta: { name: "list", description: "List env vars for a server (or all servers)" },
  args: {
    server: { type: "positional", description: "Server name (optional)", required: false },
    json: { type: "boolean", description: "Output as JSON", default: false },
    reveal: {
      type: "boolean",
      description: "Include unmasked values for sensitive-looking keys in --json",
      default: false,
    },
  },
  run({ args }) {
    if (args.json) {
      const stores: Record<string, Record<string, string>> = {};
      if (args.server) {
        const store = listEnv(args.server);
        if (Object.keys(store).length > 0) {
          stores[args.server] = store;
        }
      } else {
        for (const srv of listEnvServers()) {
          stores[srv] = listEnv(srv);
        }
      }
      console.log(
        JSON.stringify(
          buildEnvListJson(stores, {
            server: args.server || undefined,
            reveal: Boolean(args.reveal),
          }),
          null,
          2,
        ),
      );
      return;
    }

    if (args.server) {
      const store = listEnv(args.server);
      const keys = Object.keys(store);
      if (keys.length === 0) {
        console.log(pc.dim(`No env vars for ${pc.cyan(args.server)}.`));
        return;
      }
      console.log(`\n${pc.bold(pc.cyan(args.server))}`);
      for (const [k, v] of Object.entries(store)) {
        console.log(`  ${pc.green("●")} ${pc.bold(k)}=${pc.dim(v)}`);
      }
      console.log("");
    } else {
      const servers = listEnvServers();
      if (servers.length === 0) {
        console.log(pc.dim("No env vars stored."));
        return;
      }
      for (const srv of servers) {
        const store = listEnv(srv);
        console.log(`\n${pc.bold(pc.cyan(srv))}`);
        for (const [k, v] of Object.entries(store)) {
          console.log(`  ${pc.green("●")} ${pc.bold(k)}=${pc.dim(v)}`);
        }
      }
      console.log("");
    }
  },
});

const delCmd = defineCommand({
  meta: { name: "del", description: "Delete an env var for a server" },
  args: {
    server: { type: "positional", description: "Server name", required: true },
    key: { type: "positional", description: "Variable name to delete", required: true },
  },
  run({ args }) {
    deleteEnv(args.server, args.key);
    console.log(`${pc.green("✓")} Deleted ${pc.bold(args.key)} from ${pc.cyan(args.server)}`);
  },
});

const clearCmd = defineCommand({
  meta: { name: "clear", description: "Clear all env vars for a server" },
  args: {
    server: { type: "positional", description: "Server name", required: true },
  },
  run({ args }) {
    clearEnv(args.server);
    console.log(`${pc.green("✓")} Cleared all env vars for ${pc.cyan(args.server)}`);
  },
});

// ── Main command ──────────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "env",
    description: "Manage per-server environment variables (non-sensitive)",
  },
  subCommands: {
    set: setCmd,
    get: getCmd,
    list: listCmd,
    del: delCmd,
    clear: clearCmd,
  },
});
