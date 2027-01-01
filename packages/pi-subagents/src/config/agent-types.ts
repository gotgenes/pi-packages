/**
 * agent-types.ts — Unified agent type registry.
 *
 * Merges embedded default agents with user-defined agents from .pi/agents/*.md.
 * User agents override defaults with the same name, ignoring case. Disabled agents are kept but excluded from spawning,
 * and an agent whose file could not be loaded is a disabled one that says why.
 */

import { DEFAULT_AGENTS } from "#src/config/default-agents";
import type { AgentConfig } from "#src/types";

// ── AgentConfigLookup interface ──────────────────────────────────────────────

/**
 * Narrow registry interface for consumers that only need config resolution.
 * Prefer this over the full `AgentTypeRegistry` in function signatures (ISP).
 */
export interface AgentConfigLookup {
  resolveAgentConfig(type: string): AgentConfig;
  getToolNamesForType(type: string, parentActiveTools: readonly string[]): string[];
}

// ── AgentTypeRegistry class ──────────────────────────────────────────────────

/**
 * Injectable registry of all agent configurations (defaults + user-defined).
 *
 * Replaces the module-scoped `agents` Map and its companion free functions.
 * The constructor accepts a `loadUserAgents` callback to defer disk I/O to the
 * call site, keeping this class side-effect-free and easy to test.
 */
export class AgentTypeRegistry implements AgentConfigLookup {
  /** Every agent in effect, by `agentKey`. */
  private agents = new Map<string, AgentConfig>();

  /** The three embedded default agent names. */
  static readonly DEFAULT_AGENT_NAMES = ["general-purpose", "Explore", "Plan"] as const;

  constructor(private loadUserAgents: () => Map<string, AgentConfig>) {
    this.reload();
  }

  /**
   * Re-scan user agents and rebuild the registry.
   * Starts with DEFAULT_AGENTS, then overlays whatever `loadUserAgents()` returns.
   */
  reload(): void {
    this.agents.clear();
    for (const config of DEFAULT_AGENTS.values()) {
      this.agents.set(agentKey(config.name), config);
    }
    for (const config of this.loadUserAgents().values()) {
      this.agents.set(agentKey(config.name), config);
    }
  }

  /** Resolve a type name case-insensitively. Returns the agent's own name or undefined. */
  resolveType(name: string): string | undefined {
    return this.find(name)?.name;
  }

  /** Get all enabled type names (for spawning and tool descriptions). */
  getAvailableTypes(): string[] {
    return [...this.agents.values()]
      .filter((config) => config.enabled !== false)
      .map((config) => config.name);
  }

  /** Get names of default agents currently in the registry. */
  getDefaultAgentNames(): string[] {
    return [...this.agents.values()]
      .filter((config) => config.isDefault === true)
      .map((config) => config.name);
  }

  /** Get names of user-defined agents (non-defaults) currently in the registry. */
  getUserAgentNames(): string[] {
    return [...this.agents.values()]
      .filter((config) => config.isDefault !== true)
      .map((config) => config.name);
  }

  /** Why a type `resolveType` found may not be spawned. Undefined when it may, and for a name it does not know. */
  spawnRefusal(type: string): string | undefined {
    const config = this.find(type);
    if (config?.enabled !== false) return undefined;
    return loadFailure(config) ?? `Agent type "${config.name}" is disabled`;
  }

  /** One sentence per agent in effect whose file could not be loaded. */
  loadFailures(): string[] {
    return [...this.agents.values()].map(loadFailure).filter((failure) => failure !== undefined);
  }

  /**
   * Get the capability tool names for a type (case-insensitive).
   *
   * An agent that declares no `tools:` key gets the built-ins; one that declares
   * `tools: none` gets nothing. Resolution goes through `resolveAgentConfig` so
   * the two cannot disagree about which config a type names.
   *
   * A list this package supplies follows the parent's choice of shell. One an
   * agent's author wrote is returned as written.
   */
  getToolNamesForType(type: string, parentActiveTools: readonly string[]): string[] {
    const { toolNames, isDefault } = this.resolveAgentConfig(type);
    if (toolNames === undefined) return withParentShell(BUILTIN_TOOL_NAMES, parentActiveTools);
    return isDefault === true ? withParentShell(toolNames, parentActiveTools) : [...toolNames];
  }

  /** Resolve agent config with guaranteed non-null return. Falls back: unknown → general-purpose → absolute fallback. */
  resolveAgentConfig(type: string): AgentConfig {
    const config = this.find(type) ?? this.find("general-purpose");
    if (config) return config;

    // Absolute fallback (should never happen in practice)
    return {
      name: type,
      displayName: "Agent",
      description: "General-purpose agent for complex, multi-step tasks",
      systemPrompt: "",
      promptMode: "append",
    };
  }

  private find(type: string): AgentConfig | undefined {
    return this.agents.get(agentKey(type));
  }
}

/** A copy of `toolNames` with `powershell` in place of `bash`, when that is the parent's only shell of the two. */
function withParentShell(toolNames: readonly string[], parentActiveTools: readonly string[]): string[] {
  const usesPowershell = parentActiveTools.includes("powershell") && !parentActiveTools.includes("bash");
  return toolNames.map((name) => (usesPowershell && name === "bash" ? "powershell" : name));
}

/** The key an agent is filed under: names that differ only in case are one agent. */
export function agentKey(name: string): string {
  return name.toLowerCase();
}

/** The sentence for an agent whose file could not be loaded, or undefined for any other. */
export function loadFailure(config: AgentConfig): string | undefined {
  const problem = config.loadProblem;
  if (problem === undefined) return undefined;
  return `Agent type "${config.name}" is unavailable: ${problem.path} could not be loaded: ${problem.reason}`;
}

/** The tools an agent gets when it names none. */
export const BUILTIN_TOOL_NAMES: string[] = ["read", "bash", "edit", "write", "grep", "find", "ls"];
