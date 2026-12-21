import { homedir } from "node:os";
import { describe, expect, test } from "vitest";
import { posixPathFlavor, win32PathFlavor } from "#src/path/path-flavor";
import type { Rule, Ruleset } from "#src/policy/rule";
import {
  denyPatternsCoveredBy,
  evaluate,
  evaluateAnyValue,
  evaluateMostRestrictive,
  evaluateWithSessionLayer,
  floorAllowsToAsk,
  isSurfaceFullyDenied,
} from "#src/policy/rule";

/**
 * The provenance of a fixture rule whose test asserts only its action or
 * pattern: the evaluators never read a rule's origin to match it.
 */
const ANY_CONFIG_ORIGIN = {
  origin: { layer: "config", scope: "global", file: "/global.json" },
} as const satisfies Pick<Rule, "origin">;

/** A fixture rule; a config rule unless `origin` says otherwise. */
function rule(
  surface: string,
  pattern: string,
  action: Rule["action"],
  origin: Rule["origin"] = ANY_CONFIG_ORIGIN.origin,
): Rule {
  return { surface, pattern, action, origin };
}

describe("evaluate", () => {
  const allowBashGit: Rule = {
    surface: "bash",
    pattern: "git *",
    action: "allow",
    ...ANY_CONFIG_ORIGIN,
  };
  const denyBashGitPush: Rule = {
    surface: "bash",
    pattern: "git push *",
    action: "deny",
    ...ANY_CONFIG_ORIGIN,
  };
  const allowRead: Rule = {
    surface: "read",
    pattern: "*",
    action: "allow",
    ...ANY_CONFIG_ORIGIN,
  };
  const askMcp: Rule = {
    surface: "mcp",
    pattern: "*",
    action: "ask",
    ...ANY_CONFIG_ORIGIN,
  };
  const allowSkillLibrarian: Rule = {
    surface: "skill",
    pattern: "librarian",
    action: "allow",
    ...ANY_CONFIG_ORIGIN,
  };
  const askSpecialExtDir: Rule = {
    surface: "special",
    pattern: "external_directory",
    action: "ask",
    ...ANY_CONFIG_ORIGIN,
  };

  test("returns matching rule when a rule matches", () => {
    const ruleset: Ruleset = [allowBashGit];
    const result = evaluate("bash", "git status", ruleset, posixPathFlavor);
    expect(result).toEqual(allowBashGit);
  });

  test("returns synthetic rule with 'ask' when no rules match and no defaultAction", () => {
    const result = evaluate(
      "bash",
      "npm install",
      [allowBashGit],
      posixPathFlavor,
    );
    expect(result.surface).toBe("bash");
    expect(result.pattern).toBe("npm install");
    expect(result.action).toBe("ask");
  });

  test("returns synthetic rule with custom defaultAction when no rules match", () => {
    const result = evaluate(
      "bash",
      "npm install",
      [allowBashGit],
      posixPathFlavor,
      "deny",
    );
    expect(result.surface).toBe("bash");
    expect(result.pattern).toBe("npm install");
    expect(result.action).toBe("deny");
  });

  test("defaultAction does not affect matched rules", () => {
    const result = evaluate(
      "bash",
      "git status",
      [allowBashGit],
      posixPathFlavor,
      "deny",
    );
    expect(result).toEqual(allowBashGit);
  });

  test("returns synthetic rule for empty ruleset", () => {
    const result = evaluate("mcp", "exa_search", [], posixPathFlavor);
    expect(result.surface).toBe("mcp");
    expect(result.pattern).toBe("exa_search");
    expect(result.action).toBe("ask");
  });

  test("matches rules for all permission surfaces", () => {
    expect(
      evaluate("read", "src/foo.ts", [allowRead], posixPathFlavor).action,
    ).toBe("allow");
    expect(
      evaluate("mcp", "exa_search", [askMcp], posixPathFlavor).action,
    ).toBe("ask");
    expect(
      evaluate("skill", "librarian", [allowSkillLibrarian], posixPathFlavor)
        .action,
    ).toBe("allow");
    expect(
      evaluate(
        "special",
        "external_directory",
        [askSpecialExtDir],
        posixPathFlavor,
      ).action,
    ).toBe("ask");
  });

  test("last-match-wins: later conflicting rule overrides earlier", () => {
    const ruleset: Ruleset = [allowBashGit, denyBashGitPush];
    const result = evaluate(
      "bash",
      "git push origin main",
      ruleset,
      posixPathFlavor,
    );
    expect(result).toEqual(denyBashGitPush);
  });

  test("last-match-wins: broad deny followed by specific allow", () => {
    const denyAll: Rule = {
      surface: "bash",
      pattern: "*",
      action: "deny",
      ...ANY_CONFIG_ORIGIN,
    };
    const allowStatus: Rule = {
      surface: "bash",
      pattern: "git status",
      action: "allow",
      ...ANY_CONFIG_ORIGIN,
    };
    const result = evaluate(
      "bash",
      "git status",
      [denyAll, allowStatus],
      posixPathFlavor,
    );
    expect(result).toEqual(allowStatus);
  });

  test("wildcard surface in rule matches any surface value", () => {
    const universalAllow: Rule = {
      surface: "*",
      pattern: "*",
      action: "allow",
      ...ANY_CONFIG_ORIGIN,
    };
    expect(
      evaluate("bash", "anything", [universalAllow], posixPathFlavor).action,
    ).toBe("allow");
    expect(
      evaluate("mcp", "something", [universalAllow], posixPathFlavor).action,
    ).toBe("allow");
    expect(
      evaluate("skill", "librarian", [universalAllow], posixPathFlavor).action,
    ).toBe("allow");
  });

  test("specific surface rule does not match a different surface", () => {
    const ruleset: Ruleset = [allowBashGit];
    // bash rule should not match mcp surface
    const result = evaluate("mcp", "git status", ruleset, posixPathFlavor);
    expect(result.action).toBe("ask"); // falls back to default
  });

  test("merged rulesets: rules from later scope take priority", () => {
    const globalRules: Ruleset = [
      {
        surface: "bash",
        pattern: "git *",
        action: "ask",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      },
    ];
    const agentRules: Ruleset = [
      {
        surface: "bash",
        pattern: "git *",
        action: "allow",
        origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
      },
    ];
    const merged = [...globalRules, ...agentRules];
    const result = evaluate("bash", "git status", merged, posixPathFlavor);
    expect(result.action).toBe("allow"); // agent rule wins
  });

  test("merged rulesets: earlier scope used when later scope has no match", () => {
    const globalRules: Ruleset = [
      {
        surface: "bash",
        pattern: "git *",
        action: "allow",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      },
    ];
    const agentRules: Ruleset = [
      {
        surface: "bash",
        pattern: "npm *",
        action: "deny",
        origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
      },
    ];
    // git status matches global but not agent rule
    const merged = [...globalRules, ...agentRules];
    const result = evaluate("bash", "git status", merged, posixPathFlavor);
    expect(result.action).toBe("allow"); // global rule is the last match for this pattern
  });

  test("empty ruleset returns synthetic default", () => {
    const result = evaluate("bash", "git status", [], posixPathFlavor);
    expect(result.surface).toBe("bash");
    expect(result.pattern).toBe("git status");
    expect(result.action).toBe("ask");
  });

  test("a rule's layer is ignored by evaluate() — position alone decides", () => {
    const withLayer: Rule = {
      surface: "bash",
      pattern: "git *",
      action: "allow",
      origin: { layer: "config", scope: "global", file: "/global.json" },
    };
    const withDefault: Rule = {
      surface: "bash",
      pattern: "*",
      action: "ask",
      origin: { layer: "default" },
    };
    // Layer metadata does not affect last-match-wins ordering.
    const ruleset: Rule[] = [withDefault, withLayer];
    expect(evaluate("bash", "git status", ruleset, posixPathFlavor)).toEqual(
      withLayer,
    );
    // A rule with layer: "default" still wins if it is last in the array.
    const reversedRuleset: Rule[] = [withLayer, withDefault];
    expect(
      evaluate("bash", "git status", reversedRuleset, posixPathFlavor),
    ).toEqual(withDefault);
  });

  test("evaluate() preserves origin on a matched rule", () => {
    const rule: Rule = {
      surface: "bash",
      pattern: "git *",
      action: "allow",
      origin: { layer: "config", scope: "project", file: "/project.json" },
    };
    const result = evaluate("bash", "git status", [rule], posixPathFlavor);
    expect(result.origin).toEqual({
      layer: "config",
      scope: "project",
      file: "/project.json",
    });
  });

  test("evaluate() synthetic fallback rule is in the default layer, set by no file", () => {
    const result = evaluate("bash", "npm install", [], posixPathFlavor);
    expect(result.origin).toEqual({ layer: "default" });
  });

  test("evaluate() propagates reason from the matched deny rule", () => {
    const rule: Rule = {
      surface: "bash",
      pattern: "npm *",
      action: "deny",
      reason: "Use pnpm instead",
      ...ANY_CONFIG_ORIGIN,
    };
    const result = evaluate("bash", "npm install", [rule], posixPathFlavor);
    expect(result.action).toBe("deny");
    expect(result.reason).toBe("Use pnpm instead");
  });

  test("evaluate() carries reason through last-match-wins when deny wins", () => {
    const allowAll: Rule = {
      surface: "bash",
      pattern: "*",
      action: "allow",
      ...ANY_CONFIG_ORIGIN,
    };
    const denyNpm: Rule = {
      surface: "bash",
      pattern: "npm *",
      action: "deny",
      reason: "Use pnpm",
      ...ANY_CONFIG_ORIGIN,
    };
    const result = evaluate(
      "bash",
      "npm install",
      [allowAll, denyNpm],
      posixPathFlavor,
    );
    expect(result.action).toBe("deny");
    expect(result.reason).toBe("Use pnpm");
  });

  test("evaluate() drops reason when a later allow overrides the deny", () => {
    const denyNpm: Rule = {
      surface: "bash",
      pattern: "npm *",
      action: "deny",
      reason: "Use pnpm",
      ...ANY_CONFIG_ORIGIN,
    };
    const allowInstall: Rule = {
      surface: "bash",
      pattern: "npm install",
      action: "allow",
      ...ANY_CONFIG_ORIGIN,
    };
    const result = evaluate(
      "bash",
      "npm install",
      [denyNpm, allowInstall],
      posixPathFlavor,
    );
    expect(result.action).toBe("allow");
    expect(result.reason).toBeUndefined();
  });

  test("evaluate() synthetic fallback rule has no reason", () => {
    const result = evaluate("bash", "npm install", [], posixPathFlavor);
    expect(result.reason).toBeUndefined();
  });

  // ── Windows: path-surface patterns fold case (last-match-wins) ──────────

  const denyExternalAll: Rule = {
    surface: "external_directory",
    pattern: "*",
    action: "deny",
    ...ANY_CONFIG_ORIGIN,
  };
  const allowExternalPi: Rule = {
    surface: "external_directory",
    pattern: "C:\\Users\\Foo\\pi\\*",
    action: "allow",
    ...ANY_CONFIG_ORIGIN,
  };

  test("win32: external_directory allow override matches a lowercased path over a preceding deny", () => {
    const result = evaluate(
      "external_directory",
      "c:\\users\\foo\\pi\\docs\\readme.md",
      [denyExternalAll, allowExternalPi],
      win32PathFlavor,
    );
    expect(result.action).toBe("allow");
  });

  test("posix: the same mixed-case override stays case-sensitive (falls through to deny)", () => {
    const result = evaluate(
      "external_directory",
      "c:\\users\\foo\\pi\\docs\\readme.md",
      [denyExternalAll, allowExternalPi],
      posixPathFlavor,
    );
    expect(result.action).toBe("deny");
  });

  test("win32: a forward-slash external_directory pattern matches a backslash value", () => {
    const allowForwardSlash: Rule = {
      surface: "external_directory",
      pattern: "C:/Users/Foo/pi/*",
      action: "allow",
      ...ANY_CONFIG_ORIGIN,
    };
    const result = evaluate(
      "external_directory",
      "c:\\users\\foo\\pi\\docs\\readme.md",
      [denyExternalAll, allowForwardSlash],
      win32PathFlavor,
    );
    expect(result.action).toBe("allow");
  });

  test("win32: a forward-slash path pattern matches a forward-slash value (#653)", () => {
    // A Git Bash device token reaches the `path` surface spelled as typed, so
    // the fold has to normalize the value as well as the rule pattern.
    const askAll: Rule = {
      surface: "path",
      pattern: "*",
      action: "ask",
      ...ANY_CONFIG_ORIGIN,
    };
    const allowDevice: Rule = {
      surface: "path",
      pattern: "/dev/null",
      action: "allow",
      ...ANY_CONFIG_ORIGIN,
    };
    const result = evaluate(
      "path",
      "/dev/null",
      [askAll, allowDevice],
      win32PathFlavor,
    );
    expect(result.action).toBe("allow");
  });

  test("win32: bash surface keeps its separators unfolded (not a path surface)", () => {
    const result = evaluate(
      "bash",
      "cat \\tmp\\x",
      [
        {
          surface: "bash",
          pattern: "cat /tmp/x",
          action: "allow",
          ...ANY_CONFIG_ORIGIN,
        },
      ],
      win32PathFlavor,
    );
    expect(result.action).toBe("ask");
  });

  test("win32: bash surface stays case-sensitive (not a path surface)", () => {
    const result = evaluate(
      "bash",
      "GIT push",
      [
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          ...ANY_CONFIG_ORIGIN,
        },
      ],
      win32PathFlavor,
    );
    expect(result.action).toBe("ask");
  });
});

