# mcpman

**The package manager for MCP servers.** Install an MCP server once and write it into every AI client you use, from a single CLI.

[![npm version](https://img.shields.io/npm/v/mcpman)](https://www.npmjs.com/package/mcpman)
[![License](https://img.shields.io/github/license/tranhoangtu-it/mcpman)](./LICENSE)
[![Stars](https://img.shields.io/github/stars/tranhoangtu-it/mcpman)](https://github.com/tranhoangtu-it/mcpman)

---

## The Problem

Every AI client keeps its MCP server list in a different file, with a different format and location: JSON in one place, TOML or YAML in another, and an app-data path that changes per operating system. Adding one server by hand means finding and editing several of these files. Keeping them consistent afterwards is harder, because nothing records which servers you installed, at which version, or with which secrets. mcpman does that bookkeeping for you.

## How it works

```mermaid
flowchart LR
    A["mcpman install &lt;server&gt;"] --> B["Resolve server<br/>(npm / Smithery / mcpman registry / remote URL)"]
    B --> C["Write entry to each detected client config"]
    B --> D["Record in mcpman.lock"]
    D --> E["mcpman sync<br/>detect and fix drift"]
    C --> E
```

mcpman detects which supported clients are present, writes the server entry in each client's own config format, and records the install in a lockfile (`mcpman.lock`). `mcpman sync` then compares the lockfile with the client configs and fixes any differences.

## Quick start (under 60 seconds)

Requires Node.js 20 or newer.

<p align="center">
  <img src="./assets/quickstart-demo.svg" alt="mcpman quickstart terminal demo" width="800" />
</p>

```bash
# Try without a global install (or install globally with npm install -g mcpman)
npx mcpman@latest install @modelcontextprotocol/server-github

# Inspect installed servers, verify health, and prevent drift across clients
mcpman list
mcpman doctor --json
mcpman sync --dry-run
```

Useful variations, all taken from the `install` flags:

```bash
# Target one client, skip prompts, pass an env var
mcpman install @modelcontextprotocol/server-github --client cursor --yes --env GITHUB_TOKEN=...

# Install a remote (HTTP/SSE) server
mcpman install --url https://example.com/mcp --name my-server

# Restore everything from mcpman.lock (no server argument)
mcpman install
```

## Features

- **One install, many clients.** Writes to the config of each detected client (11 supported, see below).
- **Multiple sources.** Install by package name, with a `smithery:` prefix, with an `mcpman:` prefix (mcpman registry), or from a remote URL.
- **Remote servers.** HTTP and SSE transports via `install --url`, with optional `--header` values.
- **Lockfile.** `mcpman init` creates `mcpman.lock`. `mcpman install` with no arguments restores from it, and `rollback` restores a previous snapshot.
- **Drift detection.** `mcpman sync` shows a diff table of what is missing or extra in each client, with `--dry-run`, `--remove`, and `--source <client>` to use one client as the source of truth.
- **Secrets vault.** `mcpman secrets` stores encrypted secrets, and `mcpman run` starts a server with the secrets injected.
- **Diagnostics.** `doctor` (`--unhealthy`, `--exclude`, `--no-plugins`, `--fix`, `--markdown`, `-o/--output`, `--summary-only`, `--json`), `why` (`--client`, `--orphaned`, `--exit-code`, `--markdown`, `--output`, `--summary-only`), `status` (`--exclude`, `--only-dead`, `--only-alive`, `--markdown`, `-o/--output`, `--summary-only`, `--exit-code`, `--json`), `health` (`--exclude`, `--concurrency`, `--unhealthy`, `--markdown`, `-o/--output`, `--summary-only`, `--exit-code`, `--json`), `test` (`--all`, `--exclude`, `--json`, `--markdown`, `-o/--output`, `--summary-only`), `bench` (JSON-RPC initialize latency with `--max-p95`, `--markdown`, `-o/--output`, `--summary-only`, `--json`), and `audit` (security vulnerabilities, trust scores, `--exclude`, `--only-vulnerable`, `--sarif` CI output, `--markdown`, `-o/--output`, `--summary-only`, and `--fail-on` severity gate).
- **Version control.** `outdated`, `update`, `pin`, and `rollback`.
- **Team sharing.** `mcpman team` manages a shared config in `.mcpman/team.json`.
- **Runs as an MCP server itself.** `mcpman serve` exposes mcpman over stdio for AI agents.
- **Extras.** Embedded web dashboard (`dashboard`), plugins for custom registries (`plugin`), skills and agent-config sync (`skill`, `agent`, covering all 10 file-based rule clients and 8 native agent clients incl. `.cursor/agents/*.md` for Cursor, `.windsurf/workflows/*.md` for Windsurf, `GEMINI.md` / `.gemini/agents/*.md` for Gemini CLI, `.github/instructions/*.instructions.md` / `.github/agents/*.agent.md` for VS Code Copilot, `AGENTS.md` / `.opencode/agent/*.md` for OpenCode, `.continue/rules/*.md` for Continue, and `.rules` for Zed), shell completions for bash, zsh, fish, and PowerShell (`mcpman completions powershell`).

## Supported clients

Paths are resolved in `src/utils/paths.ts`. `<AppData>` is `~/Library/Application Support` on macOS, `~/.config` (or `$XDG_CONFIG_HOME`) on Linux, and `%APPDATA%` on Windows.

| Client | Config file |
| --- | --- |
| Claude Desktop (`claude-desktop`) | `<AppData>/Claude/claude_desktop_config.json` |
| Cursor (`cursor`) | `<AppData>/Cursor/User/globalStorage/cursor.mcp/mcp.json` |
| Windsurf (`windsurf`) | `<AppData>/Windsurf/User/globalStorage/windsurf.mcpConfigJson/mcp.json` |
| VS Code (`vscode`) | `<AppData>/Code/User/settings.json` |
| Claude Code (`claude-code`) | `~/.claude/.mcp.json` |
| Roo Code (`roo-code`) | `<AppData>/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json` |
| Codex CLI (`codex-cli`) | `~/.codex/config.toml` |
| OpenCode (`opencode`) | `~/.config/opencode/opencode.json` |
| Continue (`continue`) | `~/.continue/config.yaml` |
| Zed (`zed`) | `~/Library/Application Support/Zed/settings.json` (macOS), `~/.config/zed/settings.json` (otherwise) |
| Gemini CLI (`gemini-cli`) | `~/.gemini/settings.json` |

The identifier in parentheses is the value accepted by `--client` and `--source`.

## Commands reference

Run `mcpman <command> --help` for flags. Descriptions below are the CLI's own (`src/commands/*.ts`, registered in `src/index.ts`).

| Command | Description |
| --- | --- |
| `install` | Install an MCP server into one or more AI clients |
| `remove` | Remove an MCP server from one or more AI clients (`--client`, `--all`, `--yes`, `--markdown`, `-o/--output`, `--summary-only`, `--json`) |
| `list` | List installed MCP servers (`--client`, `--server`, `--exclude`, `--offline`, `--markdown`, `-o/--output`, `--summary-only`, `--json`) |
| `search` | Search for MCP servers on npm or Smithery registry (`--registry`, `--limit`, `--all`, `--markdown`, `-o/--output`, `--summary-only`, `--json`) |
| `info` | Show detailed metadata for an MCP server (installed or from registry; `--markdown`, `-o/--output`, `--summary-only`, `--json`) |
| `init` | Initialize mcpman.lock in the current project (`--yes`, `--json`) |
| `sync` | Sync MCP server configs across all detected AI clients (`--exclude`, `--dry-run`, `--markdown`, `-o/--output`, `--summary-only`, `--json`, `--exit-code`) |
| `diff` | Show config diff between two AI clients (`--exclude`, `--markdown`, `-o/--output`, `--summary-only`, `--json`, `--exit-code`) |
| `migrate` | Migrate MCP server configs from one AI client to another |
| `doctor` | Check MCP server health and configuration (`--exclude`, `--unhealthy`, `--no-plugins`, `--fix`, `--markdown`, `-o/--output`, `--summary-only`, `--json`) |
| `status` | Show live process status for installed MCP servers (`--exclude`, `--only-dead`, `--only-alive`, `--markdown`, `-o/--output`, `--summary-only`, `--exit-code`, `--json`) |
| `health` | Real-time health monitoring dashboard for installed MCP servers (`--exclude`, `--unhealthy`, `--markdown`, `-o/--output`, `--summary-only`, `--exit-code`, `--concurrency`, `--json`) |
| `test` | Test MCP server connectivity and capabilities (`--all`, `--exclude`, `--json`, `--markdown`, `-o/--output`, `--summary-only`) |
| `bench` | Benchmark MCP server latency (JSON-RPC initialize; `--runs`, `--timeout`, `--max-p95`, `--markdown`, `-o/--output`, `--summary-only`, `--json`; e.g. `mcpman bench --markdown --summary-only --output bench-report.md`) |
| `audit` | Scan installed MCP servers for security vulnerabilities and trust scores (`--exclude`, `--only-vulnerable`, `--fail-on`, `--sarif`, `--markdown`, `-o/--output`, `--summary-only`, `--json`) |
| `validate` | Validate lockfile and client configs against expected schema (`--client`, `--lockfile-only`, `--only-failed`, `--markdown`, `-o/--output`, `--summary-only`, `--json`) |
| `outdated` | Check installed MCP servers for newer versions available on the registry (`--server`, `--type`, `--exclude`, `--sort`, `--fail-on`, `--markdown`, `-o/--output`, `--summary-only`, `--outdated`, `--exit-code`, `--json`) |
| `update` | Check for and apply updates to installed MCP servers (`--check`, `--only-outdated`, `--type`, `--sort`, `--fail-on`, `--exclude`, `--exit-code`, `--json`, `--markdown`, `-o/--output`, `--summary-only`) |
| `upgrade` | Upgrade mcpman to the latest version (`--check`, `--json`) |
| `pin` | Pin or unpin server versions individually or in batch (`--all`, `--list`, `--exclude`, `--markdown`, `--summary-only`, `-o/--output`, `--json`) |
| `rollback` | Restore a previous lockfile snapshot (`--list`, `--to <n>`, `--exclude`, `--markdown`, `--summary-only`, `-o/--output`, `--json`) |
| `why` | Show why a server is installed (provenance, clients, profiles, Markdown/file export) |
| `run` | Run an installed MCP server with vault secrets injected |
| `logs` | Stream stdout/stderr from an MCP server |
| `watch` | Watch a local MCP server for file changes and auto-restart |
| `link` | Register a local MCP server directory with AI clients (`--client`, `--name`, `--json`) |
| `create` | Scaffold a new MCP server project |
| `publish` | Publish current package to the mcpman registry |
| `secrets` | Manage encrypted secrets for MCP servers (`set`, `list [--exclude] [--json\|--markdown] [--summary-only] [-o]`, `remove`) |
| `env` | Manage per-server environment variables (`set`, `get`, `list [--json]`, `del`, `clear`) |
| `config` | Manage mcpman CLI configuration (`set`, `get`, `list [--json]`, `reset`) |
| `profiles` | Manage named server configuration profiles (`create`, `switch`, `list`, `delete`, `--exclude`, `--json`, `--markdown`, `--summary-only`, `-o`) |
| `group` | Manage named server groups (`add`, `rm`, `list`, `delete`, `install`, `run`, `--exclude`, `--json`, `--markdown`, `--summary-only`, `-o`) |
| `template` | Manage install templates (`save`, `apply`, `list`, `delete`, `--exclude`, `--json`, `--markdown`, `--summary-only`, `-o`) |
| `alias` | Manage command aliases (`add`, `remove`, `list`, `--exclude`, `--json`, `--markdown`, `--summary-only`, `-o`) |
| `team` | Manage shared MCP configurations for teams (`init`, `add`, `remove`, `sync`, `share`, `audit [--json]`, `list [--json]`) |
| `skill` | Manage skills: install from a JSON spec or npm package, `list [--json]`, remove, sync rules to clients, export |
| `agent` | Manage agent/mode definitions and sync them across supported clients (`sync`, `list [--json]`, `export`) |
| `plugin` | Manage mcpman plugins for custom registries (`add`, `remove`, `list`, `--json`) |
| `registry` | Manage custom registry URLs (`list`, `add`, `remove`, `set-default`, `--json`) |
| `notify` | Manage event webhooks and shell hooks (`add`, `remove`, `list`, `test`, `--json`) |
| `export` | Export mcpman state or `.mcp.json` (`--server`, `--exclude`, `--format`, `--exit-code`, `--stdout`, `--json`) |
| `import` | Import mcpman config, lockfile, vault, and plugins (`--server`, `--exclude`, `--merge`, `--dry-run`, `--yes`, `--json`) |
| `replay` | Replay a previous mcpman command from history (`--list`, `--limit`, `--json`) |
| `serve` | Start mcpman as an MCP server (stdio transport) for AI agent use |
| `dashboard` | Start the mcpman embedded web dashboard |
| `completions` | Generate and install shell completion scripts (bash, zsh, fish, powershell) |

## Related

- **[`clawleak`](https://github.com/tranhoangtu-it/clawleak)**: find, losslessly redact, and block plaintext secrets leaked into Claude Code, Cursor, Codex, Gemini CLI, Aider & MCP configs (`npx clawleak` · 0 deps · 100% offline).
- [mcphub](https://github.com/tranhoangtu-it/mcphub): companion project.

## License

MIT. See [LICENSE](./LICENSE).
