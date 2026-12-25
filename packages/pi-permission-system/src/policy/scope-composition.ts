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

/** The universal fallback and the policy file that set it. */
export interface UniversalFallback {
  action: PermissionState;
  origin: DefaultRuleOrigin;
}

/** The config layer composed from the scopes in precedence order. */
export interface ComposedScopes {
  /**
   * Config-layer rules, each scope's placed after the scopes before it. A
   * redefined `(surface, pattern)` appears once, at the position of the rule
   * that redefines it (ADR 0016 §2). Includes each scope's relocated Pi MCP
   * tool keys, placed after that scope's own rules.
   */
  rules: Ruleset;
  /**
   * The same composition over the rules as written, before relocation — the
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
 * Constraint: see constraints.md, "Both permission merges agree on catch-alls".
 */
export function composeScopes(
  scopes: readonly Pick<PolicyScope, "name" | "config" | "file">[],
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

  return {
    rules: withoutRedefined(rules),
    writtenRules: withoutRedefined(writtenRules),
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
 */
function withoutRedefined(rules: Ruleset): Ruleset {
  const redefined = new Set<string>();
  const kept: Ruleset = [];
  for (const rule of rules.toReversed()) {
    const key = ruleKey(rule);
    if (redefined.has(key)) continue;
    redefined.add(key);
    kept.push(rule);
  }
  return kept.reverse();
}

function ruleKey(rule: Rule): string {
  return JSON.stringify([rule.surface, rule.pattern]);
}
