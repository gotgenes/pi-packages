import { join } from "node:path";
import type { ResolvedAccessIntent } from "#src/access-intent/access-intent";
import {
  type NormalizedInput,
  normalizeBashCommand,
  normalizeInput,
} from "#src/access-intent/input-normalizer";
import { surfaceFamilyOf } from "#src/access-intent/path-surfaces";
import { classifyToolKind } from "#src/access-intent/tool-kind";
import { ConfigFileReader } from "#src/config/config-file-reader";
import type { ConfigFileSource } from "#src/config/config-loader";
import {
  getGlobalAgentsDir,
  getGlobalConfigPath,
  getProjectAgentsDir,
  getProjectConfigPath,
} from "#src/config/config-paths";
import {
  FilePolicyLoader,
  type PolicyLoader,
  type PolicyLoaderOptions,
  type ResolvedPolicyPaths,
} from "#src/config/policy-loader";
import { type PathFlavor, posixPathFlavor } from "#src/path/path-flavor";
import type { PermissionCheckResult, PermissionState } from "#src/types";
import {
  denyPatternsCoveredBy,
  evaluate,
  evaluateAnyValue,
  evaluateWithSessionLayer,
  floorAllowsToAsk,
  isSurfaceFullyDenied,
  type Rule,
  type RuleMatch,
  type Ruleset,
  type ScopeName,
} from "./rule";
import { NO_SUSPENSION, type RuleSuspension } from "./rule-suspension";
import { listRulesInEffect, type RuleInEffect } from "./rules-in-effect";
import { type ComposedRule, composeScopes } from "./scope-composition";
import {
  composeRuleset,
  synthesizeBaseline,
  synthesizeDefaults,
} from "./synthesize";

const SPECIAL_PERMISSION_KEYS = new Set(["external_directory", "path"]);

/** Universal fallback when permission["*"] is absent from all scopes. */
const DEFAULT_UNIVERSAL_FALLBACK: PermissionState = "ask";

type FileCacheEntry<TValue> = {
  stamp: string;
  value: TValue;
};

type ResolvedPermissions = {
  /**
   * Fully composed ruleset: synthesized defaults → baseline → config, without
   * the suspended rules. Session rules are appended at call-time inside
   * check().
   */
  composedRules: Ruleset;
  /** What `composedRules` would be were nothing suspended. */
  rulesAsWritten: Ruleset;
  /** The composed ruleset with each suspended rule in its place, for listing. */
  composedEntries: ComposedRule[];
  /**
   * Non-global scopes whose config file failed to load or validate. When
   * non-empty the composed ruleset has been floored allow→ask (#646); the
   * names also drive the fail-closed notice in {@link getPolicyIssues}.
   */
  failClosedScopes: ScopeName[];
  /**
   * What is wrong with each scope's file that no other reporter delivers,
   * each prefixed with the file's name, lowest precedence first.
   */
  scopeIssues: string[];
  /**
   * Top-level permission keys naming Pi MCP tools, relocated onto the `mcp`
   * surface; they drive the port notice in {@link getPolicyIssues}.
   */
  legacyMcpToolKeys: string[];
};

/**
 * Narrow interface for session-scoped permission checking.
 * `PermissionSession` depends on this — not the full concrete class — so
 * test mocks can satisfy it without an `as unknown as PermissionManager` cast.
 */
export interface ScopedPermissionManager {
  configureForCwd(cwd: string | undefined | null): void;
  /**
   * Unified resolution entry point (Phase 6 Step 6, #478).
   *
   * Replaces the former `checkPermission` + `checkPathPolicy` method pair with
   * a single dispatched call, making it structurally impossible to stub one
   * method and forget the other (the #393 false-green class).
   */
  check(
    intent: ResolvedAccessIntent,
    sessionRules?: Ruleset,
  ): PermissionCheckResult;
  /**
   * The rule that would decide `intent` were nothing suspended, and whether it
   * is suspended.
   */
  ruleDecidingAsWritten(
    intent: ResolvedAccessIntent,
    sessionRules?: Ruleset,
  ): ComposedRule;
  getToolPermission(toolName: string, agentName?: string): PermissionState;
  isToolFullyDenied(toolName: string, agentName?: string): boolean;
  denyPatternsCoveredBy(
    surface: string,
    spellings: readonly string[],
    agentName?: string,
  ): string[];
  getPolicyIssues(agentName?: string): string[];
  rulesInEffect(sessionRules: Ruleset, agentName?: string): RuleInEffect[];
}

