/**
 * Shared handler-level test fixtures for PermissionGateHandler tests.
 *
 * `makeHandler` builds a real PermissionSession + PermissionResolver and wires
 * them into the handler and pipelines exactly as `index.ts` does.
 * Call-site overrides for permission results flow through
 * `permissionManager.check`; session state overrides are applied
 * via vi.spyOn on the real session instance.
 */
import type {
  ExtensionContext,
  NormalizedBuildSystemPromptOptions,
} from "@earendil-works/pi-coding-agent";
import { vi } from "vitest";
import type { ResolvedAccessIntent } from "#src/access-intent/access-intent";
import { surfaceFamilyOf } from "#src/access-intent/path-surfaces";
import type { AskEscalator } from "#src/authority/authorizer-selection";
import type { ShellToolsConfig } from "#src/config/config-schema";
import { DEFAULT_EXTENSION_CONFIG } from "#src/config/extension-config";
import type { ToolRegistry } from "#src/exposure/tool-registry";
import { GateRunner } from "#src/handlers/gates/runner";
import {
  type SkillInputGateInputs,
  SkillInputGatePipeline,
} from "#src/handlers/gates/skill-input-gate-pipeline";
import {
  type ToolCallGateInputs,
  ToolCallGatePipeline,
} from "#src/handlers/gates/tool-call-gate-pipeline";
import { PermissionGateHandler } from "#src/handlers/permission-gate-handler";
import { GateDecisionReporter } from "#src/logging/decision-reporter";
import type { Rule } from "#src/policy/rule";
import type { PermissionDecisionEvent } from "#src/service/permission-events";
import { PERMISSIONS_DECISION_CHANNEL } from "#src/service/permission-events";
import { SessionRules } from "#src/session/session-rules";
import type { PermissionCheckResult, PermissionState } from "#src/types";
import { DECIDED_BY_HUMAN, NO_UNRESTRICTED_GRANT } from "./decision-fixtures";
import {
  makeConfigStore,
  makeRealResolver,
  makeRealSession,
} from "./session-fixtures";

// ── MockGateHandlerSession ────────────────────────────────────────────────

/**
 * Mock type for gate-pipeline inputs (ToolCallGateInputs + SkillInputGateInputs).
 *
 * Used by `makeSurfaceCheck`, `makeBashCommandCheck`, and the `session`
 * override bag in `makeHandler`.  The `GateHandlerSession` role (activate +
 * resolveAgentName) is now satisfied by the real `PermissionSession`; this
 * type covers only the pipeline input surface.
 *
 * The 4-arg `checkPermission` is a superset of `SkillInputGateInputs` —
 * it routes through `permissionManager.checkPermission` in production.
 */
export type MockGateHandlerSession = ToolCallGateInputs &
  SkillInputGateInputs & {
    /** 4-arg form so surface-check mocks can receive optional rules. */
    checkPermission(
      surface: string,
      input: unknown,
      agentName?: string,
      rules?: Rule[],
    ): PermissionCheckResult;
  };

// ── Small utility factories ───────────────────────────────────────────────

export function makeEvents() {
  return {
    emit: vi.fn(),
    on: vi.fn().mockReturnValue(() => undefined),
  };
}

/**
 * A `before_agent_start` event's `systemPromptOptions`, collection-complete
 * the way Pi's runner normalizes it, so a handler that mutates `sections` or
 * `skills` finds them present. Each call returns a fresh object.
 */
export function makePromptOptions(
  overrides: Partial<NormalizedBuildSystemPromptOptions> = {},
): NormalizedBuildSystemPromptOptions {
  return {
    cwd: "/test/project",
    selectedTools: [],
    hiddenTools: [],
    toolSnippets: {},
    toolGuidelines: {},
    promptGuidelines: [],
    appendSystemPrompt: "",
    sections: {},
    contextFiles: [],
    skills: [],
    ...overrides,
  };
}

