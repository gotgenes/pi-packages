import type { ReviewLogger } from "#src/logging/session-logger";
import type { PromptPayload } from "#src/presentation/prompt-payload";
import { renderReviewLogFacts } from "#src/presentation/review-log-renderer";
import type {
  CoveredDeniesByWidth,
  SessionGrantWidth,
} from "#src/session/approval-grant";
import type { PermissionCheckResult } from "#src/types";
import type { TerminalAuthorizer } from "./authorizer";
import type { Decider } from "./decider";
import type { PermissionPromptDecision } from "./permission-dialog";
import type {
  ForwardedAccessFacts,
  ForwardedSessionApproval,
} from "./permission-forwarding";

export type PermissionReviewSource = "tool_call" | "skill_input" | "skill_read";

/**
 * The width a decision's session grant was recorded at, or `undefined` when it
 * granted nothing for the session.
 *
 * Absent means "proven" everywhere else this value travels, but the review log
 * is read rather than consumed, so a session-granting entry states its width
 * explicitly instead of leaving the reader to know the default (#813).
 *
 * Constraint: see constraints.md, "An absent grant width means the proven direction".
 */
function recordedGrantWidth(
  decision: PermissionPromptDecision,
): SessionGrantWidth | undefined {
  const grantsForSession =
    decision.state === "approved_for_session" ||
    decision.state === "approved_for_serving_session";
  return grantsForSession
    ? (decision.sessionGrantWidth ?? "proven")
    : undefined;
}

/**
 * Provenance of a forwarded ask: who is really asking, one hop below.
 *
 * Present on {@link PromptPermissionDetails} only when the ask was forwarded
 * from a subagent. Structurally identical to the event's `ForwardedPromptContext`
 * so the details flow straight into `buildUiPrompt`, but declared here to keep
 * the prompter layer free of an events-module import.
 */
export interface ForwardedAskProvenance {
  requesterAgentName: string | null;
  requesterSessionId: string | null;
}

/** Details passed when prompting the user for a permission decision. */
export interface PromptPermissionDetails {
  requestId: string;
  source: PermissionReviewSource;
  agentName: string | null;
  /**
   * The complete structured description of this ask (ADR 0011 §2).
   *
   * Required: every ask carries one, and the type is what guarantees it rather
   * than a convention each gate has to remember. Every consumer — the dialog,
   * the wire, the broadcast, the review log, the agent-facing denial text — is
   * a render over it, so no two of them can disagree.
   */
  payload: PromptPayload;
  toolCallId?: string;
  toolName?: string;
  skillName?: string;
  path?: string;
  command?: string;
  target?: string;
  toolInputPreview?: string;
  /**
   * The rule origin of the rule that asked, for the review log. Absent on an
   * ask a serving node rebuilt from the wire: its own policy did not raise it.
   */
  origin?: PermissionCheckResult["origin"];
  /** Set when the fail-closed floor rewrote the rule that asked. */
  ruleFloor?: PermissionCheckResult["ruleFloor"];
  /** Override label for the "for this session" dialog option. */
  sessionLabel?: string;
  /**
   * The config denies each session width's grant would cover, for the labels
   * the dialog builds from the grants. Constraint: local only. Neither the
   * review log nor a forwarded request carries it, so a serving node labels the
   * grants as it would without it. Absent when nothing is covered.
   */
  coveredDenies?: CoveredDeniesByWidth;
  /** Explicit display-surface override (a forwarded ask carries the child's original). */
  surface?: string | null;
  /** Explicit display-value override (a forwarded ask carries the child's original). */
  value?: string | null;
  /** Present iff this ask was forwarded from a subagent; drives the non-degraded broadcast + "(Subagent)" title. */
  forwarding?: ForwardedAskProvenance;
  /**
   * The session-approval suggestion for this ask. On the child's escalation it
   * rides into the forwarded request; on the serving node it lets the dialog
   * offer a whole-session grant scope. Absent when the gate computed no
   * suggestion.
   */
  sessionApproval?: ForwardedSessionApproval;
  /**
   * The child-fixed access facts the raising gate computed (surface + match
   * set). Rides through the runner to the escalation edge, which completes
   * them into a `ForwardedAccessIntent` by stamping `requesterCwd` and
   * `principal`. On a serving node these facts are projected back off the
   * forwarded request, so a forwarded ask reaches the `Authorizer` chain with
   * the same evidence as a local one; only a version-skew request that carried
   * no intent leaves this absent.
   */
  accessIntent?: ForwardedAccessFacts;
  /**
   * Set when a forwarded request carried an `accessIntent` that failed to
   * parse. Because the dropped intent may have carried a `selfProtection` mark
   * this session does not recognize, auto-approve and delegation-link allows
   * refuse the ask so only a human (or denial when headless) can decide it
   * (ADR 0016 §9).
   */
  accessIntentUnparseable?: true;
}

