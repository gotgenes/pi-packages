import type { AccessPath } from "#src/access-intent/access-path";
import type { BashCommand, BashProgram } from "#src/access-intent/bash/program";
import type { TokenEffect } from "#src/access-intent/effect";
import {
  capabilityDirectionOf,
  capabilitySurfaceForEffect,
  capabilitySurfaceForTool,
} from "#src/access-intent/path-surfaces";
import {
  getToolInputPath,
  type ToolPathSource,
} from "#src/access-intent/tool-input-path";
import type { PathNormalizer } from "#src/path/path-normalizer";
import type { ProtectedPaths } from "#src/path/protected-paths";
import type { ScopedPermissionResolver } from "#src/policy/permission-resolver";
import { pickMostRestrictive } from "#src/policy/restrictiveness";
import { floorToHumanOnlyAsk } from "#src/policy/self-protection";
import { buildPathAskPayload } from "#src/presentation/path-ask-payload";
import type {
  PromptEvidence,
  PromptPayload,
} from "#src/presentation/prompt-payload";
import { buildToolAskPayload } from "#src/presentation/tool-ask-payload";
import type { ToolAccessExtractorLookup } from "#src/tool-input/tool-access-extractor-registry";
import type { PermissionCheckResult, SelfProtection } from "#src/types";
import type { GateDescriptor, GateResult } from "./descriptor";
import {
  accessFactsFromPath,
  accessFactsFromValue,
  buildPathGateLogContext,
  buildPathGatePromptDetails,
} from "./helpers";
import type { ToolCallContext } from "./types";

/** What else the self-protection gate is handed, when the pipeline has it. */
interface SelfProtectionGateOptions {
  /** Extractors other extensions registered for their tools' paths. */
  extractors?: ToolAccessExtractorLookup;
}

/** A path the call writes, or may write, inside a protected root. */
interface ProtectedPathTarget {
  readonly kind: "path";
  readonly protection: SelfProtection;
  /** The narrowest `path`-family surface the access proved. */
  readonly surface: string;
  readonly path: AccessPath;
  /** The path as the call spelled it: the tool's argument, or the bash token. */
  readonly displayPath: string;
  /** What established a bash token's direction; absent for a tool's path. */
  readonly effect?: TokenEffect;
  readonly pathSource?: ToolPathSource;
  /** The resolved check, floored. */
  readonly check: PermissionCheckResult;
}

/** A bash unit that launches `pi` with a relaxing flag. */
interface RelaxedLaunchTarget {
  readonly kind: "launch";
  readonly unit: BashCommand;
  /** The resolved check, floored. */
  readonly check: PermissionCheckResult;
}

type ProtectedTarget = ProtectedPathTarget | RelaxedLaunchTarget;

/**
 * What the evidence entry says each protection guards, so the human sees why
 * this ask is theirs alone.
 */
const PROTECTION_EVIDENCE: Record<SelfProtection, string> = {
  "policy-file":
    "a permission policy file; only a human may approve this write",
  "forwarding-tree":
    "the permission-forwarding directory; only a human may approve this write",
  "relaxed-launch":
    "starts pi with a flag that relaxes policy; only a human may approve this launch",
};

/**
 * Build a pure descriptor for the self-protection gate (ADR 0016 §9).
 *
 * An agent's write to this extension's policy files, an agent definition
 * directory, or the forwarding tree, and its bash launch of `pi` with a
 * relaxing flag, become an ask only a human may approve. Constraint: each
 * target is resolved as the gate that owns its surface would resolve it, then
 * floored by {@link floorToHumanOnlyAsk}: a `deny` stands and anything else, a
 * session grant included, asks. Constraint: the most restrictive target
 * decides.
 *
 * Constraint: a target is a non-shell tool's path unless the tool proves a
 * read, or, for a shell, each path token whose effect is not a proven read and
 * each unit that launches `pi` relaxed.
 *
 * Constraint: a parent directory of a protected root is not a target. Making it
 * one measured at 255 extra prompts over this repository's history.
 *
 * Constraint: neither a write from inside an interpreter nor one inside an
 * inline-shell or `eval` payload is projected (ADR 0009), so neither is a
 * target.
 *
 * Constraint: the descriptor carries no session approval, so the prompt offers
 * no saved rule and a "for this session" answer approves only the one call,
 * recording nothing: every protected write asks.
 *
 * Constraint: its access facts carry `selfProtection`, which the delegation
 * envelope, the auto-approve terminal, and a serving node each read to refuse
 * it.
 *
 * Constraint: see constraints.md, "Both nodes share one self-protection floor".
 * Constraint: see constraints.md, "A self-protected ask stays marked".
 *
 * Returns `null` when the call reaches no protected target.
 */
export function describeSelfProtectionGate(
  tcc: ToolCallContext,
  bashProgram: BashProgram | null,
  resolver: ScopedPermissionResolver,
  normalizer: PathNormalizer,
  protectedPaths: ProtectedPaths<SelfProtection>,
  { extractors }: SelfProtectionGateOptions = {},
): GateResult {
  const agentName = tcc.agentName ?? undefined;
  const targets = bashProgram
    ? shellTargets(bashProgram, resolver, protectedPaths, agentName)
    : toolTargets(tcc, resolver, normalizer, protectedPaths, extractors);
  const decisive = pickMostRestrictive(targets.map(({ check }) => check));
  const target = targets.find(({ check }) => check === decisive);
  if (target === undefined) return null;
  return target.kind === "path"
    ? describePathTarget(tcc, bashProgram, target)
    : describeLaunchTarget(tcc, target);
}

