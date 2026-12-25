import { BashProgram } from "#src/access-intent/bash/program";
import { getPathBearingToolPath } from "#src/access-intent/tool-input-path";
import {
  resolveShellInvocation,
  type ShellInvocation,
} from "#src/access-intent/tool-kind";
import type { DeclaredCommandEffects } from "#src/config/command-effects-config";
import type { ShellToolsConfig } from "#src/config/config-schema";
import type { ProtectedRoot } from "#src/config/extension-paths";
import type { PathNormalizer } from "#src/path/path-normalizer";
import type { InfrastructureReadScope } from "#src/path/pi-infrastructure-read";
import { ProtectedPaths } from "#src/path/protected-paths";
import type { SkillLocation } from "#src/path/skill-files";
import type {
  DenyCoverage,
  ScopedPermissionResolver,
} from "#src/policy/permission-resolver";
import {
  NO_SUSPENSION_AUDIT,
  type SuspensionAudit,
} from "#src/policy/suspension-audit";
import type { ToolAccessExtractorLookup } from "#src/tool-input/tool-access-extractor-registry";
import type { ToolInputFormatterLookup } from "#src/tool-input/tool-input-formatter-registry";
import {
  ToolPreviewFormatter,
  type ToolPreviewFormatterOptions,
} from "#src/tool-input/tool-preview-formatter";
import type { DeepReadonly, PermissionCheckResult } from "#src/types";
import { resolveBashCommandCheck } from "./bash-command";
import { describeBashExternalDirectoryGate } from "./bash-external-directory";
import { describeBashPathGate } from "./bash-path";
import { type GateResult, orderDenyFirst } from "./descriptor";
import { describeExternalDirectoryGate } from "./external-directory";
import { describePathGate } from "./path";
import { PathSessionSuggester } from "./path-session-suggester";
import type { GateRunner } from "./runner";
import { describeSelfProtectionGate } from "./self-protection";
import { describeSkillReadGate } from "./skill-read";
import { describeToolGate, type ToolPathAccess } from "./tool";
import type { GateOutcome, ToolCallContext } from "./types";

/**
 * Narrow interface the pipeline needs from its session-side dependency.
 *
 * The query methods needed to assemble gate inputs.
 * The resolver is injected separately as a constructor parameter.
 *
 * `PermissionSession` declares `implements ToolCallGateInputs`, so a method
 * added here is a compile error until the session provides it.
 */
export interface ToolCallGateInputs {
  /** The skills whose files the skill-read gate covers. */
  getActiveSkillEntries(): readonly SkillLocation[];
  /** Where infrastructure reads are auto-allowed (static + config-derived). */
  getInfrastructureReadScope(): InfrastructureReadScope;
  /** Resolved tool-preview formatter options from the current config. */
  getToolPreviewLimits(): ToolPreviewFormatterOptions;
  /** The session's path normalizer (platform + cwd baked in). */
  getPathNormalizer(): PathNormalizer;
  /**
   * The configured shell-tool aliases (`shellTools`), or `undefined` when none
   * are set. Consulted by {@link resolveShellInvocation} so an aliased shell
   * tool is gated through the bash stack at parity with native `bash` (#574).
   */
  getShellToolAliases(): DeepReadonly<ShellToolsConfig> | undefined;
  /**
   * The user's `commandEffects` declarations, scope stamped, so a declared
   * command's path operands route by their declared effect.
   */
  getCommandEffects(): DeclaredCommandEffects;
  /**
   * The locations an agent's write to is a human-only ask (ADR 0016 §9): the
   * global roots plus this session's project roots.
   */
  getSelfProtectedRoots(): readonly ProtectedRoot[];
}

/** The pipeline's optional collaborators, each absent when nothing registered one. */
interface ToolCallGatePipelineOptions {
  /** Formatters other extensions registered for their tools' previews. */
  formatters?: ToolInputFormatterLookup;
  /** Extractors other extensions registered for their tools' paths. */
  extractors?: ToolAccessExtractorLookup;
  /** The policy's deny coverage, for deny-aware bash and path suggestions. */
  denyCoverage?: DenyCoverage;
  /** Records the suspended rules that would have decided the call's checks. */
  suspensions?: SuspensionAudit;
}

/**
 * Owns the ordered tool-call gate-producer assembly and the run loop.
 *
 * Constructed once in the composition root and injected into
 * `PermissionGateHandler`. `evaluate(tcc, runner)` encapsulates:
 * - bash-command extraction and single `BashProgram.parse` (#308)
 * - `ToolPreviewFormatter` construction from `getToolPreviewLimits()`
 * - infrastructure-read scope from `getInfrastructureReadScope()`
 * - all seven gate producers in their prescribed order
 * - the run loop, which runs an unconditionally denying gate ahead of the
 *   rest and returns the first block outcome, or allow
 */
export class ToolCallGatePipeline {
  constructor(
    private readonly resolver: ScopedPermissionResolver,
    private readonly inputs: ToolCallGateInputs,
    private readonly options: ToolCallGatePipelineOptions = {},
  ) {}

