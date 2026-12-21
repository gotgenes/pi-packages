import { fuzzyFilter } from "@earendil-works/pi-tui";
import type { RuleOrigin } from "#src/policy/rule";
import type { RuleInEffect } from "#src/policy/rules-in-effect";

/**
 * Where a rule came from, as the rules view names it: `default` (with the
 * scope that set the universal `"*"`), `baseline`, the config scope, or the
 * session layer with how the rule was granted.
 */
export function originLabel(origin: RuleOrigin): string {
  switch (origin.layer) {
    case "default":
      return "scope" in origin ? `default (${origin.scope})` : "default";
    case "baseline":
      return "baseline";
    case "config":
      return origin.scope;
    case "session":
      return `session (${origin.grantedBy})`;
  }
}

/**
 * One row of the rules view: position, action, surface, pattern, origin, and
 * any markers. It is both what the row renders and what the search matches.
 */
export function ruleRowText({
  position,
  rule,
  shadowingDenies,
}: RuleInEffect): string {
  const fields = [
    String(position),
    rule.action,
    rule.surface,
    rule.pattern,
    originLabel(rule.origin),
  ];
  const markers: string[] = [];
  if (rule.floor !== undefined) {
    markers.push(rule.floor);
  }
  if (shadowingDenies.length > 0) {
    const denies = shadowingDenies.map((pattern) => `"${pattern}"`).join(", ");
    markers.push(`shadowed by deny ${denies}`);
  }
  return [...fields, ...markers.map((marker) => `· ${marker}`)].join("  ");
}

/**
 * What the view shows for one rule when it is selected: the rule, where it
 * came from, and whatever the row's markers abbreviate.
 */
export function ruleDetailText({
  position,
  rule,
  shadowingDenies,
}: RuleInEffect): string {
  const lines = [
    [String(position), rule.action, rule.surface, rule.pattern].join("  "),
    `Origin: ${originDetail(rule.origin)}`,
  ];
  if (rule.reason !== undefined) {
    lines.push(`Reason: ${rule.reason}`);
  }
  if (rule.floor !== undefined) {
    lines.push(
      "Fail-closed: an invalid configuration scope turned this allow into ask.",
    );
  }
  if (shadowingDenies.length > 0) {
    const denies = shadowingDenies.map((pattern) => `"${pattern}"`).join(", ");
    lines.push(
      `Shadowed by deny ${denies}: a config deny stays final over a session rule.`,
    );
  }
  if (rule.origin.layer === "session") {
    return lines.join("\n");
  }
  lines.push(
    "scope" in rule.origin
      ? "A config rule is edited in its file; this view edits session rules only."
      : "No policy file wrote this rule; this view edits session rules only.",
  );
  return lines.join("\n");
}

function originDetail(origin: RuleOrigin): string {
  switch (origin.layer) {
    case "default":
      return "scope" in origin
        ? `default, set in ${origin.scope} (${origin.file})`
        : "default";
    case "baseline":
      return "baseline";
    case "config":
      return `${origin.scope} (${origin.file})`;
    case "session":
      return `${originLabel(origin)}, cleared when the session ends`;
  }
}

/**
 * The rows every token of `query` fuzzy-matches (pi-tui's `fuzzyFilter`, the
 * token rules Pi's `/resume` search uses), kept in evaluation order rather
 * than by match score; an empty query keeps every row.
 */
export function filterRulesInEffect(
  rows: readonly RuleInEffect[],
  query: string,
): RuleInEffect[] {
  return fuzzyFilter([...rows], query, ruleRowText).toSorted(
    (a, b) => a.position - b.position,
  );
}
