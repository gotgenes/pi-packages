import type {
  BashCommand,
  WrapperKind,
} from "#src/access-intent/bash/command-enumeration";
import { firstExecutedCommandDeny } from "#src/policy/executed-command-deny";
import type { ScopedPermissionResolver } from "#src/policy/permission-resolver";
import { pickMostRestrictive } from "#src/policy/restrictiveness";
import {
  type ExecutedBashCommand,
  type FloorExemption,
  isSessionGrant,
  type PermissionCheckResult,
} from "#src/types";

/**
 * Resolve the bash command-pattern decision for a (possibly chained) command.
 *
 * A bash invocation may be a shell program with several commands joined by
 * `&&`, `||`, `;`, `|`, `&`, or newlines. Matching the whole string against the
 * bash patterns lets a denied command ride through on an allowed leading one
 * (issue #301). Instead, the caller supplies the program's command units (from
 * the shared `BashProgram.commands()` parse) — including those nested inside
 * substitutions and subshells (#306); each is evaluated on the `bash` surface
 * and the most restrictive result wins (`deny > ask > allow`).
 *
 * The selected result carries the offending sub-command in `command`, its rule
 * in `matchedPattern`, and the offending command's execution context in
 * `commandContext` (set only for a nested command), so the prompt,
 * session-approval suggestion, and decision event scope to that command.
 *
 * A wrapper unit (flagged with a `wrapperKind` by the enumerator) hides or
 * indirects the command that should be gated, so an `allow` is floored up to a
 * synthetic `ask` — the `<opaque-bash-wrapper>` pattern for an inline-shell
 * payload (`bash -c`/`eval`, #481) or `<indirection-bash-wrapper>` for a
 * prefix/exec wrapper (`sudo`/`env`/`xargs`/`find -exec`/…, #490) — to keep it
 * from riding a permissive rule; an explicit `deny`/`ask` on the wrapper is left
 * untouched (`deny > ask > allow`). A wrapper the enumerator marked exempt is
 * decided by the command it runs instead, in that command's own spellings, or
 * by its own rule when it names no command (a bare `env`).
 *
 * Whatever the wrapper's own rule or a session grant says, a rule that denies
 * the command a wrapper unit runs denies the unit (#1164): the enumerator gives
 * the unit that command's units, and only a `deny` is read from them, so the
 * check can tighten and never relieve.
 *
 * A trivially-empty command (an empty, whitespace-only, or comment-only line)
 * has genuinely nothing to gate, so the whole `command` is resolved as before.
 *
 * Constraint: when the *primary* parse matched nothing, the whole command
 * string is the only surface an explicit `deny` can reach, so it is resolved
 * first and a `deny` covering it denies outright rather than being masked into
 * an approvable prompt (#712). Constraint: with no units at all the result also
 * fails closed to a synthetic `ask`, so a permissive top-level `*` cannot
 * silently allow an unparseable command (e.g. `cd /repo && git push` riding a
 * top-level allow on the empty-parse path) — #452. A command whose units are
 * *all* salvaged (#875) takes the same whole-string check, because its primary
 * parse matched nothing either; only the synthetic `ask` is skipped, since the
 * recovered units now carry the verdict.
 *
 * A *partial* parse failure is the other half of that clause: the units the
 * recovery produced are enumerated normally, and any one the enumerator marked
 * {@link BashCommand.parseUnresolved} has its `allow` floored to a synthetic
 * `ask` naming the whole command (`<unparsed-bash-subtree>`, #840), because
 * recovered structure is not evidence of what runs.
 *
 * Pure and synchronous: the (async, tree-sitter) parse happens once in the
 * handler, which passes the decomposed `commands` here.
 */
/**
 * The synthetic `matchedPattern` recorded when a wrapper unit's `allow` is
 * floored to `ask`, keyed by the wrapper kind that caused the floor.
 */
const WRAPPER_SENTINEL: Record<WrapperKind, string> = {
  "opaque-payload": "<opaque-bash-wrapper>",
  indirection: "<indirection-bash-wrapper>",
};

/**
 * The synthetic `matchedPattern` recorded when a unit the parse could not
 * resolve has its `allow` floored to `ask` (ADR 0013 §10, #840).
 */
