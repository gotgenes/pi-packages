import { PATH_SURFACES } from "#src/access-intent/path-surfaces";
import { expandHomePath } from "#src/path/expand-home";
import type { PathFlavor } from "#src/path/path-flavor";
import type { PermissionState } from "#src/types";
import { type WildcardMatchOptions, wildcardMatch } from "./wildcard-matcher";

/**
 * The published string a check result still reports as its `origin`: a config
 * scope's name, `builtin`, `baseline`, `session`, or `fail-closed`. Kept only
 * until the structured {@link RuleOrigin} is published; {@link legacyOriginString}
 * derives it from a rule.
 */
export type LegacyRuleOrigin =
  | ScopeName
  | "builtin"
  | "baseline"
  | "session"
  | "fail-closed";

/** Where a policy file sits: the scope it fills and its path. */
export interface ScopedPolicyFile {
  scope: ScopeName;
  file: string;
}

/**
 * The policy source a rule came from, at the finest grain known: its layer
 * and, for a config rule, the scope and policy file that wrote it.
 *
 * The default rule names the policy file that set the universal `"*"`, when
 * one did; scope and file are present together or not at all.
 */
export type RuleOrigin =
  | { layer: "default" }
  | ({ layer: "default" } & ScopedPolicyFile)
  | { layer: "baseline" }
  | ({ layer: "config" } & ScopedPolicyFile)
  | { layer: "session" };

/** The rule origin of the default rule. */
export type DefaultRuleOrigin = Extract<RuleOrigin, { layer: "default" }>;

/** Why a rule's action was rewritten: the fail-closed floor. */
export type RuleFloor = "fail-closed";

/** The name of a config scope; listed here in precedence order (lowest first). */
export type ScopeName =
  | "global"
  | "global-local"
  | "project"
  | "project-local"
  | "agent"
  | "project-agent";

/** A single permission rule — the atomic unit of policy. */
export interface Rule {
  /** The permission surface: "bash", "read", "mcp", "skill", "external_directory", etc. */
  surface: string;
  /** The match pattern: a command glob, tool name, skill name, or "*". */
  pattern: string;
  /** The permission decision. */
  action: PermissionState;
  /** Custom denial reason for deny rules (optional). */
  reason?: string;
  /**
   * The policy source that contributed this rule. Not read by `evaluate()`;
   * its layer decides how a check result reports the rule.
   */
  origin: RuleOrigin;
  /** Set when a floor rewrote this rule's action; the origin is kept. */
  floor?: RuleFloor;
}

/** An ordered list of rules. Later rules take priority (last-match-wins). */
export type Ruleset = Rule[];

/**
 * Floor every `allow` rule to `ask`, marked `floor: "fail-closed"`.
 *
 * The composition-stage expression of the fail-closed clamp applied when an
 * invalid non-global config scope is detected. A permissive `allow` inherited from a lower-precedence
 * scope becomes an `ask` prompt rather than a silent grant, while `deny` and
 * existing `ask` rules pass through untouched — so the clamp removes only
 * permissive inheritance and never weakens a hard deny.
 *
 * Pure and non-mutating — `surface`, `pattern`, and `origin` are preserved so
 * downstream `matchedPattern` / source derivation is unaffected and the record
 * still names the policy file the rule came from; only `action` changes, and
 * the marker says why.
 */
export function floorAllowsToAsk(rules: Ruleset): Ruleset {
  return rules.map((rule) =>
    rule.action === "allow"
      ? { ...rule, action: "ask", floor: "fail-closed" }
      : rule,
  );
}

/**
 * The string a check result still publishes as its `origin`, derived from a
 * rule: a config rule's scope, the scope that set the universal `"*"` for the
 * default rule (`builtin` when none did), `baseline`, `session`, or
 * `fail-closed` for a floored rule. Removed once the structured origin is
 * published.
 */
export function legacyOriginString(
  rule: Pick<Rule, "origin" | "floor">,
): LegacyRuleOrigin {
  if (rule.floor !== undefined) return rule.floor;
  const { origin } = rule;
  switch (origin.layer) {
    case "config":
      return origin.scope;
    case "default":
      return "scope" in origin ? origin.scope : "builtin";
    case "baseline":
    case "session":
      return origin.layer;
  }
}

/**
 * Pure permission evaluation.
 *
 * Returns the last rule in `rules` whose surface and pattern both
 * wildcard-match the supplied values (last-match-wins).
 *
 * When no rule matches, returns a synthetic rule with `defaultAction`
 * (defaults to "ask" — least privilege).
 */
export function evaluate(
  surface: string,
  pattern: string,
  rules: Ruleset,
  flavor: PathFlavor,
  defaultAction?: PermissionState,
): Rule {
  const rule = rules.findLast((r) => ruleMatches(r, surface, pattern, flavor));
  if (rule !== undefined) return rule;
  return {
    surface,
    pattern,
    action: defaultAction ?? "ask",
    origin: { layer: "default" },
  };
}

