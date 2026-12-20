import type { PermissionCheckResult, SelfProtection } from "#src/types";

/**
 * The synthetic `matchedPattern` a self-protected ask records, naming what it
 * protects in the place a rule's pattern would stand.
 */
const SELF_PROTECTION_SENTINEL: Record<SelfProtection, string> = {
  "policy-file": "<policy-file>",
  "forwarding-tree": "<forwarding-tree>",
  "relaxed-launch": "<relaxed-pi-launch>",
};

/**
 * Floor a resolved check to an ask only a human may approve (ADR 0016 §9).
 *
 * A `deny` stands, unchanged: nothing about protection loosens it. Anything
 * else becomes an `ask` naming the protection's sentinel, keeping the origin
 * of the rule it overrode. Unlike the bash wrapper floor, a session grant is
 * floored too: a grant the human gave for one write, or for a directory, must
 * not carry an agent's later change to policy past a human.
 *
 * The one home of the clamp, read by the requesting node's gate and by the
 * serving node's policy alike, so the two cannot disagree on what a protected
 * answer may be. Drops `matchedSpelling`: it names what the replaced rule
 * matched, and beside the sentinel it would name a match that did not decide.
 */
export function floorToHumanOnlyAsk(
  check: PermissionCheckResult,
  kind: SelfProtection,
): PermissionCheckResult {
  if (check.state === "deny") return check;
  const { matchedSpelling: _replaced, ...unspelled } = check;
  return {
    ...unspelled,
    state: "ask",
    matchedPattern: SELF_PROTECTION_SENTINEL[kind],
  };
}
