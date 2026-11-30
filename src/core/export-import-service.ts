/**
 * export-import-service.ts
 * Creates portable export bundles and imports them to restore
 * mcpman config, lockfile, vault, and plugin registrations.
 */

import fs from "node:fs";
import { APP_VERSION } from "../utils/constants.js";
import type { ConfigData } from "./config-service.js";
import { readConfig, writeConfig } from "./config-service.js";
import type { LockEntry, LockfileData } from "./lockfile.js";
import { readLockfile, resolveLockfilePath, writeLockfile } from "./lockfile.js";
import { installPluginPackage } from "./plugin-loader.js";
import type { VaultData } from "./vault-service.js";
import { getVaultPath, readVault, writeVault } from "./vault-service.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface ExportBundle {
  mcpmanVersion: string;
  exportedAt: string;
  config: ConfigData;
  lockfile: LockfileData;
  /** Raw encrypted vault data — same password needed on import */
  vault?: VaultData;
  /** Plugin package names to re-install on import */
  plugins?: string[];
}

export interface ServerFilterOptions {
  servers?: string[];
  excludeServers?: string[];
}

export interface ExportOptions extends ServerFilterOptions {
  includeVault?: boolean;
  includePlugins?: boolean;
}

export interface ImportOptions extends ServerFilterOptions {
  /** Skip confirmation prompts */
  yes?: boolean;
  /** Preview only — don't write anything */
  dryRun?: boolean;
  /** Merge imported config/lockfile/vault into existing state instead of overwriting */
  merge?: boolean;
}

export interface ImportSummary {
  configKeys: number;
  servers: number;
  vaultImported: boolean;
  pluginsInstalled: number;
  dryRun: boolean;
}

export interface PortableMcpServerEntry {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  type?: "stdio" | "http" | "sse";
  url?: string;
}

/** Filter lockfile server entries by optional allowlist and exclude list without mutating inputs. */
export function filterLockfileServers(
  servers: Record<string, LockEntry>,
  opts: ServerFilterOptions = {},
): Record<string, LockEntry> {
  const allowSet =
    opts.servers && opts.servers.length > 0
      ? new Set(opts.servers.map((s) => s.trim()).filter(Boolean))
      : null;
  const excludeSet =
    opts.excludeServers && opts.excludeServers.length > 0
      ? new Set(opts.excludeServers.map((s) => s.trim()).filter(Boolean))
      : null;

  const out: Record<string, LockEntry> = {};
  for (const name of Object.keys(servers).sort((a, b) => a.localeCompare(b))) {
    if (allowSet && !allowSet.has(name)) continue;
    if (excludeSet?.has(name)) continue;
    const entry = servers[name];
    if (entry) out[name] = entry;
  }
  return out;
}

/** Return a shallow copy of an export bundle filtered by server allowlist and exclusions. */
export function filterExportBundle(
  bundle: ExportBundle,
  opts: ServerFilterOptions = {},
): ExportBundle {
  if (!opts.servers?.length && !opts.excludeServers?.length) {
    return bundle;
  }
  return {
    ...bundle,
    lockfile: {
      ...bundle.lockfile,
      servers: filterLockfileServers(bundle.lockfile.servers, opts),
    },
  };
}

/** Convert lockfile entries into standard `.mcp.json` `{ mcpServers }` format with `${VAR}` placeholders. */
export function buildPortableMcpServers(
  lockfile: LockfileData,
  opts: ServerFilterOptions = {},
): { mcpServers: Record<string, PortableMcpServerEntry> } {
  const filtered = filterLockfileServers(lockfile.servers, opts);
  const mcpServers: Record<string, PortableMcpServerEntry> = {};

  for (const [name, entry] of Object.entries(filtered)) {
    if (entry.url) {
      mcpServers[name] = {
        ...(entry.transport ? { type: entry.transport } : {}),
        url: entry.url,
      };
      continue;
    }

    const envKeys = Array.isArray(entry.envVars)
      ? [...entry.envVars]
          .map((k) => k.trim())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b))
      : [];
    const env =
      envKeys.length > 0
        ? Object.fromEntries(envKeys.map((key) => [key, `\${${key}}`]))
        : undefined;

    mcpServers[name] = {
      command: entry.command,
      args: Array.isArray(entry.args) ? [...entry.args] : [],
      ...(env ? { env } : {}),
    };
  }

  return { mcpServers };
}