/**
 * On Windows, path-surface values are canonicalized + lowercased; fold the
 * pattern→value match (case and separators) so mixed-case / forward-slash
 * overrides still match. The surface→surface match stays exact.
 */
export function pathMatchOptions(
  surface: string,
  flavor: PathFlavor,
): WildcardMatchOptions | undefined {
  return PATH_SURFACES.has(surface) ? flavor.matchOptions : undefined;
}

function ruleMatches(
  rule: Rule,
  surface: string,
  value: string,
  flavor: PathFlavor,
): boolean {
  const matchOptions = pathMatchOptions(surface, flavor);
  return (
    wildcardMatch(rule.surface, surface) &&
    wildcardMatch(rule.pattern, value, matchOptions)
  );
}

/**
 * Whether every value on `surface` resolves to `deny`.
 *
 * This is a different question from "what does the surface's catch-all say?",
 * and it carries a different burden of proof: the catch-all answers *what this
 * surface is*, while this answers *whether anything at all could get through* —
 * the question tool exposure has to ask before withholding a tool from the
 * agent entirely.
 *
 * Reachability is decided by probing each pattern configured on the surface as
 * a representative value through {@link evaluate}, so last-match-wins shadowing
 * is honored: an exception written *after* a `deny` catch-all is reachable,
 * while one written *before* it is not.
 *
 * The probe is an approximation of "does any string resolve non-deny", not a
 * decision procedure for it. Being wrong in either direction only changes
 * whether the agent sees the tool — the invocation gate re-evaluates the real
 * value against the same ruleset either way.
 */
export function isSurfaceFullyDenied(
  surface: string,
  rules: Ruleset,
  flavor: PathFlavor,
): boolean {
  for (const value of probeValuesForSurface(surface, rules)) {
    if (evaluate(surface, value, rules, flavor).action !== "deny") return false;
  }
  return true;
}

/**
 * The representative values {@link isSurfaceFullyDenied} probes: the catch-all,
 * plus every pattern configured on a rule whose surface reaches `surface`.
 *
 * Each pattern is home-expanded because {@link compileWildcardPattern} expands
 * the *pattern* side only; an unexpanded `~/notes/*` probe would fail to match
 * its own rule and report the surface denied.
 */
function probeValuesForSurface(surface: string, rules: Ruleset): Set<string> {
  const values = new Set<string>(["*"]);
  for (const rule of rules) {
    if (wildcardMatch(rule.surface, surface)) {
      values.add(expandHomePath(rule.pattern));
    }
  }
  return values;
}

/**
 * Evaluate a surface against multiple values, returning the most restrictive
 * non-allow result (deny > ask > allow).
 *
 * Used by the cross-cutting `path` surface to aggregate permission decisions
 * across multiple file paths extracted from a single tool call or bash command.
 *
 * Returns `null` when all values evaluate to `allow` (no restriction).
 * Returns the first `deny` immediately (short-circuit).
 * Returns the first `ask` if no `deny` is found.
 */
export function evaluateMostRestrictive(
  surface: string,
  values: string[],
  rules: Ruleset,
  flavor: PathFlavor,
): { rule: Rule; value: string } | null {
  let worst: { rule: Rule; value: string } | null = null;
  for (const value of values) {
    const rule = evaluate(surface, value, rules, flavor);
    if (rule.action === "deny") return { rule, value };
    if (rule.action === "ask" && worst?.rule.action !== "ask") {
      worst = { rule, value };
    }
  }
  return worst;
}

/**
 * Evaluate a set of lookup values as alternative names for one access.
 *
 * Preserves rule ordering across the whole set: the last rule matching **any**
 * value wins, and the reported value is the first one that rule matches. This
 * is last-match-wins (see `evaluate()`) lifted from a single value to a
 * candidate list, so a catch-all matched by one value cannot mask a later, more
 * specific rule matched by another — whether the values are spellings of one
 * path (`/proj/src/a.ts` and `src/a.ts`) or names for one MCP call
 * (`github_search_code`, `github`, `mcp_call`).
 */
export function evaluateAnyValue(
  surface: string,
  values: string[],
  rules: Ruleset,
  flavor: PathFlavor,
): { rule: Rule; value: string } {
  const fallbackValue = values[0] ?? "*";
  const rule = rules.findLast((r) =>
    values.some((value) => ruleMatches(r, surface, value, flavor)),
  );
  if (rule !== undefined) {
    return {
      rule,
      value:
        values.find((value) => ruleMatches(rule, surface, value, flavor)) ??
        fallbackValue,
    };
  }
  return {
    rule: evaluate(surface, fallbackValue, rules, flavor),
    value: fallbackValue,
  };
}
