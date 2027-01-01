/**
 * create-subagent-session.ts — Assembly factory for born-complete child sessions (issue #265).
 *
 * `createSubagentSession()` does the assembly portion that the old runner's
 * `runAgent()` did up front: detect the environment, assemble the session config,
 * create the SDK session (with the recursion guard as a tool denylist), publish
 * `spawning`/`session-created`, bind extensions, and refuse a child they left able
 * to write files but not read them. It returns a fully usable
 * `SubagentSession` — `Subagent` then only coordinates (turn loop, steer, dispose).
 *
 * The factory takes a resolved `cwd` value, never the WorkspaceProvider: `cwd`
 * is a value the factory consumes directly (detectEnv, assembleSessionConfig,
 * createSession), so threading the provider through here would be a relay smell.
 */

import type { Model } from "@earendil-works/pi-ai";
import {
  type AgentSession,
  type InlineExtension,
  type SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { AgentConfigLookup } from "#src/config/agent-types";
import { debugNote } from "#src/debug";
import type { ChildLifecyclePublisher } from "#src/lifecycle/child-lifecycle";
import type { ParentSnapshot } from "#src/lifecycle/parent-snapshot";
import { SubagentSession } from "#src/lifecycle/subagent-session";
import { resolveTurnLimits, type TurnLimitRequest } from "#src/lifecycle/turn-limits";
import { ASK_PARENT_TOOL_NAME, AskParentTool, type QuestionRecorder } from "#src/session/ask-parent-tool";
import { blindWriteRefusal } from "#src/session/blind-write";
import { builtinExtensionsFor, isMcpTool } from "#src/session/builtin-extensions";
import type { EnvInfo } from "#src/session/env";
import { type ExpandedTools, expandMcpToolPatterns } from "#src/session/mcp-tool-patterns";
import type { ModelRegistry } from "#src/session/model-resolver";
import { NOTIFY_PARENT_TOOL_NAME, NotifyParentTool, type UpdateAnnouncer } from "#src/session/notify-parent-tool";
import { type AssemblerIO, assembleSessionConfig } from "#src/session/session-config";
import type {
  ParentSessionInfo,
  PromptInheritance,
  ShellExec,
  SubagentType,
  ThinkingLevel,
} from "#src/types";

/**
 * Recursion guard: names of tools registered by this extension that subagents
 * must NOT inherit. Passed to the SDK as a denylist, which it applies whenever
 * it rebuilds the child's tool registry — including the rebuild triggered by a
 * child extension registering a tool of its own. Filtering the active set once
 * after `bindExtensions` would be undone by that rebuild (#725).
 */
const EXCLUDED_TOOL_NAMES = ["subagent", "get_subagent_result", "steer_subagent"];

/**
 * Names whose presence in a child this package decides, whatever its agent lists.
 * Both child tools are here even in a run that installs only one of them.
 */
const CORE_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...EXCLUDED_TOOL_NAMES,
  ASK_PARENT_TOOL_NAME,
  NOTIFY_PARENT_TOOL_NAME,
]);

// ── IO boundary ───────────────────────────────────────────────────────────────

/** Minimal resource-loader contract used by the factory. */
export interface ResourceLoaderLike {
  reload(): Promise<void>;
}

/** Minimal session-manager contract used by the factory. */
export interface SessionManagerLike {
  newSession(opts: { parentSession?: string }): void;
  getSessionFile(): string | undefined;
  getSessionId(): string;
}

/** Options passed to EnvironmentIO/SessionFactoryIO methods. */
export interface ResourceLoaderOptions {
  cwd: string;
  agentDir: string;
  /** Settings the loader resolves packages from — the child's derived view, never the ambient default. */
  settingsManager: SettingsManager;
  noPromptTemplates?: boolean;
  noThemes?: boolean;
  noContextFiles?: boolean;
  systemPromptOverride?: () => string;
  /** Override the append system prompt. Receives the current base value; return the replacement. */
  appendSystemPromptOverride?: (base: string[]) => string[];
  /** Extensions supplied as code; `builtin` entries are Pi's built-ins, resolved as `builtin:<name>`. */
  extensionFactories?: InlineExtension[];
}

