import type { AccessPath } from "#src/access-intent/access-path";
import { PATH_BEARING_TOOLS } from "#src/access-intent/path-surfaces";
import { getPathBearingToolPath } from "#src/access-intent/tool-input-path";
import {
  classifyToolKind,
  type ShellInvocation,
} from "#src/access-intent/tool-kind";
import type { DenyCoverage } from "#src/policy/permission-resolver";
import {
  bashCoveredDenies,
  type CoveredDenies,
  NO_COVERED_DENIES,
  type SessionApprovalSuggestion,
  type SessionPatternsSuggestion,
  suggestBashChainSessionPatterns,
  suggestBashSessionPattern,
  suggestExactSessionPattern,
  suggestPathSessionPattern,
  suggestSessionPattern,
} from "#src/presentation/pattern-suggest";
import { buildToolAskPayload } from "#src/presentation/tool-ask-payload";
import { SessionApproval } from "#src/session/session-approval";
import type { ToolPreviewFormatter } from "#src/tool-input/tool-preview-formatter";
import type { AskingBashUnit, PermissionCheckResult } from "#src/types";
import type { GateDescriptor } from "./descriptor";
import {
  accessFactsFromPath,
  accessFactsFromValue,
  deriveDecisionValue,
} from "./helpers";
import type { ToolCallContext } from "./types";

/**
 * A path-bearing tool call's resolved path, paired with the session scope
 * approving it would grant.
 *
 * The pattern is derived by the pipeline's `PathNormalizer`, which owns the
 * session's `PathFlavor`, rather than re-derived here from `path.value()` — so
 * the gate carries the platform's separator semantics without holding them
 * (#655).
 */
export interface ToolPathAccess {
  readonly path: AccessPath;
  readonly approvalPatterns: readonly string[];
  /**
   * The config denies the path's directory scope would cover on the tool's
   * surface, which is why `approvalPatterns` is the exact path. Absent or
   * empty when it covers none.
   */
  readonly coveredDenies?: readonly string[];
}

/**
 * Derive the value used for session-approval pattern suggestions.
 *
 * Bash → command string; MCP → qualified target; everything else → catch-all
 * wildcard. A path-bearing tool that resolved a path never reaches here — its
 * suggestion comes from the already-derived {@link ToolPathAccess} patterns.
 */
function deriveSuggestionValue(
  toolName: string,
  check: PermissionCheckResult,
): string {
  switch (classifyToolKind(toolName)) {
    case "bash":
      return check.command ?? "";
    case "mcp":
      return check.target ?? "mcp";
    default:
      return "*";
  }
}

/**
 * The surface a tool call is gated on.
 *
 * Constraint: a shell invocation (native `bash` or an aliased shell tool) is
 * gated on the `bash` surface, and a Pi MCP tool on the `mcp` surface — their session rule,
 * decision value, and suggestion are shaped by that surface — while the
 * invoked tool name is preserved in the prompt and review log so a user sees
 * which tool actually ran (#574).
 */
function gateSurfaceOf(
  toolName: string,
  shell: ShellInvocation | null | undefined,
): string {
  if (shell) return "bash";
  if (classifyToolKind(toolName) === "mcp-tool") return "mcp";
  return toolName;
}

/** A session option: the approval to record and the label offering it. */
interface SessionOption {
  readonly approval: SessionApproval;
  readonly label: string;
}

/**
 * The session option for a path-bearing tool, from its derived patterns, its
 * label naming the config denies a directory scope would have covered.
 */
function pathSessionOption(
  gateSurface: string,
  { approvalPatterns, coveredDenies }: ToolPathAccess,
): SessionOption {
  return optionFromPatterns(
    suggestPathSessionPattern(gateSurface, approvalPatterns, coveredDenies),
  );
}

/** The session option recording every pattern a suggestion names. */
function optionFromPatterns(
  suggestion: SessionPatternsSuggestion,
): SessionOption {
  return {
    approval: SessionApproval.forPatterns(
      suggestion.surface,
      suggestion.patterns,
    ),
    label: suggestion.label,
  };
}

