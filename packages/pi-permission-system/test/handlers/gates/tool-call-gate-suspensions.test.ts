/**
 * What the gate pipeline records about suspended rules, through the real parse,
 * policy, and gate producers.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { warmBashParser } from "#src/access-intent/bash/parser";
import { ToolCallGatePipeline } from "#src/handlers/gates/tool-call-gate-pipeline";
import type { ToolCallContext } from "#src/handlers/gates/types";
import { PermissionManager } from "#src/policy/permission-manager";
import { PermissionResolver } from "#src/policy/permission-resolver";
import type { ConfigRule } from "#src/policy/rule-suspension";
import { SuspensionAudit } from "#src/policy/suspension-audit";
import { SessionRules } from "#src/session/session-rules";
import { SuspendedRules } from "#src/session/suspended-rules";
import type { FlatPermissionConfig } from "#src/types";
import {
  makeGateInputs,
  makeGateRunner,
  makeTcc,
} from "#test/helpers/gate-fixtures";
import {
  createInMemoryPolicyLoader,
  sessionRule,
} from "#test/helpers/manager-harness";

const GLOBAL = {
  layer: "config",
  scope: "global",
  file: "/in-memory/global.json",
} as const;

beforeAll(async () => {
  await warmBashParser();
});

/**
 * Run one tool call under a global policy with `suspended` suspended; returns
 * its outcome and what was written to the review log.
 */
async function runCall(
  permission: FlatPermissionConfig,
  suspended: readonly ConfigRule[],
  call: Pick<ToolCallContext, "toolName" | "input">,
  sessionRules: Pick<SessionRules, "getRuleset"> = new SessionRules(),
) {
  const suspension = new SuspendedRules();
  for (const rule of suspended) suspension.suspend(rule);
  const resolver = new PermissionResolver(
    new PermissionManager({
      policyLoader: createInMemoryPolicyLoader([
        { name: "global", config: { permission }, floorsWhenInvalid: false },
      ]),
      suspension,
    }),
    sessionRules,
  );
  const review =
    vi.fn<(event: string, details: Record<string, unknown>) => void>();
  const { runner } = makeGateRunner({
    reporter: { writeReviewLog: (event) => review(event, {}) },
  });
  const pipeline = new ToolCallGatePipeline(resolver, makeGateInputs(), {
    suspensions: new SuspensionAudit(suspension, resolver, { review }),
  });
  const outcome = await pipeline.evaluate(
    makeTcc({ ...call, toolCallId: "call-9", agentName: "coder" }),
    runner,
  );
  return { outcome, entries: review.mock.calls };
}

/** The suspended rules the call's one entry lists. */
function listedRules(
  entries: Awaited<ReturnType<typeof runCall>>["entries"],
): unknown {
  const checked = entries.filter(
    ([event]) => event === "config_rule.suspensions_checked",
  );
  expect(checked).toHaveLength(1);
  return checked[0][1].suspendedRules;
}

describe("ToolCallGatePipeline under a suspension", () => {
  const rmDeny: ConfigRule = {
    surface: "bash",
    pattern: "rm *",
    action: "deny",
    origin: GLOBAL,
  };
  const pushAsk: ConfigRule = {
    surface: "bash",
    pattern: "git push *",
    action: "ask",
    origin: GLOBAL,
  };

  it("records the call and the deny a broad allow then answers instead of", async () => {
    const { outcome, entries } = await runCall(
      { "*": "allow", bash: { "*": "allow", "rm *": "deny" } },
      [rmDeny],
      { toolName: "bash", input: { command: "rm x" } },
    );

    expect(outcome).toEqual({ action: "allow" });
    expect(
      entries.filter(([event]) => event.startsWith("config_rule.")),
    ).toEqual([
      [
        "config_rule.suspensions_checked",
        {
          source: "tool_call",
          toolCallId: "call-9",
          toolName: "bash",
          agentName: "coder",
          suspendedRules: [rmDeny],
        },
      ],
    ]);
  });

  it("lists each unit's rule of a bash chain once", async () => {
    const { entries } = await runCall(
      {
        "*": "allow",
        bash: { "*": "allow", "rm *": "deny", "git push *": "ask" },
      },
      [rmDeny, pushAsk],
      {
        toolName: "bash",
        input: { command: "rm a && git push origin && rm b" },
      },
    );

    expect(listedRules(entries)).toEqual([rmDeny, pushAsk]);
  });

  it("lists a path deny whose gate raises nothing once it is suspended", async () => {
    const secretsDeny: ConfigRule = {
      surface: "path_read",
      pattern: "/test/cwd/secrets/*",
      action: "deny",
      origin: GLOBAL,
    };

    const { outcome, entries } = await runCall(
      { "*": "allow", path_read: { "/test/cwd/secrets/*": "deny" } },
      [secretsDeny],
      { toolName: "read", input: { path: "secrets/key" } },
    );

    expect(outcome).toEqual({ action: "allow" });
    expect(listedRules(entries)).toEqual([secretsDeny]);
  });

  it("lists a bash command's path deny once it is suspended", async () => {
    const secretsDeny: ConfigRule = {
      surface: "path_read",
      pattern: "/test/cwd/secrets/*",
      action: "deny",
      origin: GLOBAL,
    };

    const { entries } = await runCall(
      { "*": "allow", path_read: { "/test/cwd/secrets/*": "deny" } },
      [secretsDeny],
      { toolName: "bash", input: { command: "cat secrets/key" } },
    );

    expect(listedRules(entries)).toEqual([secretsDeny]);
  });

  it("does not list a suspended allow that a session rule decides ahead of", async () => {
    const gitAllow: ConfigRule = {
      surface: "bash",
      pattern: "git *",
      action: "allow",
      origin: GLOBAL,
    };

    const { entries } = await runCall(
      { "*": "ask", bash: { "git *": "allow" } },
      [gitAllow],
      { toolName: "bash", input: { command: "git status" } },
      { getRuleset: () => [sessionRule("bash", "git status")] },
    );

    expect(listedRules(entries)).toEqual([]);
  });

  it("records the call before the gate that blocks it", async () => {
    const { outcome, entries } = await runCall(
      { "*": "allow", bash: { "*": "allow", "rm *": "deny" }, demo: "deny" },
      [rmDeny],
      { toolName: "demo", input: {} },
    );

    expect(outcome.action).toBe("block");
    expect(entries[0]).toEqual([
      "config_rule.suspensions_checked",
      {
        source: "tool_call",
        toolCallId: "call-9",
        toolName: "demo",
        agentName: "coder",
        suspendedRules: [],
      },
    ]);
    expect(entries.length).toBeGreaterThan(1);
  });

  it("records nothing while no rule is suspended", async () => {
    const { entries } = await runCall(
      { "*": "allow", bash: { "rm *": "deny" } },
      [],
      { toolName: "bash", input: { command: "rm x" } },
    );

    expect(
      entries.filter(([event]) => event.startsWith("config_rule.")),
    ).toEqual([]);
  });
});
