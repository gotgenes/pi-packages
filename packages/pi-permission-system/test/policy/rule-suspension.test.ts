import { describe, expect, it } from "vitest";
import {
  type ConfigRule,
  configRuleIdentity,
  isConfigRule,
  NO_SUSPENSION,
} from "#src/policy/rule-suspension";

const GLOBAL = { layer: "config", scope: "global", file: "/g.json" } as const;

const RM_DENY: ConfigRule = {
  surface: "bash",
  pattern: "rm *",
  action: "deny",
  origin: GLOBAL,
};

describe("configRuleIdentity", () => {
  it("is the same for a rule read again from the same file", () => {
    expect(configRuleIdentity({ ...RM_DENY })).toBe(
      configRuleIdentity(RM_DENY),
    );
  });

  it("is the same when only the deny's reason changed", () => {
    expect(configRuleIdentity({ ...RM_DENY, reason: "Use trash" })).toBe(
      configRuleIdentity(RM_DENY),
    );
  });

  it.each([
    [
      "file",
      { origin: { layer: "config", scope: "project", file: "/p.json" } },
    ],
    ["surface", { surface: "read" }],
    ["pattern", { pattern: "rm -rf *" }],
    ["action", { action: "allow" }],
  ] as const)("differs for a rule with another %s", (_field, changed) => {
    expect(configRuleIdentity({ ...RM_DENY, ...changed })).not.toBe(
      configRuleIdentity(RM_DENY),
    );
  });

  it("names a rule the fail-closed floor rewrote by the allow its file holds", () => {
    const written: ConfigRule = { ...RM_DENY, action: "allow" };

    expect(
      configRuleIdentity({ ...written, action: "ask", floor: "fail-closed" }),
    ).toBe(configRuleIdentity(written));
  });

  it("is shared by a top-level Pi MCP tool key and its copy on the mcp surface", () => {
    const key: ConfigRule = {
      surface: "mcp__srv__wipe",
      pattern: "*",
      action: "deny",
      origin: GLOBAL,
    };
    const copy: ConfigRule = {
      surface: "mcp",
      pattern: "mcp__srv__wipe",
      action: "deny",
      origin: GLOBAL,
    };

    expect(configRuleIdentity(key)).toBe(configRuleIdentity(copy));
  });

  it("keeps an mcp__ key that can name no Pi MCP tool on its own surface", () => {
    const key: ConfigRule = {
      surface: "mcp__foo",
      pattern: "*",
      action: "deny",
      origin: GLOBAL,
    };
    const lookalike: ConfigRule = {
      surface: "mcp",
      pattern: "mcp__foo",
      action: "deny",
      origin: GLOBAL,
    };

    expect(configRuleIdentity(key)).not.toBe(configRuleIdentity(lookalike));
  });
});

describe("isConfigRule", () => {
  it.each([
    [GLOBAL, true],
    [{ layer: "default" }, false],
    [{ layer: "default", scope: "global", file: "/g.json" }, false],
    [{ layer: "baseline" }, false],
    [{ layer: "session", grantedBy: "prompt" }, false],
  ] as const)("answers for a rule from %j", (origin, answer) => {
    expect(isConfigRule({ ...RM_DENY, origin })).toBe(answer);
  });
});

describe("NO_SUSPENSION", () => {
  it("suspends nothing", () => {
    expect([
      NO_SUSPENSION.isSuspended(RM_DENY),
      NO_SUSPENSION.isActive(),
    ]).toEqual([false, false]);
  });
});