describe("evaluateAnyValue", () => {
  const catchAllAllow: Rule = {
    surface: "path",
    pattern: "*",
    action: "allow",
    ...ANY_CONFIG_ORIGIN,
  };
  const catchAllAsk: Rule = {
    surface: "path",
    pattern: "*",
    action: "ask",
    ...ANY_CONFIG_ORIGIN,
  };
  const relativeDeny: Rule = {
    surface: "path",
    pattern: "src/*",
    action: "deny",
    ...ANY_CONFIG_ORIGIN,
  };
  const absoluteAllow: Rule = {
    surface: "path",
    pattern: "/proj/*",
    action: "allow",
    ...ANY_CONFIG_ORIGIN,
  };

  test("a later relative rule wins over a catch-all matched by another alias", () => {
    const rules: Ruleset = [catchAllAllow, relativeDeny];
    const result = evaluateAnyValue(
      "path",
      ["/proj/src/foo.ts", "src/foo.ts"],
      rules,
      posixPathFlavor,
    );
    expect(result.rule).toEqual(relativeDeny);
    expect(result.value).toBe("src/foo.ts");
  });

  test("uses an absolute alias when no later relative rule matches", () => {
    const rules: Ruleset = [catchAllAsk, absoluteAllow];
    const result = evaluateAnyValue(
      "path",
      ["/proj/src/foo.ts", "src/foo.ts"],
      rules,
      posixPathFlavor,
    );
    expect(result.rule).toEqual(absoluteAllow);
    expect(result.value).toBe("/proj/src/foo.ts");
  });

  test("falls back to the first value when only the synthesized default matches", () => {
    // Inherited from the deleted `evaluateFirst` suite: a candidate list that
    // reaches nothing but the universal default still reports the first
    // candidate, so the caller always receives a concrete value.
    const universalDefault: Rule = {
      surface: "*",
      pattern: "*",
      action: "ask",
      origin: { layer: "default" },
    };
    const result = evaluateAnyValue(
      "path",
      ["a", "b", "c"],
      [universalDefault],
      posixPathFlavor,
    );
    expect(result.rule.origin.layer).toBe("default");
    expect(result.value).toBe("a");
  });

  test("falls back to the first value's default when no rule matches", () => {
    const result = evaluateAnyValue(
      "path",
      ["/proj/src/foo.ts", "src/foo.ts"],
      [],
      posixPathFlavor,
    );
    expect(result.rule.action).toBe("ask");
    expect(result.value).toBe("/proj/src/foo.ts");
  });

  test("uses '*' as fallback value when values array is empty", () => {
    const result = evaluateAnyValue("path", [], [], posixPathFlavor);
    expect(result.value).toBe("*");
  });
});

