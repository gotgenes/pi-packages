import { describe, expect, it, vi } from "vitest";

import type { PermissionPromptDecision } from "#src/authority/permission-dialog";
import type { UnrestrictedGrant } from "#src/authority/unrestricted-mode";
import type { GateBypass } from "#src/handlers/gates/descriptor";
import { EXTENSION_TAG } from "#src/presentation/agent-renderer";
import type { PermissionDecisionEvent } from "#src/service/permission-events";
import { SessionApproval } from "#src/session/session-approval";
import type { PermissionCheckResult } from "#src/types";
import {
  DECIDED_BY_ABSENT_AUTHORITY,
  DECIDED_BY_AUTHORIZER,
  DECIDED_BY_HUMAN,
} from "#test/helpers/decision-fixtures";
import { makeDescriptor, makeGateRunner } from "#test/helpers/gate-fixtures";
import { makeCheckResult } from "#test/helpers/handler-fixtures";
import { makePromptPayload } from "#test/helpers/prompt-details-fixtures";

// ── GateRunner — descriptor path ───────────────────────────────────────────

describe("GateRunner — descriptor path", () => {
  it("returns allow and emits policy_allow when policy is allow", async () => {
    const { runner, deps } = makeGateRunner();
    const result = await runner.run(makeDescriptor(), null);
    expect(result).toEqual({ action: "allow" });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        surface: "read",
        value: "read",
        result: "allow",
        resolution: "policy_allow",
      }),
    );
  });

  it("returns block and emits policy_deny when policy is deny", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "deny", matchedPattern: "*" }),
    });
    const result = await runner.run(makeDescriptor(), null);
    expect(result).toMatchObject({ action: "block" });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        result: "deny",
        resolution: "policy_deny",
      }),
    );
    expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith(
      "permission_request.blocked",
      expect.objectContaining({
        resolution: "policy_denied",
        decidedBy: {
          kind: "rule",
          surface: "read",
          pattern: "*",
          origin: { layer: "default" },
        },
      }),
    );
  });

  it("records which rule denied a blocked request", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "deny", matchedPattern: "rm *" }),
    });

    await runner.run(
      makeDescriptor({
        surface: "bash",
        payload: makePromptPayload({
          kind: "bash",
          request: {
            ...makePromptPayload().request,
            surface: "bash",
            toolName: "bash",
            value: "rm -rf build",
            matchedPattern: "rm *",
          },
        }),
      }),
      null,
    );

    expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith(
      "permission_request.blocked",
      expect.objectContaining({ surface: "bash", matchedPattern: "rm *" }),
    );
  });

  it.each([
    [
      "permission_request.blocked",
      makeCheckResult({ state: "deny", matchedPattern: "*" }),
    ],
    [
      "permission_request.session_approved",
      makeCheckResult({ source: "session", matchedPattern: "/outside/*" }),
    ],
  ])(
    "records the deciding path's provenance from the payload on %s",
    async (event, resolveResult) => {
      const { runner, deps } = makeGateRunner({ resolveResult });

      await runner.run(
        makeDescriptor({
          surface: "external_directory_write",
          // The gate no longer stamps the blame on its log context.
          logContext: { command: "cat a > /outside/b" },
          payload: makePromptPayload({
            kind: "bash_external_directory",
            request: {
              ...makePromptPayload().request,
              surface: "external_directory_write",
              toolName: "bash",
              value: "cat a > /outside/b",
              matchedPattern: "*",
              decidingPath: {
                path: "/outside/b",
                effect: "write",
                effectSource: "syntax",
              },
            },
          }),
        }),
        null,
      );

      expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith(
        event,
        expect.objectContaining({
          decidingPath: "/outside/b",
          effect: "write",
          effectSource: "syntax",
        }),
      );
    },
  );

  describe("the review log names the asking rule's origin", () => {
    function bashDescriptor() {
      return makeDescriptor({
        surface: "bash",
        input: { command: "git push" },
        decision: { surface: "bash", value: "git push" },
      });
    }

    it("on a request a rule blocked", async () => {
      const { runner, deps } = makeGateRunner({
        resolveResult: makeCheckResult({
          state: "deny",
          source: "bash",
          origin: { layer: "config", scope: "project", file: "/project.json" },
          matchedPattern: "git push",
        }),
      });
      await runner.run(bashDescriptor(), null);
      expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith(
        "permission_request.blocked",
        expect.objectContaining({
          origin: { layer: "config", scope: "project", file: "/project.json" },
        }),
      );
    });

    it("on a request a session rule approved", async () => {
      const { runner, deps } = makeGateRunner({
        resolveResult: makeCheckResult({
          source: "session",
          origin: { layer: "session", grantedBy: "prompt" },
          matchedPattern: "git *",
        }),
      });
      await runner.run(bashDescriptor(), null);
      expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith(
        "permission_request.session_approved",
        expect.objectContaining({
          origin: { layer: "session", grantedBy: "prompt" },
        }),
      );
    });

    it("on the escalation of an ask, for the prompter's entries", async () => {
      const escalate = vi.fn().mockResolvedValue({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      });
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({
          state: "ask",
          source: "bash",
          origin: {
            layer: "config",
            scope: "global-local",
            file: "/config.local.json",
          },
          matchedPattern: "*",
        }),
        escalate,
      });
      await runner.run(bashDescriptor(), null);
      expect(escalate).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: {
            layer: "config",
            scope: "global-local",
            file: "/config.local.json",
          },
        }),
      );
    });

    it("names the floor that rewrote the rule that asked, for the prompter's entries", async () => {
      const escalate = vi.fn().mockResolvedValue({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      });
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({
          state: "ask",
          source: "bash",
          matchedPattern: "git *",
          ruleFloor: "fail-closed",
        }),
        escalate,
      });
      await runner.run(bashDescriptor(), null);
      expect(escalate).toHaveBeenCalledWith(
        expect.objectContaining({ ruleFloor: "fail-closed" }),
      );
    });
  });

  it("returns allow and emits session_approved on session hit", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({
        source: "session",
        matchedPattern: "git *",
      }),
    });
    const result = await runner.run(
      makeDescriptor({
        surface: "bash",
        input: { command: "git status" },
        decision: { surface: "bash", value: "git status" },
      }),
      null,
    );
    expect(result).toEqual({ action: "allow" });
    expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith(
      "permission_request.session_approved",
      expect.objectContaining({
        resolution: "session_approved",
        sessionApprovalPattern: "git *",
        decidedBy: {
          kind: "session_approval",
          surface: "bash",
          pattern: "git *",
        },
      }),
    );
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        resolution: "session_approved",
        matchedPattern: "git *",
      }),
    );
  });

  it("escalates a session-sourced ask instead of approving it", async () => {
    // `SessionRules` records only allows, so a session-sourced ask means
    // something clamped a grant; approving it would let the grant speak for
    // a verdict it never gave.
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({
        state: "ask",
        source: "session",
        toolName: "bash",
        matchedPattern: "<unparsed-bash-subtree>",
      }),
    });

    await runner.run(makeDescriptor(), null);

    expect(deps.escalate).toHaveBeenCalledOnce();
    expect(deps.reporter.writeReviewLog).not.toHaveBeenCalledWith(
      "permission_request.session_approved",
      expect.anything(),
    );
  });

  it("returns allow and emits user_approved when ask + user approves", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });
    const result = await runner.run(makeDescriptor(), null);
    expect(result).toEqual({ action: "allow" });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        result: "allow",
        resolution: "user_approved",
      }),
    );
  });

  it("returns allow, emits user_approved_for_session, and records session rule on approved_for_session", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved_for_session",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });
    const descriptor = makeDescriptor({
      sessionApproval: SessionApproval.single("read", "*"),
    });
    const result = await runner.run(descriptor, null);
    expect(result).toEqual({ action: "allow" });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        resolution: "user_approved_for_session",
      }),
    );
    expect(deps.recordSessionApproval).toHaveBeenCalledWith(
      SessionApproval.single("read", "*"),
      "prompt",
    );
  });

  it("records a grant another session's human made for a forwarded ask as forwarded", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved_for_session",
        decidedBy: {
          kind: "forwarded",
          responderSessionId: "parent-1",
          decision: DECIDED_BY_HUMAN,
        },
      }),
    });
    await runner.run(
      makeDescriptor({ sessionApproval: SessionApproval.single("read", "*") }),
      null,
    );
    expect(deps.recordSessionApproval).toHaveBeenCalledWith(
      SessionApproval.single("read", "*"),
      "forwarded",
    );
  });

  it("records the grants folded to their families when the decision names the family width", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved_for_session",
        sessionGrantWidth: "family",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });
    const descriptor = makeDescriptor({
      sessionApproval: SessionApproval.single(
        "external_directory_write",
        "/outside/a/*",
      ),
    });
    await runner.run(descriptor, null);
    expect(deps.recordSessionApproval).toHaveBeenCalledWith(
      SessionApproval.single("external_directory", "/outside/a/*"),
      "prompt",
    );
  });

  it("records the grants on their proven surfaces when the decision names no width", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved_for_session",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });
    const descriptor = makeDescriptor({
      sessionApproval: SessionApproval.single(
        "external_directory_write",
        "/outside/a/*",
      ),
    });
    await runner.run(descriptor, null);
    expect(deps.recordSessionApproval).toHaveBeenCalledWith(
      SessionApproval.single("external_directory_write", "/outside/a/*"),
      "prompt",
    );
  });

  describe("an answer to an ask a link narrowed", () => {
    const gateApproval = SessionApproval.forPatterns("bash", [
      'F="a *',
      "git commit *",
    ]);

    function runnerAnswering(decision: Partial<PermissionPromptDecision>) {
      return makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: true,
          state: "approved_for_session",
          decidedBy: DECIDED_BY_HUMAN,
          ...decision,
        }),
      });
    }

    it("records only the grants the narrowed answer covers", async () => {
      const { runner, deps } = runnerAnswering({
        narrowedGrants: [{ surface: "bash", pattern: "git commit *" }],
      });
      await runner.run(makeDescriptor({ sessionApproval: gateApproval }), null);
      expect(deps.recordSessionApproval).toHaveBeenCalledExactlyOnceWith(
        SessionApproval.single("bash", "git commit *"),
        "prompt",
      );
    });

    it("records the narrowed grants at the width the answer names", async () => {
      const { runner, deps } = runnerAnswering({
        sessionGrantWidth: "family",
        narrowedGrants: [
          { surface: "external_directory_write", pattern: "/outside/a/*" },
        ],
      });
      await runner.run(makeDescriptor({ sessionApproval: gateApproval }), null);
      expect(deps.recordSessionApproval).toHaveBeenCalledExactlyOnceWith(
        SessionApproval.single("external_directory", "/outside/a/*"),
        "prompt",
      );
    });

    it("records nothing when the narrowed answer covers no grant", async () => {
      const { runner, deps } = runnerAnswering({ narrowedGrants: [] });
      await runner.run(makeDescriptor({ sessionApproval: gateApproval }), null);
      expect(deps.recordSessionApproval).not.toHaveBeenCalled();
    });
  });

  it("calls recordSessionApproval once with the full SessionApproval when sessionApproval has multiple patterns", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved_for_session",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });
    const approval = SessionApproval.forGrants([
      { surface: "external_directory", pattern: "/outside/a/*" },
      { surface: "external_directory", pattern: "/outside/b/*" },
    ]);
    const descriptor = makeDescriptor({ sessionApproval: approval });
    const result = await runner.run(descriptor, null);
    expect(result).toEqual({ action: "allow" });
    expect(deps.recordSessionApproval).toHaveBeenCalledTimes(1);
    expect(deps.recordSessionApproval).toHaveBeenCalledWith(approval, "prompt");
  });

  it("returns block and emits user_denied when ask + user denies", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: false,
        state: "denied",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });
    const result = await runner.run(makeDescriptor(), null);
    expect(result).toMatchObject({ action: "block" });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        result: "deny",
        resolution: "user_denied",
      }),
    );
  });

  it("returns block and emits confirmation_unavailable when ask + no UI", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: false,
        state: "denied",
        confirmationUnavailable: true,
        decidedBy: DECIDED_BY_ABSENT_AUTHORITY,
      }),
    });
    const result = await runner.run(makeDescriptor(), null);
    expect(result).toMatchObject({ action: "block" });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        result: "deny",
        resolution: "confirmation_unavailable",
      }),
    );
  });

  it("emits auto_approved resolution when auto-approve decided the escalated ask", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved",
        decidedBy: { kind: "auto_approve", setter: "flag", scope: "own" },
      }),
    });
    const result = await runner.run(makeDescriptor(), null);
    expect(result).toEqual({ action: "allow" });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        resolution: "auto_approved",
        setter: "flag",
      }),
    );
  });

  describe("attributes the ask to what decided it", () => {
    it("emits authorizer_denied when a chain link refused the ask", async () => {
      const { runner, deps } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: false,
          state: "denied_with_reason",
          denialReason: "reads outside the project",
          decidedBy: DECIDED_BY_AUTHORIZER,
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result).toMatchObject({ action: "block" });
      expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          result: "deny",
          resolution: "authorizer_denied",
        }),
      );
    });

    it("emits authorizer_allowed when a chain link granted the ask", async () => {
      const { runner, deps } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: true,
          state: "approved",
          decidedBy: {
            kind: "authorizer",
            name: "model-judge",
            verdict: "allow",
            reason: null,
          },
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result).toEqual({ action: "allow" });
      expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          result: "allow",
          resolution: "authorizer_allowed",
        }),
      );
    });

    it("emits policy_allow when a rule in the serving session answered the forwarded ask", async () => {
      const { runner, deps } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: true,
          state: "approved",
          decidedBy: {
            kind: "forwarded",
            responderSessionId: "parent-1",
            decision: {
              kind: "rule",
              surface: "external_directory",
              pattern: "/tmp/*",
              origin: {
                layer: "config",
                scope: "global",
                file: "/global.json",
              },
            },
          },
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result).toEqual({ action: "allow" });
      expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          result: "allow",
          resolution: "policy_allow",
        }),
      );
    });

    it("still emits user_approved when a human in the serving session answered", async () => {
      const { runner, deps } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: true,
          state: "approved",
          decidedBy: {
            kind: "forwarded",
            responderSessionId: "parent-1",
            decision: DECIDED_BY_HUMAN,
          },
        }),
      });
      await runner.run(makeDescriptor(), null);
      expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
        expect.objectContaining({ resolution: "user_approved" }),
      );
    });
  });

  it("uses preResolved.state instead of calling resolve", async () => {
    const { runner, deps } = makeGateRunner();
    const descriptor = makeDescriptor({
      preResolved: {
        state: "deny",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      },
    });
    const result = await runner.run(descriptor, null);
    expect(result).toMatchObject({ action: "block" });
    expect(deps.resolve).not.toHaveBeenCalled();
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        resolution: "policy_deny",
      }),
    );
  });

  it("uses preResolved.state allow without calling resolve", async () => {
    const { runner, deps } = makeGateRunner();
    const descriptor = makeDescriptor({
      preResolved: {
        state: "allow",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      },
    });
    const result = await runner.run(descriptor, null);
    expect(result).toEqual({ action: "allow" });
    expect(deps.resolve).not.toHaveBeenCalled();
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        resolution: "policy_allow",
      }),
    );
  });

  it("passes agentName to resolve and decision event", async () => {
    const { runner, deps } = makeGateRunner();
    const result = await runner.run(makeDescriptor(), "test-agent");
    expect(result).toEqual({ action: "allow" });
    expect(deps.resolve).toHaveBeenCalledWith({
      kind: "tool",
      surface: "read",
      input: {},
      agentName: "test-agent",
    });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        agentName: "test-agent",
      }),
    );
  });

  it("escalates a minted request id, not the tool call id", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
    });
    await runner.run(makeDescriptor(), null);
    expect(deps.escalate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: expect.stringMatching(/^perm-/),
        // The host's id keeps flowing as the join back to the Pi transcript.
        toolCallId: "tc-1",
      }),
    );
  });

  it("forwards the descriptor's sessionApproval suggestion on escalate", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
    });
    const approval = SessionApproval.single("bash", "git *");
    await runner.run(makeDescriptor({ sessionApproval: approval }), null);
    expect(deps.escalate).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionApproval: { grants: [{ surface: "bash", pattern: "git *" }] },
      }),
    );
  });

  it("omits sessionApproval from escalate details when the descriptor has none", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
    });
    await runner.run(makeDescriptor(), null);
    expect(deps.escalate).toHaveBeenCalledWith(
      expect.not.objectContaining({ sessionApproval: expect.anything() }),
    );
  });

  it("does not call recordSessionApproval when user approves once (no sessionApproval)", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });
    await runner.run(makeDescriptor(), null);
    expect(deps.recordSessionApproval).not.toHaveBeenCalled();
  });

  it("uses preCheck result directly instead of calling resolve", async () => {
    const { runner, deps } = makeGateRunner();
    const descriptor = makeDescriptor({
      preCheck: makeCheckResult({
        state: "deny",
        origin: { layer: "config", scope: "global", file: "/global.json" },
        matchedPattern: "rm *",
      }),
    });
    const result = await runner.run(descriptor, null);
    expect(result).toMatchObject({ action: "block" });
    expect(deps.resolve).not.toHaveBeenCalled();
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        resolution: "policy_deny",
        origin: { layer: "config", scope: "global", file: "/global.json" },
        matchedPattern: "rm *",
      }),
    );
  });

  it("does not call recordSessionApproval when user approves for session but no sessionApproval on descriptor", async () => {
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
      escalate: vi.fn().mockResolvedValue({
        approved: true,
        state: "approved_for_session",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });
    // No sessionApproval on descriptor
    await runner.run(makeDescriptor(), null);
    expect(deps.recordSessionApproval).not.toHaveBeenCalled();
  });

  describe("agent-facing denial rendering", () => {
    it("renders the deny reason from the descriptor's payload", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "deny", matchedPattern: "*" }),
      });
      const result = await runner.run(
        makeDescriptor({
          payload: makePromptPayload({
            request: {
              ...makePromptPayload().request,
              surface: "read",
              toolName: "read",
              value: "read",
              matchedPattern: "*",
            },
          }),
        }),
        "test-agent",
      );
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toBe(
          `${EXTENSION_TAG} Denied by policy: 'read' (rule '*').`,
        );
      }
    });

    it("carries an operator's deny-with-reason text on a non-tool surface", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({
          state: "deny",
          toolName: "path",
          matchedPattern: "/etc/*",
          reason: "system files are off limits",
        }),
      });
      const result = await runner.run(
        makeDescriptor({
          surface: "path",
          payload: makePromptPayload({
            kind: "path",
            request: {
              ...makePromptPayload().request,
              surface: "path",
              toolName: "read",
              value: "/etc/passwd",
              matchedPattern: "/etc/*",
            },
          }),
        }),
        null,
      );
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toBe(
          `${EXTENSION_TAG} Denied by policy: 'path' for tool 'read' for path '/etc/passwd' (rule '/etc/*'). Reason: system files are off limits.`,
        );
      }
    });

    it("renders the unavailable reason with the extension tag", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: false,
          state: "denied",
          confirmationUnavailable: true,
          decidedBy: DECIDED_BY_ABSENT_AUTHORITY,
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toContain(EXTENSION_TAG);
        expect(result.reason).toContain("no interactive UI");
      }
    });

    it("carries an unavailable decision's denial reason into the block message", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: false,
          state: "denied",
          confirmationUnavailable: true,
          denialReason: "Session 'parent-1' is not serving forwarded requests",
          decidedBy: {
            kind: "unavailable",
            reason: "Session 'parent-1' is not serving forwarded requests",
          },
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toContain(
          "Reason: Session 'parent-1' is not serving forwarded requests.",
        );
      }
    });

    it("names the authorizer link that refused, not the user", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: false,
          state: "denied_with_reason",
          denialReason: "reads outside the project",
          decidedBy: DECIDED_BY_AUTHORIZER,
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toContain("The 'model-judge' authorizer denied");
        expect(result.reason).not.toContain("The user denied");
        expect(result.reason).toContain("Reason: reads outside the project.");
      }
    });

    it("names the serving session's rule that refused, not the user", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: false,
          state: "denied_with_reason",
          denialReason: "force pushes are blocked",
          decidedBy: {
            kind: "forwarded",
            responderSessionId: "parent-1",
            decision: {
              kind: "rule",
              surface: "bash",
              pattern: "git push --force*",
              origin: {
                layer: "config",
                scope: "project",
                file: "/project.json",
              },
            },
          },
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toContain(
          "A policy rule in the session serving this request denied",
        );
        expect(result.reason).not.toContain("The user denied");
        // The deciding rule replaces the ask's own, so the child's pattern
        // must be absent — present-only would pass under both renders.
        expect(result.reason).toContain("rule 'git push --force*'");
        expect(result.reason).not.toContain("rule '*'");
        expect(result.reason).toContain("Reason: force pushes are blocked.");
      }
    });

    it("reports a serving session's failed escalation as an authority failure", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: false,
          state: "denied",
          decidedBy: {
            kind: "forwarded",
            responderSessionId: "parent-1",
            decision: { kind: "gate_error", reason: "boom" },
          },
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toContain(
          "The permission authority in the session serving this request failed to answer",
        );
        expect(result.reason).not.toContain("The user denied");
        // The detail rides `decidedBy.reason`; this decision carries no
        // `denialReason`, so a render reading that would drop it silently.
        expect(result.reason).toContain("Reason: boom.");
      }
    });

    it("renders the user's denial reason with the extension tag", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({ state: "ask", matchedPattern: "*" }),
        escalate: vi.fn().mockResolvedValue({
          approved: false,
          state: "denied",
          denialReason: "too risky",
          decidedBy: DECIDED_BY_HUMAN,
        }),
      });
      const result = await runner.run(makeDescriptor(), null);
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toContain(EXTENSION_TAG);
        expect(result.reason).toContain("too risky");
      }
    });

    it("never echoes the command into a bash denial", async () => {
      const { runner } = makeGateRunner({
        resolveResult: makeCheckResult({
          state: "deny",
          toolName: "bash",
          matchedPattern: "rm *",
        }),
      });
      const command = `cat <<'EOF'\n${"x".repeat(5000)}\nEOF`;
      const result = await runner.run(
        makeDescriptor({
          surface: "bash",
          payload: makePromptPayload({
            kind: "bash",
            request: {
              ...makePromptPayload().request,
              surface: "bash",
              toolName: "bash",
              value: command,
              matchedPattern: "rm *",
            },
          }),
        }),
        null,
      );
      expect(result.action).toBe("block");
      if (result.action === "block") {
        expect(result.reason).toBe(
          `${EXTENSION_TAG} Denied by policy: 'bash' (rule 'rm *').`,
        );
      }
    });
  });
});

