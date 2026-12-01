import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import infoCommand, {
  formatInfoMarkdown,
  summarizePackageInfo,
  writeInfoOutput,
} from "../../src/commands/info.js";
import type { PackageInfo } from "../../src/core/package-info.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const d of tempDirs.splice(0, tempDirs.length)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

const SAMPLE_INFO: PackageInfo = {
  name: "@acme/clinical|mcp",
  version: "1.4.2",
  description: "Clinical DICOM|FHIR inspection bridge",
  source: "npm",
  runtime: "node",
  isInstalled: true,
  installedClients: ["claude-code", "cursor"],
  envVars: ["FHIR_BASE_URL", "AUDIT|SECRET"],
  trustScore: 92,
  riskLevel: "LOW",
  weeklyDownloads: 4200,
  packageAge: 180,
  maintainerCount: 3,
  lastPublish: "2026-11-20T00:00:00Z",
  deprecated: false,
};

describe("mcpman info --markdown, -o/--output & --summary-only", () => {
  it("exposes markdown, output, and summary-only CLI flags", () => {
    const args = infoCommand.args as Record<string, { type: string; alias?: string }>;
    expect(args.markdown?.type).toBe("boolean");
    expect(args.output?.type).toBe("string");
    expect(args.output?.alias).toBe("o");
    expect(args["summary-only"]?.type).toBe("boolean");
  });

  it("summarizes package info accurately", () => {
    const summary = summarizePackageInfo(SAMPLE_INFO);
    expect(summary).toEqual({
      name: "@acme/clinical|mcp",
      version: "1.4.2",
      source: "npm",
      runtime: "node",
      isInstalled: true,
      installedClientCount: 2,
      envVarCount: 2,
      trustScore: 92,
      riskLevel: "LOW",
      deprecated: false,
    });
  });

  it("formats full and summary-only Markdown reports with escaped pipe characters", () => {
    const full = formatInfoMarkdown(SAMPLE_INFO);
    expect(full).toContain("## mcpman Package Info: `@acme/clinical\\|mcp`");
    expect(full).toContain("Clinical DICOM\\|FHIR inspection bridge");
    expect(full).toContain("### Environment Variables");
    expect(full).toContain("`AUDIT\\|SECRET`");
    expect(full).toContain("### Installed Clients");
    expect(full).toContain("`claude-code`");

    const summaryOnly = formatInfoMarkdown(SAMPLE_INFO, { summaryOnly: true });
    expect(summaryOnly).toContain("| Trust Score | `92/100` (LOW) |");
    expect(summaryOnly).not.toContain("### Environment Variables");
    expect(summaryOnly).not.toContain("### Installed Clients");
  });

  it("writes Markdown info reports to nested output directories cleanly", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpman-info-md-"));
    tempDirs.push(dir);
    const outPath = path.join(dir, "reports", "info.md");
    const rendered = formatInfoMarkdown(SAMPLE_INFO);
    const written = writeInfoOutput(outPath, rendered);
    expect(written).toBe(path.resolve(outPath));
    expect(fs.readFileSync(written, "utf-8")).toBe(rendered);
  });
});
