import type { Decider } from "#src/authority/decider";
import type { UnrestrictedGrants } from "#src/authority/unrestricted-mode";

/** Unrestricted mode off: the grant every gate runner gets unless a test names one. */
export const NO_UNRESTRICTED_GRANT: UnrestrictedGrants = {
  grantFor: () => null,
};

/**
 * The decider a test stands in for when the decision's *provenance* is not its
 * subject: a human answering the inline dialog, which is what a real
 * `LocalUserAuthorizer` produces.
 *
 * A shared constant rather than a decision builder, so each fixture's literal
 * still shows its own `approved`/`state` — in most of these tests that pair is
 * the subject, and hiding it behind a factory would cost more than the
 * duplication saves.
 */
export const DECIDED_BY_HUMAN: Decider = { kind: "user", via: "dialog" };

/**
 * The decider a test stands in for when *nobody* ruled: the record
 * `DenyingAuthorizer` and every `ParentAuthorizer` abandonment path stamp
 * beside `confirmationUnavailable: true`.
 *
 * A decision carrying that marker and a `user` decider is a contradiction no
 * producer can create, and it stops discriminating the moment a reader
 * dispatches on the decider instead of the marker.
 */
export const DECIDED_BY_ABSENT_AUTHORITY: Decider = {
  kind: "unavailable",
  reason: "No live authority was reachable for this session",
};

/**
 * The decider a test stands in for when a registered `authorizerChain` link
 * ruled — the dogfooded `model-judge` refusing, which is the shape
 * `composeAuthorizerChain` stamps at the point the loop breaks.
 */
export const DECIDED_BY_AUTHORIZER: Decider = {
  kind: "authorizer",
  name: "model-judge",
  verdict: "deny",
  reason: "reads outside the project",
};