export function makeCtx(
  overrides: Partial<ExtensionContext> = {},
): ExtensionContext {
  return {
    cwd: "/test/project",
    hasUI: true,
    isProjectTrusted: vi.fn<() => boolean>().mockReturnValue(true),
    ui: {
      setStatus: vi.fn(),
      notify: vi.fn(),
      select: vi.fn(),
      input: vi.fn(),
    },
    sessionManager: {
      getEntries: vi.fn().mockReturnValue([]),
      getSessionDir: vi.fn().mockReturnValue("/sessions/test"),
      getSessionId: vi.fn().mockReturnValue("test-session"),
      getSessionName: vi.fn((): string | undefined => undefined),
      addEntry: vi.fn(),
    },
    ...overrides,
  } as unknown as ExtensionContext;
}

/**
 * A `ConfigIssueReporting` double for the two handlers that drive it.
 *
 * Unannotated return type so callers keep full `vi.fn()` access on `report`
 * (for `mockImplementation` in the call-order tests).
 */
export function makeConfigIssueReporter() {
  return { report: vi.fn<() => void>() };
}

/**
 * A `PolicyIssueReporting` double for the session-start and agent-prep
 * handlers, which each hand it the agent name they resolved.
 *
 * Unannotated return type so callers keep full `vi.fn()` access on `report`.
 */
export function makePolicyIssueReporter() {
  return { report: vi.fn<(agentName: string | undefined) => void>() };
}

export function makeToolCallEvent(
  toolName: string,
  extraFields: Record<string, unknown> = {},
) {
  return {
    type: "tool_call",
    toolCallId: "tc-1",
    name: toolName,
    input: {},
    ...extraFields,
  };
}

/**
 * Neutral-default check-result builder.
 *
 * Pass exactly the fields the original fixture hard-coded so divergent
 * defaults across test files are preserved at their call sites.
 */
export function makeCheckResult(
  overrides: Partial<PermissionCheckResult> = {},
): PermissionCheckResult {
  return {
    state: "allow",
    toolName: "read",
    source: "tool",
    origin: { layer: "default" },
    ...overrides,
  };
}

export function makeToolRegistry(
  overrides: Partial<ToolRegistry> = {},
): ToolRegistry {
  return {
    getAll: vi.fn().mockReturnValue([
      { name: "read", promptGuidelines: ["Use read to examine files."] },
      { name: "bash", promptGuidelines: ["Use bash for file operations."] },
    ]),
    getActive: vi.fn().mockReturnValue(["read", "bash"]),
    setActive: vi.fn(),
    ...overrides,
  };
}

/**
 * `ToolRegistry` double that models Pi's real feedback loop: `getActive()`
 * reads back whatever the last `setActive()` accepted, so each turn's filtered
 * output becomes the next turn's observed active set.
 *
 * It also mirrors `setActiveToolsByName`, which resolves every requested name
 * against the full tool registry and silently ignores the ones it does not
 * know — so a name reactivated after being withheld only takes effect while
 * the tool is still registered.
 *
 * The static {@link makeToolRegistry} above cannot express either behavior;
 * tests that span turns need this one.
 */
export function makeStatefulToolRegistry(seed: {
  active: readonly string[];
  registered?: readonly string[];
}) {
  const registered = new Set(seed.registered ?? seed.active);
  let active = [...seed.active];
  return {
    getAll: vi.fn((): unknown[] => [...registered].map((name) => ({ name }))),
    getActive: vi.fn((): string[] => [...active]),
    setActive: vi.fn((names: string[]): void => {
      active = names.filter((name) => registered.has(name));
    }),
    /** Drop a tool from the registry, as unloading its extension would. */
    unregister: (name: string): void => {
      registered.delete(name);
    },
    /** Add a tool to the registry without activating it. */
    register: (name: string): void => {
      registered.add(name);
    },
  };
}

// ── Surface-check factories ────────────────────────────────────────────────

