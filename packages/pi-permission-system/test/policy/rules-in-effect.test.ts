import { describe, expect, it } from "vitest";
import { posixPathFlavor } from "#src/path/path-flavor";
import type { Rule } from "#src/policy/rule";
import { listRulesInEffect } from "#src/policy/rules-in-effect";
import type { ComposedRule } from "#src/policy/scope-composition";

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

/** `rules` as composed entries, none of them suspended. */
function active(...rules: Rule[]): ComposedRule[] {
  return rules.map((rule) => ({ rule, suspended: false }));
}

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
      listRulesInEffect(
        active(defaultAsk, gitAllow),
        [npmSession],
        posixPathFlavor,
      ),
    ).toEqual([
      { position: 1, rule: defaultAsk, suspended: false, shadowingDenies: [] },
      { position: 2, rule: gitAllow, suspended: false, shadowingDenies: [] },
      { position: 3, rule: npmSession, suspended: false, shadowingDenies: [] },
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
            active(defaultAsk, traderDeny),
            [restartSession],
            posixPathFlavor,
          )[2],
        ).toEqual({
          position: 3,
          rule: restartSession,
          suspended: false,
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
          active(defaultAsk, traderDeny),
          [restartDeny],
          posixPathFlavor,
        )[2],
      ).toEqual({
        position: 3,
        rule: restartDeny,
        suspended: false,
        shadowingDenies: [],
      });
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
          active(defaultAsk, traderDeny),
          [readSession],
          posixPathFlavor,
        )[2],
      ).toEqual({
        position: 3,
        rule: readSession,
        suspended: false,
        shadowingDenies: [],
      });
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
          active(defaultAsk, traderDeny, restartAllow),
          [],
          posixPathFlavor,
        )[2],
      ).toEqual({
        position: 3,
        rule: restartAllow,
        suspended: false,
        shadowingDenies: [],
      });
    });
  });

  describe("a suspended rule", () => {
    const restartSession: Rule = {
      surface: "bash",
      pattern: "systemctl restart *",
      action: "allow",
      origin: PROMPT,
    };

    it("shadows no session rule, though the same deny would when active", () => {
      const shadowsWhen = (suspended: boolean) =>
        listRulesInEffect(
          [
            { rule: defaultAsk, suspended: false },
            { rule: traderDeny, suspended },
          ],
          [restartSession],
          posixPathFlavor,
        )[2].shadowingDenies;

      expect(shadowsWhen(false)).toEqual(["systemctl restart trader"]);
      expect(shadowsWhen(true)).toEqual([]);
    });

    it("is listed in its place, the session rules numbered after it", () => {
      expect(
        listRulesInEffect(
          [
            { rule: traderDeny, suspended: true },
            { rule: defaultAsk, suspended: false },
          ],
          [restartSession],
          posixPathFlavor,
        ),
      ).toEqual([
        {
          position: 1,
          rule: traderDeny,
          suspended: true,
          shadowingDenies: [],
        },
        {
          position: 2,
          rule: defaultAsk,
          suspended: false,
          shadowingDenies: [],
        },
        {
          position: 3,
          rule: restartSession,
          suspended: false,
          shadowingDenies: [],
        },
      ]);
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

    expect(listRulesInEffect(active(flooredAsk), [], posixPathFlavor)).toEqual([
      { position: 1, rule: flooredAsk, suspended: false, shadowingDenies: [] },
    ]);
  });
});
