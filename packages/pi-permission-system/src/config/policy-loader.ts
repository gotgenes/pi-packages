import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ScopeName } from "#src/policy/rule";
import type { ScopeConfig } from "#src/types";
import { toRecord } from "#src/value-guards";
import { parseAgentFrontmatter } from "./agent-frontmatter";
import { ConfigFileReader, fileStamp } from "./config-file-reader";
import { type ConfigFileSource, stripJsonComments } from "./config-loader";
import {
  getGlobalAgentsDir,
  getGlobalConfigPath,
  getLocalConfigPathBeside,
} from "./config-paths";

// ---------------------------------------------------------------------------
// MCP server-name reading helpers
// ---------------------------------------------------------------------------

function readConfiguredMcpServerNamesFromConfigPath(
  configPath: string,
): string[] {
  try {
    const raw = readFileSync(configPath, "utf-8");
    const parsed = JSON.parse(stripJsonComments(raw)) as unknown;
    const root = toRecord(parsed);
    const serverRecord = toRecord(root.mcpServers ?? root["mcp-servers"]);

    return Object.keys(serverRecord)
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
  } catch {
    return [];
  }
}

function getConfiguredMcpServerNamesFromPaths(
  paths: readonly string[],
): string[] {
  const seen = new Set<string>();

  for (const path of paths) {
    for (const name of readConfiguredMcpServerNamesFromConfigPath(path)) {
      seen.add(name);
    }
  }

  return [...seen].sort(
    (left, right) => right.length - left.length || left.localeCompare(right),
  );
}

// ---------------------------------------------------------------------------
// Resolved policy paths
// ---------------------------------------------------------------------------

/**
 * Where one config scope is read from, and whether that place exists. An
 * agent scope names its directory: which agent's file loads is decided per
 * check, not here.
 */
export interface ResolvedScopePath {
  readonly name: ScopeName;
  /** `null` when the scope has no location (no project is configured). */
  readonly path: string | null;
  readonly exists: boolean;
}

/** Every config scope's location, lowest precedence first. */
export type ResolvedPolicyPaths = readonly ResolvedScopePath[];

// ---------------------------------------------------------------------------
// PolicyLoader interface
// ---------------------------------------------------------------------------

/**
 * One config scope's contribution to an agent's policy.
 *
 * `file` is the policy file the scope is read from, present or not. A scope
 * with no location (no project is configured, no agent is running) has no file.
 * Constraint: such a scope holds nothing, by construction, so a scope holding
 * rules always names the file they came from.
 */
export type PolicyScope = {
  readonly name: ScopeName;
  /**
   * Whether an invalid file at this scope floors the composed policy
   * `allow`→`ask` (#646). False for a scope nothing is inherited beneath.
   */
  readonly floorsWhenInvalid: boolean;
} & (
  | { readonly file: string; readonly config: ScopeConfig }
  | { readonly file: null; readonly config: EmptyScopeConfig }
);

/** The config of a scope with no location: no rules, never invalid. */
type EmptyScopeConfig = { readonly [K in keyof ScopeConfig]?: undefined };

/**
 * Abstraction over file I/O for loading permission policy from disk.
 *
 * Constraint: `policy/` never reads a file itself; what it composes comes
 * through here.
 *
 * Implementations handle caching, path resolution, and marking a rejected
 * scope `invalid`.  `PermissionManager` depends on this interface so that
 * merge + evaluation logic can be tested with an in-memory stub.
 */
export interface PolicyLoader {
  /** The config scopes for `agentName`, lowest precedence first. */
  loadScopes(agentName?: string): readonly PolicyScope[];
  getConfiguredMcpServerNames(): readonly string[];
  /** Combined mtime stamp for cache invalidation. */
  getCacheStamp(agentName?: string): string;
  /** Where each scope is read from, for the `config.resolved` log entry. */
  getResolvedPolicyPaths(): ResolvedPolicyPaths;
}

// ---------------------------------------------------------------------------
// Default path factories (deferred until call-time, not module scope)
// ---------------------------------------------------------------------------

function defaultGlobalConfigPath(): string {
  return getGlobalConfigPath(getAgentDir());
}
function defaultAgentsDir(): string {
  return getGlobalAgentsDir(getAgentDir());
}
function defaultGlobalMcpConfigPath(): string {
  return join(getAgentDir(), "mcp.json");
}

// ---------------------------------------------------------------------------
// File cache helper type
// ---------------------------------------------------------------------------

type FileCacheEntry<TValue> = {
  stamp: string;
  value: TValue;
};

// ---------------------------------------------------------------------------
// FilePolicyLoader options
// ---------------------------------------------------------------------------

