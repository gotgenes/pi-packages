import type { PermissionDecisionResolution } from "#src/service/permission-events";
import {
  type Decider,
  effectiveDecider,
  type RuntimeModeSetter,
} from "./decider";

/** What became of the request, as the gate that ran it observed. */
export interface DecisionOutcome {
  /** Whether the request was ultimately allowed. */
  approved: boolean;
  /** Whether the approval was scoped to the rest of the session. */
  forSession: boolean;
}

/**
 * Name how a decision was reached, from the decider stamped on it.
 *
 * The one place a {@link Decider} becomes a
 * {@link PermissionDecisionResolution}, shared by the local gate runner and the
 * serving node so the two records of one request cannot disagree. Every arm
 * reads the stamp the deciding site wrote (#726) rather than re-deriving the
 * decider from the outcome — the derivation that reported an `authorizerChain`
 * link's verdict, and a serving session's own policy, as the operator's answer
 * (#772).
 *
 * Constraint: see constraints.md, "A decider becomes a resolution in one place".
 *
 * Constraint: `outcome` supplies only what the decider does not record: whether
 * the request was allowed, and whether the human scoped their grant to the
 * session. A `{ kind: "user" }` record names the surface answered on, never the
 * scope.
 *
 * Constraint: the switch is exhaustive with no `default`, so a new `Decider`
 * variant is a compile error here rather than a silent `user_approved`.
 */
export function resolutionFor(
  decidedBy: Decider,
  outcome: DecisionOutcome,
): PermissionDecisionResolution {
  const decider = effectiveDecider(decidedBy);
  switch (decider.kind) {
    case "rule":
      return outcome.approved ? "policy_allow" : "policy_deny";
    case "session_approval":
      return "session_approved";
    case "infrastructure_read":
      return "infrastructure_auto_allowed";
    case "auto_approve":
      return "auto_approved";
    case "unrestricted":
      return "unrestricted";
    case "authorizer":
      return outcome.approved ? "authorizer_allowed" : "authorizer_denied";
    case "unavailable":
      return "confirmation_unavailable";
    case "gate_error":
      return "gate_error";
    case "unanswered":
      return "prompt_unanswered";
    case "user":
    // A `forwarded` frame reaches here only when the responder named no
    // decider — an older parent — so the hop is the only fact available and
    // today's attribution is the fail-soft answer.
    case "forwarded":
      return userResolution(outcome);
  }
}

/**
 * What turned on the runtime mode that decided, or `null` when none did.
 *
 * Read off the effective decider, like {@link resolutionFor}, so an
 * auto-approval a serving session answered names that session's setter.
 */
export function setterOf(decidedBy: Decider): RuntimeModeSetter | null {
  const decider = effectiveDecider(decidedBy);
  return decider.kind === "auto_approve" || decider.kind === "unrestricted"
    ? decider.setter
    : null;
}

function userResolution(
  outcome: DecisionOutcome,
): PermissionDecisionResolution {
  if (!outcome.approved) {
    return "user_denied";
  }
  return outcome.forSession ? "user_approved_for_session" : "user_approved";
}