const UNPARSED_SUBTREE_SENTINEL = "<unparsed-bash-subtree>";

/**
 * The synthetic `matchedPattern` recorded when a command the parse matched
 * nothing in is floored to `ask` (#452).
 */
const UNPARSEABLE_COMMAND_SENTINEL = "<unparseable-bash-command>";

export function resolveBashCommandCheck(
  command: string,
  commands: BashCommand[],
  agentName: string | undefined,
  resolver: ScopedPermissionResolver,
): PermissionCheckResult {
  if (isTriviallyEmptyCommand(command)) {
    return resolveOnBashSurface(command, [], agentName, resolver);
  }

  if (!commands.some((cmd) => cmd.salvaged !== true)) {
    // The primary parse matched nothing, so the whole command string is the
    // only surface an explicit `deny` can reach (#452, #712) — a rule naming
    // the command in context (`"* rm -rf *"`) matches the string and not the
    // fragment. Constraint: this keys on the primary parse, never on
    // `commands.length === 0`, so it runs whether or not the salvage went on to
    // recover units from the wreckage: `> f <<'M' 2>&1 | rm -rf /tmp/x` has
    // zero primary units and one salvaged one, and keying the check on the
    // combined list would silently drop a `deny` the pre-salvage gate reached
    // (#875).
    const whole = resolveOnBashSurface(command, [], agentName, resolver);
    if (whole.state === "deny") {
      return whole;
    }
    if (commands.length === 0) {
      // Like a wrapper floor, the floor keeps the origin of the rule it
      // overrides, and any fail-closed floor on it: here, the rule the whole
      // command resolved to.
      return {
        state: "ask",
        toolName: "bash",
        source: "bash",
        origin: whole.origin,
        ...(whole.ruleFloor === undefined
          ? {}
          : { ruleFloor: whole.ruleFloor }),
        command,
        matchedPattern: UNPARSEABLE_COMMAND_SENTINEL,
        floor: UNPARSEABLE_COMMAND_SENTINEL,
      };
    }
  }

  const units = commands.map((cmd) =>
    resolveCommandUnit(cmd, command, agentName, resolver),
  );
  const checks = units.map((unit) => unit.check);
  const winner =
    pickMostRestrictive(checks) ??
    resolveOnBashSurface(command, [], agentName, resolver);
  return withAskingUnits(withChainFloor(winner, checks), units);
}

/**
 * One unit's verdict, and the spellings of the command that verdict names
 * (`check.command`).
 *
 * The two travel together because a site can replace `check.command`, and the
 * spellings describe one text only. Constraint: a site that changes the command
 * decides its spellings in the same expression, so they can never ride beside a
 * text they do not spell.
 *
 * The commands the unit runs ride beside them, empty for a unit that runs
 * none: they are what the unit's text runs, and still run under any command a
 * site names in its place, so a site that replaces `command` states whether to
 * keep them.
 *
 * So does the floor the unit's `allow` takes, whatever its verdict: a fact of
 * the parse, which a site that rebuilds the unit states as well.
 */
interface ResolvedUnit {
  check: PermissionCheckResult;
  spellings: readonly string[];
  executedCommands: readonly ExecutedBashCommand[];
  allowFloor: string | undefined;
}

/**
 * List on an asking winner every unit of the chain the gate left asking.
 *
 * Constraint: the winner names one command, but a forwarded ask's answer
 * approves the whole tool call, so the serving node has to judge every unit the
 * child could not resolve (#1030), in the spellings the child matched it in,
 * which only the child's parse can produce (#1019). A wrapper unit also carries
 * the commands it runs, which only the child's parse can produce either, so a
 * serving deny on one of them denies the unit (#1176). A unit the child's rules
 * or the session allowed stays home.
 *
 * Constraint: each unit names the floor its `allow` takes, whatever rule the
 * child asked on. The serving node's own rule may allow what the child's asked
 * about, and without the floor that `allow` would approve a wrapper or a partly
 * parsed command the serving node's own gate floors.
 */