describe("evaluateWithSessionLayer", () => {
  const SESSION = { layer: "session", grantedBy: "prompt" } as const;
  const bashAsk = rule("bash", "*", "ask");
  const traderDeny = rule("bash", "systemctl restart trader", "deny");
  const restartSession = rule("bash", "systemctl restart *", "allow", SESSION);

  test("a deny the composed rules resolve to outranks a session rule covering it", () => {
    expect(
      evaluateWithSessionLayer(
        "bash",
        ["systemctl restart trader"],
        [bashAsk, traderDeny],
        [restartSession],
        posixPathFlavor,
      ),
    ).toEqual({ rule: traderDeny, value: "systemctl restart trader" });
  });

  test("a session rule overrides a composed ask", () => {
    expect(
      evaluateWithSessionLayer(
        "bash",
        ["systemctl restart nginx"],
        [bashAsk, traderDeny],
        [restartSession],
        posixPathFlavor,
      ),
    ).toEqual({ rule: restartSession, value: "systemctl restart nginx" });
  });

  test("a deny matched on a later candidate outranks a session rule matching the first", () => {
    const spelledDeny = rule("bash", "rm /srv/*", "deny");
    const rmSession = rule("bash", "rm *", "allow", SESSION);
    expect(
      evaluateWithSessionLayer(
        "bash",
        ["rm ~/x", "rm /srv/x"],
        [bashAsk, spelledDeny],
        [rmSession],
        posixPathFlavor,
      ),
    ).toEqual({ rule: spelledDeny, value: "rm /srv/x" });
  });

  test("a universal deny in the default layer is final", () => {
    const universalDeny = rule("*", "*", "deny", {
      layer: "default",
      scope: "global",
      file: "/global.json",
    });
    const readSession = rule("read", "*", "allow", SESSION);
    expect(
      evaluateWithSessionLayer(
        "read",
        ["/x"],
        [universalDeny],
        [readSession],
        posixPathFlavor,
      ),
    ).toEqual({ rule: universalDeny, value: "/x" });
  });

  test("a session rule overrides an allow the fail-closed floor turned into an ask", () => {
    const flooredAsk: Rule = {
      ...rule("bash", "git *", "ask"),
      floor: "fail-closed",
    };
    const gitSession = rule("bash", "git *", "allow", SESSION);
    expect(
      evaluateWithSessionLayer(
        "bash",
        ["git status"],
        [flooredAsk],
        [gitSession],
        posixPathFlavor,
      ),
    ).toEqual({ rule: gitSession, value: "git status" });
  });

  describe("a session rule that does not allow", () => {
    const bashAllow = rule("bash", "*", "allow");
    const COMMAND = { layer: "session", grantedBy: "command" } as const;

    test("a session deny overrides a composed allow", () => {
      const npmDeny = rule("bash", "npm *", "deny", COMMAND);
      expect(
        evaluateWithSessionLayer(
          "bash",
          ["npm publish"],
          [bashAllow],
          [npmDeny],
          posixPathFlavor,
        ),
      ).toEqual({ rule: npmDeny, value: "npm publish" });
    });

    test("a session ask overrides a composed allow", () => {
      const npmAsk = rule("bash", "npm *", "ask", COMMAND);
      expect(
        evaluateWithSessionLayer(
          "bash",
          ["npm publish"],
          [bashAllow],
          [npmAsk],
          posixPathFlavor,
        ),
      ).toEqual({ rule: npmAsk, value: "npm publish" });
    });

    test("a composed deny stays final over a session ask", () => {
      const restartAsk = rule("bash", "systemctl restart *", "ask", COMMAND);
      expect(
        evaluateWithSessionLayer(
          "bash",
          ["systemctl restart trader"],
          [bashAsk, traderDeny],
          [restartAsk],
          posixPathFlavor,
        ),
      ).toEqual({ rule: traderDeny, value: "systemctl restart trader" });
    });
  });

  test("an empty session layer answers what the composed rules answer", () => {
    const values = ["systemctl restart nginx"];
    const composed = [bashAsk, traderDeny];
    expect(
      evaluateWithSessionLayer("bash", values, composed, [], posixPathFlavor),
    ).toEqual(evaluateAnyValue("bash", values, composed, posixPathFlavor));
  });
});

