import { buildResolvedIntentFromMatchValues } from "#src/access-intent/input-normalizer";
import type { ServingPolicy } from "#src/authority/forwarded-request-server";
import type { ForwardedAccessIntent } from "#src/authority/permission-forwarding";
import {
  type AskingBashUnit,
  isSessionGrant,
  type PermissionCheckResult,
} from "#src/types";
import { firstExecutedCommandDeny } from "./executed-command-deny";
import type { PermissionResolver } from "./permission-resolver";
import { mostRestrictiveOf } from "./restrictiveness";
import { floorToHumanOnlyAsk } from "./self-protection";
import { NO_SUSPENSION_AUDIT, type SuspensionAudit } from "./suspension-audit";

/** What answers the checks of one forwarded request. */
type RequestResolver = Pick<PermissionResolver, "resolve">;

/**
 * The serving node's recorded authority over a forwarded request: the
 * child-fixed facts (ADR 0008) resolved against this node's composed ruleset,
 * agent-scoped to the requester (`principal.agentName`, §3), with the child's
 * floor honored.
 *
 * A bash chain is judged unit by unit: the child names its winner in
 * `matchValues`, but this answer approves the whole tool call, so every unit the
 * child left asking (`askingUnits`) is resolved with its own floor and the most
 * restrictive answer decides (#1030). A unit's floor is the one its `allow`
 * takes, named whatever rule the child asked on, so an `allow` here is floored
 * exactly as this node's own gate floors the same command. Constraint: each
 * unit is matched in the spellings the child fixed for it (the home-expanded
 * form, path arguments made absolute against the child's cwd), never recomputed
 * here, since only the child's parse knows them (#1019). A wrapper unit's
 * executed commands, child-fixed for the same reason, are read for a deny only:
 * a rule here that denies a command the unit runs denies the unit, as the
 * child's own gate does (#1176). A request without units (an older child, or an
 * ask raised without a chain) is judged on its single value.
 *
 * A self-protected request (ADR 0016 §9) is then floored as the child's own
 * gate floored it: anything but a `deny`, a session grant included, becomes an
 * ask, which this node's chain escalates to a human.
 *
 * Constraint: see constraints.md, "Both nodes share one self-protection floor".
 * Constraint: see constraints.md, "A self-protected ask stays marked".
 * Constraint: see constraints.md, "The requesting node fixes the facts".
 *
 * The `matchValues` are used as the child fixed them, never re-derived through
 * this session's `PathNormalizer`/cwd. The resolver's surface-family fold is
 * what keeps a parent's bare `path` deny answering a child's request, which is
 * why this goes through `resolve` rather than the manager directly (#712, #806).
 */
export class ResolverServingPolicy implements ServingPolicy {
  constructor(
    private readonly resolver: RequestResolver,
    private readonly suspensions: SuspensionAudit = NO_SUSPENSION_AUDIT,
  ) {}

  resolve(
    intent: ForwardedAccessIntent,
    requestId: string,
  ): PermissionCheckResult {
    const witness = this.suspensions.witness(this.resolver);
    const check = this.resolveChildFacts(intent, witness);
    witness.report({
      source: "forwarded_request",
      requestId,
      requesterAgentName: intent.principal.agentName,
      requesterSessionId: intent.principal.sessionId,
    });
    return intent.selfProtection === undefined
      ? check
      : floorToHumanOnlyAsk(check, intent.selfProtection);
  }

  /**
   * Judge the child-fixed facts as this node's own gate would: every asking
   * unit with its own floor, or else the single value with the chain-level
   * floor.
   */
  private resolveChildFacts(
    intent: ForwardedAccessIntent,
    resolver: RequestResolver,
  ): PermissionCheckResult {
    const units = intent.askingUnits ?? [];
    const first = units.at(0);
    if (first === undefined) return this.resolveValue(intent, resolver);
    const judge = (unit: AskingBashUnit): PermissionCheckResult =>
      this.resolveUnit(unit, intent.principal.agentName, resolver);
    return mostRestrictiveOf([judge(first), ...units.slice(1).map(judge)]);
  }

  /**
   * Judge one unit the child left asking, with that unit's own floor.
   *
   * Resolved as the same `bash-command` intent the child's gate emitted for
   * it, spellings included, so a serving rule matches the unit exactly as a
   * local one would. A unit from an older child carries none and is matched as
   * typed.
   *
   * In the local gate's order: the unit's own deny, then a deny on a command
   * it runs, which overrides the unit's own `allow` or `ask`, a session grant
   * (a config deny outranks the session layer), and the child's floor; then
   * the floor.
   *
   * Constraint: see constraints.md, "Both nodes judge a bash unit alike".
   */
  private resolveUnit(
    unit: AskingBashUnit,
    agentName: string,
    resolver: RequestResolver,
  ): PermissionCheckResult {
    const check = resolver.resolve({
      kind: "bash-command",
      surface: "bash",
      command: unit.command,
      spellings: unit.spellings ?? [],
      agentName,
    });
    if (check.state === "deny") return check;
    const denied = firstExecutedCommandDeny(
      unit.executedCommands ?? [],
      agentName,
      resolver,
    );
    return denied
      ? { ...denied, command: unit.command }
      : honorChildFloor(check, unit.floor);
  }

  /**
   * Judge the intent's single child-fixed value, with the chain-level floor.
   */
  private resolveValue(
    intent: ForwardedAccessIntent,
    resolver: RequestResolver,
  ): PermissionCheckResult {
    const check = resolver.resolve(
      buildResolvedIntentFromMatchValues(
        intent.surface,
        intent.matchValues,
        intent.principal.agentName,
      ),
    );
    return honorChildFloor(check, intent.floor);
  }
}

/**
 * Clamp this node's `allow` with the child's floor, as this node's own gate
 * clamps its own (#1029).
 *
 * Constraint: a floor the child sent must be applied to this node's `allow`.
 * Only the child's parse knows a bash unit was a wrapper or failed to parse, so
 * without this a permissive serving rule answers exactly the ask the floor
 * exists to raise. The floored ask escalates to this node's chain, where
 * auto-approve may answer it.
 *
 * Constraint: a `deny` or `ask` stands for the reason it stands locally: it
 * decides before any floor is consulted.
 *
 * Constraint: a session grant stands for the reason it stands locally: it names
 * a command the user already approved, which the local gate honors through its
 * session fast path.
 *
 * The clamped check names the floor in `floor` as well as `matchedPattern`, as
 * a local floor does, so what records this answer can tell the floor decided
 * it.
 *
 * Constraint: see constraints.md, "Only an allowing session rule is a grant".
 */
function honorChildFloor(
  check: PermissionCheckResult,
  floor: string | undefined,
): PermissionCheckResult {
  if (floor === undefined || check.state !== "allow" || isSessionGrant(check)) {
    return check;
  }
  return { ...check, state: "ask", matchedPattern: floor, floor };
}