function withAskingUnits(
  winner: PermissionCheckResult,
  units: readonly ResolvedUnit[],
): PermissionCheckResult {
  if (winner.state !== "ask") return winner;
  const askingUnits = units
    .filter(({ check }) => check.state === "ask")
    .map(({ check, spellings, executedCommands, allowFloor }) => ({
      command: check.command ?? "",
      ...(spellings.length === 0 ? {} : { spellings: [...spellings] }),
      ...(check.matchedPattern === undefined
        ? {}
        : { matchedPattern: check.matchedPattern }),
      ...(allowFloor === undefined ? {} : { floor: allowFloor }),
      ...(executedCommands.length === 0
        ? {}
        : { executedCommands: [...executedCommands] }),
    }));
  return askingUnits.length === 0 ? winner : { ...winner, askingUnits };
}

/**
 * Constraint: carry onto an asking winner the floor another asking unit of the
 * chain raised.
 *
 * The winner is the first of the most restrictive units, so in
 * `git push x && sudo rm y` a `git push *: ask` rule wins the tie and the
 * wrapper's floor would otherwise go unrecorded. A forwarded ask that lists no
 * units is judged on the winner's value alone, so the floor has to ride the
 * result for the serving node to keep it (#1029).
 */
function withChainFloor(
  winner: PermissionCheckResult,
  results: readonly PermissionCheckResult[],
): PermissionCheckResult {
  if (winner.state !== "ask" || winner.floor !== undefined) return winner;
  const floored = results.find((result) => result.floor !== undefined);
  return floored ? { ...winner, floor: floored.floor } : winner;
}

/**
 * Resolve one command unit of the chain: its own `bash`-surface rule, denied
 * when a rule denies the command a wrapper unit runs, otherwise floored where
 * the enumerator established a reason to floor it, then tagged with the facts
 * the prompt and the session-approval suggestion read off the winner.
 *
 * Paired with the unit's spellings: a plain unit and a wrapper unit both keep
 * the unit's own text as `command`, so its spellings still apply.
 *
 * Constraint: see constraints.md, "Both nodes judge a bash unit alike".
 */
function resolveCommandUnit(
  cmd: BashCommand,
  command: string,
  agentName: string | undefined,
  resolver: ScopedPermissionResolver,
): ResolvedUnit {
  const base = resolveOnBashSurface(
    cmd.text,
    cmd.spellings ?? [],
    agentName,
    resolver,
  );
  const executedCommands = executedCommandsOf(cmd);
  const denied =
    base.state === "deny"
      ? undefined
      : firstExecutedCommandDeny(executedCommands, agentName, resolver);
  const decided = denied
    ? { ...denied, command: cmd.text }
    : resolveWrapperUnit(cmd, base, agentName, resolver);
  const unit = floorUnparsedUnit(cmd, command, {
    check: decided,
    spellings: cmd.spellings ?? [],
    executedCommands,
    allowFloor: allowFloorOf(cmd),
  });
  return { ...unit, check: tagWithUnitFacts(cmd, unit.check) };
}

/**
 * The commands a wrapper unit runs, as the enumerator gave them
 * (`executedCommandUnits`), in the shape `firstExecutedCommandDeny` reads.
 *
 * Constraint: a deny among them overrides the wrapper's own `allow` or `ask`
 * and a session grant alike. A config deny outranks the session layer, and the
 * commands resolve through that same rule. Only the facts a deny reads are
 * kept, and an empty list is left out rather than carried, so a node states
 * only what it has.
 */
function executedCommandsOf(cmd: BashCommand): ExecutedBashCommand[] {
  return (cmd.executedCommandUnits ?? []).map((unit) => {
    const spellings = unit.spellings ?? [];
    const executedCommands = executedCommandsOf(unit);
    return {
      command: unit.text,
      ...(spellings.length === 0 ? {} : { spellings: [...spellings] }),
      ...(executedCommands.length === 0 ? {} : { executedCommands }),
    };
  });
}

/**
 * Tag a unit's check with the facts the prompt reads off the winner: the
 * execution context of a nested command, and the command a wrapper runs.
 */
function tagWithUnitFacts(
  cmd: BashCommand,
  check: PermissionCheckResult,
): PermissionCheckResult {
  const contextual = cmd.context
    ? { ...check, commandContext: cmd.context }
    : check;
  return cmd.executedUnit === undefined
    ? contextual
    : { ...contextual, executedUnit: cmd.executedUnit };
}