describe("denyPatternsCoveredBy", () => {
  const bashAsk = rule("bash", "*", "ask");

  describe("a session pattern against one config deny", () => {
    test.each([
      ["systemctl restart *", "systemctl restart trader", true],
      ["rm *", "rm -rf /srv/*", true],
      ["git push *", "git push --force *", true],
      ["docker rm *", "docker rm db", true],
      ["sudo systemctl restart *", "sudo systemctl restart trader", true],
      ["git push *", "* --force *", false],
      ["npm run build*", "npm publish", false],
    ])("%s against deny %s covers it: %s", (pattern, deny, covered) => {
      expect(
        denyPatternsCoveredBy(
          "bash",
          [pattern],
          [bashAsk, rule("bash", deny, "deny")],
          posixPathFlavor,
        ),
      ).toEqual(covered ? [deny] : []);
    });
  });

  test("does not report a deny a later allow shadows", () => {
    expect(
      denyPatternsCoveredBy(
        "bash",
        ["git push *"],
        [
          bashAsk,
          rule("bash", "git push --force *", "deny"),
          rule("bash", "git push *", "allow"),
        ],
        posixPathFlavor,
      ),
    ).toEqual([]);
  });

  test("probes a home-prefixed deny by its expanded value", () => {
    expect(
      denyPatternsCoveredBy(
        "path_write",
        [`${homedir()}/*`],
        [rule("path_write", "~/secrets/*", "deny")],
        posixPathFlavor,
      ),
    ).toEqual(["~/secrets/*"]);
  });

  test("does not report a deny on another surface", () => {
    expect(
      denyPatternsCoveredBy(
        "bash",
        ["rm *"],
        [bashAsk, rule("read", "rm -rf /srv/*", "deny")],
        posixPathFlavor,
      ),
    ).toEqual([]);
  });

  test("does not report a covered rule that is not a deny", () => {
    expect(
      denyPatternsCoveredBy(
        "bash",
        ["rm *"],
        [bashAsk, rule("bash", "rm -rf /srv/*", "ask")],
        posixPathFlavor,
      ),
    ).toEqual([]);
  });

  test("reports every covered deny once, in rule order", () => {
    expect(
      denyPatternsCoveredBy(
        "bash",
        ["rm *"],
        [
          bashAsk,
          rule("bash", "rm -rf /srv/*", "deny"),
          rule("bash", "rm -rf /", "deny"),
          rule("bash", "rm -rf /srv/*", "deny"),
        ],
        posixPathFlavor,
      ),
    ).toEqual(["rm -rf /srv/*", "rm -rf /"]);
  });

  describe("on a path surface", () => {
    const writeAsk = rule("path_write", "*", "ask");

    test("a cwd-relative spelling reports a relative deny", () => {
      expect(
        denyPatternsCoveredBy(
          "path_write",
          ["/proj/src/*", "src/*"],
          [
            writeAsk,
            rule("path_write", "src/secrets/*", "deny"),
            rule("path_write", "/proj/src/keys/*", "deny"),
          ],
          posixPathFlavor,
        ),
      ).toEqual(["src/secrets/*", "/proj/src/keys/*"]);
    });

    test("the absolute spelling alone does not report a relative deny", () => {
      expect(
        denyPatternsCoveredBy(
          "path_write",
          ["/proj/src/*"],
          [writeAsk, rule("path_write", "src/secrets/*", "deny")],
          posixPathFlavor,
        ),
      ).toEqual([]);
    });

    test("a relative spelling reports no absolute or home-led deny", () => {
      expect(
        denyPatternsCoveredBy(
          "path_write",
          ["/proj/*", "*"],
          [
            writeAsk,
            rule("path_write", "/etc/*", "deny"),
            rule("path_write", "~/.ssh/*", "deny"),
            rule("path_write", "*.env", "deny"),
          ],
          posixPathFlavor,
        ),
      ).toEqual(["*.env"]);
    });
  });

  describe("on the bash surface", () => {
    test("a relative-looking pattern still reports a home-led deny", () => {
      expect(
        denyPatternsCoveredBy(
          "bash",
          ["~/bin/tool *"],
          [rule("bash", "*", "ask"), rule("bash", "~/bin/tool *", "deny")],
          posixPathFlavor,
        ),
      ).toEqual(["~/bin/tool *"]);
    });
  });
});