/**
 * The session option for a gate whose value is not a path.
 *
 * Constraint: a bash chain with several units still asking grants one pattern
 * per unit. The answer covers every one of them, so the grant has to as well,
 * rather than only the unit the prompt's value names. Each unit's covered
 * denies are already stamped on the check ({@link withCoveredDenies}).
 */
function valueSessionOption(
  toolName: string,
  gateSurface: string,
  check: PermissionCheckResult,
  coveredDenies: CoveredDenies,
): SessionOption {
  const askingUnits = check.askingUnits ?? [];
  if (gateSurface === "bash" && askingUnits.length > 1) {
    return optionFromPatterns(suggestBashChainSessionPatterns(askingUnits));
  }
  const suggestion = suggestValueSessionPattern(
    toolName,
    gateSurface,
    check,
    coveredDenies,
  );
  return {
    approval: SessionApproval.single(suggestion.surface, suggestion.pattern),
    label: suggestion.label,
  };
}

/**
 * The session approval for a gate whose value is not a path.
 *
 * A Pi MCP tool is approved by its own full name, which is one of its `mcp`
 * candidates: exactly the tool asked about, never the wider server prefix the
 * proxy target heuristic would suggest. A bash command's suggestion says when
 * its arity pattern would cover a config deny.
 */
function suggestValueSessionPattern(
  toolName: string,
  gateSurface: string,
  check: PermissionCheckResult,
  coveredDenies: CoveredDenies,
): SessionApprovalSuggestion {
  if (classifyToolKind(toolName) === "mcp-tool") {
    return suggestExactSessionPattern(gateSurface, toolName.trim());
  }
  if (gateSurface === "bash") {
    return suggestBashSessionPattern(
      deriveSuggestionValue(gateSurface, check),
      coveredDenies,
    );
  }
  return suggestSessionPattern(
    gateSurface,
    deriveSuggestionValue(gateSurface, check),
  );
}

/** What else the per-tool gate knows about the call, when the pipeline resolved it. */
interface ToolGateOptions {
  /** The path-bearing tool's resolved path and the session scope it grants. */
  pathAccess?: ToolPathAccess;
  /** The shell invocation, when the tool is native `bash` or an aliased shell tool. */
  shell?: ShellInvocation | null;
  /**
   * The policy's deny coverage; absent, no deny is reported covered. A config
   * deny outranks every session rule regardless, so its absence costs the
   * label's accuracy, never a bypass.
   */
  denyCoverage?: DenyCoverage;
}

/**
 * Build a pure descriptor for the normal tool permission gate.
 *
 * Takes a pre-computed PermissionCheckResult (from checkPermission) and
 * returns a GateDescriptor that the runner can execute. No side effects.
 */