/**
 * Floor a unit the parse could not resolve, so a subtree the fold did not
 * understand cannot ride a permissive rule (ADR 0013 §10, #840).
 *
 * Three properties carry the safety argument.
 *
 * Constraint: the result names the **whole** command, not the unit. The reason
 * for the ask is that part of the command was not understood, and a partial
 * parse can drop a command from enumeration entirely, so naming the fragment
 * that did parse withholds exactly what the user needs to judge it. `command`
 * is also the session-approval pattern, and a fragment there would grant more
 * than the prompt showed.
 *
 * Constraint: only an `allow` is floored, so an explicit `deny` or `ask` on the
 * unit decides instead — and a wrapper unit already floored to `ask` keeps its
 * own, more specific sentinel.
 *
 * Constraint: a session grant is never floored here, because the user already
 * approved this exact command (#1033).
 * Constraint: see constraints.md, "Only an allowing session rule is a grant".
 *
 * Constraint: naming the whole command drops the unit's spellings. They spell
 * the unit's text, and no unit owns the whole command line. Constraint: it
 * keeps the commands the unit runs, which still run under the whole command and
 * are read only for a deny.
 */
function floorUnparsedUnit(
  cmd: BashCommand,
  command: string,
  resolved: ResolvedUnit,
): ResolvedUnit {
  const { check } = resolved;
  if (
    !cmd.parseUnresolved ||
    check.state !== "allow" ||
    isSessionGrant(check)
  ) {
    return resolved;
  }
  return {
    check: { ...floorToAsk(check, UNPARSED_SUBTREE_SENTINEL), command },
    spellings: [],
    executedCommands: resolved.executedCommands,
    allowFloor: resolved.allowFloor,
  };
}

/**
 * The floor `cmd`'s `allow` takes wherever it is resolved, decided by the
 * parse alone: a covered wrapper's floor, else the unresolved-subtree floor
 * for a unit the parse could not resolve, else none.
 *
 * Constraint: equal to the floor the gate raises whenever it raises one, since
 * both read {@link wrapperAllowOf} and `parseUnresolved`; it differs only in
 * being named for a unit whose own rule did not allow.
 */
function allowFloorOf(cmd: BashCommand): string | undefined {
  const wrapper = wrapperAllowOf(cmd);
  if (wrapper?.kind === "floored") return wrapper.sentinel;
  return cmd.parseUnresolved ? UNPARSED_SUBTREE_SENTINEL : undefined;
}

/**
 * Clamp a resolved check up to a synthetic `ask` naming the floor that raised
 * it.
 *
 * Constraint: `floor` is set wherever a sentinel is, here and in the
 * empty-parse result of {@link resolveBashCommandCheck}. It is the child-fixed
 * fact a forwarded ask carries, and the empty parse lists no asking units, so
 * there it is all a serving node has to clamp its own `allow` with (#1029).
 *
 * Never handed a session grant: both floors leave one unfloored. Drops
 * `matchedSpelling`: it names what the replaced rule matched, and beside the
 * sentinel it would name a match that did not decide.
 */
function floorToAsk(
  resolved: PermissionCheckResult,
  sentinel: string,
): PermissionCheckResult {
  const { matchedSpelling: _replaced, ...unspelled } = resolved;
  return {
    ...unspelled,
    state: "ask",
    matchedPattern: sentinel,
    floor: sentinel,
  };
}

/**
 * Resolve a wrapper unit whose own text resolved to `allow`, or return `base`
 * unchanged for any other unit: an ordinary command, a wrapper whose own rule
 * denied or asked, and a session grant. Constraint: the wrapper floor never
 * floors a session grant, which the user gave for this exact command.
 *
 * A wrapper hides or indirects the command that should be gated, so its `allow`
 * is clamped up to a synthetic `ask` naming the kind that caused it — unless
 * the enumerator established that the floor has no reason left to hold, in
 * which case the unit is resolved by the rules of the command it runs (ADR 0013
 * §11): its inner command is a proven pure reader (#803), or every wrapper
 * layer only modifies how that command runs (#963). A wrapper that names no
 * command and runs nothing so (`"no-command"`, a bare `env`) has no inner
 * command to resolve, so its own rule, already in `base`, decides.
 *
 * Constraint: only an `allow` is resolved here, which is what makes the
 * exemption unable to weaken anything: an explicit `deny` or `ask` on the
 * wrapper is returned as it stands, and no inner rule is read for relief. A
 * deny on the command the wrapper runs is decided before this function, by
 * `firstExecutedCommandDeny`.
 *
 * Constraint: see constraints.md, "Only an allowing session rule is a grant".
 */
