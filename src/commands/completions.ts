/**
 * completions.ts
 * Generate shell completion scripts for bash, zsh, and fish.
 * Hidden flags --list-commands and --list-servers support dynamic completion.
 * Usage: mcpman completions bash >> ~/.bashrc
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineCommand } from "citty";
import pc from "picocolors";
import {
  generateBashCompletion,
  generateFishCompletion,
  generatePowerShellCompletion,
  generateZshCompletion,
  getCommandList,
  getServerNames,
} from "../core/completion-generator.js";

export default defineCommand({
  meta: {
    name: "completions",
    description: "Generate shell completion scripts (bash, zsh, fish, powershell)",
  },
  args: {
    shell: {
      type: "positional",
      description: "Shell: bash, zsh, fish, powershell, or install",
      required: false,
    },
    "list-commands": {
      type: "boolean",
      description: "Output all command names (used by completion scripts)",
      default: false,
    },
    "list-servers": {
      type: "boolean",
      description: "Output server names from lockfile (used by completion scripts)",
      default: false,
    },
  },
  async run({ args }) {
    // Hidden flags for dynamic completion — fast path, no formatting
    if (args["list-commands"]) {
      console.log(getCommandList().join("\n"));
      return;
    }

    if (args["list-servers"]) {
      console.log(getServerNames().join("\n"));
      return;
    }

    const shell = args.shell as string | undefined;

    if (!shell) {
      printUsage();
      return;
    }

    switch (shell.toLowerCase()) {
      case "bash":
        process.stdout.write(generateBashCompletion());
        break;

      case "zsh":
        process.stdout.write(generateZshCompletion());
        break;

      case "fish":
        process.stdout.write(generateFishCompletion());
        break;

      case "powershell":
      case "pwsh":
        process.stdout.write(generatePowerShellCompletion());
        break;

      case "install":
        await installCompletion();
        break;

      default:
        console.error(
          pc.red(`  Error: Unknown shell '${shell}'. Use: bash, zsh, fish, or powershell.`),
        );
        process.exit(1);
    }
  },
});

function printUsage(): void {
  console.log(pc.bold("\n  mcpman completions — Shell completion setup\n"));
  console.log("  Usage:");
  console.log(`    ${pc.cyan("mcpman completions bash")}        Output bash completion script`);
  console.log(`    ${pc.cyan("mcpman completions zsh")}         Output zsh completion script`);
  console.log(`    ${pc.cyan("mcpman completions fish")}        Output fish completion script`);
  console.log(
    `    ${pc.cyan("mcpman completions powershell")}  Output PowerShell completion script`,
  );
  console.log(`    ${pc.cyan("mcpman completions install")}     Auto-detect shell and install\n`);
  console.log("  Quick setup:");
  console.log(`    ${pc.dim("# bash")}`);
  console.log(`    ${pc.cyan("source <(mcpman completions bash)")}`);
  console.log(`    ${pc.dim("# zsh")}`);
  console.log(`    ${pc.cyan("source <(mcpman completions zsh)")}`);
  console.log(`    ${pc.dim("# powershell")}`);
  console.log(`    ${pc.cyan("mcpman completions powershell | Out-String | Invoke-Expression")}\n`);
}

export interface ShellInstallTarget {
  shell: "bash" | "zsh" | "fish" | "powershell";
  rcFile: string;
  marker: string;
  snippet: string;
  reloadHint: string;
}

/**
 * Resolves the active shell and completion target file across POSIX shells and PowerShell.
 */
export function resolveShellInstallTarget(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
): ShellInstallTarget | null {
  const shellBin = (env.SHELL ?? "").toLowerCase();
  const marker = "# mcpman completions";

  let detectedShell: "bash" | "zsh" | "fish" | "powershell" | "" = "";
  if (shellBin.includes("zsh")) detectedShell = "zsh";
  else if (shellBin.includes("fish")) detectedShell = "fish";
  else if (shellBin.includes("bash")) detectedShell = "bash";
  else if (shellBin.includes("pwsh") || shellBin.includes("powershell")) {
    detectedShell = "powershell";
  } else if (!shellBin && (platform === "win32" || Boolean(env.PSModulePath))) {
    detectedShell = "powershell";
  }

  if (!detectedShell) return null;

  if (detectedShell === "zsh") {
    const rcFile = path.join(homeDir, ".zshrc");
    return {
      shell: "zsh",
      rcFile,
      marker,
      snippet: `\n${marker}\nsource <(mcpman completions zsh)\n`,
      reloadHint: `source ${rcFile}`,
    };
  }
  if (detectedShell === "fish") {
    const rcFile = path.join(homeDir, ".config", "fish", "completions", "mcpman.fish");
    return {
      shell: "fish",
      rcFile,
      marker,
      snippet: generateFishCompletion(),
      reloadHint: `source ${rcFile}`,
    };
  }
  if (detectedShell === "powershell") {
    const rcFile =
      env.PROFILE && env.PROFILE.trim() !== ""
        ? env.PROFILE.trim()
        : path.join(homeDir, "Documents", "PowerShell", "Microsoft.PowerShell_profile.ps1");
    return {
      shell: "powershell",
      rcFile,
      marker,
      snippet: `\n${marker}\nmcpman completions powershell | Out-String | Invoke-Expression\n`,
      reloadHint: `. "${rcFile}"`,
    };
  }

  const rcFile = path.join(homeDir, ".bashrc");
  return {
    shell: "bash",
    rcFile,
    marker,
    snippet: `\n${marker}\nsource <(mcpman completions bash)\n`,
    reloadHint: `source ${rcFile}`,
  };
}

async function installCompletion(): Promise<void> {
  const target = resolveShellInstallTarget();

  if (!target) {
    console.error(pc.red("  Could not detect shell from $SHELL. Run manually:"));
    console.error(pc.dim("    source <(mcpman completions bash|zsh|fish)"));
    console.error(pc.dim("    mcpman completions powershell | Out-String | Invoke-Expression"));
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(target.rcFile), { recursive: true });

  if (target.shell === "fish") {
    fs.writeFileSync(target.rcFile, target.snippet, "utf-8");
    console.log(pc.green(`  Installed fish completions to ${target.rcFile}`));
    return;
  }

  let existing = "";
  try {
    existing = fs.readFileSync(target.rcFile, "utf-8");
  } catch {
    // File may not exist yet — will create
  }

  if (existing.includes(target.marker)) {
    console.log(pc.yellow(`  Completions already installed in ${target.rcFile}. Skipping.`));
    return;
  }

  fs.appendFileSync(target.rcFile, target.snippet, "utf-8");
  console.log(pc.green(`  Installed ${target.shell} completions in ${target.rcFile}`));
  console.log(pc.dim(`  Restart your shell or run: ${target.reloadHint}`));
}