export interface PermissionManagerOptions {
  policyLoader?: PolicyLoader;
  /**
   * Pi agent directory.  When provided, the manager derives all loader paths
   * from this value and supports {@link PermissionManager.configureForCwd}.
   */
  agentDir?: string;
  /**
   * Resolved path-language flavor, injected from the composition root, that
   * decides whether path-surface rule matching folds case (and separators) on
   * Windows. Defaults to the POSIX flavor; production always supplies the real
   * platform's flavor.
   */
  flavor?: PathFlavor;
  /**
   * Where the policy's config files are parsed, when the manager derives its
   * loader from `agentDir`. Production passes the reader `ConfigStore` shares.
   */
  configFiles?: ConfigFileSource;
  /** Which config rules the session suspended; none by default. */
  suspension?: RuleSuspension;
}

export class PermissionManager implements ScopedPermissionManager {
  private readonly agentDir: string | undefined;
  private readonly flavor: PathFlavor;
  private readonly configFiles: ConfigFileSource;
  private readonly suspension: RuleSuspension;
  private loader: PolicyLoader;
  private readonly resolvedPermissionsCache = new Map<
    string,
    FileCacheEntry<ResolvedPermissions>
  >();

  constructor(options: PermissionManagerOptions = {}) {
    this.agentDir = options.agentDir;
    this.flavor = options.flavor ?? posixPathFlavor;
    this.configFiles = options.configFiles ?? new ConfigFileReader();
    this.suspension = options.suspension ?? NO_SUSPENSION;
    this.loader =
      options.policyLoader ??
      new FilePolicyLoader(
        options.agentDir !== undefined
          ? derivePolicyLoaderOptions(
              options.agentDir,
              undefined,
              this.configFiles,
            )
          : { configFiles: this.configFiles },
      );
  }

  /**
   * Rebuild the policy loader for a new working directory and clear the
   * resolved-permissions cache.
   *
   * When `agentDir` was not provided at construction (a manager over an
   * injected `policyLoader`), only the cache is cleared.
   */
  configureForCwd(cwd: string | undefined | null): void {
    if (this.agentDir !== undefined) {
      this.loader = new FilePolicyLoader(
        derivePolicyLoaderOptions(this.agentDir, cwd, this.configFiles),
      );
    }
    this.resolvedPermissionsCache.clear();
  }

  /**
   * What composing `agentName`'s policy revealed: what is wrong with an agent
   * definition file (`'<file>': <issue>`), then the fail-closed notice for a
   * rejected non-global scope and the port notice for relocated MCP tool keys.
   * Recomputed on every resolve, so a notice disappears once its cause is
   * fixed.
   *
   * Constraint: a config file's own schema errors are not listed here.
   * `ConfigStore` reads the same parse of the same files and owns reporting
   * them, so listing them here too showed the operator each one twice (#953).
   */
  getPolicyIssues(agentName?: string): string[] {
    const { failClosedScopes, scopeIssues, legacyMcpToolKeys } =
      this.resolvePermissions(agentName);
    const issues: string[] = [...scopeIssues];
    if (failClosedScopes.length > 0) {
      issues.push(
        `Invalid ${failClosedScopes.join(", ")} configuration detected — ` +
          `failing closed: 'allow' rules are clamped to 'ask' for this session ` +
          `until the configuration is corrected.`,
      );
    }
    if (legacyMcpToolKeys.length > 0) {
      issues.push(formatMcpToolKeyPortNotice(legacyMcpToolKeys));
    }
    return issues;
  }

  getResolvedPolicyPaths(): ResolvedPolicyPaths {
    return this.loader.getResolvedPolicyPaths();
  }