function resolveWrapperUnit(
  cmd: BashCommand,
  base: PermissionCheckResult,
  agentName: string | undefined,
  resolver: ScopedPermissionResolver,
): PermissionCheckResult {
  const wrapper = wrapperAllowOf(cmd);
  if (!wrapper || base.state !== "allow" || isSessionGrant(base)) {
    return base;
  }
  switch (wrapper.kind) {
    case "floored":
      return floorToAsk(base, wrapper.sentinel);
    case "own-rule":
      return { ...base, floorExemption: "no-command" };
    case "inner-rule":
      // Constraint: the inner command's rule decides, but `command` keeps the
      // wrapper's text, because the unit is still what runs. The prompt, the
      // decision value, and the session-approval suggestion all read `command`,
      // and naming a fragment of the command line there would offer a grant
      // that does not cover what the user is looking at.
      return {
        ...resolveOnBashSurface(
          wrapper.inner,
          wrapper.innerSpellings,
          agentName,
          resolver,
        ),
        command: base.command,
        floorExemption: wrapper.exemption,
      };
  }
}

/**
 * What a wrapper unit's `allow` becomes, decided by the parse alone: clamped
 * to the floor of its kind, kept on its own rule because it names no command
 * (`env` alone), or handed to the rule of the command it runs, for the other
 * exemptions (ADR 0013 §11).
 */
type WrapperAllow =
  | { kind: "floored"; sentinel: string }
  | { kind: "own-rule" }
  | {
      kind: "inner-rule";
      exemption: FloorExemption;
      inner: string;
      innerSpellings: readonly string[];
    };

/**
 * What `cmd`'s `allow` becomes when it is a wrapper unit, or `undefined` for a
 * unit that is not one.
 *
 * An exemption with no inner command to resolve is floored: the enumerator
 * never produces that pair, and the gate must not resolve an absent command
 * text if it ever did.
 */
function wrapperAllowOf(cmd: BashCommand): WrapperAllow | undefined {
  const { wrapperKind, floorExemption, executedUnit } = cmd;
  if (!wrapperKind) return undefined;
  if (floorExemption === "no-command") return { kind: "own-rule" };
  if (floorExemption && executedUnit) {
    return {
      kind: "inner-rule",
      exemption: floorExemption,
      inner: executedUnit,
      innerSpellings: cmd.executedUnitSpellings ?? [],
    };
  }
  return { kind: "floored", sentinel: WRAPPER_SENTINEL[wrapperKind] };
}

/**
 * True when a command has genuinely nothing to gate: it is empty,
 * whitespace-only, or contains only comment lines (every non-blank line starts
 * with `#`). Such a command yields zero command units legitimately, so the
 * whole-string resolve is safe rather than a parse anomaly.
 */
function isTriviallyEmptyCommand(command: string): boolean {
  const lines = command
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.every((line) => line.startsWith("#"));
}

/**
 * Resolve one command string, and the other spellings the shell runs it by,
 * against the `bash` surface's rules.
 *
 * Three callers share it: each command unit of the chain, the whole command
 * when the chain yields no units, and the inner command of a wrapper the floor
 * no longer covers. The spellings come from the program analysis: a unit
 * carries its own, and a wrapper unit those of the command it runs
 * (`executedUnitSpellings`); the whole command has no unit to carry any.
 */
function resolveOnBashSurface(
  command: string,
  spellings: readonly string[],
  agentName: string | undefined,
  resolver: ScopedPermissionResolver,
): PermissionCheckResult {
  return resolver.resolve({
    kind: "bash-command",
    surface: "bash",
    command,
    spellings,
    agentName,
  });
}
