import { afterEach, describe, expect, test, vi } from "vitest";
import {
  listedSkills,
  parseAllSkillPromptSections,
  type SkillPermissionChecker,
  withoutDeniedSkills,
} from "#src/exposure/skill-prompt-sanitizer";
import type { PermissionCheckResult } from "#src/types";

afterEach(() => {
  vi.restoreAllMocks();
});

// ── Helpers ────────────────────────────────────────────────────────────────

function makeManager(
  defaultState: "allow" | "deny" | "ask" = "allow",
  overrides: Record<string, "allow" | "deny" | "ask"> = {},
): SkillPermissionChecker {
  return {
    checkPermission: vi.fn(
      (_surface: string, input: unknown): PermissionCheckResult => {
        const name = (input as { name?: string }).name ?? "";
        const state = overrides[name] ?? defaultState;
        return {
          toolName: "skill",
          state,
          source: "tool",
          origin: { layer: "default" },
        };
      },
    ),
  };
}

function skillBlock(
  name: string,
  location = `/skills/${name}/SKILL.md`,
): string {
  return [
    "  <skill>",
    `    <name>${name}</name>`,
    `    <description>Description of ${name}</description>`,
    `    <location>${location}</location>`,
    "  </skill>",
  ].join("\n");
}

function availableSkillsSection(...names: string[]): string {
  return [
    "<available_skills>",
    ...names.map((n) => skillBlock(n)),
    "</available_skills>",
  ].join("\n");
}

// ── listedSkills ───────────────────────────────────────────────────────────

describe("listedSkills", () => {
  test("lists nothing for a prompt with no catalogue", () => {
    expect(listedSkills("You are a helpful assistant.")).toEqual([]);
  });

  test("lists the skills of every catalogue, in order, with their files", () => {
    const prompt = `${availableSkillsSection("alpha", "beta")}\nIdentity\n${availableSkillsSection("gamma")}`;

    expect(listedSkills(prompt)).toEqual([
      { name: "alpha", filePath: "/skills/alpha/SKILL.md" },
      { name: "beta", filePath: "/skills/beta/SKILL.md" },
      { name: "gamma", filePath: "/skills/gamma/SKILL.md" },
    ]);
  });
});

// ── withoutDeniedSkills ─────────────────────────────────────────────────────

describe("withoutDeniedSkills", () => {
  test("drops a denied skill and keeps the rest in order", () => {
    const manager = makeManager("allow", { beta: "deny" });
    expect(
      withoutDeniedSkills(
        [{ name: "alpha" }, { name: "beta" }, { name: "gamma" }],
        manager,
        null,
      ),
    ).toEqual([{ name: "alpha" }, { name: "gamma" }]);
  });

  test("keeps an ask-state skill", () => {
    const manager = makeManager("allow", { beta: "ask" });
    expect(
      withoutDeniedSkills([{ name: "alpha" }, { name: "beta" }], manager, null),
    ).toEqual([{ name: "alpha" }, { name: "beta" }]);
  });

  test("passes agentName to permissionManager", () => {
    const manager = makeManager("allow");
    withoutDeniedSkills([{ name: "librarian" }], manager, "my-agent");
    expect(manager.checkPermission).toHaveBeenCalledWith(
      "skill",
      { name: "librarian" },
      "my-agent",
    );
  });
});

// ---------------------------------------------------------------------------
// Moved from permission-system.test.ts catch-all (#342)
// ---------------------------------------------------------------------------

test("parseAllSkillPromptSections finds every available_skills block", () => {
  const prompt = [
    "Some preamble",
    "<available_skills>",
    "  <skill>",
    "    <name>skill-one</name>",
    "    <description>First skill</description>",
    "    <location>/path/to/one</location>",
    "  </skill>",
    "</available_skills>",
    "Some content between",
    "<available_skills>",
    "  <skill>",
    "    <name>skill-two</name>",
    "    <description>Second skill</description>",
    "    <location>/path/to/two</location>",
    "  </skill>",
    "</available_skills>",
    "Footer",
  ].join("\n");

  const sections = parseAllSkillPromptSections(prompt);

  expect(sections.length).toBe(2);
  expect(sections[0].entries[0]?.name).toBe("skill-one");
  expect(sections[1].entries[0]?.name).toBe("skill-two");
});
