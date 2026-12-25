import type { PolicyScope } from "#src/config/policy-loader";
import type { PermissionState } from "#src/types";
import {
  expandDirectionalSugar,
  normalizeFlatConfig,
  relocateMcpToolKeyRules,
  type SurfaceEntry,
} from "./normalize";
import type {
  DefaultRuleOrigin,
  Rule,
  Ruleset,
  ScopedPolicyFile,
} from "./rule";
import { NO_SUSPENSION, type RuleSuspension } from "./rule-suspension";

/** The universal fallback and the policy file that set it. */
export interface UniversalFallback {
  action: PermissionState;
  origin: DefaultRuleOrigin;
}

/** A rule in its composed position, and whether the session suspended it. */
export interface ComposedRule {
  rule: Rule;
  suspended: boolean;
}

/** The config layer composed from the scopes in precedence order. */
export interface ComposedScopes {
  /**
   * Every rule that applies or would without its suspension, the suspended
   * ones in the position they would hold.
   */
  entries: ComposedRule[];
  /**
   * The `entries` that apply: each scope's placed after the scopes before it. A
   * redefined `(surface, pattern)` appears once, at the position of the rule
   * that redefines it (ADR 0016 §2). Includes each scope's relocated Pi MCP
   * tool keys, placed after that scope's own rules.
   */
  rules: Ruleset;
  /**
   * The same composition over the rules before relocation — the
   * MCP baseline reads these. It is its own fold, not `rules` without the
   * copies: a later scope's copy can redefine (and so drop) an earlier
   * scope's written `mcp` rule in `rules`.
   */
  writtenRules: Ruleset;
  /** Absent when no scope sets the universal `"*"`. */
  universalFallback: UniversalFallback | undefined;
  /** Each relocated top-level `mcp__` key, in scope order. */
  relocatedMcpToolKeys: string[];
}

/**
 * Compose the config layer from the scopes, lowest precedence first.
 *
 * Each scope's permission is expanded (directional sugar, ADR 0013 §9) and
 * normalized on its own, so every rule carries the scope that wrote it, and a
 * later scope's catch-all lands after an earlier scope's specific patterns.
 * The universal `"*"` is not a rule: the last scope that sets it decides the
 * fallback for checks no rule matches.
 *
 * A rule `suspension` names is composed as if its entry were deleted from its
 * file. The relocated keys still include a suspended one, since they report
 * what a file holds.
 *
 * Constraint: see constraints.md, "Both permission merges agree on catch-alls".
 */
export function composeScopes(
  scopes: readonly Pick<PolicyScope, "name" | "config" | "file">[],
  suspension: RuleSuspension = NO_SUSPENSION,
): ComposedScopes {
  const rules: Ruleset = [];
  const writtenRules: Ruleset = [];
  let universalFallback: UniversalFallback | undefined;
  const relocatedMcpToolKeys: string[] = [];

  for (const scope of scopes) {
    // A scope with no file has no location and, by construction, no rules.
    if (scope.file === null || !scope.config.permission) continue;
    const policyFile: ScopedPolicyFile = {
      scope: scope.name,
      file: scope.file,
    };
    const fallback = scope.config.permission["*"];
    if (fallback !== undefined) {
      universalFallback = universalFallbackOf(fallback, policyFile);
    }
    const written = scopeRules(
      expandDirectionalSugar(scope.config.permission),
      policyFile,
    );
    const relocation = relocateMcpToolKeyRules(written);
    rules.push(...relocation.rules);
    writtenRules.push(...written);
    relocatedMcpToolKeys.push(...relocation.relocatedKeys);
  }

  const entries = withoutRedefined(rules, suspension);
  return {
    entries,
    rules: activeRules(entries),
    writtenRules: activeRules(withoutRedefined(writtenRules, suspension)),
    universalFallback,
    relocatedMcpToolKeys,
  };
}

/** A scope's universal `"*"` as the fallback, attributed to its file. */
function universalFallbackOf(
  action: PermissionState,
  policyFile: ScopedPolicyFile,
): UniversalFallback {
  return { action, origin: { layer: "default", ...policyFile } };
}

/** One scope's config-layer rules: every surface but the universal `"*"`. */
function scopeRules(
  entries: readonly SurfaceEntry[],
  policyFile: ScopedPolicyFile,
): Ruleset {
  return normalizeFlatConfig(
    entries.filter(([surface]) => surface !== "*"),
  ).map(
    (rule): Rule => ({ ...rule, origin: { layer: "config", ...policyFile } }),
  );
}

/**
 * `rules` with every rule a later one redefines (the same surface and pattern)
 * dropped, within one file as well as across scopes: the later rule matches
 * whenever the earlier one does, so the earlier one could never decide.
 *
 * Constraint: a suspended rule redefines nothing, so a rule it would have
 * dropped decides again. Dropping that rule too would leave a policy looser
 * than the file without the suspended entry. See constraints.md, "A suspended
 * rule redefines nothing".
 */
function withoutRedefined(
  rules: Ruleset,
  suspension: RuleSuspension,
): ComposedRule[] {
  const redefined = new Set<string>();
  const kept: ComposedRule[] = [];
  for (const rule of rules.toReversed()) {
    const key = ruleKey(rule);
    if (redefined.has(key)) continue;
    const suspended = suspension.isSuspended(rule);
    if (!suspended) redefined.add(key);
    kept.push({ rule, suspended });
  }
  return kept.reverse();
}

/** The rules of the `entries` that are not suspended, in order. */
export function activeRules(entries: readonly ComposedRule[]): Ruleset {
  return entries.filter(({ suspended }) => !suspended).map(({ rule }) => rule);
}

function ruleKey(rule: Rule): string {
  return JSON.stringify([rule.surface, rule.pattern]);
}