describe("evaluateMostRestrictive", () => {
  const denyEnv: Rule = {
    surface: "path",
    pattern: "*.env",
    action: "deny",
    ...ANY_CONFIG_ORIGIN,
  };
  const askSsh: Rule = {
    surface: "path",
    pattern: "/home/user/.ssh/*",
    action: "ask",
    ...ANY_CONFIG_ORIGIN,
  };
  const allowAll: Rule = {
    surface: "path",
    pattern: "*",
    action: "allow",
    ...ANY_CONFIG_ORIGIN,
  };

  test("deny short-circuits: returns immediately without evaluating remaining values", () => {
    const rules: Ruleset = [allowAll, denyEnv];
    const result = evaluateMostRestrictive(
      "path",
      [".env", "README.md"],
      rules,
      posixPathFlavor,
    );
    expect(result).not.toBeNull();
    expect(result!.rule.action).toBe("deny");
    expect(result!.value).toBe(".env");
  });

  test("ask accumulates: returns first ask when no deny found", () => {
    const rules: Ruleset = [allowAll, askSsh];
    const result = evaluateMostRestrictive(
      "path",
      ["/home/user/.ssh/id_rsa", "README.md"],
      rules,
      posixPathFlavor,
    );
    expect(result).not.toBeNull();
    expect(result!.rule.action).toBe("ask");
    expect(result!.value).toBe("/home/user/.ssh/id_rsa");
  });

  test("all allow: returns null", () => {
    const rules: Ruleset = [allowAll];
    const result = evaluateMostRestrictive(
      "path",
      ["README.md", "src/index.ts"],
      rules,
      posixPathFlavor,
    );
    expect(result).toBeNull();
  });

  test("empty values: returns null", () => {
    const rules: Ruleset = [allowAll, denyEnv];
    const result = evaluateMostRestrictive("path", [], rules, posixPathFlavor);
    expect(result).toBeNull();
  });

  test("deny wins over ask", () => {
    const rules: Ruleset = [allowAll, askSsh, denyEnv];
    const result = evaluateMostRestrictive(
      "path",
      ["/home/user/.ssh/id_rsa", ".env"],
      rules,
      posixPathFlavor,
    );
    expect(result).not.toBeNull();
    expect(result!.rule.action).toBe("deny");
    expect(result!.value).toBe(".env");
  });
});

