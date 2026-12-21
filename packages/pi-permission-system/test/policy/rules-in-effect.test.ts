import { describe, expect, it } from "vitest";
import { posixPathFlavor } from "#src/path/path-flavor";
import type { Rule } from "#src/policy/rule";
import { listRulesInEffect } from "#src/policy/rules-in-effect";

const GLOBAL = {
  layer: "config",
  scope: "global",
  file: "/global.json",
} as const;
const PROMPT = { layer: "session", grantedBy: "prompt" } as const;
const COMMAND = { layer: "session", grantedBy: "command" } as const;

const defaultAsk: Rule = {
  surface: "*",
  pattern: "*",
  action: "ask",
  origin: { layer: "default" },
};
const traderDeny: Rule = {
  surface: "bash",
  pattern: "systemctl restart trader",
  action: "deny",
  origin: GLOBAL,
};

describe("listRulesInEffect", () => {
  it("numbers the composed rules and then the session rules in evaluation order", () => {
    const gitAllow: Rule = {
      surface: "bash",
      pattern: "git *",
      action: "allow",
      origin: GLOBAL,
    };
    const npmSession: Rule = {
      surface: "bash",
      pattern: "npm *",
      action: "allow",
      origin: PROMPT,
    };

    expect(
      listRulesInEffect([defaultAsk, gitAllow], [npmSession], posixPathFlavor),
    ).toEqual([
      { position: 1, rule: defaultAsk, shadowingDenies: [] },
      { position: 2, rule: gitAllow, shadowingDenies: [] },
      { position: 3, rule: npmSession, shadowingDenies: [] },
    ]);
  });

  describe("a session rule a composed deny shadows", () => {
    it.each(["allow", "ask"] as const)(
      "marks a session %s with the deny it would cover",
      (action) => {
        const restartSession: Rule = {
          surface: "bash",
          pattern: "systemctl restart *",
          action,
          origin: COMMAND,
        };

        expect(
          listRulesInEffect(
            [defaultAsk, traderDeny],
            [restartSession],
            posixPathFlavor,
          )[2],
        ).toEqual({
          position: 3,
          rule: restartSession,
          shadowingDenies: ["systemctl restart trader"],
        });
      },
    );

    it("never marks a session deny, which the composed deny agrees with", () => {
      const restartDeny: Rule = {
        surface: "bash",
        pattern: "systemctl restart *",
        action: "deny",
        origin: COMMAND,
      };

      expect(
        listRulesInEffect(
          [defaultAsk, traderDeny],
          [restartDeny],
          posixPathFlavor,
        )[2],
      ).toEqual({ position: 3, rule: restartDeny, shadowingDenies: [] });
    });

    it("does not mark a session rule on another surface", () => {
      const readSession: Rule = {
        surface: "read",
        pattern: "systemctl restart *",
        action: "allow",
        origin: PROMPT,
      };

      expect(
        listRulesInEffect(
          [defaultAsk, traderDeny],
          [readSession],
          posixPathFlavor,
        )[2],
      ).toEqual({ position: 3, rule: readSession, shadowingDenies: [] });
    });

    it("never marks a composed rule", () => {
      const restartAllow: Rule = {
        surface: "bash",
        pattern: "systemctl restart *",
        action: "allow",
        origin: GLOBAL,
      };

      expect(
        listRulesInEffect(
          [defaultAsk, traderDeny, restartAllow],
          [],
          posixPathFlavor,
        )[2],
      ).toEqual({ position: 3, rule: restartAllow, shadowingDenies: [] });
    });
  });

  it("keeps a floored rule's floor", () => {
    const flooredAsk: Rule = {
      surface: "bash",
      pattern: "git *",
      action: "ask",
      origin: GLOBAL,
      floor: "fail-closed",
    };

    expect(listRulesInEffect([flooredAsk], [], posixPathFlavor)).toEqual([
      { position: 1, rule: flooredAsk, shadowingDenies: [] },
    ]);
  });
});
