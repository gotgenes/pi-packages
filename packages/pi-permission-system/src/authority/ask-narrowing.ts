import { suggestBashChainSessionPatterns } from "#src/presentation/pattern-suggest";
import { narrowBashAskPayload } from "#src/presentation/tool-ask-payload";
import { SessionApproval } from "#src/session/session-approval";
import type { AskingBashUnit } from "#src/types";
import type {
  ForwardedAccessFacts,
  ForwardedSessionApproval,
} from "./permission-forwarding";
import type { PromptPermissionDetails } from "./permission-prompter";

/**
 * What is left of an ask once some of its bash chain's asking units are
 * decided: nothing it names (`unchanged`), nothing at all (`settled`), or a
 * narrower ask over the rest (`narrowed`).
 */
export type NarrowedAsk =
  | { kind: "unchanged" }
  | { kind: "settled"; allowedUnits: readonly string[] }
  | {
      kind: "narrowed";
      details: PromptPermissionDetails;
      allowedUnits: readonly string[];
      remainingUnits: readonly string[];
    };

/**
 * Narrow a bash chain's ask to the asking units not named in `units`.
 *
 * Constraint: units are matched by command text, so every unit with that text
 * is decided: identical text is an identical command.
 *
 * Constraint: a name the ask does not list is ignored, so a caller can never
 * decide a unit the ask never asked about.
 *
 * The narrowed details describe the ask the gate would have raised had the
 * decided units never asked: the first unit left is the value, its own rule
 * the matched rule, and the session option grants, per unit left, the pattern
 * the gate chose for it, read from the unit's covered denies. Pure over data,
 * so it serves a local ask and one a serving node rebuilt from the wire alike.
 *
 * Constraint: every field is rewritten only where the original carried it, so a
 * forwarded ask stays forwarded-shaped.
 */
export function narrowAsk(
  details: PromptPermissionDetails,
  units: readonly string[],
): NarrowedAsk {
  // Constraint: only an ask on the bash surface is narrowed. Asking units
  // describe a bash chain, and only there do they name what the ask is about; a
  // malformed or forged request that carries them on another surface is not
  // narrowed.
  if (details.accessIntent?.surface !== "bash") return { kind: "unchanged" };
  const asking = details.accessIntent.askingUnits ?? [];
  const named = new Set(units);
  const allowed = asking.filter((unit) => named.has(unit.command));
  if (allowed.length === 0) return { kind: "unchanged" };
  const allowedUnits = allowed.map((unit) => unit.command);
  const remaining = asking.filter((unit) => !named.has(unit.command));
  const head = remaining.at(0);
  if (head === undefined) return { kind: "settled", allowedUnits };
  return {
    kind: "narrowed",
    details: narrowedDetails(details, head, remaining),
    allowedUnits,
    remainingUnits: remaining.map((unit) => unit.command),
  };
}

function narrowedDetails(
  details: PromptPermissionDetails,
  head: AskingBashUnit,
  remaining: readonly AskingBashUnit[],
): PromptPermissionDetails {
  const {
    sessionApproval: offeredApproval,
    sessionLabel,
    command,
    value,
    accessIntent,
    ...rest
  } = details;
  return {
    ...rest,
    payload: narrowBashAskPayload(details.payload, remaining),
    ...(accessIntent === undefined
      ? {}
      : { accessIntent: narrowedAccessFacts(accessIntent, head, remaining) }),
    ...narrowedSessionOption(offeredApproval, sessionLabel, remaining),
    ...(command === undefined ? {} : { command: head.command }),
    ...(value === undefined
      ? {}
      : { value: value === null ? null : head.command }),
  };
}

/**
 * The session option of the narrowed ask: a pattern per unit left, offered only
 * when the original offered every one of them, and the label for them where
 * the original carried one (a forwarded ask carries none).
 */
function narrowedSessionOption(
  offeredApproval: ForwardedSessionApproval | undefined,
  sessionLabel: string | undefined,
  remaining: readonly AskingBashUnit[],
): Pick<PromptPermissionDetails, "sessionApproval" | "sessionLabel"> {
  // Narrowing may run on a serving node, which does not hold the child's rules,
  // so each unit left keeps the pattern the gate chose from its child-fixed
  // covered denies: the exact command where its arity pattern covered one.
  // Constraint: see constraints.md, "The requesting node fixes the facts".
  const suggestion = suggestBashChainSessionPatterns(remaining);
  // Constraint: narrowing only ever shrinks the session option. It grants only
  // patterns the original offered, so an ask that offered none gains none, and
  // a pattern a unit's facts yield that was offered for no unit (a requester
  // that predates them, or a forged one) leaves the narrowed ask with no
  // session option.
  const offered = offeredApproval?.grants ?? [];
  const grantable =
    suggestion.patterns.length > 0 &&
    suggestion.patterns.every((pattern) =>
      offered.some(
        (grant) =>
          grant.surface === suggestion.surface && grant.pattern === pattern,
      ),
    );
  if (!grantable) return {};
  return {
    sessionApproval: SessionApproval.forPatterns(
      suggestion.surface,
      suggestion.patterns,
    ).toForwardedData(),
    ...(sessionLabel === undefined ? {} : { sessionLabel: suggestion.label }),
  };
}

/**
 * The access facts of the narrowed ask: the head unit is the value, and each
 * unit still asking keeps its own floor.
 *
 * Constraint: the chain-level floor is left out rather than recomputed. It
 * names a floor that raised the ask, and a unit's floor is the one its `allow`
 * takes, which may have raised nothing. Nothing reads it while units are
 * listed, and a narrowed ask always lists at least one.
 */
function narrowedAccessFacts(
  facts: ForwardedAccessFacts,
  head: AskingBashUnit,
  remaining: readonly AskingBashUnit[],
): ForwardedAccessFacts {
  const { floor: _floor, askingUnits: _askingUnits, ...rest } = facts;
  return {
    ...rest,
    matchValues: [head.command],
    askingUnits: [...remaining],
  };
}
