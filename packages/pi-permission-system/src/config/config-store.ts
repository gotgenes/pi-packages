import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { DebugReviewLogger } from "#src/logging/session-logger";
import {
  type DeclaredCommandEffects,
  detectShadowedCommandEffects,
  detectWrapperCommandEffects,
  NO_DECLARED_COMMAND_EFFECTS,
} from "./command-effects-config";
import { writeConfigValues } from "./config-file-writer";
import type { ConfigIssueSource } from "./config-issue-reporter";
import {
  type ConfigFileSource,
  type ConfigFileStamp,
  findLegacyPolicyFiles,
  loadAndMergeConfigs,
} from "./config-loader";
import { getGlobalConfigDir, getGlobalLocalConfigPath } from "./config-paths";
import { buildResolvedConfigLogEntry } from "./config-reporter";
import {
  DEFAULT_EXTENSION_CONFIG,
  normalizePermissionSystemConfig,
  type ReadonlyExtensionConfig,
  RUNTIME_KNOB_KEYS,
  type RuntimeKnobValues,
} from "./extension-config";
import type { ResolvedPolicyPaths } from "./policy-loader";

/** Where a refresh points the store: the session's cwd and its trust decision. */
interface LoadTarget {
  readonly cwd: string | undefined;
  readonly projectTrusted: boolean;
}

/** Read-only view of the current config — for consumers that only read. */
export interface ConfigReader {
  current(): ReadonlyExtensionConfig;
}

/**
 * Narrow subset of `ConfigStore` that `PermissionSession` depends on.
 *
 * Using an interface rather than the concrete class avoids private-member
 * coupling between the class and test doubles.
 */
export interface SessionConfigStore extends ConfigReader {
  refresh(cwd: string | undefined, projectTrusted: boolean): void;
  logResolvedPaths(cwd?: string): void;
  /** The `commandEffects` declarations the last {@link refresh} loaded, scope stamped. */
  declaredCommandEffects(): DeclaredCommandEffects;
}

/**
 * Narrow subset of `ConfigStore` for the `/permission-system:settings` command.
 *
 * Using an interface rather than the concrete class avoids private-member
 * coupling between the class and test doubles.
 */
export interface CommandConfigStore extends ConfigReader {
  /** Persist the given runtime knobs, and only those; `true` when written. */
  save(
    knobs: Partial<RuntimeKnobValues>,
    ctx: ExtensionCommandContext,
  ): boolean;
}

/** Narrow view of the manager's resolved policy paths (for `logResolvedPaths`). */
export interface ResolvedPolicyPathProvider {
  getResolvedPolicyPaths(): ResolvedPolicyPaths;
}

export interface ConfigStoreDeps {
  agentDir: string;
  /** The reader `FilePolicyLoader` shares, so the settings and the policy derive from one parse. */
  configFiles: ConfigFileSource;
  policyPaths: ResolvedPolicyPathProvider;
  logger: DebugReviewLogger;
  /** The pure-reader core's words, which a `commandEffects` declaration cannot override. */
  coreCommandWords: ReadonlySet<string>;
  /** The wrapper command names, whose arguments no `commandEffects` declaration describes. */
  wrapperCommandWords: ReadonlySet<string>;
}

/**
 * Owns the mutable extension config and the operations that read/write it.
 *
 * Replaces the three `(runtime, …)` config free functions
 * (`refreshExtensionConfig`, `saveExtensionConfig`, `logResolvedConfigPaths`)
 * with methods that privately own `config` and the issue list the last load
 * produced.
 *
 * Implements {@link ConfigReader} so consumers that only read the current config
 * can depend on the narrow interface rather than the full class.
 */