// Shared Rule fixtures for the composition-stage overlay block
// (floorAllowsToAsk).
const overlayAskBash: Rule = {
  surface: "bash",
  pattern: "*",
  action: "ask",
  origin: { layer: "config", scope: "global", file: "/global.json" },
};
const overlayDenyEnv: Rule = {
  surface: "path",
  pattern: ".env",
  action: "deny",
  origin: { layer: "config", scope: "project", file: "/project.json" },
};
const overlayAllowRead: Rule = {
  surface: "read",
  pattern: "*",
  action: "allow",
  origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
};
const overlayAskDefault: Rule = {
  surface: "*",
  pattern: "*",
  action: "ask",
  origin: { layer: "default" },
};

describe("floorAllowsToAsk", () => {
  test("floors an allow rule to ask, marked fail-closed, keeping its origin", () => {
    const result = floorAllowsToAsk([overlayAllowRead]);
    expect(result).toEqual([
      {
        surface: "read",
        pattern: "*",
        action: "ask",
        origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
        floor: "fail-closed",
      },
    ]);
  });

  test("passes deny rules through untouched (preserves hard denies)", () => {
    const result = floorAllowsToAsk([overlayDenyEnv]);
    expect(result).toEqual([overlayDenyEnv]);
  });

  test("passes ask rules through untouched", () => {
    const result = floorAllowsToAsk([overlayAskBash]);
    expect(result).toEqual([overlayAskBash]);
  });

  test("floors only allow rules in a mixed ruleset, preserving order", () => {
    const ruleset: Ruleset = [
      overlayAskDefault,
      overlayAllowRead,
      overlayAskBash,
      overlayDenyEnv,
    ];
    const result = floorAllowsToAsk(ruleset);
    expect(result.map((r) => [r.action, r.floor])).toEqual([
      ["ask", undefined],
      ["ask", "fail-closed"],
      ["ask", undefined],
      ["deny", undefined],
    ]);
  });

  test("does not mutate the input ruleset", () => {
    const ruleset: Ruleset = [overlayAllowRead];
    floorAllowsToAsk(ruleset);
    expect(ruleset[0]).toEqual({
      surface: "read",
      pattern: "*",
      action: "allow",
      origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
    });
  });
});

