import { describe, expect, it } from "vitest";
import type { RuleOrigin } from "#src/policy/rule";
import { floorToHumanOnlyAsk } from "#src/policy/self-protection";
import type { PermissionCheckResult } from "#src/types";

const GLOBAL_ORIGIN: RuleOrigin = {
  layer: "config",
  scope: "global",
  file: "/home/u/.pi/agent/extensions/pi-permission-system/config.json",
};

describe("floorToHumanOnlyAsk", () => {
  it("raises a rule's allow to an ask naming the protection, keeping the rule's origin", () => {
    const check: PermissionCheckResult = {
      state: "allow",
      toolName: "path_write",
      source: "special",
      origin: GLOBAL_ORIGIN,
      matchedPattern: "*",
    };

    expect(floorToHumanOnlyAsk(check, "policy-file")).toEqual({
      state: "ask",
      toolName: "path_write",
      source: "special",
      origin: GLOBAL_ORIGIN,
      matchedPattern: "<policy-file>",
    });
  });

  it("raises a session grant too, which the wrapper floor would leave standing", () => {
    const check: PermissionCheckResult = {
      state: "allow",
      toolName: "path_write",
      source: "session",
      origin: { layer: "session", grantedBy: "prompt" },
      matchedPattern: "/repo/*",
    };

    expect(floorToHumanOnlyAsk(check, "forwarding-tree")).toEqual({
      state: "ask",
      toolName: "path_write",
      source: "session",
      origin: { layer: "session", grantedBy: "prompt" },
      matchedPattern: "<forwarding-tree>",
    });
  });

  it("renames an ask's rule to the protection's sentinel", () => {
    const check: PermissionCheckResult = {
      state: "ask",
      toolName: "bash",
      source: "bash",
      origin: GLOBAL_ORIGIN,
      matchedPattern: "pi *",
      command: "pi --auto-approve",
    };

    expect(floorToHumanOnlyAsk(check, "relaxed-launch")).toEqual({
      state: "ask",
      toolName: "bash",
      source: "bash",
      origin: GLOBAL_ORIGIN,
      matchedPattern: "<relaxed-pi-launch>",
      command: "pi --auto-approve",
    });
  });

  it("leaves a deny exactly as it was", () => {
    const check: PermissionCheckResult = {
      state: "deny",
      toolName: "path_write",
      source: "special",
      origin: GLOBAL_ORIGIN,
      matchedPattern: "~/.pi/*",
    };

    expect(floorToHumanOnlyAsk(check, "policy-file")).toBe(check);
  });

  it("drops the spelling the replaced rule matched", () => {
    const check: PermissionCheckResult = {
      state: "allow",
      toolName: "bash",
      source: "bash",
      origin: GLOBAL_ORIGIN,
      matchedPattern: "pi *",
      matchedSpelling: "/usr/bin/pi --unrestricted",
    };

    expect(floorToHumanOnlyAsk(check, "relaxed-launch")).not.toHaveProperty(
      "matchedSpelling",
    );
  });
});