/** Options passed to SessionFactoryIO.createSession. */
export interface CreateSessionOptions {
  cwd: string;
  agentDir: string;
  sessionManager: SessionManagerLike;
  settingsManager: SettingsManager;
  modelRegistry: ModelRegistry;
  model?: Model<any>;
  /** Allowlist: only these tool names are enabled in the session. */
  tools: string[];
  /**
   * Tool definitions supplied directly rather than by an extension. The SDK
   * filters these through `tools` too, so every name here must also be listed
   * there or the definition is silently dropped.
   */
  customTools?: ToolDefinition[];
  /** Denylist applied after `tools`, on every tool-registry rebuild. */
  excludeTools?: string[];
  resourceLoader: ResourceLoaderLike;
  thinkingLevel?: ThinkingLevel;
}

/**
 * What a child's settings manager is built with. Every field is required, so
 * omitting one is a type error rather than a fall-back to Pi's defaults — which
 * treat an unstated project as trusted.
 */
export interface ChildSettingsOptions {
  /** The parent's project-trust decision, inherited by the child. */
  readonly projectTrusted: boolean;
}

/**
 * Environment discovery - detect runtime context and resolve directories.
 *
 * Decouples the factory from direct process/SDK reads so each can be stubbed
 * independently in tests.
 */
export interface EnvironmentIO {
  detectEnv: (exec: ShellExec, cwd: string) => Promise<EnvInfo>;
  getAgentDir: () => string;
  deriveSessionDir: (parentSessionFile: string | undefined, effectiveCwd: string) => string;
}

/**
 * Session factory - create SDK objects for a child agent session.
 *
 * Decouples the factory from direct Pi SDK imports and sibling-module IO,
 * making it testable via plain stub objects without vi.mock().
 */
export interface SessionFactoryIO {
  createResourceLoader: (opts: ResourceLoaderOptions) => ResourceLoaderLike;
  createSessionManager: (cwd: string, sessionDir: string) => SessionManagerLike;
  createSettingsManager: (cwd: string, agentDir: string, options: ChildSettingsOptions) => SettingsManager;
  /**
   * Settings view the child's resource loader resolves packages from.
   * The composition root decides whether any package extensions are excluded;
   * the identity function reproduces the child's default full inheritance.
   */
  createLoaderSettingsManager: (parent: SettingsManager) => SettingsManager;
  createSession: (opts: CreateSessionOptions) => Promise<{ session: AgentSession }>;
  assemblerIO: AssemblerIO;
}

/**
 * IO boundary injected into createSubagentSession().
 *
 * Intersection of EnvironmentIO and SessionFactoryIO — callers satisfy both
 * sub-interfaces via TypeScript's structural typing.
 */
export type SubagentSessionIO = EnvironmentIO & SessionFactoryIO;

/** The parent session's tools, read when a child is created. */
export interface ParentTools {
  /** Every registered tool, active or not. An agent's `mcp__<server>__*` patterns expand against them. */
  registeredNames(): readonly string[];
  /** The tools the parent can use now. Pi registers `powershell` in sessions that do not use it. */
  activeNames(): readonly string[];
}

/**
 * Dependencies injected at construction time — the IO boundary plus the two
 * static domain deps (exec, registry) every creation needs.
 */
export interface SubagentSessionDeps {
  io: SubagentSessionIO;
  exec: ShellExec;
  registry: AgentConfigLookup;
  /** Publishes the child-execution lifecycle so consumers can observe it. */
  lifecycle: ChildLifecyclePublisher;
  /**
   * Which prompt-inheritance strategy a child on the given provider adopts.
   *
   * Resolved at the composition root from the operator's settings, so this
   * factory stays policy-free — the same shape the extension-exclusion policy
   * reaches it in.
   */
  resolvePromptInheritance: (provider: string | undefined) => PromptInheritance;
  parentTools: ParentTools;
}