describe("isSurfaceFullyDenied", () => {
  const denyBashAll = rule("bash", "*", "deny");
  const askBashGit = rule("bash", "git *", "ask");
  const universalDeny = rule("*", "*", "deny");

  describe("surfaces with no reachable exception", () => {
    test("a bare deny catch-all denies the whole surface", () => {
      expect(isSurfaceFullyDenied("bash", [denyBashAll], posixPathFlavor)).toBe(
        true,
      );
    });

    test("an exception written before the deny catch-all is shadowed", () => {
      expect(
        isSurfaceFullyDenied(
          "bash",
          [askBashGit, denyBashAll],
          posixPathFlavor,
        ),
      ).toBe(true);
    });

    test("a universal deny rule denies every surface", () => {
      expect(
        isSurfaceFullyDenied("bash", [universalDeny], posixPathFlavor),
      ).toBe(true);
      expect(
        isSurfaceFullyDenied("read", [universalDeny], posixPathFlavor),
      ).toBe(true);
    });

    test("a permissive rule on another surface does not reach this one", () => {
      expect(
        isSurfaceFullyDenied(
          "bash",
          [denyBashAll, rule("read", "*.md", "allow")],
          posixPathFlavor,
        ),
      ).toBe(true);
    });
  });

  describe("surfaces with a reachable exception", () => {
    test("an exception written after the deny catch-all keeps the surface reachable", () => {
      expect(
        isSurfaceFullyDenied(
          "bash",
          [denyBashAll, askBashGit],
          posixPathFlavor,
        ),
      ).toBe(false);
    });

    test("a surface with no rules at all falls to the synthesized ask", () => {
      expect(isSurfaceFullyDenied("bash", [], posixPathFlavor)).toBe(false);
    });

    test("a surface exception escapes a universal deny", () => {
      expect(
        isSurfaceFullyDenied(
          "bash",
          [universalDeny, askBashGit],
          posixPathFlavor,
        ),
      ).toBe(false);
    });

    test("a narrower deny below the exception does not re-deny the whole surface", () => {
      expect(
        isSurfaceFullyDenied(
          "bash",
          [denyBashAll, askBashGit, rule("bash", "git push *", "deny")],
          posixPathFlavor,
        ),
      ).toBe(false);
    });

    test("a per-tool path map with a permissive pattern keeps the tool reachable", () => {
      expect(
        isSurfaceFullyDenied(
          "read",
          [rule("read", "*", "deny"), rule("read", "*.md", "allow")],
          posixPathFlavor,
        ),
      ).toBe(false);
    });
  });

  describe("home-directory patterns", () => {
    // compileWildcardPattern home-expands the pattern side only, so a probe
    // value must be expanded the same way or the pattern cannot match itself.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional literal — a braced shell expansion, not a template string
    test.each(["~/notes/*", "$HOME/notes/*", "${HOME}/notes/*", "~", "$HOME"])(
      "%s reaches through a deny catch-all",
      (pattern) => {
        expect(
          isSurfaceFullyDenied(
            "read",
            [rule("read", "*", "deny"), rule("read", pattern, "allow")],
            posixPathFlavor,
          ),
        ).toBe(false);
      },
    );
  });

  describe("pattern shapes", () => {
    test.each([
      "*",
      "**",
      "git *",
      "git",
      "npm i*",
      "a?c",
      "*.env",
      "exa:*",
      "cargo build --release",
    ])("%s reaches through a deny catch-all", (pattern) => {
      expect(
        isSurfaceFullyDenied(
          "bash",
          [denyBashAll, rule("bash", pattern, "ask")],
          posixPathFlavor,
        ),
      ).toBe(false);
    });
  });

  test("a win32 path surface folds separators and case when probing", () => {
    expect(
      isSurfaceFullyDenied(
        "read",
        [rule("read", "*", "deny"), rule("read", "C:/Notes/*", "allow")],
        win32PathFlavor,
      ),
    ).toBe(false);
  });
});