export interface PolicyLoaderOptions {
  globalConfigPath?: string;
  agentsDir?: string;
  projectGlobalConfigPath?: string;
  projectAgentsDir?: string;
  globalMcpConfigPath?: string;
  /**
   * The project's `.pi/mcp.json`, read beside the global file the way Pi's
   * built-in MCP reads it. Set only for a trusted project: the manager derives
   * it from a cwd, and an untrusted project's cwd is withheld.
   */
  projectMcpConfigPath?: string;
  mcpServerNames?: readonly string[];
  /**
   * Where the config files are parsed. Production shares one reader with
   * `ConfigStore`, so both views of a file derive from one parse.
   */
  configFiles?: ConfigFileSource;
}

// ---------------------------------------------------------------------------
// FilePolicyLoader — the production implementation
// ---------------------------------------------------------------------------

/**
 * Production `PolicyLoader` that reads config files from disk with
 * mtime-based caching.
 */
export class FilePolicyLoader implements PolicyLoader {
  /**
   * Every scope source, lowest precedence first.
   *
   * Constraint: the scopes, the cache stamp, and the resolved-paths report all
   * map over this one array, so a scope added here cannot be left out of any of
   * them.
   */
  private readonly scopeSources: readonly ScopeSource[];
  private readonly globalMcpConfigPath: string;
  private readonly projectMcpConfigPath: string | null;
  private readonly configuredMcpServerNamesOverride: readonly string[] | null;

  private configuredMcpServerNamesCache: FileCacheEntry<
    readonly string[]
  > | null = null;

  constructor(options: PolicyLoaderOptions = {}) {
    const configFiles = options.configFiles ?? new ConfigFileReader();
    const globalPath = options.globalConfigPath ?? defaultGlobalConfigPath();
    const projectPath = options.projectGlobalConfigPath ?? null;
    // Constraint: a config file's issues are `ConfigStore`'s to report. It
    // reads the same parse, so carrying them here would report each twice
    // (#953).
    const configScope = (
      name: ScopeName,
      path: string | null,
      floorsWhenInvalid: boolean,
    ): ScopeSource =>
      new ScopeSource({
        name,
        floorsWhenInvalid,
        locator: new FixedFileLocator(path),
        reader: configFiles,
        issuesReportedElsewhere: true,
      });
    // Constraint: each agent scope gets its own reader. A definition file is
    // parsed for its frontmatter, never into the config-file parse
    // `ConfigStore` shares. Constraint: its scope carries its issues, since
    // nothing else reads an agent file.
    const agentScope = (name: ScopeName, dir: string | null): ScopeSource =>
      new ScopeSource({
        name,
        floorsWhenInvalid: true,
        locator: new AgentFileLocator(dir),
        reader: new ConfigFileReader(parseAgentFrontmatter),
        issuesReportedElsewhere: false,
      });
    // Constraint: every scope but the global `config.json` floors when invalid.
    // Global is the lowest precedence, so nothing more permissive is
    // inherited beneath it: an invalid global file does not floor. Each
    // machine-local file sits beside its scope's `config.json`, read after it.
    this.scopeSources = [
      configScope("global", globalPath, false),
      configScope("global-local", getLocalConfigPathBeside(globalPath), true),
      configScope("project", projectPath, true),
      configScope(
        "project-local",
        projectPath === null ? null : getLocalConfigPathBeside(projectPath),
        true,
      ),
      agentScope("agent", options.agentsDir ?? defaultAgentsDir()),
      agentScope("project-agent", options.projectAgentsDir ?? null),
    ];
    this.globalMcpConfigPath =
      options.globalMcpConfigPath ?? defaultGlobalMcpConfigPath();
    this.projectMcpConfigPath = options.projectMcpConfigPath ?? null;
    this.configuredMcpServerNamesOverride = options.mcpServerNames
      ? [
          ...new Set(
            options.mcpServerNames
              .map((name) => name.trim())
              .filter((name) => name.length > 0),
          ),
        ]
      : null;
  }

  // ── Scopes ───────────────────────────────────────────────────────────

  loadScopes(agentName?: string): readonly PolicyScope[] {
    return this.scopeSources.map((source) => source.scope(agentName));
  }

  // ── MCP server names ─────────────────────────────────────────────────