/** Per-spawn parameters — the fields that vary per child session. */
export interface CreateSubagentSessionParams {
  snapshot: ParentSnapshot;
  type: SubagentType;
  /** Resolved workspace cwd; undefined → parent cwd. */
  cwd?: string;
  /** Parent session identity (file path + session ID). */
  parentSession?: ParentSessionInfo;
  model?: Model<any>;
  thinkingLevel?: ThinkingLevel;
  /**
   * Records a question the child declares with `ask_parent`. Supplied for every
   * child; its absence installs no ask-back tool.
   */
  askParent?: QuestionRecorder;
  /**
   * Announces a mid-run update the child sends with `notify_parent`. Supplied
   * only for a background child whose operator left the channel on; its absence
   * installs no update tool.
   */
  notifyParent?: UpdateAnnouncer;
  /** The caller's turn-limit inputs, resolved with the agent's own limit into the session's. */
  turnLimits?: TurnLimitRequest;
}

/**
 * The core's own child-facing tools, built for whichever callbacks this run
 * supplied. An agent's `tools:` list is its complete capability allowlist, so
 * these are appended to it rather than drawn from it: they are protocol the
 * core installs in every child, and neither reaches the filesystem, the shell,
 * or the network.
 */
function buildChildTools(params: CreateSubagentSessionParams): ToolDefinition[] {
  const tools: ToolDefinition[] = [];
  if (params.askParent) tools.push(new AskParentTool(params.askParent).toToolDefinition());
  if (params.notifyParent)
    tools.push(new NotifyParentTool(params.notifyParent).toToolDefinition());
  return tools;
}

/**
 * Build a born-complete SubagentSession: assemble config, create the SDK
 * session, publish lifecycle events, bind extensions.
 *
 * Throws when the child's extensions failed to bind, or left it able to write
 * files but not read them.
 */
export async function createSubagentSession(
  params: CreateSubagentSessionParams,
  deps: SubagentSessionDeps,
): Promise<SubagentSession> {
  const { snapshot, type } = params;
  const parentSessionId = params.parentSession?.parentSessionId;
  deps.lifecycle.spawning({ agentName: type, parentSessionId });

  // Resolve working directory upfront - needed for detectEnv before assembly.
  const effectiveCwd = params.cwd ?? snapshot.cwd;
  const env = await deps.io.detectEnv(deps.exec, effectiveCwd);

  // Assemble session configuration (synchronous, no SDK objects).
  const cfg = assembleSessionConfig(
    type,
    {
      cwd: snapshot.cwd,
      parentSystemPrompt: snapshot.systemPrompt,
      parentPortablePrompt: snapshot.portablePrompt,
      parentActiveTools: deps.parentTools.activeNames(),
      parentModel: snapshot.model,
      modelRegistry: snapshot.modelRegistry,
      resolvePromptInheritance: deps.resolvePromptInheritance,
    },
    {
      cwd: params.cwd,
      model: params.model,
      thinkingLevel: params.thinkingLevel,
    },
    env,
    deps.registry,
    deps.io.assemblerIO,
  );

  const expandedTools = expandMcpToolPatterns(cfg.toolNames, deps.parentTools.registeredNames());
  const { toolNames } = expandedTools;
  for (const pattern of expandedTools.unmatchedPatterns) {
    debugNote(`agent ${type}: tools pattern ${pattern} matched no tool the parent has`);
  }

  const agentDir = deps.io.getAgentDir();
  const sessionSettings = deps.io.createSettingsManager(cfg.effectiveCwd, agentDir, {
    projectTrusted: snapshot.projectTrusted,
  });
  const loaderSettings = deps.io.createLoaderSettingsManager(sessionSettings);

  // Children inherit the parent's skills and every extension the composition
  // root did not exclude (#696), plus the Pi built-ins their tools call for —
  // Pi supplies those to its own CLI session only.
  //
  // Suppress AGENTS.md/CLAUDE.md and APPEND_SYSTEM.md - upstream's
  // buildSystemPrompt() re-appends both AFTER systemPromptOverride, which
  // would defeat prompt_mode: replace. Parent context, if wanted, reaches the
  // subagent via prompt_mode: append (parentSystemPrompt is embedded in
  // systemPromptOverride) or inherit_context (conversation).
  const loader = deps.io.createResourceLoader({
    cwd: cfg.effectiveCwd,
    agentDir,
    settingsManager: loaderSettings,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPromptOverride: () => cfg.systemPrompt,
    appendSystemPromptOverride: () => [],
    extensionFactories: builtinExtensionsFor(toolNames),
  });
  await loader.reload();

  // Create a persisted SessionManager so transcripts are written in Pi's
  // official JSONL format. Falls back to a temp directory when the parent
  // session is not persisted (e.g. headless/API mode).
  const sessionDir = deps.io.deriveSessionDir(params.parentSession?.parentSessionFile, cfg.effectiveCwd);
  const sessionManager = deps.io.createSessionManager(cfg.effectiveCwd, sessionDir);
  sessionManager.newSession({ parentSession: params.parentSession?.parentSessionId });
  const sessionId = sessionManager.getSessionId();

  const childTools = buildChildTools(params);
  const { session } = await deps.io.createSession({
    cwd: cfg.effectiveCwd,
    agentDir,
    sessionManager,
    settingsManager: sessionSettings,
    modelRegistry: snapshot.modelRegistry,
    model: cfg.model,
    tools: [...toolNames, ...childTools.map((tool) => tool.name)],
    customTools: childTools,
    excludeTools: EXCLUDED_TOOL_NAMES,
    resourceLoader: loader,
    thinkingLevel: cfg.thinkingLevel,
  });

  const subagentSession = new SubagentSession(session, {
    outputFile: sessionManager.getSessionFile(),
    sessionId,
    sessionDir,
    agentName: type,
    turnLimits: resolveTurnLimits(params.turnLimits, cfg.agentMaxTurns),
    parentContext: snapshot.parentContext,
    lifecycle: deps.lifecycle,
  });

  // Publish session-created before bindExtensions() so observers (e.g. the
  // permission system) can register the child synchronously and have their
  // entry in place for the first permission check during child extension
  // initialization. The event bus dispatches synchronously, so a synchronous
  // subscriber completes before this returns.
  deps.lifecycle.sessionCreated({ sessionId, parentSessionId });

  try {
    // Bind extensions so that session_start fires and extensions can initialize.
    await session.bindExtensions({});
    const refusal = boundChildRefusal(type, expandedTools, session);
    if (refusal !== undefined) throw new Error(refusal);
  } catch (err) {
    // Binding failed, or the child was refused, after session-created — dispose
    // (child session_shutdown + session.dispose() + emit disposed) before
    // rethrowing so neither the registration nor an initialized extension's resources leak.
    await subagentSession.dispose();
    throw err;
  }

  // Every child session_start handler has now run, so this is the first — and
  // only — moment a parent can observe what the child's extensions installed.
  // Deliberately outside the try above: a child whose binding threw, or that was
  // refused, never ran.
  deps.lifecycle.bound({ sessionId, parentSessionId });

  return subagentSession;
}

