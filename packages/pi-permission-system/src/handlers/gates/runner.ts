import type { AskEscalator } from "#src/authority/authorizer-selection";
import type { Decider } from "#src/authority/decider";
import type { PermissionPromptDecision } from "#src/authority/permission-dialog";
import type {
  UnrestrictedGrant,
  UnrestrictedGrants,
} from "#src/authority/unrestricted-mode";
import type { DecisionReporter } from "#src/logging/decision-reporter";
import { createPermissionRequestId } from "#src/permission-request-id";
import {
  applyPermissionGate,
  type PermissionGateResult,
} from "#src/policy/permission-gate";
import type { ScopedPermissionResolver } from "#src/policy/permission-resolver";
import {
  renderPolicyDenial,
  renderRefusal,
} from "#src/presentation/agent-renderer";
import { renderReviewLogFacts } from "#src/presentation/review-log-renderer";
import { SessionApproval } from "#src/session/session-approval";
import type { SessionApprovalRecorder } from "#src/session/session-approval-recorder";
import { isSessionGrant, type PermissionCheckResult } from "#src/types";
import type {
  DecisionEventFacts,
  GateDescriptor,
  GateResult,
} from "./descriptor";
import { isGateBypass, preResolvedCheckOf } from "./descriptor";
import { buildDecisionEvent } from "./helpers";
import type { GateOutcome } from "./types";

/**
 * A descriptor with its check resolved: what every resolution of one gate
 * reads, built once per gate so the paths below share one value rather than
 * five parameters.
 */
interface ResolvedGate {
  readonly descriptor: GateDescriptor;
  readonly check: PermissionCheckResult;
  readonly agentName: string | null;
  readonly requestId: string;
  /**
   * The fields every review-log write for this gate shares, whatever the
   * resolution.
   */
  readonly logContext: Record<string, unknown>;
}

// ── GateRunner class ───────────────────────────────────────────────────────

/**
 * Executes permission gate checks for a single gate result (null, bypass, or
 * descriptor).
 *
 * Constructed once per handler with its five role collaborators and reused
 * for every gate in a tool-call pipeline. The `run` method absorbs the null /
 * bypass / descriptor dispatch that previously lived as an anonymous closure
 * in `PermissionGateHandler.handleToolCall`.
 */
export class GateRunner {
  constructor(
    private readonly resolver: ScopedPermissionResolver,
    private readonly recorder: SessionApprovalRecorder,
    private readonly prompter: AskEscalator,
    private readonly reporter: DecisionReporter,
    private readonly unrestricted: UnrestrictedGrants,
  ) {}