  async evaluate(
    tcc: ToolCallContext,
    runner: GateRunner,
  ): Promise<GateOutcome> {
    // Resolve the shell invocation once: native `bash` and any tool recorded in
    // `shellTools` both yield a command (+ optional workdir); every other tool
    // yields null (#574). Constraint: the bash gates share the single
    // BashProgram parsed from that command instead of each re-parsing (#308).
    const shell = resolveShellInvocation(
      tcc.toolName,
      tcc.input,
      this.inputs.getShellToolAliases(),
    );
    const normalizer = this.inputs.getPathNormalizer();
    const bashProgram = shell?.command
      ? await BashProgram.parse(shell.command, normalizer, {
          workdir: shell.workdir,
          commandEffects: this.inputs.getCommandEffects(),
        })
      : null;

    const formatter = new ToolPreviewFormatter(
      this.inputs.getToolPreviewLimits(),
      this.options.formatters,
    );

    const infraScope = this.inputs.getInfrastructureReadScope();
    const suggester = new PathSessionSuggester(
      normalizer,
      this.options.denyCoverage,
      tcc.agentName ?? undefined,
    );

    const protectedPaths = new ProtectedPaths(
      normalizer,
      this.inputs.getSelfProtectedRoots(),
    );

    // Constraint: every producer resolves through the witness, never the bare
    // resolver, or a check it made would be missing from the call's record.
    const suspensions = this.options.suspensions ?? NO_SUSPENSION_AUDIT;
    const witness = suspensions.witness(this.resolver);

    const gateProducers: Array<() => GateResult | Promise<GateResult>> = [
      () =>
        describeSkillReadGate(tcc, witness, normalizer, () =>
          this.inputs.getActiveSkillEntries(),
        ),
      () =>
        describePathGate(tcc, witness, normalizer, {
          extractors: this.options.extractors,
          suggester,
        }),
      () =>
        describeExternalDirectoryGate(tcc, infraScope, witness, normalizer, {
          extractors: this.options.extractors,
          suggester,
        }),
      () =>
        describeBashExternalDirectoryGate(
          tcc,
          bashProgram,
          witness,
          normalizer,
          { suggester },
        ),
      () => describeBashPathGate(tcc, bashProgram, witness, suggester),
      () => {
        const { toolCheck, pathAccess } = this.resolvePerToolCheck(
          tcc,
          shell,
          bashProgram,
          normalizer,
          suggester,
          witness,
        );
        const toolDescriptor = describeToolGate(tcc, toolCheck, formatter, {
          pathAccess,
          shell,
          denyCoverage: this.options.denyCoverage,
        });
        toolDescriptor.preCheck = toolCheck;
        return toolDescriptor;
      },
      () =>
        describeSelfProtectionGate(
          tcc,
          bashProgram,
          witness,
          normalizer,
          protectedPaths,
          { extractors: this.options.extractors },
        ),
    ];

    // Constraint: produce every gate before running any of them, and run an
    // unconditional deny first, so a deny on a later gate is known before an
    // earlier one suspends the call on an `ask` nobody's answer could change
    // (#899). Constraint: producing is side-effect-free — all logging and event
    // emission happens after it, in the witness's report and `runner.run` — and the loop below already
    // produced every gate on any call it did not block.
    const gates: GateResult[] = [];
    for (const produce of gateProducers) {
      gates.push(await produce());
    }
    witness.report({
      source: "tool_call",
      toolCallId: tcc.toolCallId,
      toolName: tcc.toolName,
      agentName: tcc.agentName,
    });

    // Constraint: stop at the first block. A pre-empted call then records the
    // denial alone, and a gate whose answer had no consequence emits no
    // `permissions:decision` event.
    for (const gate of orderDenyFirst(gates)) {
      const outcome = await runner.run(gate, tcc.agentName);
      if (outcome.action === "block") {
        return outcome;
      }
    }

    return { action: "allow" };
  }

  /**
   * Resolve the per-tool gate's check, choosing the intent by tool shape:
   * bash chains its sub-commands; a path-bearing tool with a path emits an
   * `access-path` intent (so the per-tool surface matches lexical ∪ canonical,
   * #502); every other tool (and a path-bearing tool with no path) keeps the
   * raw `tool` intent the manager normalizes.
   *
   * Constraint: a path-bearing tool's path is built with `forToolPath`, so a
   * per-tool rule is matched against the file Pi opens rather than the spelling
   * the model typed.
   *
   * Returns the resolved path alongside the check, already paired with the
   * session scope approving it grants and the config denies a directory scope
   * would cover — derived here, where the normalizer lives, rather than inside
   * the gate (#655).
   */
  private resolvePerToolCheck(
    tcc: ToolCallContext,
    shell: ShellInvocation | null,
    bashProgram: BashProgram | null,
    normalizer: PathNormalizer,
    suggester: PathSessionSuggester,
    witness: ScopedPermissionResolver,
  ): { toolCheck: PermissionCheckResult; pathAccess?: ToolPathAccess } {
    if (shell) {
      if (bashProgram) {
        return {
          toolCheck: resolveBashCommandCheck(
            bashProgram.commandText(),
            bashProgram.commands(),
            tcc.agentName ?? undefined,
            witness,
          ),
        };
      }
      // A shell invocation whose command did not parse (e.g. empty) still
      // resolves on the `bash` surface, so an aliased tool never falls through
      // to its own extension-tool surface.
      return {
        toolCheck: witness.resolve({
          kind: "tool",
          surface: "bash",
          input: { command: shell.command },
          agentName: tcc.agentName ?? undefined,
        }),
      };
    }

    const filePath = getPathBearingToolPath(tcc.toolName, tcc.input);
    if (filePath !== null) {
      const accessPath = normalizer.forToolPath(tcc.toolName, filePath);
      const { approval, coveredDenies } = suggester.suggest([
        { surface: tcc.toolName, path: accessPath },
      ]);
      return {
        pathAccess: {
          path: accessPath,
          approvalPatterns: approval.grants.map(({ pattern }) => pattern),
          coveredDenies: coveredDenies.proven,
        },
        toolCheck: witness.resolve({
          kind: "access-path",
          surface: tcc.toolName,
          path: accessPath,
          agentName: tcc.agentName ?? undefined,
        }),
      };
    }

    return {
      toolCheck: witness.resolve({
        kind: "tool",
        surface: tcc.toolName,
        input: tcc.input,
        agentName: tcc.agentName ?? undefined,
      }),
    };
  }
}
