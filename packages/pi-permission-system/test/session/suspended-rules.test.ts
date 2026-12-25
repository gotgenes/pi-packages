import { describe, expect, it } from "vitest";
import type { ConfigRule } from "#src/policy/rule-suspension";
import { SuspendedRules } from "#src/session/suspended-rules";

const RM_DENY: ConfigRule = {
  surface: "bash",
  pattern: "rm *",
  action: "deny",
  origin: { layer: "config", scope: "global", file: "/g.json" },
};
const GIT_ALLOW: ConfigRule = {
  surface: "bash",
  pattern: "git *",
  action: "allow",
  origin: { layer: "config", scope: "global", file: "/g.json" },
};

describe("SuspendedRules", () => {
  it("starts with nothing suspended", () => {
    const suspended = new SuspendedRules();

    expect(suspended.isActive()).toBe(false);
    expect(suspended.isSuspended(RM_DENY)).toBe(false);
  });

  it("suspends the one rule it is given", () => {
    const suspended = new SuspendedRules();

    expect(suspended.suspend(RM_DENY)).toBe(true);

    expect(suspended.isActive()).toBe(true);
    expect(suspended.isSuspended(RM_DENY)).toBe(true);
    expect(suspended.isSuspended(GIT_ALLOW)).toBe(false);
  });

  it.each([
    [{ layer: "session", grantedBy: "command" }],
    [{ layer: "default", scope: "global", file: "/g.json" }],
  ] as const)(
    "never suspends a rule from %j spelled like a suspended one",
    (origin) => {
      const suspended = new SuspendedRules();
      suspended.suspend(RM_DENY);

      expect(suspended.isSuspended({ ...RM_DENY, origin })).toBe(false);
    },
  );

  it("restores a rule, leaving the others suspended", () => {
    const suspended = new SuspendedRules();
    suspended.suspend(RM_DENY);
    suspended.suspend(GIT_ALLOW);

    expect(suspended.restore(RM_DENY)).toBe(true);

    expect(suspended.isSuspended(RM_DENY)).toBe(false);
    expect(suspended.isSuspended(GIT_ALLOW)).toBe(true);
    expect(suspended.isActive()).toBe(true);
  });

  it("restores every rule on clear", () => {
    const suspended = new SuspendedRules();
    suspended.suspend(RM_DENY);
    suspended.suspend(GIT_ALLOW);

    suspended.clear();

    expect(suspended.isActive()).toBe(false);
    expect(suspended.isSuspended(RM_DENY)).toBe(false);
  });

  describe("revision", () => {
    it("moves on every change", () => {
      const suspended = new SuspendedRules();
      const revisions = [suspended.revision];

      suspended.suspend(RM_DENY);
      revisions.push(suspended.revision);
      suspended.restore(RM_DENY);
      revisions.push(suspended.revision);
      suspended.suspend(RM_DENY);
      revisions.push(suspended.revision);
      suspended.clear();
      revisions.push(suspended.revision);

      expect(new Set(revisions).size).toBe(5);
    });

    it("stays when a call changes nothing, which the call reports", () => {
      const suspended = new SuspendedRules();
      suspended.suspend(RM_DENY);
      const { revision } = suspended;

      expect(suspended.suspend(RM_DENY)).toBe(false);
      expect(suspended.restore(GIT_ALLOW)).toBe(false);

      expect(suspended.revision).toBe(revision);
    });

    it("stays when an empty store is cleared", () => {
      const suspended = new SuspendedRules();
      const { revision } = suspended;

      suspended.clear();

      expect(suspended.revision).toBe(revision);
    });
  });
});