  private resolvePermissions(agentName?: string): ResolvedPermissions {
    const cacheKey = agentName ?? "__global__";
    // Constraint: the suspension's revision is part of the stamp. Without it a
    // restored deny would stay lifted until a policy file next changed.
    const stamp = JSON.stringify([
      this.loader.getCacheStamp(agentName),
      this.suspension.revision,
    ]);
    const cached = this.resolvedPermissionsCache.get(cacheKey);
    if (cached?.stamp === stamp) {
      return cached.value;
    }

    const scopes = this.loader.loadScopes(agentName);
    const composed = composeScopes(scopes, this.suspension);
    const asWritten = composeScopes(scopes);

    // The universal "*" feeds synthesizeDefaults() only — it is not a config
    // rule, so extension tools fall through to source:"default".
    const universalFallback = composed.universalFallback ?? {
      action: DEFAULT_UNIVERSAL_FALLBACK,
      origin: { layer: "default" },
    };

    const defaults = synthesizeDefaults(
      universalFallback.action,
      universalFallback.origin,
    );
    // The baseline reads the rules before relocation, so a relocated `allow` on
    // one Pi MCP tool does not newly open the proxy's discovery targets.
    const baseline = synthesizeBaseline(composed.writtenRules);

    // Fail closed when a flooring scope's config is invalid: floor every
    // `allow` (including one inherited from a lower scope) to `ask` so a
    // higher scope meant to tighten policy cannot silently fail open (#646).
    const failClosedScopes = scopes
      .filter(
        (scope) => scope.floorsWhenInvalid && scope.config.invalid === true,
      )
      .map((scope) => scope.name);

    const floor = (rules: Ruleset): Ruleset =>
      failClosedScopes.length > 0 ? floorAllowsToAsk(rules) : rules;
    const composedEntries = [
      ...[...defaults, ...baseline].map((rule) => ({ rule, suspended: false })),
      ...composed.entries,
    ].flatMap(({ rule, suspended }) =>
      floor([rule]).map((floored) => ({ rule: floored, suspended })),
    );

    const scopeIssues = scopes.flatMap((scope) =>
      scope.file === null
        ? []
        : (scope.config.issues ?? []).map(
            (issue) => `'${scope.file}': ${issue}`,
          ),
    );

    const value: ResolvedPermissions = {
      composedRules: floor(composeRuleset(defaults, baseline, composed.rules)),
      rulesAsWritten: floor(
        composeRuleset(
          defaults,
          synthesizeBaseline(asWritten.writtenRules),
          asWritten.rules,
        ),
      ),
      composedEntries,
      failClosedScopes,
      scopeIssues,
      legacyMcpToolKeys: [...new Set(composed.relocatedMcpToolKeys)],
    };
    this.resolvedPermissionsCache.set(cacheKey, { stamp, value });
    return value;
  }

  /**
   * Every rule in effect for `agentName` with `sessionRules`, in evaluation
   * order: the composed rules (the fail-closed floor applied), a suspended one
   * in the place it would hold, then the session rules (see
   * {@link listRulesInEffect}).
   */
  rulesInEffect(sessionRules: Ruleset, agentName?: string): RuleInEffect[] {
    const { composedEntries } = this.resolvePermissions(agentName);
    return listRulesInEffect(composedEntries, sessionRules, this.flavor);
  }

  /**
   * Get the tool-level permission state for a tool, without considering
   * command-level rules. Used for tool injection decisions.
   */
  getToolPermission(toolName: string, agentName?: string): PermissionState {
    const { composedRules } = this.resolvePermissions(agentName);
    const name = toolName.trim();
    if (classifyToolKind(name) === "mcp-tool") {
      return this.resolvePiMcpTool(name, composedRules);
    }
    // Every other surface (special, bash, mcp, skill, path-bearing, and
    // extension tools) resolves its tool-level state identically: evaluate the
    // surface name against the "*" catch-all value.
    return evaluate(name, "*", composedRules, this.flavor).action;
  }

  /**
   * Whether every value under a tool's surface resolves to `deny`.
   *
   * This is the question tool exposure asks, and it is not
   * {@link PermissionManager.getToolPermission} — that reports the surface's
   * catch-all, so `bash: {"*": "deny", "git *": "ask"}` reads as `deny` even
   * though `git status` would be asked about (#815).
   *
   * Reads the same composed rules the catch-all query does, so it inherits the
   * fail-closed floor. That does not matter: the floor touches only `allow`, so
   * it cannot create or remove the `deny` this answer turns on.
   */
  isToolFullyDenied(toolName: string, agentName?: string): boolean {
    const { composedRules } = this.resolvePermissions(agentName);
    const name = toolName.trim();
    if (classifyToolKind(name) === "mcp-tool") {
      return this.resolvePiMcpTool(name, composedRules) === "deny";
    }
    return isSurfaceFullyDenied(name, composedRules, this.flavor);
  }