/**
 * Narrow seam onto {@link PermissionPrompter}.
 *
 * Kept separate from the concrete class so consumers (e.g. `AuthorizerSelection`)
 * can inject a plain `{ prompt: vi.fn() }` mock in tests — a private field on
 * the concrete class would create a nominal brand that a structural mock
 * cannot satisfy without a cast.
 */
export interface PermissionPrompterApi {
  prompt(
    authorizer: TerminalAuthorizer,
    details: PromptPermissionDetails,
  ): Promise<PermissionPromptDecision>;
}

/** Dependencies required by {@link PermissionPrompter}. */
export interface PermissionPrompterDeps {
  /** Write structured entries to the permission review log. */
  logger: ReviewLogger;
}

/**
 * Brackets the ask-path flow with review-log entries and delegates the
 * live decision to the selected {@link TerminalAuthorizer}:
 *   1. Review-log "waiting" entry.
 *   2. `authorizer.authorize(details)`.
 *   3. Review-log "approved" / "denied" entry.
 *
 * The UI/forwarding branching this class previously owned now lives on the
 * individual `Authorizer` implementations (`LocalUserAuthorizer`,
 * `ParentAuthorizer`, `DenyingAuthorizer`) — this class no longer threads
 * `ExtensionContext` per call.
 *
 * Auto-approve is a terminal like the others (`AutoApprovingAuthorizer`),
 * selected per ask by `AuthorizerSelection`, so this class has no
 * auto-approve knowledge.
 */
export class PermissionPrompter implements PermissionPrompterApi {
  constructor(private readonly deps: PermissionPrompterDeps) {}

  async prompt(
    authorizer: TerminalAuthorizer,
    details: PromptPermissionDetails,
  ): Promise<PermissionPromptDecision> {
    this.writeReviewEntry("permission_request.waiting", details);

    const decision = await authorizer.authorize(details);

    this.writeReviewEntry(
      decision.approved
        ? "permission_request.approved"
        : "permission_request.denied",
      {
        ...details,
        resolution: decision.confirmationUnavailable
          ? "confirmation_unavailable"
          : decision.state,
        denialReason: decision.denialReason,
        decidedBy: decision.decidedBy,
        sessionGrantWidth: recordedGrantWidth(decision),
      },
    );

    return decision;
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  /**
   * Constraint: the `waiting` entry carries no `decidedBy` — nothing has
   * decided yet, and a `null` there would read as "decided by nobody" rather
   * than "not yet".
   *
   * Constraint: see constraints.md, "Every ask entry states its facts one way".
   */
  private writeReviewEntry(
    event: string,
    details: PromptPermissionDetails & {
      resolution?: string;
      denialReason?: string;
      decidedBy?: Decider;
      sessionGrantWidth?: SessionGrantWidth;
    },
  ): void {
    this.deps.logger.review(event, {
      ...(details.decidedBy ? { decidedBy: details.decidedBy } : {}),
      ...(details.ruleFloor ? { ruleFloor: details.ruleFloor } : {}),
      ...(details.sessionGrantWidth
        ? { sessionGrantWidth: details.sessionGrantWidth }
        : {}),
      requestId: details.requestId,
      source: details.source,
      agentName: details.agentName,
      ...renderReviewLogFacts(details.payload),
      toolCallId: details.toolCallId ?? null,
      toolName: details.toolName ?? null,
      skillName: details.skillName ?? null,
      path: details.path ?? null,
      command: details.command ?? null,
      target: details.target ?? null,
      toolInputPreview: details.toolInputPreview ?? null,
      origin: details.origin ?? null,
      resolution: details.resolution ?? null,
      denialReason: details.denialReason ?? null,
    });
  }
}