  /**
   * Execute a gate: null → allow; bypass → log/emit side effects then allow;
   * descriptor → full check→log→emit→approve cycle.
   *
   * Constraint: the request id is minted here, before the branch, so a request
   * that never prompts is identified exactly as one that does.
   */
  async run(gate: GateResult, agentName: string | null): Promise<GateOutcome> {
    if (!gate) {
      return { action: "allow" };
    }
    const requestId = createPermissionRequestId();
    if (isGateBypass(gate)) {
      if (gate.log) {
        this.reporter.writeReviewLog(gate.log.event, {
          ...gate.log.details,
          requestId,
          decidedBy: gate.decidedBy,
        });
      }
      if (gate.decision) {
        this.emitDecision(requestId, gate.decision);
      }
      return { action: "allow" };
    }
    return this.runDescriptor(gate, agentName, requestId);
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  /**
   * Constraint: the one place a decision event acquires its request id, so no
   * emit path can be added that forgets it.
   */
  private emitDecision(requestId: string, facts: DecisionEventFacts): void {
    this.reporter.emitDecision({ requestId, ...facts });
  }

  private async runDescriptor(
    descriptor: GateDescriptor,
    agentName: string | null,
    requestId: string,
  ): Promise<GateOutcome> {
    // 1. Resolve permission state — what the descriptor already carries, or
    // via the resolver when it carries nothing.
    const check =
      preResolvedCheckOf(descriptor) ??
      this.resolver.resolve({
        kind: "tool",
        surface: descriptor.surface,
        input: descriptor.input,
        agentName: agentName ?? undefined,
      });

    // The payload's request facts are stamped here rather than by each gate,
    // for the same reason `requestId` is: a gate cannot forget what it never
    // supplies (ADR 0011 §6). So is the asking rule's origin, which an ask's
    // escalation hands the prompter for the entries it writes.
    const gate: ResolvedGate = {
      descriptor,
      check,
      agentName,
      requestId,
      logContext: {
        ...descriptor.logContext,
        // Constraint: see constraints.md, "Every ask entry states its facts one
        // way".
        ...renderReviewLogFacts(descriptor.payload),
        agentName,
        requestId,
        origin: check.origin,
      },
    };

    // Each resolution below states its own decider. Constraint: the provenance
    // is built at the branch that decides, never merged into `logContext`. That
    // context holds what every resolution of this gate shares, and who decided
    // is by definition not shared (#726).

    // 2. Session-hit fast path. Constraint: only a session grant (a
    // session-sourced allow) rides it. A session rule edited to ask or deny, or
    // a grant something clamped, takes the gate below like any other check.
    // Constraint: see constraints.md, "Only an allowing session rule is a
    // grant".
    if (isSessionGrant(check)) {
      return this.allowFromSessionGrant(gate);
    }

    // 3. Unrestricted mode: a check that resolved deny or ask is allowed when
    // the mode covers this node, before any escalation. Constraint: an allowed
    // check is left to the rule or grant that allowed it, so the mode is
    // recorded as the decider only where it changed the outcome.
    const unrestricted =
      check.state === "allow" ? null : this.unrestricted.grantFor();
    if (unrestricted !== null) {
      return this.allowUnrestricted(gate, unrestricted);
    }

    // 4. Apply the deny/ask/allow gate — always escalate on ask; the selected
    // Authorizer answers (the DenyingAuthorizer by denying with a marker).
    const gateResult = await this.applyGate(gate);

    // 5. Emit decision event
    this.emitDecision(
      requestId,
      buildDecisionEvent(
        descriptor.decision,
        check,
        agentName,
        gateResult.decidedBy,
        {
          approved: gateResult.action === "allow",
          forSession:
            gateResult.action === "allow" &&
            gateResult.sessionGrant !== undefined,
        },
      ),
    );

    // 6. Record session approval — tell the store; it owns the per-pattern loop
    this.recordSessionGrant(descriptor, gateResult);

    if (gateResult.action === "block") {
      return { action: "block", reason: gateResult.reason };
    }

    return { action: "allow" };
  }

  private allowFromSessionGrant(gate: ResolvedGate): GateOutcome {
    const { descriptor, check } = gate;
    const decidedBy: Decider = {
      kind: "session_approval",
      surface: descriptor.surface,
      pattern: check.matchedPattern ?? null,
    };
    this.reporter.writeReviewLog("permission_request.session_approved", {
      ...gate.logContext,
      resolution: "session_approved",
      sessionApprovalPattern: check.matchedPattern,
      decidedBy,
    });
    this.emitDecision(
      gate.requestId,
      buildDecisionEvent(
        descriptor.decision,
        check,
        gate.agentName,
        decidedBy,
        {
          approved: true,
          forSession: false,
        },
      ),
    );
    return { action: "allow" };
  }

  /**
   * Allow a check unrestricted mode covers. The entry keeps what the check
   * resolved to (`resolvedAction`) and the rule's origin, so the record shows
   * what the mode overrode. Constraint: no session grant is recorded, so
   * turning the mode off asks again.
   */
  private allowUnrestricted(
    gate: ResolvedGate,
    decidedBy: UnrestrictedGrant,
  ): GateOutcome {
    const { descriptor, check } = gate;
    this.reporter.writeReviewLog("permission_request.unrestricted", {
      ...gate.logContext,
      resolution: "unrestricted",
      resolvedAction: check.state,
      decidedBy,
    });
    this.emitDecision(
      gate.requestId,
      buildDecisionEvent(
        descriptor.decision,
        check,
        gate.agentName,
        decidedBy,
        {
          approved: true,
          forSession: false,
        },
      ),
    );
    return { action: "allow" };
  }

  private applyGate(gate: ResolvedGate): Promise<PermissionGateResult> {
    const { descriptor, check } = gate;

    // The agent-facing renders of this ask. The rule reason is the operator's
    // deny-with-reason text, which lives on the resolved check rather than the
    // payload: no human render wants it, because a deny never prompts.
    const { payload } = descriptor;
    const messages = {
      denyReason: renderPolicyDenial(payload, check.reason ?? null),
      refusedReason: (decision: PermissionPromptDecision) =>
        renderRefusal(
          payload,
          decision.decidedBy,
          decision.denialReason ?? null,
        ),
    };

    // The rule that resolved this gate, and the decider for every arm that
    // never escalates: `allow` and `deny` are recorded authority answering.
    const decidedByRule: Decider = {
      kind: "rule",
      surface: descriptor.surface,
      pattern: check.matchedPattern ?? null,
      origin: check.origin,
    };
    return applyPermissionGate({
      state: check.state,
      canGrantForSession: descriptor.sessionApproval?.isRecordable ?? false,
      promptForApproval: () => this.escalate(gate),
      writeLog: (event, details) =>
        this.reporter.writeReviewLog(event, details),
      logContext: gate.logContext,
      decidedByRule,
      messages,
    });
  }

  private escalate(gate: ResolvedGate): Promise<PermissionPromptDecision> {
    const { descriptor, check } = gate;
    return this.prompter.escalate({
      requestId: gate.requestId,
      payload: descriptor.payload,
      ...descriptor.promptDetails,
      origin: check.origin,
      ...(check.ruleFloor === undefined ? {} : { ruleFloor: check.ruleFloor }),
      ...(descriptor.sessionApproval
        ? { sessionApproval: descriptor.sessionApproval.toForwardedData() }
        : {}),
    });
  }

  /**
   * Record the session grant a human's answer carried, at the width it named.
   *
   * A present grant already implies an allow. Constraint: an answer to an ask a
   * link narrowed names its own grants, and only those are recorded: the human
   * was shown those, not the descriptor's suggestion for the whole ask.
   *
   * Constraint: see constraints.md, "An absent grant list means the gate's
   * suggestion".
   */
  private recordSessionGrant(
    descriptor: GateDescriptor,
    gateResult: PermissionGateResult,
  ): void {
    if (
      gateResult.action !== "allow" ||
      gateResult.sessionGrant === undefined
    ) {
      return;
    }
    const { sessionGrant } = gateResult;
    const approval =
      sessionGrant.grants === undefined
        ? descriptor.sessionApproval
        : SessionApproval.forGrants(sessionGrant.grants);
    if (approval?.isRecordable) {
      // Only a human's answer grants for the session: at this node's own
      // dialog, or at another session's, for an ask this node forwarded.
      this.recorder.recordSessionApproval(
        approval.atWidth(sessionGrant.width),
        gateResult.decidedBy.kind === "forwarded" ? "forwarded" : "prompt",
      );
    }
  }
}