/**
 * Why a child whose extensions have bound must not run, or undefined when it may.
 *
 * Constraint: read the session's tools only after `bindExtensions` resolves. An
 * extension turns tools off in `session_start`, and they stay registered, so
 * neither an earlier read nor `getAllTools()` shows the loss.
 *
 * An MCP tool counts as held: Pi's MCP extension connects its servers after
 * `session_start` returns. A pattern that matched nothing is in no allowlist, so
 * no later connection can supply it.
 */
function boundChildRefusal(
  agent: string,
  { toolNames, unmatchedPatterns }: ExpandedTools,
  session: Pick<AgentSession, "getActiveToolNames" | "getCallableToolNames">,
): string | undefined {
  const capabilities = toolNames.filter((name) => !CORE_TOOL_NAMES.has(name));
  const reachable = reachableToolNames(session);
  return blindWriteRefusal(
    agent,
    [...capabilities, ...unmatchedPatterns],
    capabilities.filter((name) => reachable.has(name) || isMcpTool(name)),
  );
}

/**
 * The tools a session's model can use, directly or through another tool. Pi
 * reports a tool kept from the model as callable even in a session without
 * `codemode` or `tool_search`, the two that reach it.
 */
function reachableToolNames(
  session: Pick<AgentSession, "getActiveToolNames" | "getCallableToolNames">,
): ReadonlySet<string> {
  const active = session.getActiveToolNames();
  const reachesOthers = active.includes("codemode") || active.includes("tool_search");
  return new Set(reachesOthers ? [...active, ...session.getCallableToolNames()] : active);
}
