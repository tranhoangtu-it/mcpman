/**
 * skill-agent-command.test.ts
 * Unit tests for pure JSON list builders added to skill and agent commands in v2.24.0.
 */

import { describe, expect, it } from "vitest";
import { buildAgentListJson } from "../../src/commands/agent.js";
import { buildSkillListJson } from "../../src/commands/skill.js";
import type { AgentSpec, InstalledSkill } from "../../src/core/skill-types.js";
import { APP_VERSION } from "../../src/utils/constants.js";

describe("skill & agent JSON list builders (v2.24.0)", () => {
  it("builds sorted JSON report for installed skills", () => {
    expect(APP_VERSION).toBe("2.26.0");
    expect(buildSkillListJson([])).toEqual({ count: 0, skills: [] });

    const sample: InstalledSkill[] = [
      {
        spec: {
          name: "zebra-rules",
          version: "1.2.0",
          description: "Last alphabetically",
          rules: [{ name: "r1", content: "use strict" }],
          mcp_servers: [{ name: "postgres", command: "npx" }],
          agents: [{ name: "reviewer", role: "Review diffs" }],
        },
        installedAt: "2026-11-30T00:00:00Z",
        path: "/tmp/skills/zebra-rules",
      },
      {
        spec: {
          name: "alpha-patterns",
          version: "0.4.0",
          rules: [
            { name: "r1", content: "a" },
            { name: "r2", content: "b" },
          ],
        },
        installedAt: "2026-11-29T12:00:00Z",
        path: "/tmp/skills/alpha-patterns",
      },
    ];

    expect(buildSkillListJson(sample)).toEqual({
      count: 2,
      skills: [
        {
          name: "alpha-patterns",
          version: "0.4.0",
          description: "",
          ruleCount: 2,
          serverCount: 0,
          agentCount: 0,
          installedAt: "2026-11-29T12:00:00Z",
          path: "/tmp/skills/alpha-patterns",
        },
        {
          name: "zebra-rules",
          version: "1.2.0",
          description: "Last alphabetically",
          ruleCount: 1,
          serverCount: 1,
          agentCount: 1,
          installedAt: "2026-11-30T00:00:00Z",
          path: "/tmp/skills/zebra-rules",
        },
      ],
    });
  });

  it("builds sorted JSON report for installed agents", () => {
    expect(buildAgentListJson([])).toEqual({ count: 0, agents: [] });

    const sample: AgentSpec[] = [
      {
        name: "reviewer",
        role: "Inspect diffs",
        model: "powerful",
        tools: ["read", "grep"],
        deniedTools: ["bash"],
      },
      {
        name: "builder",
        description: "Fast builder",
        role: "Write code",
        filePatterns: ["src/**/*.ts"],
      },
    ];

    expect(buildAgentListJson(sample)).toEqual({
      count: 2,
      agents: [
        {
          name: "builder",
          description: "Fast builder",
          model: null,
          tools: [],
          deniedTools: [],
          filePatterns: ["src/**/*.ts"],
        },
        {
          name: "reviewer",
          description: "",
          model: "powerful",
          tools: ["read", "grep"],
          deniedTools: ["bash"],
          filePatterns: [],
        },
      ],
    });
  });
});
