import type { PathFlavor } from "#src/path/path-flavor";
import { denyPatternsCoveredBy, type Rule, type Ruleset } from "./rule";
import { activeRules, type ComposedRule } from "./scope-composition";

/**
 * One rule listed for a session, where it sits in evaluation order. A suspended
 * one is listed with the rest, so that it can be found and restored.
 */
export interface RuleInEffect {
  /** 1-based position in evaluation order: composed rules, then session rules. */
  position: number;
  rule: Rule;
  /** Whether the human suspended the rule, so evaluation does not read it. */
  suspended: boolean;
  /**
   * For a session rule that is not a deny: the composed deny patterns that
   * outrank it on a value it names (ADR 0016 §7), by
   * {@link denyPatternsCoveredBy}. Empty for every other rule.
   */
  shadowingDenies: readonly string[];
}

/**
 * Every rule in effect, in the order evaluation reads them: the composed rules
 * (default, baseline, config), then the session rules. A suspended rule keeps
 * the position it would have and shadows nothing.
 *
 * A session `allow` or `ask` is marked with the composed denies that stay
 * final over it, so an edit with no effect is visible. Constraint: a session
 * `deny` is never marked, because a covering deny agrees with it. The probe
 * inherits {@link denyPatternsCoveredBy}'s miss of a wildcard-led deny; that
 * deny still outranks the session rule.
 */
export function listRulesInEffect(
  composedEntries: readonly ComposedRule[],
  sessionRules: Ruleset,
  flavor: PathFlavor,
): RuleInEffect[] {
  const composedRules = activeRules(composedEntries);
  const composed = composedEntries.map(({ rule, suspended }, index) => ({
    position: index + 1,
    rule,
    suspended,
    shadowingDenies: [],
  }));
  const session = sessionRules.map((rule, index) => ({
    position: composedEntries.length + index + 1,
    rule,
    suspended: false,
    shadowingDenies:
      rule.action === "deny"
        ? []
        : denyPatternsCoveredBy(
            rule.surface,
            [rule.pattern],
            composedRules,
            flavor,
          ),
  }));
  return [...composed, ...session];
}
