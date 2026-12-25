import { fuzzyFilter, fuzzyMatch } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import type { RuleInEffect } from "#src/policy/rules-in-effect";
import {
  filterRulesInEffect,
  originLabel,
  ruleDetailText,
  ruleRowText,
} from "#src/session/rules-view";

describe("originLabel", () => {
  it.each([
    [{ layer: "default" }, "default"],
    [
      { layer: "default", scope: "project", file: "/p/config.json" },
      "default (project)",
    ],
    [{ layer: "baseline" }, "baseline"],
    [{ layer: "config", scope: "global", file: "/g/config.json" }, "global"],
    [
      { layer: "config", scope: "global-local", file: "/g/config.local.json" },
      "global-local",
    ],
    [{ layer: "config", scope: "project", file: "/p/config.json" }, "project"],
    [
      {
        layer: "config",
        scope: "project-local",
        file: "/p/config.local.json",
      },
      "project-local",
    ],
    [{ layer: "config", scope: "agent", file: "/a/reviewer.md" }, "agent"],
    [{ layer: "session", grantedBy: "prompt" }, "session (prompt)"],
    [{ layer: "session", grantedBy: "forwarded" }, "session (forwarded)"],
    [{ layer: "session", grantedBy: "serving" }, "session (serving)"],
    [{ layer: "session", grantedBy: "command" }, "session (command)"],
  ] as const)("labels %j as %j", (origin, label) => {
    expect(originLabel(origin)).toBe(label);
  });
});

