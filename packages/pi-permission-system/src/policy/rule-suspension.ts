import { mcpSurfaceCopyOf } from "./normalize";
import type { Rule, RuleOrigin } from "./rule";

/** A rule a policy file wrote, the only kind that can be suspended. */
export type ConfigRule = Rule & {
  origin: Extract<RuleOrigin, { layer: "config" }>;
};

/**
 * Which config rules are suspended for the session. A suspended rule acts as
 * if its entry were deleted from its policy file.
 */
export interface RuleSuspension {
  isSuspended(rule: Rule): boolean;
  /** Whether anything is suspended. */
  isActive(): boolean;
  /**
   * Changes whenever an answer of {@link isSuspended} can, so a caller that
   * caches what it composed from those answers can tell it is stale.
   */
  readonly revision: number;
}

/** The suspension under which every rule applies. */
export const NO_SUSPENSION: RuleSuspension = {
  isSuspended: () => false,
  isActive: () => false,
  revision: 0,
};

export function isConfigRule(rule: Rule): rule is ConfigRule {
  return rule.origin.layer === "config";
}

/**
 * What names a config rule for a suspension: its policy file, surface, pattern,
 * and action, as its file wrote them. Two rules with one identity say the same
 * thing in the same file, so they are suspended together.
 *
 * Constraint: the action is part of the identity, so a suspended `allow` edited
 * to a `deny` is a new deny, which nothing the human did earlier pre-empts
 * (ADR 0016 §7). A deny's `reason` is not, so editing it keeps the suspension.
 *
 * Constraint: a rule the fail-closed floor rewrote is named by the `allow` its
 * file holds. Composition asks about a rule before the floor and the rules view
 * after it, and both must name the same rule.
 *
 * Constraint: a top-level Pi MCP tool key is named as its copy on the `mcp`
 * surface, since the two are one line of the file.
 */
export function configRuleIdentity(rule: ConfigRule): string {
  const { surface, pattern, action, floor } = mcpSurfaceCopyOf(rule) ?? rule;
  return JSON.stringify([
    rule.origin.file,
    surface,
    pattern,
    floor === undefined ? action : "allow",
  ]);
}
