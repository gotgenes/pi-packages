/** The launch flag that turns auto-approve on: `pi --auto-approve`. */
export const AUTO_APPROVE_FLAG = "auto-approve";

/** The launch flag that turns unrestricted mode on: `pi --unrestricted`. */
export const UNRESTRICTED_FLAG = "unrestricted";

/**
 * Every launch flag this extension registers. Constraint: each relaxes policy
 * for the process it starts, so an agent's bash launch of `pi` with one is a
 * self-protected ask (ADR 0016 §9); a flag that relaxes nothing does not
 * belong here.
 *
 * Constraint: see constraints.md, "Every launch flag comes from one list".
 */
export const RELAXING_LAUNCH_FLAGS: readonly string[] = [
  AUTO_APPROVE_FLAG,
  UNRESTRICTED_FLAG,
];