  getConfiguredMcpServerNames(): readonly string[] {
    if (this.configuredMcpServerNamesOverride) {
      return this.configuredMcpServerNamesOverride;
    }

    const paths = this.projectMcpConfigPath
      ? [this.globalMcpConfigPath, this.projectMcpConfigPath]
      : [this.globalMcpConfigPath];
    const stamp = paths.map((path) => `${path}:${fileStamp(path)}`).join("|");
    if (this.configuredMcpServerNamesCache?.stamp === stamp) {
      return this.configuredMcpServerNamesCache.value;
    }

    const value = getConfiguredMcpServerNamesFromPaths(paths);
    this.configuredMcpServerNamesCache = { stamp, value };
    return value;
  }

  // ── Cache stamp ───────────────────────────────────────────────────────

  getCacheStamp(agentName?: string): string {
    return this.scopeSources.map((source) => source.stamp(agentName)).join("|");
  }

  // ── Resolved paths ────────────────────────────────────────────────────

  getResolvedPolicyPaths(): ResolvedPolicyPaths {
    return this.scopeSources.map((source) => source.resolvedPath());
  }
}

// ---------------------------------------------------------------------------
// Scope sources
// ---------------------------------------------------------------------------

/** Which file holds a scope, for the running agent. */
interface ScopeFileLocator {
  /** The file to read, or `null` (no project configured, no agent running). */
  fileFor(agentName?: string): string | null;
  /** What the resolved-paths report names: the file, or the agents directory. */
  readonly location: string | null;
}

/** A scope held in one fixed file, whichever agent is running. */
class FixedFileLocator implements ScopeFileLocator {
  constructor(readonly location: string | null) {}

  fileFor(): string | null {
    return this.location;
  }
}

/**
 * A scope held in the running agent's definition file, one file per agent
 * name under a directory. The directory is what it reports: which agent's
 * file loads is decided per check.
 */
class AgentFileLocator implements ScopeFileLocator {
  constructor(readonly location: string | null) {}

  fileFor(agentName?: string): string | null {
    return this.location && agentName
      ? join(this.location, `${agentName}.md`)
      : null;
  }
}

interface ScopeSourceOptions {
  readonly name: ScopeName;
  /** Whether an invalid file at this scope floors the composed policy. */
  readonly floorsWhenInvalid: boolean;
  readonly locator: ScopeFileLocator;
  readonly reader: ConfigFileSource;
  /**
   * Whether another reader of the same parse reports the file's issues, so
   * the scope withholds them rather than have each reported twice.
   */
  readonly issuesReportedElsewhere: boolean;
}

/**
 * One config scope: the file its locator names, read through its reader with
 * caching. Constraint: a file that is present but rejected (unreadable,
 * unparseable, or schema-rejected) marks the scope `invalid`; an absent file,
 * or no file at all, is a plain empty scope.
 */
class ScopeSource {
  private readonly name: ScopeName;
  private readonly floorsWhenInvalid: boolean;
  private readonly locator: ScopeFileLocator;
  private readonly reader: ConfigFileSource;
  private readonly issuesReportedElsewhere: boolean;
  /** Keyed by the scope's file, on the stamp the reader parsed it at. */
  private readonly cache = new Map<string, FileCacheEntry<ScopeConfig>>();

  constructor(options: ScopeSourceOptions) {
    this.name = options.name;
    this.floorsWhenInvalid = options.floorsWhenInvalid;
    this.locator = options.locator;
    this.reader = options.reader;
    this.issuesReportedElsewhere = options.issuesReportedElsewhere;
  }

  scope(agentName?: string): PolicyScope {
    const { name, floorsWhenInvalid } = this;
    const file = this.locator.fileFor(agentName);
    if (file === null) {
      return { name, floorsWhenInvalid, file: null, config: {} };
    }
    return { name, floorsWhenInvalid, file, config: this.load(file) };
  }

  private load(file: string): ScopeConfig {
    // Constraint: keyed on the stamp the reader parsed at, so the two caches
    // cannot disagree about which version of the file this is.
    const { stamp, config, issues } = this.reader.read(file);
    const cached = this.cache.get(file);
    if (cached?.stamp === stamp) {
      return cached.value;
    }

    const value: ScopeConfig = {
      permission: config.permission,
      ...(issues.length > 0 ? { invalid: true } : {}),
      ...(issues.length > 0 && !this.issuesReportedElsewhere ? { issues } : {}),
    };

    this.cache.set(file, { stamp, value });
    return value;
  }

  /** The file's mtime stamp, for the loader's combined cache stamp. */
  stamp(agentName?: string): string {
    const file = this.locator.fileFor(agentName);
    return file === null ? "none" : this.reader.stamp(file);
  }

  resolvedPath(): ResolvedScopePath {
    const { location } = this.locator;
    return {
      name: this.name,
      path: location,
      exists: location ? existsSync(location) : false,
    };
  }
}
