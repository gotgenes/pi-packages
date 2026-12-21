import { fuzzyMatch } from "@earendil-works/pi-tui";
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
 * any markers, the fields the search matches one at a time.
 */
export function ruleRowText(row: RuleInEffect): string {
  const { columns, markers } = ruleFields(row);
  return [...columns, ...markers.map((marker) => `· ${marker}`)].join("  ");
}

/** A row's fields: its columns, then its markers. */
function ruleFields({ position, rule, shadowingDenies }: RuleInEffect): {
  columns: string[];
  markers: string[];
} {
  const columns = [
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
  return { columns, markers };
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
 * The rows every whitespace-separated token of `query` matches, in evaluation
 * order; an empty query keeps every row. A token matches a row when it
 * fuzzy-matches one of the row's fields (pi-tui's `fuzzyMatch`), never a span
 * across fields, as Pi's `/resume` search matches a session's fields.
 */
export function filterRulesInEffect(
  rows: readonly RuleInEffect[],
  query: string,
): RuleInEffect[] {
  const tokens = query.split(/\s+/).filter((token) => token !== "");
  return rows.filter((row) => {
    const { columns, markers } = ruleFields(row);
    const fields = [...columns, ...markers];
    return tokens.every((token) =>
      fields.some((field) => fuzzyMatch(token, field).matches),
    );
  });
}
