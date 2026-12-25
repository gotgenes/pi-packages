import { describe, expect, it, vi } from "vitest";
import type { AccessIntent } from "#src/access-intent/access-intent";
import type { ConfigRule } from "#src/policy/rule-suspension";
import {
  NO_SUSPENSION_AUDIT,
  SuspensionAudit,
} from "#src/policy/suspension-audit";
import { SuspendedRules } from "#src/session/suspended-rules";
import { makeResolver } from "#test/helpers/gate-fixtures";
import { makeCheckResult } from "#test/helpers/handler-fixtures";

const GLOBAL = { layer: "config", scope: "global", file: "/g.json" } as const;
const RM_DENY: ConfigRule = {
  surface: "bash",
  pattern: "rm *",
  action: "deny",
  reason: "Use trash",
  origin: GLOBAL,
};
const ETC_DENY: ConfigRule = {
  surface: "path_write",
  pattern: "/etc/*",
  action: "deny",
  origin: GLOBAL,
};

const bashIntent = (command: string): AccessIntent => ({
  kind: "bash-command",
  surface: "bash",
  command,
  spellings: [],
});

/** An audit over a real store, whose policy answers each check from `deciding`. */
function makeAudit(deciding: (ConfigRule | null)[] = []) {
  const suspension = new SuspendedRules();
  const suspendedRuleDeciding = vi.fn(
    (): ConfigRule | null => deciding.shift() ?? null,
  );
  const review =
    vi.fn<(event: string, details: Record<string, unknown>) => void>();
  const audit = new SuspensionAudit(
    suspension,
    { suspendedRuleDeciding },
    { review },
  );
  return { audit, suspension, suspendedRuleDeciding, review };
}

describe("SuspensionAudit", () => {
  it("answers each check as the resolver it wraps does", () => {
    const { audit, suspension } = makeAudit();
    suspension.suspend(RM_DENY);
    const answer = makeCheckResult({ state: "ask" });
    const resolver = makeResolver(answer);
    const intent = bashIntent("rm x");

    expect(audit.witness(resolver).resolve(intent)).toBe(answer);
    expect(resolver.resolve).toHaveBeenCalledExactlyOnceWith(intent);
  });

  it("reports each suspended rule once, in the order the checks met them", () => {
    const { audit, suspension, review } = makeAudit([
      RM_DENY,
      null,
      ETC_DENY,
      { ...RM_DENY },
    ]);
    suspension.suspend(RM_DENY);
    const witness = audit.witness(makeResolver(makeCheckResult()));
    for (const command of ["rm a", "ls", "tee /etc/x", "rm b"]) {
      witness.resolve(bashIntent(command));
    }

    witness.report({ source: "tool_call", toolCallId: "call-1" });

    expect(review.mock.calls).toEqual([
      [
        "config_rule.suspensions_checked",
        {
          source: "tool_call",
          toolCallId: "call-1",
          suspendedRules: [
            {
              surface: "bash",
              pattern: "rm *",
              action: "deny",
              origin: GLOBAL,
            },
            {
              surface: "path_write",
              pattern: "/etc/*",
              action: "deny",
              origin: GLOBAL,
            },
          ],
        },
      ],
    ]);
  });

  it("reports an empty list when no suspended rule would have decided a check", () => {
    const { audit, suspension, review } = makeAudit();
    suspension.suspend(RM_DENY);
    const witness = audit.witness(makeResolver(makeCheckResult()));
    witness.resolve(bashIntent("ls"));

    witness.report({ source: "tool_call" });

    expect(review.mock.calls).toEqual([
      [
        "config_rule.suspensions_checked",
        { source: "tool_call", suspendedRules: [] },
      ],
    ]);
  });

  it("evaluates nothing twice and reports nothing while no rule is suspended", () => {
    const { audit, suspendedRuleDeciding, review } = makeAudit([RM_DENY]);
    const witness = audit.witness(makeResolver(makeCheckResult()));
    witness.resolve(bashIntent("rm x"));

    witness.report({ source: "tool_call" });

    expect(suspendedRuleDeciding).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  });

  it("reports a check made under a suspension that was lifted before the report", () => {
    const { audit, suspension, review } = makeAudit([RM_DENY]);
    suspension.suspend(RM_DENY);
    const witness = audit.witness(makeResolver(makeCheckResult()));
    witness.resolve(bashIntent("rm x"));
    suspension.clear();

    witness.report({ source: "tool_call" });

    expect(review).toHaveBeenCalledOnce();
  });

  it("keeps each request's rules to itself", () => {
    const { audit, suspension, review } = makeAudit([RM_DENY, null]);
    suspension.suspend(RM_DENY);
    audit.witness(makeResolver(makeCheckResult())).resolve(bashIntent("rm x"));
    const second = audit.witness(makeResolver(makeCheckResult()));
    second.resolve(bashIntent("ls"));

    second.report({ source: "tool_call" });

    expect(review).toHaveBeenCalledExactlyOnceWith(
      "config_rule.suspensions_checked",
      { source: "tool_call", suspendedRules: [] },
    );
  });
});

describe("NO_SUSPENSION_AUDIT", () => {
  it("passes each check through", () => {
    const answer = makeCheckResult({ state: "deny" });

    expect(
      NO_SUSPENSION_AUDIT.witness(makeResolver(answer)).resolve(
        bashIntent("rm x"),
      ),
    ).toBe(answer);
  });
});
