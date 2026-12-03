/**
 * secrets.ts
 * CLI command: `mcpman secrets <set|list|remove> ...`
 * Manages encrypted secrets stored in the local vault (~/.mcpman/vault.enc).
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import pc from "picocolors";
import { getMasterPassword, listSecrets, removeSecret, setSecret } from "../core/vault-service.js";

// ── Helpers ────────────────────────────────────────────────────────────────

export interface SecretServerSummary {
  server: string;
  keys: string[];
  keyCount?: number;
}

export interface SecretsListJsonPayload {
  server?: string;
  count: number;
  servers: Array<{ server: string; keyCount: number; keys: string[] }>;
}

export interface SecretsListSummaryStats {
  server?: string;
  serverCount: number;
  count: number;
  topServer: string | null;
  topServerKeyCount: number;
}

function escapeSecretsMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/**
 * Parses a comma-separated `--exclude` filter into trimmed lowercase tokens.
 */
export function parseSecretsExcludes(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Excludes vault entries where server name or any key name matches an exclude token.
 */
export function filterSecretsList(
  payload: SecretsListJsonPayload,
  rawExclude?: string,
): SecretsListJsonPayload {
  const excluded = parseSecretsExcludes(rawExclude);
  if (excluded.length === 0) return payload;

  const servers = payload.servers.filter((entry) => {
    const srv = entry.server.toLowerCase();
    if (excluded.some((tok) => srv.includes(tok))) return false;
    return true;
  });
  const count = servers.reduce((sum, entry) => sum + entry.keyCount, 0);
  return payload.server ? { server: payload.server, count, servers } : { count, servers };
}

/**
 * Computes aggregate key counts across filtered vault servers.
 */
export function summarizeSecretsList(payload: SecretsListJsonPayload): SecretsListSummaryStats {
  let topServer: string | null = null;
  let topServerKeyCount = 0;
  for (const entry of payload.servers) {
    if (entry.keyCount > topServerKeyCount) {
      topServer = entry.server;
      topServerKeyCount = entry.keyCount;
    }
  }
  return {
    ...(payload.server ? { server: payload.server } : {}),
    serverCount: payload.servers.length,
    count: payload.count,
    topServer,
    topServerKeyCount,
  };
}

/**
 * Formats vault key names (never secret values) as GitHub-Flavored Markdown.
 */
export function formatSecretsListMarkdown(
  payload: SecretsListJsonPayload,
  options: { summaryOnly?: boolean } = {},
): string {
  const stats = summarizeSecretsList(payload);
  const lines: string[] = [
    "## mcpman Vault Secrets Report",
    "",
    `- **Servers:** \`${stats.serverCount}\` | **Keys:** \`${stats.count}\`${stats.server ? ` | **Filter:** \`${escapeSecretsMdCell(stats.server)}\`` : ""}`,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (payload.servers.length === 0) {
    lines.push("_No encrypted secret keys matched your filter._", "");
    return `${lines.join("\n")}\n`;
  }

  lines.push("| Server | Keys Count | Key Names |", "|---|---:|---|");
  for (const entry of payload.servers) {
    lines.push(
      `| \`${escapeSecretsMdCell(entry.server)}\` | \`${entry.keyCount}\` | ${entry.keys.map((k) => `\`${escapeSecretsMdCell(k)}\``).join(", ")} |`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Writes a vault secrets key report to disk, creating missing parent directories.
 */
export function writeSecretsReportFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

/**
 * Build a deterministic JSON summary of stored vault key names (never values).
 */
export function buildSecretsListJson(
  results: Array<{ server: string; keys: string[] }>,
  server?: string,
): SecretsListJsonPayload {
  const sorted = [...results]
    .sort((a, b) => a.server.localeCompare(b.server))
    .map((entry) => {
      const sortedKeys = [...entry.keys].sort((a, b) => a.localeCompare(b));
      return {
        server: entry.server,
        keyCount: sortedKeys.length,
        keys: sortedKeys,
      };
    });
  const count = sorted.reduce((total, entry) => total + entry.keyCount, 0);
  return server ? { server, count, servers: sorted } : { count, servers: sorted };
}

/**
 * Mask a secret value for display.
 * Short values (<= 8 chars): fully masked as "***".
 * Longer values: first 4 chars + "***" + last 3 chars.
 */
function maskValue(value: string): string {
  if (value.length <= 8) return "***";
  return `${value.slice(0, 4)}***${value.slice(-3)}`;
}

/** Parse "KEY=VALUE" string. Returns null if format is invalid. */
function parseKeyValue(input: string): { key: string; value: string } | null {
  const idx = input.indexOf("=");
  if (idx <= 0) return null;
  return { key: input.slice(0, idx), value: input.slice(idx + 1) };
}

// ── Sub-command: set ───────────────────────────────────────────────────────

const setCommand = defineCommand({
  meta: { name: "set", description: "Store an encrypted secret for a server" },
  args: {
    server: {
      type: "positional",
      description: "Server name (e.g. @modelcontextprotocol/server-github)",
      required: true,
    },
    keyvalue: {
      type: "positional",
      description: "KEY=VALUE pair to store",
      required: true,
    },
  },
  async run({ args }) {
    const parsed = parseKeyValue(args.keyvalue);
    if (!parsed) {
      console.error(`${pc.red("✗")} Invalid format. Expected KEY=VALUE`);
      process.exit(1);
    }

    p.intro(pc.cyan("mcpman secrets set"));

    const isNew =
      listSecrets(args.server).length === 0 ||
      !listSecrets(args.server)[0]?.keys.includes(parsed.key);

    // First-time vault creation: confirm password
    const vaultPath = (await import("../core/vault-service.js")).getVaultPath();
    const vaultExists = (await import("node:fs")).existsSync(vaultPath);
    const password = await getMasterPassword(!vaultExists && isNew);

    const spin = p.spinner();
    spin.start("Encrypting secret...");
    try {
      setSecret(args.server, parsed.key, parsed.value, password);
      spin.stop(`${pc.green("✓")} Stored ${pc.bold(parsed.key)} for ${pc.cyan(args.server)}`);
    } catch (err) {
      spin.stop(`${pc.red("✗")} Failed to store secret`);
      console.error(pc.dim(String(err)));
      process.exit(1);
    }

    p.outro(pc.dim("Secret encrypted and saved to vault."));
  },
});

// ── Sub-command: list ──────────────────────────────────────────────────────

const listCommand = defineCommand({
  meta: { name: "list", description: "List secret keys stored in the vault" },
  args: {
    server: {
      type: "positional",
      description: "Filter by server name (optional)",
      required: false,
    },
    json: {
      type: "boolean",
      description: "Output key names as JSON (values never decrypted)",
      default: false,
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names/substrings to exclude",
    },
    markdown: {
      type: "boolean",
      description: "Output key report as GitHub-Flavored Markdown",
      default: false,
    },
    "summary-only": {
      type: "boolean",
      description: "Output compact summary totals only",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write JSON or Markdown report to file path",
    },
  },
  async run({ args }) {
    const asJson = Boolean(args?.json);
    const asMarkdown = Boolean(args?.markdown);
    const summaryOnly = Boolean(args?.["summary-only"]);
    const outputPath = typeof args?.output === "string" ? args.output : undefined;
    const rawExclude = typeof args?.exclude === "string" ? args.exclude : undefined;

    if (asJson && asMarkdown) {
      console.error(`${pc.red("✗")} Cannot combine --json and --markdown output flags.`);
      process.exit(1);
    }

    const serverFilter = args.server || undefined;
    const results = listSecrets(serverFilter);
    const payload = filterSecretsList(buildSecretsListJson(results, serverFilter), rawExclude);

    if (asMarkdown) {
      const md = formatSecretsListMarkdown(payload, { summaryOnly });
      if (outputPath) {
        const written = writeSecretsReportFile(outputPath, md);
        console.log(pc.dim(`  Vault secrets Markdown report written to ${written}`));
      } else {
        process.stdout.write(md);
      }
      return;
    }

    if (asJson || summaryOnly) {
      const serialized = JSON.stringify(
        summaryOnly ? summarizeSecretsList(payload) : payload,
        null,
        2,
      );
      if (outputPath) {
        const written = writeSecretsReportFile(outputPath, serialized);
        if (!asJson) {
          console.log(pc.dim(`  Vault secrets summary report written to ${written}`));
          return;
        }
      }
      console.log(serialized);
      return;
    }

    if (outputPath) {
      const written = writeSecretsReportFile(outputPath, formatSecretsListMarkdown(payload));
      console.log(pc.dim(`  Vault secrets Markdown report written to ${written}`));
      return;
    }

    if (payload.servers.length === 0) {
      const filter = args.server ? ` for ${pc.cyan(args.server)}` : "";
      console.log(pc.dim(`No secrets stored${filter}.`));
      return;
    }

    console.log("");
    for (const { server, keys } of payload.servers) {
      console.log(pc.bold(pc.cyan(server)));
      for (const key of keys) {
        // Display key with masked placeholder (no decryption)
        console.log(`  ${pc.green("●")} ${pc.bold(key)}  ${pc.dim(maskValue("••••••••••••"))}`);
      }
      console.log("");
    }

    console.log(
      pc.dim(
        `  ${payload.count} secret${payload.count !== 1 ? "s" : ""} in ${payload.servers.length} server${payload.servers.length !== 1 ? "s" : ""}`,
      ),
    );
  },
});

// ── Sub-command: remove ────────────────────────────────────────────────────

const removeCommand = defineCommand({
  meta: { name: "remove", description: "Delete a secret from the vault" },
  args: {
    server: {
      type: "positional",
      description: "Server name",
      required: true,
    },
    key: {
      type: "positional",
      description: "Secret key to remove",
      required: true,
    },
  },
  async run({ args }) {
    // Confirm before deletion
    const confirmed = await p.confirm({
      message: `Remove ${pc.bold(args.key)} from ${pc.cyan(args.server)}?`,
      initialValue: false,
    });

    if (p.isCancel(confirmed) || !confirmed) {
      p.cancel("Cancelled.");
      return;
    }

    try {
      removeSecret(args.server, args.key);
      console.log(`${pc.green("✓")} Removed ${pc.bold(args.key)} from ${pc.cyan(args.server)}`);
    } catch (err) {
      console.error(`${pc.red("✗")} Failed to remove secret`);
      console.error(pc.dim(String(err)));
      process.exit(1);
    }
  },
});

// ── Main command ───────────────────────────────────────────────────────────

export default defineCommand({
  meta: {
    name: "secrets",
    description: "Manage encrypted secrets for MCP servers",
  },
  subCommands: {
    set: setCommand,
    list: listCommand,
    remove: removeCommand,
  },
});