export function describeToolGate(
  tcc: ToolCallContext,
  check: PermissionCheckResult,
  formatter: ToolPreviewFormatter,
  { pathAccess, shell, denyCoverage }: ToolGateOptions = {},
): GateDescriptor {
  const gateSurface = gateSurfaceOf(tcc.toolName, shell);
  const coveredDenies: CoveredDenies = denyCoverage
    ? (pattern) =>
        denyCoverage.denyPatternsCoveredBy(
          "bash",
          [pattern],
          tcc.agentName ?? undefined,
        )
    : NO_COVERED_DENIES;

  const permissionLogContext = formatter.getPermissionLogContext(
    check,
    tcc.input,
    PATH_BEARING_TOOLS,
  );

  // Constraint: the chain's session option and the units a narrowing reads
  // share one stamping of each asking unit's covered denies, so a narrowing
  // reads the choice this gate offered.
  const stamped = withCoveredDenies(check, coveredDenies);

  // The session approval and label for the "for this session" option.
  const sessionOption = pathAccess
    ? pathSessionOption(gateSurface, pathAccess)
    : valueSessionOption(tcc.toolName, gateSurface, stamped, coveredDenies);

  const payload = buildToolAskPayload({
    check,
    agentName: tcc.agentName,
    surface: gateSurface,
    invokedToolName: tcc.toolName,
    input: tcc.input,
    formatter,
  });

  const decisionValue = deriveDecisionValue(
    gateSurface,
    check,
    getPathBearingToolPath(tcc.toolName, tcc.input) ?? undefined,
  );

  // A path-bearing tool carries the AccessPath's alias set; every other surface
  // (bash command, MCP target, plain tool) carries its already-portable value,
  // and a bash ask the floor that raised it.
  const accessIntent = pathAccess
    ? accessFactsFromPath(gateSurface, pathAccess.path)
    : {
        ...accessFactsFromValue(gateSurface, decisionValue),
        ...floorFact(check),
        ...askingUnitsFact(stamped),
      };

  return {
    surface: gateSurface,
    input: tcc.input,
    payload,
    sessionApproval: sessionOption.approval,
    promptDetails: {
      source: "tool_call",
      agentName: tcc.agentName,
      toolCallId: tcc.toolCallId,
      toolName: tcc.toolName,
      sessionLabel: sessionOption.label,
      accessIntent,
      ...permissionLogContext,
    },
    logContext: {
      source: "tool_call",
      toolCallId: tcc.toolCallId,
      toolName: tcc.toolName,
      ...permissionLogContext,
      ...floorExemptionFact(check),
    },
    decision: {
      surface: gateSurface,
      value: decisionValue,
    },
  };
}

/**
 * The check with each asking unit stamped with the config denies its arity
 * session pattern would cover, so the chain's session option and the units a
 * narrowing reads are built from one decision. A unit that covers none keeps
 * no key, and a check that lists no asking units is returned as is, so the
 * lookup is consulted only for a bash chain.
 */
function withCoveredDenies(
  check: PermissionCheckResult,
  coveredDenies: CoveredDenies,
): PermissionCheckResult {
  if (check.askingUnits === undefined) return check;
  return {
    ...check,
    askingUnits: check.askingUnits.map((unit) => {
      const denies = bashCoveredDenies(unit.command, coveredDenies);
      return denies.length === 0 ? unit : { ...unit, coveredDenies: denies };
    }),
  };
}

/**
 * Why a bash wrapper's floor did not apply, when one did not (#803).
 *
 * The blame line ADR 0013 §11 asks the review log to record: `matchedPattern`
 * names the rule that decided and `executedUnit` the command it decided about,
 * and this names why that rule was consulted instead of the floor. Absent for
 * every other decision, so a line states what was true rather than enumerating
 * what was not.
 *
 * Constraint: it rides the gate's `logContext` rather than the prompt payload,
 * because an exempt unit's usual outcome is that no prompt happens at all. A
 * bash path ask's blame is the opposite case — it explains a prompt — so it is
 * a payload fact instead.
 */
function floorExemptionFact(
  check: PermissionCheckResult,
): Record<string, unknown> {
  return check.floorExemption === undefined
    ? {}
    : { floorExemption: check.floorExemption };
}

/**
 * The floor that raised a bash ask, as a child-fixed fact for the wire.
 *
 * Only the child's parse knows a unit was a wrapper or failed to parse, so the
 * serving node of a forwarded ask cannot recompute it (ADR 0008). Absent when
 * no floor was raised, so every other ask's facts keep their exact shape.
 */
function floorFact(check: PermissionCheckResult): { floor?: string } {
  return check.floor === undefined ? {} : { floor: check.floor };
}

/**
 * Every unit of a bash chain the child left asking, as a child-fixed fact for
 * the wire, so the serving node judges each command rather than the winner
 * alone (#1030), each with the config denies its session pattern avoided, so
 * a narrowing keeps the pattern the gate chose. Absent when the check lists
 * none.
 */
function askingUnitsFact(check: PermissionCheckResult): {
  askingUnits?: AskingBashUnit[];
} {
  return check.askingUnits === undefined
    ? {}
    : { askingUnits: [...check.askingUnits] };
}
