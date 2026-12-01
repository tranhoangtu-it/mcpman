import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import { quickHealthProbe } from "../core/health-checker.js";
import { getInstalledServers } from "../core/server-inventory.js";
import { json } from "../utils/logger.js";
import { parseDoctorExcludeList } from "./doctor.js";
import { CLIENT_DISPLAY, pad, truncate } from "./shared-helpers.js";

const STATUS_ICON = {
  healthy: pc.green("●"),
  unhealthy: pc.red("●"),
  unknown: pc.dim("○"),
};

export type ListServerStatus = "healthy" | "unhealthy" | "unknown";

export interface ListSummary {
  total: number;
  healthy: number;
  unhealthy: number;
  unknown: number;
  clientCount: number;
}

export interface ListServerEntry {
  name: string;
  clients: string[];
  status: ListServerStatus;
  config: {
    type?: string;
    url?: string;
    command?: string;
    args?: string[];
  };
}

function escapeListMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", " ");
}

function formatServerCommandText(config: ListServerEntry["config"]): string {
  const isRemote = config.type === "http" || config.type === "sse";
  const text = isRemote
    ? `[${config.type}] ${config.url ?? ""}`
    : `${config.command ?? ""}${config.args ? ` ${config.args.join(" ")}` : ""}`;
  return text.trim() || "—";
}

/**
 * Computes health and client-coverage totals for an installed server list.
 */
export function summarizeInstalledServerList(
  servers: Array<{ clients: string[]; status: ListServerStatus }>,
): ListSummary {
  const clientSet = new Set<string>();
  let healthy = 0;
  let unhealthy = 0;
  let unknown = 0;

  for (const s of servers) {
    for (const c of s.clients) {
      clientSet.add(c);
    }
    if (s.status === "healthy") healthy += 1;
    else if (s.status === "unhealthy") unhealthy += 1;
    else unknown += 1;
  }

  return {
    total: servers.length,
    healthy,
    unhealthy,
    unknown,
    clientCount: clientSet.size,
  };
}

/**
 * Formats installed MCP servers as a GitHub-Flavored Markdown inventory report.
 */
