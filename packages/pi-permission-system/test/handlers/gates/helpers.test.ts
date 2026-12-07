import { describe, expect, it } from "vitest";

import { AccessPath } from "#src/access-intent/access-path";
import {
  accessFactsFromPath,
  accessFactsFromValue,
  buildDecisionEvent,
  deriveDecisionValue,
} from "#src/handlers/gates/helpers";
import { posixPathFlavor } from "#src/path/path-flavor";
import type { PermissionCheckResult } from "#src/types";

describe("deriveDecisionValue", () => {
  it("returns command for bash", () => {
    expect(deriveDecisionValue("bash", { command: "git status" })).toBe(
      "git status",
    );
  });

  it("falls back to toolName when bash has no command", () => {
    expect(deriveDecisionValue("bash", {})).toBe("bash");
  });

  it("returns target for mcp", () => {
    expect(deriveDecisionValue("mcp", { target: "exa:search" })).toBe(
      "exa:search",
    );
  });

  it("falls back to toolName when mcp has no target", () => {
    expect(deriveDecisionValue("mcp", {})).toBe("mcp");
  });

  it("returns toolName for non-path-bearing tools", () => {
    expect(deriveDecisionValue("my_extension_tool", {})).toBe(
      "my_extension_tool",
    );
  });

  it("returns path for path-bearing tools when path is provided", () => {
    expect(deriveDecisionValue("read", {}, "/project/src/main.ts")).toBe(
      "/project/src/main.ts",
    );
    expect(deriveDecisionValue("write", {}, "src/.env")).toBe("src/.env");
  });

  it("falls back to toolName for path-bearing tools when path is missing", () => {
    expect(deriveDecisionValue("read", {})).toBe("read");
    expect(deriveDecisionValue("write", {}, undefined)).toBe("write");
  });
});

describe("buildDecisionEvent", () => {
  function makeCheck(
    overrides: Partial<PermissionCheckResult> = {},
  ): PermissionCheckResult {
    return {
      state: "allow",
      toolName: "read",
      source: "tool",
      origin: { layer: "default" },
      matchedPattern: "*",
      ...overrides,
    };
  }

  it("builds a decision event with all fields populated", () => {
    const event = buildDecisionEvent(
      { surface: "read", value: "read" },
      makeCheck({
        origin: { layer: "config", scope: "global", file: "/global.json" },
        matchedPattern: "read",
      }),
      "test-agent",
      {
        kind: "rule",
        surface: "read",
        pattern: "read",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      },
      { approved: true, forSession: false },
    );
    expect(event).toEqual({
      surface: "read",
      value: "read",
      result: "allow",
      resolution: "policy_allow",
      origin: { layer: "config", scope: "global", file: "/global.json" },
      agentName: "test-agent",
      matchedPattern: "read",
      setter: null,
      ruleFloor: null,
    });
  });

  it("names what turned on the auto-approve that decided", () => {
    const event = buildDecisionEvent(
      { surface: "bash", value: "npm test" },
      makeCheck({ state: "ask" }),
      null,
      { kind: "auto_approve", setter: "flag", scope: "own" },
      { approved: true, forSession: false },
    );
    expect(event.resolution).toBe("auto_approved");
    expect(event.setter).toBe("flag");
  });

  it("names the floor that rewrote the winning rule", () => {
    const event = buildDecisionEvent(
      { surface: "bash", value: "git status" },
      makeCheck({ state: "ask", ruleFloor: "fail-closed" }),
      null,
      { kind: "user", via: "dialog" },
      { approved: true, forSession: false },
    );
    expect(event.ruleFloor).toBe("fail-closed");
  });

  it("normalises undefined origin to null", () => {
    const event = buildDecisionEvent(
      { surface: "bash", value: "git status" },
      makeCheck({ origin: undefined }),
      null,
      { kind: "user", via: "dialog" },
      { approved: true, forSession: false },
    );
    expect(event.origin).toBeNull();
  });

  it("normalises null agentName to null", () => {
    const event = buildDecisionEvent(
      { surface: "read", value: "read" },
      makeCheck(),
      null,
      {
        kind: "rule",
        surface: "read",
        pattern: "*",
        origin: { layer: "default" },
      },
      { approved: false, forSession: false },
    );
    expect(event.agentName).toBeNull();
  });

  it("normalises undefined matchedPattern to null", () => {
    const event = buildDecisionEvent(
      { surface: "read", value: "read" },
      makeCheck({ matchedPattern: undefined }),
      null,
      {
        kind: "rule",
        surface: "read",
        pattern: null,
        origin: { layer: "default" },
      },
      { approved: false, forSession: false },
    );
    expect(event.matchedPattern).toBeNull();
  });

  it("derives the result and the resolution from the decider and the outcome", () => {
    const event = buildDecisionEvent(
      { surface: "bash", value: "rm -rf /" },
      makeCheck(),
      null,
      { kind: "user", via: "dialog" },
      { approved: false, forSession: false },
    );
    expect(event.result).toBe("deny");
    expect(event.resolution).toBe("user_denied");
  });
});

describe("accessFactsFromPath", () => {
  it("projects the AccessPath's match set and boundary as strings", () => {
    const path = AccessPath.forPath("/outside/x.ts", {
      cwd: "/repo",
      flavor: posixPathFlavor,
    });
    expect(accessFactsFromPath("external_directory", path)).toEqual({
      surface: "external_directory",
      matchValues: path.matchValues(),
      boundaryValue: path.boundaryValue(),
    });
  });

  it("collapses an empty boundary (literal-only path) to null", () => {
    const path = AccessPath.forLiteral("relative-token");
    expect(path.boundaryValue()).toBe("");
    expect(accessFactsFromPath("path", path)).toEqual({
      surface: "path",
      matchValues: ["relative-token"],
      boundaryValue: null,
    });
  });
});

describe("accessFactsFromValue", () => {
  it("wraps a single portable value with a null boundary", () => {
    expect(accessFactsFromValue("skill", "deep-research")).toEqual({
      surface: "skill",
      matchValues: ["deep-research"],
      boundaryValue: null,
    });
  });
});