function toolTargets(
  tcc: ToolCallContext,
  resolver: ScopedPermissionResolver,
  normalizer: PathNormalizer,
  protectedPaths: ProtectedPaths<SelfProtection>,
  extractors: ToolAccessExtractorLookup | undefined,
): ProtectedTarget[] {
  const { path: filePath, source } = getToolInputPath(
    tcc.toolName,
    tcc.input,
    extractors,
  );
  if (!filePath) return [];
  const surface = capabilitySurfaceForTool("path", tcc.toolName);
  if (capabilityDirectionOf(surface) === "read") return [];
  const path = normalizer.forToolPath(tcc.toolName, filePath);
  const protection = protectedPaths.kindOf(path);
  if (protection === undefined) return [];
  const check = resolver.resolve({
    kind: "access-path",
    surface,
    path,
    agentName: tcc.agentName ?? undefined,
  });
  return [
    {
      kind: "path",
      protection,
      surface,
      path,
      displayPath: filePath,
      pathSource: source,
      check: floorToHumanOnlyAsk(check, protection),
    },
  ];
}

function shellTargets(
  program: BashProgram,
  resolver: ScopedPermissionResolver,
  protectedPaths: ProtectedPaths<SelfProtection>,
  agentName: string | undefined,
): ProtectedTarget[] {
  const paths = program
    .pathRuleCandidates()
    .flatMap(({ token, path, effect }): ProtectedTarget[] => {
      if (effect.effect === "read") return [];
      const protection = protectedPaths.kindOf(path);
      if (protection === undefined) return [];
      const surface = capabilitySurfaceForEffect("path", effect.effect);
      const check = resolver.resolve({
        kind: "access-path",
        surface,
        path,
        agentName,
      });
      return [
        {
          kind: "path",
          protection,
          surface,
          path,
          displayPath: token,
          effect,
          check: floorToHumanOnlyAsk(check, protection),
        },
      ];
    });
  const launches = relaxedLaunchUnits(program.commands()).map(
    (unit): ProtectedTarget => {
      const check = resolver.resolve({
        kind: "bash-command",
        surface: "bash",
        command: unit.text,
        spellings: unit.spellings ?? [],
        agentName,
      });
      return {
        kind: "launch",
        unit,
        check: floorToHumanOnlyAsk(check, "relaxed-launch"),
      };
    },
  );
  return [...paths, ...launches];
}

/**
 * Every unit that launches `pi` relaxed. Constraint: units inside wrappers'
 * executed commands count too, or `sh -c 'pi --unrestricted'` escapes this
 * gate.
 */
function relaxedLaunchUnits(units: readonly BashCommand[]): BashCommand[] {
  return units.flatMap((unit) => [
    ...(unit.relaxedPiLaunch ? [unit] : []),
    ...relaxedLaunchUnits(unit.executedCommandUnits ?? []),
  ]);
}

function describePathTarget(
  tcc: ToolCallContext,
  bashProgram: BashProgram | null,
  target: ProtectedPathTarget,
): GateDescriptor {
  const { protection, surface, path, displayPath, check } = target;
  const command = bashProgram?.commandText();
  const commandFact = command === undefined ? {} : { command };
  const payload = withProtectionEvidence(
    buildPathAskPayload({
      toolName: tcc.toolName,
      pathValue: displayPath,
      resolvedPath: path.resolvedAlias(),
      agentName: tcc.agentName,
      matchedPattern: check.matchedPattern,
      surface,
      ...(target.effect === undefined ? {} : { decidingEffect: target.effect }),
    }),
    protection,
  );
  return {
    surface,
    input: { path: displayPath },
    payload,
    promptDetails: {
      ...buildPathGatePromptDetails(tcc, displayPath, {
        ...accessFactsFromPath(surface, path),
        selfProtection: protection,
      }),
      ...commandFact,
    },
    logContext: {
      ...buildPathGateLogContext(tcc, displayPath, target.pathSource),
      ...commandFact,
      selfProtection: protection,
    },
    decision: { surface, value: displayPath },
    preCheck: check,
  };
}

function describeLaunchTarget(
  tcc: ToolCallContext,
  target: RelaxedLaunchTarget,
): GateDescriptor {
  const { unit, check } = target;
  const payload = withProtectionEvidence(
    buildToolAskPayload({
      check: { ...check, command: unit.text },
      agentName: tcc.agentName,
      surface: "bash",
      invokedToolName: tcc.toolName,
      input: tcc.input,
    }),
    "relaxed-launch",
  );
  return {
    surface: "bash",
    input: { command: unit.text },
    payload,
    promptDetails: {
      source: "tool_call",
      agentName: tcc.agentName,
      toolCallId: tcc.toolCallId,
      toolName: tcc.toolName,
      command: unit.text,
      accessIntent: {
        ...accessFactsFromValue("bash", unit.text),
        selfProtection: "relaxed-launch",
      },
    },
    logContext: {
      source: "tool_call",
      toolCallId: tcc.toolCallId,
      toolName: tcc.toolName,
      agentName: tcc.agentName,
      command: unit.text,
      selfProtection: "relaxed-launch",
    },
    decision: { surface: "bash", value: unit.text },
    preCheck: check,
  };
}

/** Append the entry saying what is protected and that only a human may approve. */
function withProtectionEvidence(
  payload: PromptPayload,
  protection: SelfProtection,
): PromptPayload {
  const entry: PromptEvidence = {
    label: "Self-protection",
    text: PROTECTION_EVIDENCE[protection],
    detail: null,
  };
  return { ...payload, evidence: [...payload.evidence, entry] };
}