// ── Export ──────────────────────────────────────────────────────────────────

/** Create a full or server-filtered export bundle from current mcpman state. */
export function createExportBundle(opts: ExportOptions = {}): ExportBundle {
  const { includeVault = true, includePlugins = true, servers, excludeServers } = opts;

  const config = readConfig();
  const lockfile = readLockfile();
  const filteredLockfile: LockfileData =
    servers?.length || excludeServers?.length
      ? {
          ...lockfile,
          servers: filterLockfileServers(lockfile.servers, { servers, excludeServers }),
        }
      : lockfile;

  const bundle: ExportBundle = {
    mcpmanVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    config,
    lockfile: filteredLockfile,
  };

  if (includeVault) {
    const vaultPath = getVaultPath();
    if (fs.existsSync(vaultPath)) {
      bundle.vault = readVault();
    }
  }

  if (includePlugins && config.plugins && config.plugins.length > 0) {
    bundle.plugins = [...config.plugins];
  }

  return bundle;
}

// ── Import ─────────────────────────────────────────────────────────────────

/** Validate an export bundle structure. Returns error message or null if valid. */
export function validateBundle(data: unknown): string | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return "Bundle must be a JSON object";
  }

  const bundle = data as Record<string, unknown>;

  if (typeof bundle.mcpmanVersion !== "string") {
    return "Missing or invalid mcpmanVersion field";
  }
  if (typeof bundle.exportedAt !== "string") {
    return "Missing or invalid exportedAt field";
  }
  if (typeof bundle.config !== "object" || bundle.config === null) {
    return "Missing or invalid config field";
  }
  if (typeof bundle.lockfile !== "object" || bundle.lockfile === null) {
    return "Missing or invalid lockfile field";
  }

  const lockfile = bundle.lockfile as Record<string, unknown>;
  if (lockfile.lockfileVersion !== 1) {
    return "Unsupported lockfile version";
  }

  return null;
}

/**
 * Import an export bundle. Overwrites or merges existing config/lockfile/vault.
 * Plugins are re-installed via npm.
 */
export function importBundle(bundle: ExportBundle, opts: ImportOptions = {}): ImportSummary {
  const { dryRun = false, merge = false, servers, excludeServers } = opts;
  const effectiveBundle = filterExportBundle(bundle, { servers, excludeServers });

  const summary: ImportSummary = {
    configKeys: Object.keys(effectiveBundle.config).length,
    servers: Object.keys(effectiveBundle.lockfile.servers).length,
    vaultImported: false,
    pluginsInstalled: 0,
    dryRun,
  };

  if (dryRun) {
    summary.vaultImported = !!effectiveBundle.vault;
    summary.pluginsInstalled = effectiveBundle.plugins?.length ?? 0;
    return summary;
  }

  if (merge) {
    const nextConfig = { ...readConfig(), ...effectiveBundle.config };
    writeConfig(nextConfig);

    const existingLockfile = readLockfile();
    writeLockfile(
      {
        lockfileVersion: 1,
        servers: {
          ...existingLockfile.servers,
          ...effectiveBundle.lockfile.servers,
        },
      },
      resolveLockfilePath(),
    );

    if (effectiveBundle.vault) {
      const existingVault = fs.existsSync(getVaultPath())
        ? readVault()
        : { version: 1 as const, servers: {} };
      writeVault({
        version: 1,
        servers: {
          ...existingVault.servers,
          ...effectiveBundle.vault.servers,
        },
      });
      summary.vaultImported = true;
    }
  } else {
    writeConfig(effectiveBundle.config);
    writeLockfile(effectiveBundle.lockfile, resolveLockfilePath());

    if (effectiveBundle.vault) {
      writeVault(effectiveBundle.vault);
      summary.vaultImported = true;
    }
  }

  if (effectiveBundle.plugins && effectiveBundle.plugins.length > 0) {
    for (const pkg of effectiveBundle.plugins) {
      try {
        installPluginPackage(pkg);
        summary.pluginsInstalled++;
      } catch {
        // Skip failing plugin installs — logged by caller
      }
    }
  }

  return summary;
}