// ── GateRunner.run — null and bypass dispatch ──────────────────────────────

describe("GateRunner.run — null and bypass dispatch", () => {
  it("returns allow for a null gate", async () => {
    const { runner, deps } = makeGateRunner();
    const result = await runner.run(null, null);
    expect(result).toEqual({ action: "allow" });
    expect(deps.reporter.writeReviewLog).not.toHaveBeenCalled();
    expect(deps.reporter.emitDecision).not.toHaveBeenCalled();
  });

  it("returns allow for a bypass with no log or decision", async () => {
    const { runner, deps } = makeGateRunner();
    const bypass: GateBypass = {
      action: "allow",
      decidedBy: { kind: "infrastructure_read" },
    };
    const result = await runner.run(bypass, null);
    expect(result).toEqual({ action: "allow" });
    expect(deps.reporter.writeReviewLog).not.toHaveBeenCalled();
    expect(deps.reporter.emitDecision).not.toHaveBeenCalled();
  });

  it("fires writeReviewLog for a bypass with a log entry", async () => {
    const { runner, deps } = makeGateRunner();
    const bypass: GateBypass = {
      action: "allow",
      decidedBy: { kind: "infrastructure_read" },
      log: { event: "infra.bypass", details: { path: "/x" } },
    };
    await runner.run(bypass, null);
    expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith("infra.bypass", {
      path: "/x",
      requestId: expect.stringMatching(/^perm-/),
      decidedBy: { kind: "infrastructure_read" },
    });
    expect(deps.reporter.emitDecision).not.toHaveBeenCalled();
  });

  it("fires emitDecision for a bypass with a decision", async () => {
    const { runner, deps } = makeGateRunner();
    const decision = {
      surface: "path",
      value: "/x",
      result: "allow" as const,
      resolution: "policy_allow" as const,
      origin: null,
      agentName: null,
      matchedPattern: null,
      setter: null,
      ruleFloor: null,
    };
    const bypass: GateBypass = {
      action: "allow",
      decidedBy: { kind: "infrastructure_read" },
      decision,
    };
    await runner.run(bypass, null);
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith({
      ...decision,
      requestId: expect.stringMatching(/^perm-/),
    });
    expect(deps.reporter.writeReviewLog).not.toHaveBeenCalled();
  });

  it("routes a descriptor to the gate check logic and returns allow", async () => {
    const { runner } = makeGateRunner();
    const result = await runner.run(makeDescriptor(), null);
    expect(result).toEqual({ action: "allow" });
  });

  it("routes a descriptor to the gate check logic and returns block", async () => {
    const { runner } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "deny", matchedPattern: "*" }),
    });
    const result = await runner.run(makeDescriptor(), null);
    expect(result).toMatchObject({ action: "block" });
  });
});

