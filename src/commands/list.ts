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
  },
  async run({ args }) {
    const allServers = await getInstalledServers(args.client);
    const serverFilter = typeof args.server === "string" ? args.server.trim() : "";
    const excludeList = parseDoctorExcludeList(args.exclude as string | undefined);
    const servers = filterInstalledServerList(allServers, serverFilter, excludeList);

    if (servers.length === 0) {
      if (args.json) {
        json({ servers: [], total: 0 });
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

    if (args.json) {
      json({
        servers: withStatus.map((s) => ({
          name: s.name,
          clients: s.clients,
          status: s.status,
          config: s.config,
        })),
        total: withStatus.length,
      });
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