  /**
   * The config `deny` patterns on `surface` that a session pattern, given its
   * `spellings`, would cover, under the composed policy for `agentName` (see
   * {@link denyPatternsCoveredBy}).
   */
  denyPatternsCoveredBy(
    surface: string,
    spellings: readonly string[],
    agentName?: string,
  ): string[] {
    const { composedRules } = this.resolvePermissions(agentName);
    return denyPatternsCoveredBy(
      surface,
      spellings,
      composedRules,
      this.flavor,
    );
  }

  /**
   * The action a Pi MCP tool resolves to on the `mcp` surface.
   *
   * Its candidates come from its name alone, never its input, so this one
   * answer is both its tool-level state and whether it is fully denied.
   */
  private resolvePiMcpTool(
    toolName: string,
    composedRules: Ruleset,
  ): PermissionState {
    const { surface, values } = normalizeInput(
      toolName,
      undefined,
      this.loader.getConfiguredMcpServerNames(),
    );
    return evaluateAnyValue(surface, values, composedRules, this.flavor).rule
      .action;
  }

  /**
   * Unified resolution entry point — dispatches on intent kind.
   *
   * `"tool"` → normalizes raw input through `normalizeInput` (bash, skill, mcp,
   * extension surfaces). Path-bearing surfaces arrive as `"path-values"` via
   * the access-path gate (#502) or service/RPC builder (#503).
   * `"path-values"` → evaluates the precomputed values directly.
   * `"bash-command"` → evaluates a bash command unit and its spellings as
   * aliases through `normalizeBashCommand`.
   *
   * Constraint: the manager stays string-based. It consumes
   * `ResolvedAccessIntent` (`tool | path-values | bash-command`) and never
   * imports `AccessPath`. This deliberate boundary is formalized in ADR-0002
   * (`docs/decisions/0002-path-values-string-boundary.md`) and guarded by a
   * `no-restricted-imports` lint rule on this file.
   */
  check(
    intent: ResolvedAccessIntent,
    sessionRules?: Ruleset,
  ): PermissionCheckResult {
    const { composedRules } = this.resolvePermissions(intent.agentName);
    const { surface, values, resultExtras } = this.lookupOf(intent);
    const match = evaluateWithSessionLayer(
      surface,
      values,
      composedRules,
      sessionRules ?? [],
      this.flavor,
    );
    if (intent.kind === "tool") {
      return shapeCheckResult(
        match,
        surface,
        resultExtras,
        intent.surface.trim(),
        intent.surface,
      );
    }
    const result = shapeCheckResult(
      match,
      surface,
      resultExtras,
      surface,
      surface,
    );
    // `values[0]` is the unit as typed, and the evaluator reports the first
    // value the winning rule matches, so any other value is a spelling the
    // typed text did not match.
    return intent.kind === "path-values" || match.value === values[0]
      ? result
      : { ...result, matchedSpelling: match.value };
  }

  ruleDecidingAsWritten(
    intent: ResolvedAccessIntent,
    sessionRules?: Ruleset,
  ): ComposedRule {
    const { rulesAsWritten } = this.resolvePermissions(intent.agentName);
    const { surface, values } = this.lookupOf(intent);
    const { rule } = evaluateWithSessionLayer(
      surface,
      values,
      rulesAsWritten,
      sessionRules ?? [],
      this.flavor,
    );
    return { rule, suspended: this.suspension.isSuspended(rule) };
  }

  /** The surface and candidate values `intent` is evaluated with. */
  private lookupOf(intent: ResolvedAccessIntent): NormalizedInput {
    switch (intent.kind) {
      case "path-values":
        return {
          surface: intent.surface,
          values: intent.values.length > 0 ? [...intent.values] : ["*"],
          resultExtras: {},
        };
      case "bash-command":
        return normalizeBashCommand(intent.command, intent.spellings);
      case "tool":
        return normalizeInput(
          intent.surface.trim(),
          intent.input,
          this.loader.getConfiguredMcpServerNames(),
        );
    }
  }
}