// ── GateRunner — request identity ────────────────────────────────────

/**
 * Runner over a reporter that records its review-log writes, so a test can
 * read back the id the runner minted rather than only matching a shape.
 */
function makeRecordingRunner(
  overrides: Parameters<typeof makeGateRunner>[0] = {},
) {
  const reviewWrites: Array<{
    event: string;
    details: Record<string, unknown>;
  }> = [];
  const decisions: PermissionDecisionEvent[] = [];
  const { runner, deps } = makeGateRunner({
    ...overrides,
    reporter: {
      writeReviewLog: (event, details) => {
        reviewWrites.push({ event, details });
      },
      emitDecision: (event) => {
        decisions.push(event);
      },
    },
  });
  return { runner, deps, reviewWrites, decisions };
}

describe("GateRunner — request identity", () => {
  it("carries the minted id on the session-approved review entry", async () => {
    const { runner, reviewWrites } = makeRecordingRunner({
      resolveResult: makeCheckResult({
        source: "session",
        matchedPattern: "git *",
      }),
    });
    await runner.run(makeDescriptor(), null);
    expect(reviewWrites).toHaveLength(1);
    expect(reviewWrites[0].event).toBe("permission_request.session_approved");
    expect(reviewWrites[0].details.requestId).toMatch(/^perm-/);
  });

  it("carries the minted id on the policy-denied review entry", async () => {
    const { runner, reviewWrites } = makeRecordingRunner({
      resolveResult: makeCheckResult({ state: "deny", matchedPattern: "*" }),
    });
    await runner.run(makeDescriptor(), null);
    expect(reviewWrites).toHaveLength(1);
    expect(reviewWrites[0].event).toBe("permission_request.blocked");
    expect(reviewWrites[0].details.requestId).toMatch(/^perm-/);
  });

  it("carries the minted id on a bypass review entry", async () => {
    const { runner, reviewWrites } = makeRecordingRunner();
    const bypass: GateBypass = {
      action: "allow",
      decidedBy: { kind: "infrastructure_read" },
      log: {
        event: "permission_request.infrastructure_auto_allowed",
        details: { path: "/x" },
      },
    };
    await runner.run(bypass, null);
    expect(reviewWrites).toHaveLength(1);
    expect(reviewWrites[0].details.requestId).toMatch(/^perm-/);
  });

  it("stamps the bypass's own decider onto its review entry", async () => {
    const { runner, reviewWrites } = makeRecordingRunner();
    const bypass: GateBypass = {
      action: "allow",
      decidedBy: { kind: "infrastructure_read" },
      log: {
        event: "permission_request.infrastructure_auto_allowed",
        details: { path: "/x" },
      },
    };

    await runner.run(bypass, null);

    // The gate that short-circuits is the decider; the runner relays what it
    // states rather than inferring one from the event name.
    expect(reviewWrites[0].details.decidedBy).toEqual({
      kind: "infrastructure_read",
    });
  });

  it("keeps the tool call id alongside the minted id on the review entry", async () => {
    const { runner, reviewWrites } = makeRecordingRunner({
      resolveResult: makeCheckResult({ state: "deny", matchedPattern: "*" }),
    });
    await runner.run(makeDescriptor(), null);
    expect(reviewWrites[0].details.toolCallId).toBe("tc-1");
    expect(reviewWrites[0].details.requestId).not.toBe("tc-1");
  });

  it("mints a distinct id for each run, so one tool call's gates stay separable", async () => {
    const { runner, reviewWrites } = makeRecordingRunner({
      resolveResult: makeCheckResult({ state: "deny", matchedPattern: "*" }),
    });
    await runner.run(makeDescriptor(), null);
    await runner.run(makeDescriptor(), null);
    expect(reviewWrites[0].details.requestId).not.toBe(
      reviewWrites[1].details.requestId,
    );
  });

  it("stamps the session-approved entry and its decision event with one id", async () => {
    const { runner, reviewWrites, decisions } = makeRecordingRunner({
      resolveResult: makeCheckResult({
        source: "session",
        matchedPattern: "git *",
      }),
    });
    await runner.run(makeDescriptor(), null);
    expect(decisions[0].requestId).toBe(reviewWrites[0].details.requestId);
  });

  it("stamps the policy-denied entry and its decision event with one id", async () => {
    const { runner, reviewWrites, decisions } = makeRecordingRunner({
      resolveResult: makeCheckResult({ state: "deny", matchedPattern: "*" }),
    });
    await runner.run(makeDescriptor(), null);
    expect(decisions[0].requestId).toBe(reviewWrites[0].details.requestId);
  });

  it("stamps a bypass's log entry and decision event with one id", async () => {
    const { runner, reviewWrites, decisions } = makeRecordingRunner();
    const bypass: GateBypass = {
      action: "allow",
      decidedBy: { kind: "infrastructure_read" },
      log: {
        event: "permission_request.infrastructure_auto_allowed",
        details: { path: "/x" },
      },
      decision: {
        surface: "read",
        value: "/x",
        result: "allow",
        resolution: "infrastructure_auto_allowed",
        origin: null,
        agentName: null,
        matchedPattern: null,
        setter: null,
        ruleFloor: null,
      },
    };
    await runner.run(bypass, null);
    expect(decisions[0].requestId).toMatch(/^perm-/);
    expect(decisions[0].requestId).toBe(reviewWrites[0].details.requestId);
  });

  it("stamps an allow decision event even when nothing is written to the log", async () => {
    const { runner, decisions } = makeRecordingRunner();
    await runner.run(makeDescriptor(), null);
    expect(decisions[0].requestId).toMatch(/^perm-/);
  });
});