export class ConfigStore
  implements SessionConfigStore, CommandConfigStore, ConfigIssueSource
{
  private config: ReadonlyExtensionConfig;
  private configIssues: readonly string[] = [];
  // Constraint: held beside the runtime config rather than on it. `refresh()`
  // rebuilds the config through `normalizePermissionSystemConfig`, which would
  // drop it.
  private declared: DeclaredCommandEffects = NO_DECLARED_COMMAND_EFFECTS;
  // Where the last refresh pointed the store, and the files that load read at
  // the stamps it read them; empty until the first refresh.
  private target: LoadTarget | null = null;
  private sources: readonly ConfigFileStamp[] = [];

  constructor(private readonly deps: ConfigStoreDeps) {
    this.config = { ...DEFAULT_EXTENSION_CONFIG };
  }

  /**
   * Return the current extension config. Constraint: every read reloads first
   * when a config file the last load read has changed since, so an edit is in
   * effect at the next read (ADR 0016 K7), as the rules' per-check stamp
   * already is.
   */
  current(): ReadonlyExtensionConfig {
    this.ensureFresh();
    return this.config;
  }

  /**
   * The user's `commandEffects` declarations, each stamped with the scope
   * that declared it; fresh as {@link current} is.
   */
  declaredCommandEffects(): DeclaredCommandEffects {
    this.ensureFresh();
    return this.declared;
  }

  /**
   * What is wrong with the config as of the last {@link refresh}.
   *
   * Every issue `loadAndMergeConfigs` collects: a legacy-file notice, a zod
   * field violation, and the cross-cutting detectors (a permissive bash
   * fallback, a deprecated preview cap, a refused dialog-key binding).
   *
   * This store answers; `ConfigIssueReporter` decides whether the operator has
   * heard it yet (#933). Not to be confused with
   * `PermissionResolver.getPolicyIssues(agentName?)`, which answers for the
   * *policy* files rather than the extension config.
   */
  getConfigIssues(): readonly string[] {
    this.ensureFresh();
    return this.configIssues;
  }

  /**
   * Reload merged config from disk.
   *
   * `cwd` scopes the project-level lookup; omit it when no session cwd is
   * known yet (the factory-time priming load).
   * When `projectTrusted` is `false`, the project scope is withheld so an
   * untrusted repository's runtime config (`authorizerChain`,
   * `permissionReviewLog`, …) cannot loosen the operator's global config (#644).
   *
   * Constraint: takes no `ExtensionContext`. A load that holds one acquires UI
   * side effects it cannot honor when there is no session yet, which is how a
   * config warning came to be recorded as delivered without being shown
   * (#933). `ConfigIssueReporter` tells the operator; this reads files and
   * answers questions about them.
   *
   * Constraint: always loads, even over unchanged files, so a legacy-file
   * notice and a trust change are seen at least once per prompt; between
   * refreshes the reads follow the files' stamps.
   */
  refresh(cwd: string | undefined, projectTrusted: boolean): void {
    this.target = { cwd, projectTrusted };
    this.derive(this.target);
  }

  /** Reload when a config file the last load read has changed since. */
  private ensureFresh(): void {
    if (this.target === null) return;
    const { configFiles } = this.deps;
    const changed = this.sources.some(
      ({ path, stamp }) => configFiles.stamp(path) !== stamp,
    );
    if (changed) this.derive(this.target);
  }

  /**
   * Load the config for `target` and take it as current.
   *
   * Constraint: every field is assigned before the `config.loaded` debug write.
   * The logger reads `current()` back while it writes, and must find the store
   * fresh rather than load again.
   */
  private derive({ cwd, projectTrusted }: LoadTarget): void {
    const mergeResult = loadAndMergeConfigs(
      this.deps.configFiles,
      this.deps.agentDir,
      cwd ?? "",
      { includeProjectScope: projectTrusted },
    );
    const runtimeConfig = normalizePermissionSystemConfig(mergeResult.merged);
    this.config = runtimeConfig;
    this.declared = mergeResult.declaredCommandEffects;
    this.sources = mergeResult.sources;

    const ignoredDeclarations = [
      detectShadowedCommandEffects(this.declared, this.deps.coreCommandWords),
      detectWrapperCommandEffects(this.declared, this.deps.wrapperCommandWords),
    ].filter((issue) => issue !== undefined);
    this.configIssues = [...mergeResult.issues, ...ignoredDeclarations];

    const warning =
      mergeResult.issues.length > 0 ? mergeResult.issues.join("\n") : undefined;

    this.deps.logger.debug("config.loaded", {
      warning: warning ?? null,
      debugLog: runtimeConfig.debugLog,
      permissionReviewLog: runtimeConfig.permissionReviewLog,
      projectTrusted,
    });
  }

  /**
   * Save the given runtime knobs to the global `config.local.json`. Constraint:
   * a `config.json` is never machine-written (ADR 0016 §4). Constraint: only
   * the knobs given are written, so a knob another scope set is never copied
   * there. The write changes the file's stamp, so the next read reloads the
   * config from it: a knob a trusted project also sets keeps the project's
   * value.
   *
   * Returns whether the file was written; a failure has already been
   * reported to the operator through `ctx`.
   */
  save(
    knobs: Partial<RuntimeKnobValues>,
    ctx: ExtensionCommandContext,
  ): boolean {
    const path = getGlobalLocalConfigPath(this.deps.agentDir);
    // Constraint: skip an absent knob. An `undefined` value would delete its
    // key from the file.
    const written: Partial<RuntimeKnobValues> = {};
    for (const key of RUNTIME_KNOB_KEYS) {
      const value = knobs[key];
      if (value !== undefined) written[key] = value;
    }

    // Constraint: the root is the file's own directory. The operator owns
    // everything under the agent directory, links included, so only a link at
    // the file itself (which the write would replace) is refused.
    const result = writeConfigValues(
      { path, root: getGlobalConfigDir(this.deps.agentDir) },
      written,
    );
    if (result.kind === "misplaced") {
      ctx.ui.notify(
        `Refusing to save permission-system settings: ${result.message} Nothing was written.`,
        "error",
      );
      return false;
    }
    if (result.kind === "refused") {
      ctx.ui.notify(refusalNotice(path, result.issues), "error");
      return false;
    }
    if (result.kind === "failed" || result.kind === "restored") {
      ctx.ui.notify(
        `Failed to save permission-system config at '${path}': ${result.message}`,
        "error",
      );
      return false;
    }

    this.deps.logger.debug("config.saved", { ...written });
    return true;
  }

  /**
   * Write the resolved config path set to the review and debug logs.
   *
   * Equivalent to `logResolvedConfigPaths(runtime)`.
   */
  logResolvedPaths(cwd?: string): void {
    const policyPaths = this.deps.policyPaths.getResolvedPolicyPaths();
    const legacy = findLegacyPolicyFiles(this.deps.agentDir, cwd);
    const entry = buildResolvedConfigLogEntry({
      policyPaths,
      legacyGlobalPolicyDetected: legacy.global !== undefined,
      legacyProjectPolicyDetected: legacy.project !== undefined,
    });
    this.deps.logger.review(
      "config.resolved",
      entry as unknown as Record<string, unknown>,
    );
    this.deps.logger.debug(
      "config.resolved",
      entry as unknown as Record<string, unknown>,
    );
  }
}

function refusalNotice(path: string, issues: readonly string[]): string {
  const listed = issues.map((issue) => `- ${issue}`).join("\n");
  return `Refusing to save permission-system settings: '${path}' has problems a save would overwrite. Fix them by hand, then try again:\n${listed}`;
}