export function formatListMarkdown(
  servers: ListServerEntry[],
  options: { summaryOnly?: boolean } = {},
): string {
  const summary = summarizeInstalledServerList(servers);
  const lines: string[] = [
    "## mcpman Installed Servers Report",
    "",
    `- **Total Servers:** \`${summary.total}\``,
    `- **Clients:** \`${summary.clientCount}\``,
    `- **Healthy:** \`${summary.healthy}\``,
    `- **Unhealthy:** \`${summary.unhealthy}\``,
    `- **Unknown:** \`${summary.unknown}\``,
    "",
  ];

  if (options.summaryOnly) {
    return `${lines.join("\n")}\n`;
  }

  if (servers.length === 0) {
    lines.push("_No MCP servers installed._", "");
    return `${lines.join("\n")}\n`;
  }

  lines.push("| Server | Clients | Command / URL | Status |", "|---|---|---|---|");
  for (const s of servers) {
    const clientsCell = escapeListMdCell(formatClients(s.clients) || "—");
    const cmdCell = escapeListMdCell(formatServerCommandText(s.config));
    lines.push(
      `| \`${escapeListMdCell(s.name)}\` | ${clientsCell} | \`${cmdCell}\` | \`${s.status}\` |`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Writes list report output to disk, creating missing parent directories if needed.
 */
export function writeListOutputFile(filePath: string, content: string): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(resolved, normalized, "utf-8");
  return resolved;
}

export function filterInstalledServerList<T extends { name: string }>(
  servers: T[],
  query?: string,
  exclude: string[] = [],
): T[] {
  const needle = query?.trim().toLowerCase();
  const excluded = new Set(exclude.map((name) => name.trim().toLowerCase()).filter(Boolean));
  if (!needle && excluded.size === 0) return servers;
  return servers.filter((s) => {
    const lowerName = s.name.toLowerCase();
    if (excluded.has(lowerName)) return false;
    if (needle && !lowerName.includes(needle)) return false;
    return true;
  });
}

export default defineCommand({
  meta: {
    name: "list",
    description: "List installed MCP servers",
  },
  args: {
    client: {
      type: "string",
      description: "Filter by client (claude, cursor, vscode, windsurf)",
    },
    server: {
      type: "string",
      description: "Filter by server name substring",
    },
    exclude: {
      type: "string",
      description: "Comma-separated server names to exclude",
    },
    offline: {
      type: "boolean",
      description: "Skip live health probes and report config inventory immediately",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output as JSON",
      default: false,
    },
    markdown: {
      type: "boolean",
      description: "Output Markdown server inventory report",
      default: false,
    },
    output: {
      type: "string",
      alias: "o",
      description: "Write --json, --markdown, or summary report payload to a file",
    },
    "summary-only": {
      type: "boolean",
      description: "Output only aggregate server and health counts",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    const asMarkdown = Boolean(args.markdown);
    const summaryOnly = Boolean(
      args["summary-only"] ?? (args as Record<string, unknown>).summaryOnly,
    );
    const outputPath =
      typeof args.output === "string" ? args.output.trim() || undefined : undefined;

    if (asJson && asMarkdown) {
      console.error(pc.red("Cannot combine --json and --markdown."));
      process.exitCode = 1;
      return;
    }

    const allServers = await getInstalledServers(args.client);
    const serverFilter = typeof args.server === "string" ? args.server.trim() : "";
    const excludeList = parseDoctorExcludeList(args.exclude as string | undefined);
    const servers = filterInstalledServerList(allServers, serverFilter, excludeList);

    if (servers.length === 0) {
      if (asMarkdown) {
        const md = formatListMarkdown([], { summaryOnly });
        if (outputPath) {
          const written = writeListOutputFile(outputPath, md);
          console.log(pc.dim(`  List report written to ${written}`));
        } else {
          process.stdout.write(md);
        }
        return;
      }

      if (asJson) {
        const payload = summaryOnly
          ? { summary: summarizeInstalledServerList([]), total: 0 }
          : { servers: [], total: 0 };
        if (outputPath) {
          writeListOutputFile(outputPath, JSON.stringify(payload, null, 2));
        }
        json(payload);
        return;
      }

      if (summaryOnly) {
        const payload = { summary: summarizeInstalledServerList([]), total: 0 };
        const jsonText = JSON.stringify(payload, null, 2);
        if (outputPath) {
          const written = writeListOutputFile(outputPath, jsonText);
          console.log(pc.dim(`  List summary written to ${written}`));
        } else {
          console.log(jsonText);
        }
        return;
      }

      if (outputPath) {
        const written = writeListOutputFile(outputPath, formatListMarkdown([]));
        console.log(pc.dim(`  List report written to ${written}`));
        return;
      }

      const clientFilter = args.client ? ` for client "${args.client}"` : "";
      const nameFilter = serverFilter ? ` matching "${serverFilter}"` : "";
      const excludeFilter = excludeList.length > 0 ? ` (excluding ${excludeList.join(", ")})` : "";
      console.log(
        pc.dim(
          `No MCP servers installed${clientFilter}${nameFilter}${excludeFilter}. Run ${pc.cyan("mcpman install <server>")} to get started.`,
        ),
      );
      return;
    }

    // Run health probes in parallel unless --offline skips runtime spawning
    const withStatus = args.offline
      ? servers.map((s) => ({ ...s, status: "unknown" as const }))
      : await Promise.all(
          servers.map(async (s) => ({
            ...s,
            status: await quickHealthProbe(s.config, 5000),
          })),
        );

    if (asMarkdown) {
      const md = formatListMarkdown(withStatus, { summaryOnly });
      if (outputPath) {
        const written = writeListOutputFile(outputPath, md);
        console.log(pc.dim(`  List report written to ${written}`));
      } else {
        process.stdout.write(md);
      }
      return;
    }

    if (asJson) {
      const payload = summaryOnly
        ? { summary: summarizeInstalledServerList(withStatus), total: withStatus.length }
        : {
            servers: withStatus.map((s) => ({
              name: s.name,
              clients: s.clients,
              status: s.status,
              config: s.config,
            })),
            total: withStatus.length,
          };
      if (outputPath) {
        writeListOutputFile(outputPath, JSON.stringify(payload, null, 2));
      }
      json(payload);
      return;
    }

    if (summaryOnly) {
      const payload = {
        summary: summarizeInstalledServerList(withStatus),
        total: withStatus.length,
      };
      const jsonText = JSON.stringify(payload, null, 2);
      if (outputPath) {
        const written = writeListOutputFile(outputPath, jsonText);
        console.log(pc.dim(`  List summary written to ${written}`));
      } else {
        console.log(jsonText);
      }
      return;
    }

    if (outputPath) {
      const written = writeListOutputFile(outputPath, formatListMarkdown(withStatus));
      console.log(pc.dim(`  List report written to ${written}`));
      return;
    }

    // Calculate column widths for aligned output
    const nameWidth = Math.max(4, ...withStatus.map((s) => s.name.length));
    const clientsWidth = Math.max(7, ...withStatus.map((s) => formatClients(s.clients).length));

    // Header
    const header = `  ${pad("NAME", nameWidth)}  ${pad("CLIENT(S)", clientsWidth)}  ${pad("COMMAND", 20)}  STATUS`;
    console.log(pc.dim(header));
    console.log(
      pc.dim(`  ${"-".repeat(nameWidth)}  ${"-".repeat(clientsWidth)}  ${"-".repeat(20)}  ------`),
    );

    for (const s of withStatus) {
      const icon = STATUS_ICON[s.status];
      const clientsStr = formatClients(s.clients);
      const isRemote = s.config.type === "http" || s.config.type === "sse";
      const cmdStr = isRemote
        ? truncate(`[${s.config.type}] ${s.config.url ?? ""}`, 20)
        : truncate(
            `${s.config.command ?? ""}${s.config.args ? ` ${s.config.args.join(" ")}` : ""}`,
            20,
          );
      console.log(
        `  ${pad(s.name, nameWidth)}  ${pad(clientsStr, clientsWidth)}  ${pad(cmdStr, 20)}  ${icon} ${s.status}`,
      );
    }

    const clientSet = new Set(withStatus.flatMap((s) => s.clients));
    console.log(
      pc.dim(
        `\n  ${withStatus.length} server${withStatus.length !== 1 ? "s" : ""} · ${clientSet.size} client${clientSet.size !== 1 ? "s" : ""}`,
      ),
    );
  },
});

function formatClients(clients: string[]): string {
  return clients.map((c) => CLIENT_DISPLAY[c] ?? c).join(", ");
}
