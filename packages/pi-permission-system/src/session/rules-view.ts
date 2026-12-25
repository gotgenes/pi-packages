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
function ruleFields({
  position,
  rule,
  suspended,
  shadowingDenies,
}: RuleInEffect): {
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
  if (suspended) {
    markers.push("suspended");
  }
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
  suspended,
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
  const closing = closingLine(rule.origin, suspended);
  if (closing !== undefined) {
    lines.push(closing);
  }
  return lines.join("\n");
}

/** What the view can do about a rule, when its dialog's choices do not say. */
function closingLine(
  origin: RuleOrigin,
  suspended: boolean,
): string | undefined {
  switch (origin.layer) {
    case "session":
      return undefined;
    case "config":
      return suspended
        ? "Suspended for this session: the remaining rules decide. The file is not changed."
        : "Suspending it acts as if its line were deleted from its file, for this session only: the remaining rules decide, and may allow without asking. The file is not changed.";
    case "default":
    case "baseline":
      return "scope" in origin
        ? "The default is edited in its file; this view cannot change it."
        : "No policy file wrote this rule; this view cannot change it.";
  }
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
 * How the rules view orders its matches: by position, the order the rules
 * are evaluated in, or by how well each row matches the query.
 */
export type RulesOrder = "evaluation" | "best-match";

/**
 * Constraint: a substring hit outranks any scattered subsequence, whatever
 * their scores, as in Pi's `/resume` search.
 */
const SCATTERED_TIER = 1_000_000;

/**
 * The rows every whitespace-separated token of `query` matches, in `order`;
 * an empty query keeps every row. Evaluation order is the order `rows` comes
 * in, which `listRulesInEffect` gives by position; the rows are not re-sorted.
 * Constraint: a token matches a row when it fuzzy-matches one of the row's
 * fields (pi-tui's `fuzzyMatch`), never a span across fields, as Pi's `/resume`
 * search matches a session's fields. Best-match order ranks a row by its
 * tokens' summed scores, each token scored by its best field, and keeps
 * evaluation order between equal scores.
 */
export function filterRulesInEffect(
  rows: readonly RuleInEffect[],
  query: string,
  order: RulesOrder = "evaluation",
): RuleInEffect[] {
  const tokens = query.split(/\s+/).filter((token) => token !== "");
  const scored = rows.flatMap((row) => {
    const score = rowScore(row, tokens);
    return score === undefined ? [] : [{ row, score }];
  });
  const ranked =
    order === "best-match"
      ? scored.toSorted((a, b) => a.score - b.score)
      : scored;
  return ranked.map(({ row }) => row);
}

/** The row's summed token scores, lower better; `undefined` when a token misses. */
function rowScore(
  row: RuleInEffect,
  tokens: readonly string[],
): number | undefined {
  const { columns, markers } = ruleFields(row);
  const fields = [...columns, ...markers];
  let total = 0;
  for (const token of tokens) {
    const scores = fields.flatMap((field) => fieldScore(token, field) ?? []);
    if (scores.length === 0) return undefined;
    total += Math.min(...scores);
  }
  return total;
}

/** How well `token` matches one field, lower better; `undefined` when it does not. */
function fieldScore(token: string, field: string): number | undefined {
  const match = fuzzyMatch(token, field);
  if (!match.matches) return undefined;
  const literal = field.toLowerCase().includes(token.toLowerCase());
  return literal ? match.score : SCATTERED_TIER + match.score;
}