describe("ruleRowText", () => {
  it("names the position, action, surface, pattern, and origin", () => {
    expect(
      ruleRowText({
        position: 7,
        rule: {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/g.json" },
        },
        suspended: false,
        shadowingDenies: [],
      }),
    ).toBe("7  allow  bash  git *  global");
  });

  it("marks a rule the fail-closed floor rewrote", () => {
    expect(
      ruleRowText({
        position: 2,
        rule: {
          surface: "bash",
          pattern: "git *",
          action: "ask",
          origin: { layer: "config", scope: "global", file: "/g.json" },
          floor: "fail-closed",
        },
        suspended: false,
        shadowingDenies: [],
      }),
    ).toBe("2  ask  bash  git *  global  · fail-closed");
  });

  it("marks a suspended rule, ahead of its other markers", () => {
    expect(
      ruleRowText({
        position: 2,
        rule: {
          surface: "bash",
          pattern: "git *",
          action: "ask",
          origin: { layer: "config", scope: "global", file: "/g.json" },
          floor: "fail-closed",
        },
        suspended: true,
        shadowingDenies: [],
      }),
    ).toBe("2  ask  bash  git *  global  · suspended  · fail-closed");
  });

  it("marks a session rule with each deny that shadows it", () => {
    expect(
      ruleRowText({
        position: 9,
        rule: {
          surface: "bash",
          pattern: "systemctl restart *",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
        suspended: false,
        shadowingDenies: [
          "systemctl restart trader",
          "systemctl restart broker",
        ],
      }),
    ).toBe(
      '9  allow  bash  systemctl restart *  session (prompt)  · shadowed by deny "systemctl restart trader", "systemctl restart broker"',
    );
  });
});

describe("ruleDetailText", () => {
  it("names a config rule's file and reason, and what suspending it does", () => {
    expect(
      ruleDetailText({
        position: 3,
        rule: {
          surface: "bash",
          pattern: "rm *",
          action: "deny",
          reason: "Use trash",
          origin: { layer: "config", scope: "project", file: "/p.json" },
        },
        suspended: false,
        shadowingDenies: [],
      }),
    ).toBe(
      [
        "3  deny  bash  rm *",
        "Origin: project (/p.json)",
        "Reason: Use trash",
        "Suspending it acts as if its line were deleted from its file, for this session only: the remaining rules decide, and may allow without asking. The file is not changed.",
      ].join("\n"),
    );
  });

  it("says a suspended config rule leaves the remaining rules to decide", () => {
    expect(
      ruleDetailText({
        position: 3,
        rule: {
          surface: "bash",
          pattern: "rm *",
          action: "deny",
          origin: { layer: "config", scope: "project", file: "/p.json" },
        },
        suspended: true,
        shadowingDenies: [],
      }),
    ).toBe(
      [
        "3  deny  bash  rm *",
        "Origin: project (/p.json)",
        "Suspended for this session: the remaining rules decide. The file is not changed.",
      ].join("\n"),
    );
  });

  it("names the scope and file that set the universal default", () => {
    expect(
      ruleDetailText({
        position: 1,
        rule: {
          surface: "*",
          pattern: "*",
          action: "allow",
          origin: { layer: "default", scope: "global", file: "/g.json" },
        },
        suspended: false,
        shadowingDenies: [],
      }),
    ).toBe(
      [
        "1  allow  *  *",
        "Origin: default, set in global (/g.json)",
        "The default is edited in its file; this view cannot change it.",
      ].join("\n"),
    );
  });

  it.each([
    [{ layer: "default" }, "default"],
    [{ layer: "baseline" }, "baseline"],
  ] as const)(
    "says a rule no file wrote (%j) is not edited here",
    (origin, label) => {
      expect(
        ruleDetailText({
          position: 1,
          rule: { surface: "*", pattern: "*", action: "ask", origin },
          suspended: false,
          shadowingDenies: [],
        }),
      ).toBe(
        [
          "1  ask  *  *",
          `Origin: ${label}`,
          "No policy file wrote this rule; this view cannot change it.",
        ].join("\n"),
      );
    },
  );

  it("explains a fail-closed floor", () => {
    expect(
      ruleDetailText({
        position: 2,
        rule: {
          surface: "bash",
          pattern: "git *",
          action: "ask",
          origin: { layer: "config", scope: "global", file: "/g.json" },
          floor: "fail-closed",
        },
        suspended: false,
        shadowingDenies: [],
      }),
    ).toBe(
      [
        "2  ask  bash  git *",
        "Origin: global (/g.json)",
        "Fail-closed: an invalid configuration scope turned this allow into ask.",
        "Suspending it acts as if its line were deleted from its file, for this session only: the remaining rules decide, and may allow without asking. The file is not changed.",
      ].join("\n"),
    );
  });

  it("names how a session rule was granted and each deny that shadows it", () => {
    expect(
      ruleDetailText({
        position: 9,
        rule: {
          surface: "bash",
          pattern: "systemctl restart *",
          action: "allow",
          origin: { layer: "session", grantedBy: "serving" },
        },
        suspended: false,
        shadowingDenies: ["systemctl restart trader"],
      }),
    ).toBe(
      [
        "9  allow  bash  systemctl restart *",
        "Origin: session (serving), cleared when the session ends",
        'Shadowed by deny "systemctl restart trader": a config deny stays final over a session rule.',
      ].join("\n"),
    );
  });
});

describe("filterRulesInEffect", () => {
  const GLOBAL = {
    layer: "config",
    scope: "global",
    file: "/g.json",
  } as const;
  const rows: RuleInEffect[] = [
    {
      position: 1,
      rule: {
        surface: "*",
        pattern: "*",
        action: "ask",
        origin: { layer: "default" },
      },
      suspended: false,
      shadowingDenies: [],
    },
    {
      position: 2,
      rule: {
        surface: "bash",
        pattern: "rm *",
        action: "deny",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    },
    {
      position: 3,
      rule: {
        surface: "read",
        pattern: "/etc/*",
        action: "deny",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    },
    {
      position: 4,
      rule: {
        surface: "bash",
        pattern: "git *",
        action: "allow",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    },
    {
      position: 5,
      rule: {
        surface: "bash",
        pattern: "npm *",
        action: "deny",
        origin: { layer: "session", grantedBy: "command" },
      },
      suspended: false,
      shadowingDenies: [],
    },
  ];

  it("keeps the rows in the order they are given, the caller's evaluation order", () => {
    const [first, second, third] = rows;

    expect(
      filterRulesInEffect([third, first, second], "").map(
        ({ position }) => position,
      ),
    ).toEqual([3, 1, 2]);
  });

  it("returns every row for an empty query", () => {
    expect(filterRulesInEffect(rows, "")).toEqual(rows);
    expect(filterRulesInEffect(rows, "   ")).toEqual(rows);
  });

  it("keeps only the rows every token matches", () => {
    expect(
      filterRulesInEffect(rows, "bsh dny").map(({ position }) => position),
    ).toEqual([2, 5]);
  });

  it("finds the suspended rules by their marker", () => {
    const withSuspended = rows.map((row) =>
      row.position === 3 ? { ...row, suspended: true } : row,
    );

    expect(
      filterRulesInEffect(withSuspended, "suspended").map(
        ({ position }) => position,
      ),
    ).toEqual([3]);
  });

  it("matches a token within one field, never across fields", () => {
    const straddling: RuleInEffect = {
      position: 1,
      rule: {
        surface: "external_directory_read",
        pattern: "~/development/pi/pi",
        action: "allow",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    };
    const tmp: RuleInEffect = {
      position: 2,
      rule: {
        surface: "external_directory_read",
        pattern: "/tmp",
        action: "allow",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    };

    // t, m, and p appear in order across the straddling row's surface, pattern, and origin.
    expect(fuzzyFilter([straddling], "tmp", ruleRowText)).toEqual([straddling]);
    expect(filterRulesInEffect([straddling, tmp], "tmp")).toEqual([tmp]);
  });

  it("keeps evaluation order where the fuzzy score would reorder", () => {
    const scattered: RuleInEffect = {
      position: 1,
      rule: {
        surface: "bash",
        pattern: "grep -i -t *",
        action: "allow",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    };
    const exact: RuleInEffect = {
      position: 2,
      rule: {
        surface: "bash",
        pattern: "git *",
        action: "allow",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    };

    expect(
      filterRulesInEffect([scattered, exact], "git", "best-match"),
    ).toEqual([exact, scattered]);
    expect(filterRulesInEffect([scattered, exact], "git")).toEqual([
      scattered,
      exact,
    ]);
  });

  describe("in best-match order", () => {
    it("puts a substring hit before a scattered match, whatever the raw scores", () => {
      const scattered: RuleInEffect = {
        position: 1,
        rule: {
          surface: "bash",
          pattern: "tar -m -p *",
          action: "allow",
          origin: GLOBAL,
        },
        suspended: false,
        shadowingDenies: [],
      };
      const literal: RuleInEffect = {
        position: 2,
        rule: {
          surface: "read",
          pattern: "/private/var/folders/xtmp/*",
          action: "allow",
          origin: GLOBAL,
        },
        suspended: false,
        shadowingDenies: [],
      };

      // fuzzyMatch alone scores the scattered match better: three word starts.
      expect(fuzzyMatch("tmp", scattered.rule.pattern).score).toBeLessThan(
        fuzzyMatch("tmp", literal.rule.pattern).score,
      );
      expect(
        filterRulesInEffect([scattered, literal], "tmp", "best-match"),
      ).toEqual([literal, scattered]);
    });

    it("keeps evaluation order between equal matches", () => {
      expect(
        filterRulesInEffect(rows, "deny", "best-match").map(
          ({ position }) => position,
        ),
      ).toEqual([2, 3, 5]);
    });
  });
});
