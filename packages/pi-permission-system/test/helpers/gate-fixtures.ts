/**
 * Shared gate-level test fixtures for gate descriptor and runner tests.
 */
import { vi } from "vitest";
import type { AccessIntent } from "#src/access-intent/access-intent";
import { type BashCommand, BashProgram } from "#src/access-intent/bash/program";
import type { AskEscalator } from "#src/authority/authorizer-selection";
import type { UnrestrictedGrants } from "#src/authority/unrestricted-mode";
import {
  type DeclaredCommandEffects,
  NO_DECLARED_COMMAND_EFFECTS,
} from "#src/config/command-effects-config";
import type { ShellToolsConfig } from "#src/config/config-schema";
import type { ProtectedRoot } from "#src/config/extension-paths";
import type { SkillPromptEntry } from "#src/exposure/skill-prompt-sanitizer";
import { resolveBashCommandCheck } from "#src/handlers/gates/bash-command";
import type { GateDescriptor } from "#src/handlers/gates/descriptor";
import { GateRunner } from "#src/handlers/gates/runner";
import type { SkillInputGateInputs } from "#src/handlers/gates/skill-input-gate-pipeline";
import type { ToolCallGateInputs } from "#src/handlers/gates/tool-call-gate-pipeline";
import type { ToolCallContext } from "#src/handlers/gates/types";
import type { DecisionReporter } from "#src/logging/decision-reporter";
import { pathFlavorForPlatform } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import type { InfrastructureReadScope } from "#src/path/pi-infrastructure-read";
import {
  type DenyCoverage,
  PermissionResolver,
  type ScopedPermissionResolver,
} from "#src/policy/permission-resolver";
import type { Ruleset } from "#src/policy/rule";
import type { SessionApprovalRecorder } from "#src/session/session-approval-recorder";
import type { ToolPreviewFormatterOptions } from "#src/tool-input/tool-preview-formatter";
import type { PermissionCheckResult, PermissionState } from "#src/types";
import { DECIDED_BY_HUMAN, NO_UNRESTRICTED_GRANT } from "./decision-fixtures";
import { makeCheckResult } from "./handler-fixtures";
import { createInMemoryGlobalManager } from "./manager-harness";
import {
  makeGatePromptDetails,
  makePromptPayload,
} from "./prompt-details-fixtures";

/**
 * The bash command an intent asks about, or `undefined` for any other intent.
 *
 * Mock resolvers read the command through this one helper so a change to how a
 * gate spells a bash intent edits one reader rather than every mock.
 */
export function bashCommandOf(intent: AccessIntent): string | undefined {
  switch (intent.kind) {
    case "tool":
      return intent.surface === "bash"
        ? ((intent.input as { command?: string }).command ?? "")
        : undefined;
    case "bash-command":
      return intent.command;
    case "access-path":
      return undefined;
    default:
      return assertNever(intent);
  }
}

function assertNever(value: never): never {
  throw new Error(`unhandled intent: ${JSON.stringify(value)}`);
}

/**
 * Permission resolver mock with an optional default check result.
 *
 * Returns a plain object whose `resolve` is a `vi.fn` so callers retain full
 * mock access (`mockReturnValue`, `mockImplementation`, `mock.calls`).
 */
export function makeResolver(defaultCheck?: PermissionCheckResult) {
  const resolve = vi.fn<ScopedPermissionResolver["resolve"]>();
  if (defaultCheck) {
    resolve.mockReturnValue(defaultCheck);
  }
  return { resolve };
}

/**
 * Permission resolver mock that denies exactly one surface.
 *
 * Every other surface answers the neutral `makeCheckResult()` allow, so a
 * block can only have come from the gate that resolves on the named surface —
 * which is what lets a pipeline test name the (asking gate, denying gate)
 * pairing it is exercising.
 *
 * Return type is intentionally unannotated so callers retain full `vi.fn()`
 * mock access.
 */
export function makeSurfaceDenyingResolver(
  surface: string,
  denyOverrides: Partial<PermissionCheckResult> = {},
) {
  const resolver = makeResolver();
  resolver.resolve.mockImplementation((intent) =>
    intent.surface === surface
      ? makeCheckResult({
          state: "deny",
          matchedPattern: "*",
          ...denyOverrides,
        })
      : makeCheckResult(),
  );
  return resolver;
}

/**
 * A `DenyCoverage` double answering from a table: per surface, the config
 * denies each spelling would cover. A query reports the union over its
 * spellings, each deny once, in spelling order; a surface or spelling the
 * table does not name covers nothing.
 *
 * Return type is intentionally unannotated so callers retain full `vi.fn()`
 * mock access.
 */
export function makeDenyCoverage(
  table: Readonly<
    Partial<
      Record<string, Readonly<Partial<Record<string, readonly string[]>>>>
    >
  >,
) {
  return {
    denyPatternsCoveredBy: vi.fn(
      (
        surface: string,
        spellings: readonly string[],
        _agentName?: string,
      ): readonly string[] => [
        ...new Set(
          spellings.flatMap((spelling) => table[surface]?.[spelling] ?? []),
        ),
      ],
    ),
  } satisfies DenyCoverage;
}

