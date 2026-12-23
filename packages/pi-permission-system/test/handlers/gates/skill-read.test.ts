import { describe, expect, it, vi } from "vitest";
import { describeSkillReadGate } from "#src/handlers/gates/skill-read";
import type { ToolCallContext } from "#src/handlers/gates/types";
import { posixPathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import type { SkillLocation } from "#src/path/skill-files";
import { makeResolver } from "#test/helpers/gate-fixtures";
import { makeCheckResult } from "#test/helpers/handler-fixtures";

// All test tccs use cwd "/test/project"; one normalizer serves every call.
const normalizer = new PathNormalizer(posixPathFlavor, "/test/project");

// ── SDK stubs ──────────────────────────────────────────────────────────────
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@earendil-works/pi-coding-agent")>();
  return { ...original };
});

// ── helpers ────────────────────────────────────────────────────────────────

function makeSkill(name = "librarian"): SkillLocation {
  return { name, filePath: "/skills/librarian/SKILL.md" };
}

function makeTcc(overrides: Partial<ToolCallContext> = {}): ToolCallContext {
  return {
    toolName: "read",
    agentName: null,
    input: { path: "/skills/librarian/SKILL.md" },
    toolCallId: "tc-1",
    cwd: "/test/project",
    ...overrides,
  };
}

/** Describe a call against the given skills; they default to a match on `ask`. */
function describeRead({
  tcc = {},
  skills = [makeSkill()],
  resolver = makeResolver(makeCheckResult({ state: "ask" })),
}: {
  tcc?: Partial<ToolCallContext>;
  skills?: SkillLocation[];
  resolver?: ReturnType<typeof makeResolver>;
} = {}) {
  return describeSkillReadGate(
    makeTcc(tcc),
    resolver,
    normalizer,
    () => skills,
  );
}

// ── tests ──────────────────────────────────────────────────────────────────

describe("describeSkillReadGate", () => {
  it("returns null when tool is not read", () => {
    const result = describeRead({ tcc: { toolName: "write" } });
    expect(result).toBeNull();
  });

  it("returns null when no skills are known", () => {
    const result = describeRead({ skills: [] });
    expect(result).toBeNull();
  });

  it("returns null when read path does not match any skill", () => {
    const result = describeRead({
      tcc: { input: { path: "/test/project/src/index.ts" } },
    });
    expect(result).toBeNull();
  });

  it("returns null when input has no path", () => {
    const result = describeRead({ tcc: { input: {} } });
    expect(result).toBeNull();
  });

  it("asks for no rule when the path belongs to no skill", () => {
    const resolver = makeResolver(makeCheckResult({ state: "deny" }));
    describeRead({
      tcc: { input: { path: "/test/project/src/index.ts" } },
      resolver,
    });
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it("resolves the skill's rule for the requesting agent", () => {
    const resolver = makeResolver(makeCheckResult());
    describeRead({ tcc: { agentName: "worker" }, resolver });
    expect(resolver.resolve.mock.calls).toEqual([
      [
        {
          kind: "tool",
          surface: "skill",
          input: { name: "librarian" },
          agentName: "worker",
        },
      ],
    ]);
  });

  it.each(["allow", "ask", "deny"] as const)(
    "carries the whole check the rule resolved to (%s)",
    (state) => {
      const check = makeCheckResult({
        state,
        toolName: "skill",
        matchedPattern: "libr*",
        reason: "Use the docs instead.",
        origin: { layer: "config", scope: "project", file: "/project.json" },
        ruleFloor: "fail-closed",
      });
      expect(describeRead({ resolver: makeResolver(check) })?.preCheck).toEqual(
        {
          state,
          toolName: "skill",
          source: "tool",
          matchedPattern: "libr*",
          reason: "Use the docs instead.",
          origin: { layer: "config", scope: "project", file: "/project.json" },
          ruleFloor: "fail-closed",
        },
      );
    },
  );

  it("matches the file Pi opens for the typed spelling", () => {
    const result = describeRead({
      tcc: { input: { path: "/skills/my\u00a0skill/SKILL.md" } },
      skills: [{ name: "spaced", filePath: "/skills/my skill/SKILL.md" }],
    });
    expect(result?.decision.value).toBe("spaced");
  });

  it("lets the most restrictive of two owning skills decide, and names it", () => {
    const resolver = makeResolver();
    resolver.resolve.mockImplementation((intent) =>
      makeCheckResult({
        state:
          intent.kind === "tool" &&
          (intent.input as { name: string }).name === "strict"
            ? "deny"
            : "ask",
      }),
    );
    const result = describeRead({
      skills: [makeSkill("lenient"), makeSkill("strict")],
      resolver,
    });
    expect(result?.preCheck?.state).toBe("deny");
    expect(result?.decision.value).toBe("strict");
    expect(result?.payload.request.value).toBe("strict");
  });

  it("decision surface is 'skill' and decision value is the skill name", () => {
    const result = describeRead({
      skills: [makeSkill("my-skill")],
    })!;
    expect(result.decision.surface).toBe("skill");
    expect(result.decision.value).toBe("my-skill");
  });

  it("carries the skill name as single-value access facts on promptDetails", () => {
    const result = describeRead({
      skills: [makeSkill("my-skill")],
    })!;
    expect(result.promptDetails.accessIntent).toEqual({
      surface: "skill",
      matchValues: ["my-skill"],
      boundaryValue: null,
    });
  });

  it("emits a skill_read payload keeping the skill as the decision value", () => {
    const result = describeRead({
      skills: [makeSkill("my-skill")],
    })!;

    expect(result.payload.kind).toBe("skill_read");
    expect(result.payload.request.value).toBe("my-skill");
  });

  it("payload contains the skill name and the path it was reached through", () => {
    const result = describeRead({
      skills: [makeSkill("librarian")],
    })!;
    expect(result.payload.kind).toBe("skill_read");
    expect(result.payload.request.value).toBe("librarian");
    expect(result.payload.request.requester.agentName).toBeNull();
    expect(result.payload.evidence).toEqual([
      {
        label: "read path",
        text: "/skills/librarian/SKILL.md",
        detail: null,
      },
    ]);
  });

  it("promptDetails includes skill_read source and skillName", () => {
    const result = describeRead({
      tcc: { agentName: "test-agent", toolCallId: "tc-42" },
      skills: [makeSkill("my-skill")],
    })!;
    expect(result.promptDetails).toMatchObject({
      source: "skill_read",
      agentName: "test-agent",
      toolCallId: "tc-42",
      toolName: "read",
      skillName: "my-skill",
    });
  });

  it("logContext includes skill_read source and skillName", () => {
    const result = describeRead({
      tcc: { agentName: "agent-1" },
      skills: [makeSkill("librarian")],
    })!;
    expect(result.logContext).toMatchObject({
      source: "skill_read",
      skillName: "librarian",
      agentName: "agent-1",
    });
  });

  it("surface is 'skill' on the descriptor", () => {
    const result = describeRead()!;
    expect(result.surface).toBe("skill");
  });
});