/**
 * Surface-dispatching `checkPermission` mock.
 *
 * Returns the matching per-surface result or `defaultResult`.
 * Pass the returned function as `session.checkPermission` in a `makeHandler`
 * override bag — it is applied to `permissionManager.checkPermission`.
 *
 * A `bySurface` key naming a bare surface family (`path`,
 * `external_directory`) answers for its directional members too, modeling the
 * load-time sugar expansion a real config gets: a test declaring
 * `{ external_directory: "deny" }` means the whole family is denied. Key on a
 * directional surface directly to give the two directions different verdicts.
 *
 * Return type is intentionally unannotated so callers retain full `vi.fn()`
 * mock access (`mock.calls`, `toHaveBeenCalledWith`, etc.).
 */
export function makeSurfaceCheck(
  bySurface: Record<
    string,
    Partial<PermissionCheckResult> & { state: PermissionState }
  >,
  defaultResult: Partial<PermissionCheckResult> & { state: PermissionState } = {
    state: "allow",
  },
) {
  return vi
    .fn<MockGateHandlerSession["checkPermission"]>()
    .mockImplementation((surface): PermissionCheckResult => {
      // A family key answers for its members, as sugar expansion would.
      const key = Object.hasOwn(bySurface, surface)
        ? surface
        : surfaceFamilyOf(surface);
      const base = bySurface[key] ?? defaultResult;
      return {
        toolName: surface,
        source: "tool",
        origin: { layer: "default" },
        ...base,
      };
    });
}

/**
 * Bash-surface `checkPermission` mock that dispatches on a command regex.
 *
 * Pass the returned function as `session.checkPermission` in a `makeHandler`
 * override bag — it is applied to `permissionManager.checkPermission`.
 *
 * Return type is intentionally unannotated so callers retain full `vi.fn()`
 * mock access.
 */
export function makeBashCommandCheck(opts: {
  deny: RegExp;
  denyMatched: string;
  allowMatched?: string;
}) {
  return vi
    .fn<MockGateHandlerSession["checkPermission"]>()
    .mockImplementation((surface, input): PermissionCheckResult => {
      if (surface === "bash") {
        const command = (input as { command?: string }).command ?? "";
        return opts.deny.test(command)
          ? makeCheckResult({
              state: "deny",
              source: "bash",
              command,
              matchedPattern: opts.denyMatched,
            })
          : makeCheckResult({
              state: "allow",
              source: "bash",
              command,
              matchedPattern: opts.allowMatched,
            });
      }
      return makeCheckResult({ state: "allow" });
    });
}

// ── makeHandler ────────────────────────────────────────────────────────────

/**
 * Constructs a PermissionGateHandler wired with real collaborators.
 *
 * The `session` override bag maps to the real collaborators:
 * - `checkPermission` → applied to `permissionManager.checkPermission`
 * - `getActiveSkillEntries`, `getInfrastructureReadScope`, `getToolPreviewLimits`
 *   → applied as vi.spyOn overrides on the real session
 * - `resolveAgentName` → applied as a vi.spyOn override on the real session
 *
 * Returns `{ handler, events, session, toolRegistry, prompter, recorder,
 * permissionManager, forwarding }` so each test file can destructure only
 * what it needs.
 * `session.activate` is not a mock — use `forwarding.start` to assert it
 * was called.
 */