/**
 * Gate descriptor factory with runner-test defaults.
 *
 * Carries the payload every render over this descriptor reads, so a test that
 * verifies a block path gets rendered denial text without overriding it.
 */
export function makeDescriptor(
  overrides: Partial<GateDescriptor> = {},
): GateDescriptor {
  return {
    surface: "read",
    input: {},
    payload: makePromptPayload({
      request: {
        ...makePromptPayload().request,
        matchedPattern: "*",
      },
    }),
    promptDetails: makeGatePromptDetails({
      toolCallId: "tc-1",
      toolName: "read",
    }),
    logContext: {
      source: "tool_call",
      toolCallId: "tc-1",
      toolName: "read",
    },
    decision: {
      surface: "read",
      value: "read",
    },
    ...overrides,
  };
}

/**
 * Reporter mock with independently inspectable vi.fn() stubs.
 */
export function makeReporter(
  overrides: Partial<DecisionReporter> = {},
): DecisionReporter {
  return {
    writeReviewLog: vi.fn(),
    emitDecision: vi.fn(),
    ...overrides,
  };
}

/**
 * Gate runner factory for `GateRunner` unit tests.
 *
 * Builds one `GateRunner` from four role mocks and returns `{ runner, deps }`
 * so tests can both invoke `runner.run(...)` and assert on the individual
 * mock call records (`deps.reporter.*`, `deps.resolve`, etc.).
 */
export function makeGateRunner(
  overrides: {
    resolveResult?: PermissionCheckResult;
    resolve?: ScopedPermissionResolver["resolve"];
    recordSessionApproval?: SessionApprovalRecorder["recordSessionApproval"];
    escalate?: AskEscalator["escalate"];
    reporter?: Partial<DecisionReporter>;
    unrestricted?: UnrestrictedGrants;
  } = {},
) {
  const reporter = makeReporter(overrides.reporter);
  const resolve =
    overrides.resolve ??
    vi
      .fn<ScopedPermissionResolver["resolve"]>()
      .mockReturnValue(
        overrides.resolveResult ?? makeCheckResult({ matchedPattern: "*" }),
      );
  const recordSessionApproval =
    overrides.recordSessionApproval ??
    (vi.fn() as SessionApprovalRecorder["recordSessionApproval"]);
  const escalate =
    overrides.escalate ??
    vi.fn<AskEscalator["escalate"]>().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    });
  const unrestricted = overrides.unrestricted ?? NO_UNRESTRICTED_GRANT;
  const runner = new GateRunner(
    { resolve },
    { recordSessionApproval },
    { escalate },
    reporter,
    unrestricted,
  );
  return {
    runner,
    deps: {
      resolve,
      recordSessionApproval,
      escalate,
      reporter,
    },
  };
}

/**
 * Tool-call context factory with bash defaults.
 *
 * path.test.ts uses different defaults (toolName "read", path input) and
 * keeps a local wrapper; bash-path.test.ts uses this factory directly.
 */
export function makeTcc(
  overrides: Partial<ToolCallContext> = {},
): ToolCallContext {
  return {
    toolName: "bash",
    agentName: null,
    input: { command: "cat .env" },
    toolCallId: "tc-1",
    cwd: "/test/project",
    ...overrides,
  };
}

/**
 * Resolver whose `resolve` dispatches on `input.path`, falling back to a
 * default result for any path not in the map.
 *
 * Use when a test needs different results for different path tokens without
 * writing a full `mockImplementation` block.
 *
 * Return type is intentionally unannotated so callers retain full `vi.fn()`
 * mock access (`mock.calls`, `toHaveBeenCalledWith`, etc.).
 */
export function makePathDispatchResolver(
  byPath: Record<string, PermissionCheckResult>,
  defaultResult: PermissionCheckResult,
) {
  const resolve = vi.fn<ScopedPermissionResolver["resolve"]>();
  resolve.mockImplementation((intent) => {
    switch (intent.kind) {
      case "tool": {
        const path = (intent.input as Record<string, unknown>).path;
        if (typeof path === "string" && path in byPath) {
          return byPath[path];
        }
        return defaultResult;
      }
      case "bash-command":
        return defaultResult;
      case "access-path": {
        const values = intent.path.matchValues();
        for (const value of values) {
          if (value in byPath) return byPath[value];
        }
        return defaultResult;
      }
      default:
        return assertNever(intent);
    }
  });
  return { resolve };
}

/**
 * Path-surface check result factory.
 *
 * Shared between bash-path.test.ts and path.test.ts; both use
 * toolName "path", source "special", origin "global" as defaults.
 */
