/**
 * upgrade.ts
 * Self-update mcpman to the latest version from npm.
 */

import { execSync } from "node:child_process";
import { defineCommand } from "citty";
import pc from "picocolors";
import { APP_VERSION } from "../utils/constants.js";

export interface UpgradeReportJson {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  checkOnly: boolean;
  upgraded: boolean;
}

export function buildUpgradeReportJson(
  currentVersion: string,
  latestVersion: string,
  checkOnly: boolean,
  upgraded: boolean,
): UpgradeReportJson {
  return {
    currentVersion,
    latestVersion,
    updateAvailable: latestVersion !== currentVersion,
    checkOnly,
    upgraded,
  };
}

export default defineCommand({
  meta: {
    name: "upgrade",
    description: "Upgrade mcpman to the latest version",
  },
  args: {
    check: {
      type: "boolean",
      description: "Only check for updates, don't install",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output results as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const asJson = Boolean(args.json);
    if (!asJson) {
      console.log(pc.dim(`  Current version: ${APP_VERSION}`));
    }

    let latest: string;
    try {
      latest = execSync("npm view mcpman version", { encoding: "utf-8", timeout: 15_000 }).trim();
    } catch {
      if (asJson) {
        console.log(
          JSON.stringify(
            {
              error: "Could not check latest version from npm.",
              currentVersion: APP_VERSION,
            },
            null,
            2,
          ),
        );
      } else {
        console.error(pc.red("  Error: Could not check latest version from npm."));
      }
      process.exit(1);
    }

    if (latest === APP_VERSION) {
      if (asJson) {
        console.log(
          JSON.stringify(
            buildUpgradeReportJson(APP_VERSION, latest, Boolean(args.check), false),
            null,
            2,
          ),
        );
      } else {
        console.log(pc.green("  ✓ Already on the latest version."));
      }
      return;
    }

    if (!asJson) {
      console.log(pc.yellow(`  Update available: ${APP_VERSION} → ${latest}`));
    }

    if (args.check) {
      if (asJson) {
        console.log(
          JSON.stringify(buildUpgradeReportJson(APP_VERSION, latest, true, false), null, 2),
        );
      } else {
        console.log(pc.dim("  Run mcpman upgrade to install."));
      }
      return;
    }

    if (!asJson) {
      console.log(pc.dim("  Installing..."));
    }
    try {
      execSync(`npm install -g mcpman@${latest}`, {
        stdio: asJson ? "pipe" : "inherit",
        timeout: 60_000,
      });
      if (asJson) {
        console.log(
          JSON.stringify(buildUpgradeReportJson(APP_VERSION, latest, false, true), null, 2),
        );
      } else {
        console.log(pc.green(`\n  ✓ Upgraded to mcpman@${latest}`));
      }
    } catch {
      if (asJson) {
        console.log(
          JSON.stringify(
            {
              error: `Upgrade to mcpman@${latest} failed.`,
              currentVersion: APP_VERSION,
              latestVersion: latest,
            },
            null,
            2,
          ),
        );
      } else {
        console.error(
          pc.red("  Error: Upgrade failed. Try manually: npm install -g mcpman@latest"),
        );
      }
      process.exit(1);
    }
  },
});