export function makeHandler(overrides?: {
  session?: Partial<MockGateHandlerSession> & {
    resolveAgentName?: (
      ctx: ExtensionContext,
      systemPrompt?: string,
    ) => string | null;
  };
  /** Override the AskEscalator passed to GateRunner. Defaults to an allow-all stub. */
  prompter?: AskEscalator;
  toolRegistry?: Partial<ToolRegistry>;
  /** Sugar: builds the `getAll` mock from a list of tool names. */
  tools?: string[];
  /** Inject `shellTools` aliases into the session config (#574). */
  shellTools?: ShellToolsConfig;
}) {
  const configStore =
    overrides?.shellTools !== undefined
      ? makeConfigStore({
          current: vi.fn().mockReturnValue({
            ...DEFAULT_EXTENSION_CONFIG,
            shellTools: overrides.shellTools,
          }),
        })
      : undefined;
  const { session, permissionManager, sessionRules, forwarding, logger } =
    makeRealSession(configStore ? { configStore } : undefined);
  const { resolver } = makeRealResolver(permissionManager, sessionRules);

  // Apply session override bag to the real collaborators.
  const so = overrides?.session;
  const surfaceCheck = so?.checkPermission;
  if (surfaceCheck) {
    // Route the unified check(intent) through the surface dispatcher so
    // makeSurfaceCheck / makeBashCommandCheck overrides apply to all gate
    // paths via the single manager entry point (#478).
    vi.mocked(permissionManager.check).mockImplementation(
      (intent: ResolvedAccessIntent, sessionRules) => {
        switch (intent.kind) {
          case "path-values":
            return surfaceCheck(
              intent.surface,
              { path: intent.values[0] ?? "*" },
              intent.agentName,
              sessionRules,
            );
          case "tool":
            return surfaceCheck(
              intent.surface,
              intent.input,
              intent.agentName,
              sessionRules,
            );
          case "bash-command":
            return surfaceCheck(
              "bash",
              { command: intent.command },
              intent.agentName,
              sessionRules,
            );
          default:
            return unhandledIntent(intent);
        }
      },
    );
  }
  if (so?.getActiveSkillEntries) {
    vi.spyOn(session, "getActiveSkillEntries").mockImplementation(
      so.getActiveSkillEntries,
    );
  }
  if (so?.getInfrastructureReadScope) {
    vi.spyOn(session, "getInfrastructureReadScope").mockImplementation(
      so.getInfrastructureReadScope,
    );
  }
  if (so?.getToolPreviewLimits) {
    vi.spyOn(session, "getToolPreviewLimits").mockImplementation(
      so.getToolPreviewLimits,
    );
  }
  if (so?.resolveAgentName) {
    vi.spyOn(session, "resolveAgentName").mockImplementation(
      so.resolveAgentName,
    );
  }

  const events = makeEvents();
  const toolRegistry =
    overrides?.tools !== undefined
      ? makeToolRegistry({
          getAll: vi
            .fn()
            .mockReturnValue(overrides.tools.map((name) => ({ name }))),
        })
      : makeToolRegistry(overrides?.toolRegistry);

  const recorder = new SessionRules();
  const pipeline = new ToolCallGatePipeline(resolver, session);
  const skillInputPipeline = new SkillInputGatePipeline(resolver);
  const reporter = new GateDecisionReporter(logger, events);
  const prompter: AskEscalator = overrides?.prompter ?? {
    escalate: vi.fn<AskEscalator["escalate"]>().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    }),
  };
  const runner = new GateRunner(
    resolver,
    recorder,
    prompter,
    reporter,
    NO_UNRESTRICTED_GRANT,
  );
  const handler = new PermissionGateHandler(
    session,
    toolRegistry,
    pipeline,
    skillInputPipeline,
    runner,
  );
  return {
    handler,
    events,
    session,
    logger,
    toolRegistry,
    prompter,
    recorder,
    permissionManager,
    forwarding,
  };
}

/** Fails the type check when the manager gains an intent kind the adapter does not map. */
function unhandledIntent(intent: never): never {
  throw new Error(`unhandled intent: ${JSON.stringify(intent)}`);
}

// ── Decision-event helper ─────────────────────────────────────────────────

/** Extract all permissions:decision payloads from the events.emit mock. */
export function getDecisionEvents(
  events: ReturnType<typeof makeEvents>,
): PermissionDecisionEvent[] {
  return events.emit.mock.calls
    .filter(([channel]) => channel === PERMISSIONS_DECISION_CHANNEL)
    .map(([, payload]) => payload as PermissionDecisionEvent);
}