/**
 * Shape the rule that decided a check into its result.
 *
 * Constraint: every surface resolves through {@link evaluateWithSessionLayer}.
 * A composed `deny` is final, otherwise a rule's position decides, and the
 * candidate list only determines which name the decision is reported under.
 * Shared by every branch of {@link PermissionManager.check}.
 */
function shapeCheckResult(
  { rule, value }: RuleMatch,
  surface: string,
  resultExtras: Record<string, unknown>,
  normalizedToolName: string,
  toolName: string,
): PermissionCheckResult {
  // For MCP, replace the normalizer's fallback target with the actual
  // matched candidate value so PermissionCheckResult.target is accurate.
  const extras =
    classifyToolKind(surface) === "mcp"
      ? { ...resultExtras, target: value }
      : resultExtras;

  return {
    toolName,
    state: rule.action,
    reason: rule.reason,
    matchedPattern:
      rule.origin.layer === "config" || rule.origin.layer === "session"
        ? rule.pattern
        : undefined,
    source: deriveSource(rule, normalizedToolName),
    origin: rule.origin,
    ...(rule.floor === undefined ? {} : { ruleFloor: rule.floor }),
    ...extras,
  };
}

const MCP_TOOL_KEY_MIGRATION_GUIDE =
  "https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/migration/1001-pi-mcp-tools-on-mcp-surface.md";

/** The notice asking the operator to move top-level `mcp__…` keys under `mcp`. */
function formatMcpToolKeyPortNotice(keys: readonly string[]): string {
  const named = keys.map((key) => `"${key}"`).join(", ");
  return (
    `Top-level permission keys naming Pi MCP tools are applied as "mcp" rules: ${named}. ` +
    `Move them under "mcp" — see ${MCP_TOOL_KEY_MIGRATION_GUIDE}`
  );
}

/**
 * Derive `PolicyLoaderOptions` from an agentDir + an optional cwd.
 * Setting agentsDir explicitly from agentDir removes the hidden
 * `getAgentDir()` env-read that FilePolicyLoader's default would perform.
 */
function derivePolicyLoaderOptions(
  agentDir: string,
  cwd: string | undefined | null,
  configFiles: ConfigFileSource,
): PolicyLoaderOptions {
  return {
    configFiles,
    globalConfigPath: getGlobalConfigPath(agentDir),
    agentsDir: getGlobalAgentsDir(agentDir),
    projectGlobalConfigPath: cwd ? getProjectConfigPath(cwd) : undefined,
    projectAgentsDir: cwd ? getProjectAgentsDir(cwd) : undefined,
    // Pi's built-in MCP reads these two files (`extensions/mcp/config.ts`).
    globalMcpConfigPath: join(agentDir, "mcp.json"),
    projectMcpConfigPath: cwd ? join(cwd, ".pi", "mcp.json") : undefined,
  };
}

/**
 * Map a matched rule + tool name to the correct PermissionCheckResult.source.
 *
 * Mirrors the source-derivation logic from the former per-branch
 * permission-check implementation:
 *
 * - session          → "session" (always, all surfaces)
 * - mcp + default    → "default"
 * - mcp + other      → "mcp" (the proxy and Pi MCP tools alike)
 * - special          → "special" (always)
 * - skill            → "skill" (always)
 * - bash             → "bash" (always)
 * - built-in tool    → "tool" (always)
 * - extension tool   → "default" when default layer, "tool" otherwise
 */
function deriveSource(
  rule: Rule,
  toolName: string,
): PermissionCheckResult["source"] {
  if (rule.origin.layer === "session") return "session";
  // Family membership, so a directional surface keeps reporting "special".
  if (SPECIAL_PERMISSION_KEYS.has(surfaceFamilyOf(toolName))) return "special";

  switch (classifyToolKind(toolName)) {
    case "mcp":
    case "mcp-tool":
      return rule.origin.layer === "default" ? "default" : "mcp";
    case "skill":
      return "skill";
    case "bash":
      return "bash";
    case "path":
      // Built-in path-bearing tools (read/write/edit/grep/find/ls).
      return "tool";
    case "extension":
      // Extension tools distinguish a synthesized-default match from a rule.
      return rule.origin.layer === "default" ? "default" : "tool";
  }
}

// Re-export types that external modules import from this file.
export type {
  PolicyLoader,
  ResolvedPolicyPaths,
} from "#src/config/policy-loader";