describe("GateRunner — unrestricted", () => {
  const GRANT = {
    kind: "unrestricted",
    setter: "command",
    scope: "own",
  } as const;

  function grantingRunner(
    resolveResult: PermissionCheckResult,
    overrides: Parameters<typeof makeGateRunner>[0] = {},
  ) {
    const grantFor = vi.fn((): UnrestrictedGrant | null => GRANT);
    const built = makeGateRunner({
      resolveResult,
      unrestricted: { grantFor },
      ...overrides,
    });
    return { ...built, grantFor };
  }

  describe("a check that resolved deny or ask", () => {
    it("allows a rule deny, recording the deny it overrode and who decided", async () => {
      const { runner, deps } = grantingRunner(
        makeCheckResult({ state: "deny", matchedPattern: "*" }),
      );

      const result = await runner.run(makeDescriptor(), null);

      expect(result).toEqual({ action: "allow" });
      expect(deps.reporter.writeReviewLog).toHaveBeenCalledOnce();
      expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith(
        "permission_request.unrestricted",
        {
          source: "tool_call",
          toolCallId: "tc-1",
          toolName: "read",
          surface: "read",
          matchedPattern: "*",
          agentName: null,
          requestId: expect.stringMatching(/^perm-/),
          origin: { layer: "default" },
          resolution: "unrestricted",
          resolvedAction: "deny",
          decidedBy: GRANT,
        },
      );
      expect(deps.reporter.emitDecision).toHaveBeenCalledWith({
        requestId: expect.stringMatching(/^perm-/),
        surface: "read",
        value: "read",
        result: "allow",
        resolution: "unrestricted",
        origin: { layer: "default" },
        agentName: null,
        matchedPattern: "*",
        setter: "command",
        ruleFloor: null,
      });
      expect(deps.escalate).not.toHaveBeenCalled();
    });

    it("allows a rule ask without escalating it", async () => {
      const { runner, deps } = grantingRunner(
        makeCheckResult({ state: "ask", matchedPattern: "*" }),
      );

      const result = await runner.run(makeDescriptor(), null);

      expect(result).toEqual({ action: "allow" });
      expect(deps.reporter.writeReviewLog).toHaveBeenCalledWith(
        "permission_request.unrestricted",
        expect.objectContaining({ resolvedAction: "ask", decidedBy: GRANT }),
      );
      expect(deps.escalate).not.toHaveBeenCalled();
    });

    it("records no session grant, so turning the mode off asks again", async () => {
      const { runner, deps } = grantingRunner(
        makeCheckResult({ state: "ask", matchedPattern: "*" }),
        {
          escalate: vi.fn().mockResolvedValue({
            approved: true,
            state: "approved_for_session",
            decidedBy: DECIDED_BY_HUMAN,
          }),
        },
      );

      await runner.run(
        makeDescriptor({
          sessionApproval: SessionApproval.single("read", "*"),
        }),
        null,
      );

      expect(deps.recordSessionApproval).not.toHaveBeenCalled();
    });
  });

  describe("a check that already allows keeps its own decider", () => {
    it("a rule allow is decided by the rule, and the mode is not consulted", async () => {
      const { runner, deps, grantFor } = grantingRunner(
        makeCheckResult({ state: "allow", matchedPattern: "*" }),
      );

      await runner.run(makeDescriptor(), null);

      expect(grantFor).not.toHaveBeenCalled();
      expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
        expect.objectContaining({ resolution: "policy_allow", setter: null }),
      );
    });

    it("a session grant is decided by the grant, and the mode is not consulted", async () => {
      const { runner, deps, grantFor } = grantingRunner(
        makeCheckResult({ source: "session", matchedPattern: "*" }),
      );

      await runner.run(makeDescriptor(), null);

      expect(grantFor).not.toHaveBeenCalled();
      expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
        expect.objectContaining({ resolution: "session_approved" }),
      );
    });
  });

  it("still blocks a deny when the mode does not cover this node", async () => {
    const grantFor = vi.fn((): UnrestrictedGrant | null => null);
    const { runner, deps } = makeGateRunner({
      resolveResult: makeCheckResult({ state: "deny", matchedPattern: "*" }),
      unrestricted: { grantFor },
    });

    const result = await runner.run(makeDescriptor(), null);

    expect(grantFor).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ action: "block" });
    expect(deps.reporter.emitDecision).toHaveBeenCalledWith(
      expect.objectContaining({ result: "deny", resolution: "policy_deny" }),
    );
  });
});