export function makeGateCheckResult(
  overrides: Partial<PermissionCheckResult> = {},
): PermissionCheckResult {
  return {
    toolName: "path",
    state: "allow",
    source: "special",
    origin: { layer: "config", scope: "global", file: "/global.json" },
    ...overrides,
  };
}

/**
 * Mock of `ToolCallGateInputs` for `ToolCallGatePipeline` unit tests.
 *
 * Each method is a `vi.fn()` stub so callers retain full mock access
 * (`mock.calls`, `mockReturnValue`, etc.) on the returned object.
 * Pass `overrides` to replace individual stubs without rebuilding the whole
 * mock from scratch.
 */
export function makeGateInputs(
  overrides: {
    getActiveSkillEntries?: () => SkillPromptEntry[];
    getInfrastructureReadScope?: () => InfrastructureReadScope;
    getToolPreviewLimits?: () => ToolPreviewFormatterOptions;
    getPathNormalizer?: () => PathNormalizer;
    getShellToolAliases?: () => ShellToolsConfig | undefined;
    getCommandEffects?: () => DeclaredCommandEffects;
    getSelfProtectedRoots?: () => readonly ProtectedRoot[];
  } = {},
): ToolCallGateInputs {
  return {
    getActiveSkillEntries:
      overrides.getActiveSkillEntries ??
      vi.fn<() => SkillPromptEntry[]>(() => []),
    getInfrastructureReadScope:
      overrides.getInfrastructureReadScope ??
      vi.fn<() => InfrastructureReadScope>(() => ({
        dirs: [],
        excludedDirs: [],
      })),
    getToolPreviewLimits:
      overrides.getToolPreviewLimits ??
      vi.fn<() => ToolPreviewFormatterOptions>(() => ({
        toolInputPreviewMaxLength: 500,
        toolTextSummaryMaxLength: 100,
      })),
    getPathNormalizer:
      overrides.getPathNormalizer ??
      vi.fn<() => PathNormalizer>(
        () =>
          new PathNormalizer(
            pathFlavorForPlatform(process.platform),
            "/test/cwd",
          ),
      ),
    getShellToolAliases:
      overrides.getShellToolAliases ??
      vi.fn<() => ShellToolsConfig | undefined>(() => undefined),
    getCommandEffects:
      overrides.getCommandEffects ??
      vi.fn<() => DeclaredCommandEffects>(() => NO_DECLARED_COMMAND_EFFECTS),
    getSelfProtectedRoots:
      overrides.getSelfProtectedRoots ??
      vi.fn<() => readonly ProtectedRoot[]>(() => []),
  };
}

/**
 * Mock of `SkillInputGateInputs` for `SkillInputGatePipeline` unit tests.
 *
 * Returns a plain object with a `checkPermission` `vi.fn()` stub so callers
 * retain full mock access (`mockReturnValue`, `mock.calls`, etc.).
 */
export function makeSkillInputInputs(
  overrides: { checkPermission?: SkillInputGateInputs["checkPermission"] } = {},
): SkillInputGateInputs {
  return {
    checkPermission:
      overrides.checkPermission ??
      vi
        .fn<SkillInputGateInputs["checkPermission"]>()
        .mockReturnValue(makeCheckResult()),
  };
}

/**
 * Mock `GateNotifier` for `SkillInputGatePipeline` unit tests.
 *
 * Return type is intentionally unannotated so callers retain full `vi.fn()`
 * mock access (`mock.calls`, `toHaveBeenCalledWith`, etc.) — annotating with
 * `GateNotifier` would erase `Mock<...>` methods from the inferred type.
 */
export function makeNotifier() {
  return {
    warn: vi.fn<(message: string) => void>(),
  };
}

/**
 * A real resolver over a global `bash` policy, with `sessionGrants` as the
 * session layer.
 */
export function bashResolverOver(
  bash: Record<string, PermissionState>,
  sessionGrants: Ruleset = [],
): PermissionResolver {
  return new PermissionResolver(
    createInMemoryGlobalManager({ permission: { bash } }),
    { getRuleset: () => sessionGrants },
  );
}

/**
 * The bash gate's decision on `command` under a global `bash` policy, through
 * the real parse. Throws while the parser is cold: call `warmBashParser` in a
 * `beforeAll` first.
 */
export function decideBashChain(
  bash: Record<string, PermissionState>,
  command: string,
  sessionGrants: Ruleset = [],
): PermissionCheckResult {
  const units = bashCommandsOf(command);
  if (units === null) throw new Error("parser not warm");
  return resolveBashCommandCheck(
    command,
    units,
    undefined,
    bashResolverOver(bash, sessionGrants),
  );
}

const bashNormalizer = new PathNormalizer(
  pathFlavorForPlatform(process.platform),
  process.cwd(),
);

/** The units the synchronous parse enumerates, or `null` while cold. */
export function bashCommandsOf(command: string): BashCommand[] | null {
  return BashProgram.parseSync(command, bashNormalizer)?.commands() ?? null;
}
