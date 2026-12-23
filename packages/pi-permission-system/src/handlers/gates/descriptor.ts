import type { Decider } from "#src/authority/decider";
import type { PromptPermissionDetails } from "#src/authority/permission-prompter";
import type { PromptPayload } from "#src/presentation/prompt-payload";
import type { PermissionDecisionEvent } from "#src/service/permission-events";
import type { SessionApproval } from "#src/session/session-approval";
import type { PermissionCheckResult, PermissionState } from "#src/types";

// ── Descriptor types ───────────────────────────────────────────────────────

/**
 * Pure output of a gate function — describes what to check and how to present it.
 *
 * The gate runner (`runGateCheck`) uses this descriptor to execute the
 * mechanical check→log→emit→approve cycle without the gate needing to know
 * about logging, event emission, or session-rule recording.
 */
export interface GateDescriptor {
  /** Permission surface to check (e.g. "bash", "external_directory", "skill"). */
  surface: string;
  /** Input passed to checkPermission. */
  input: unknown;
  /**
   * The complete structured description of this ask (ADR 0011 §2).
   *
   * Constraint: the descriptor's one presentation fact. Every render over it —
   * the dialog, the agent-facing denial text, the review log — reads this and
   * nothing else, so a gate states its facts once.
   */
  payload: PromptPayload;
  /**
   * Session-approval suggestion for the "for this session" option.
   * Wraps either a single pattern or multiple patterns behind a unified
   * interface — the runner never needs to know which case applies.
   */
  sessionApproval?: SessionApproval;
  /**
   * Details passed to the interactive permission prompt.
   *
   * Constraint: the runner stamps both `requestId` (which it mints) and
   * `payload` (which the descriptor owns), so this type omits them and neither
   * is a gate's to supply twice.
   */
  promptDetails: Omit<PromptPermissionDetails, "requestId" | "payload">;
  /** Extra context fields written to the review log alongside gate outcomes. */
  logContext: Record<string, unknown>;
  /** Surface and value for the decision event (may differ from the check surface). */
  decision: {
    surface: string;
    value: string;
  };
  /**
   * When set, the gate has already resolved the permission state
   * (e.g. from a skill entry match). The runner uses this directly
   * instead of calling checkPermission.
   */
  preResolved?: {
    state: PermissionState;
    /** The rule origin of the rule that resolved `state`. */
    origin: PermissionCheckResult["origin"];
    /** Set when the fail-closed floor rewrote that rule. */
    ruleFloor?: PermissionCheckResult["ruleFloor"];
  };
  /**
   * When set, the runner uses this pre-computed check result directly
   * instead of calling checkPermission. Used when the orchestrator has
   * already performed the check (e.g. to build messages from the result).
   */
  preCheck?: PermissionCheckResult;
}

/**
 * A decision event's facts, before the runner stamps the request id it minted.
 *
 * A gate knows what was decided but not which request it was deciding — the id
 * is minted in `GateRunner.run`. Constraint: a gate produces this type rather
 * than the full event, which is what routes every emit through the runner's
 * single stamping site.
 */
export type DecisionEventFacts = Omit<PermissionDecisionEvent, "requestId">;

/**
 * Early allow result — gate has determined the action without needing the runner.
 *
 * Used for cases like Pi infrastructure read bypass where the gate short-circuits
 * with a deterministic allow before reaching the permission check.
 */
export interface GateBypass {
  action: "allow";
  /**
   * What decided this short-circuit.
   *
   * The gate that bypasses *is* the decider, so it states its own provenance
   * and the runner relays it onto the log entry rather than inferring one from
   * the event name (#726). Constraint: required, so a bypass added later cannot
   * omit its decider.
   */
  decidedBy: Decider;
  /** Optional review log entry to emit. */
  log?: { event: string; details: Record<string, unknown> };
  /** Optional decision event to emit. */
  decision?: DecisionEventFacts;
}

/** Union of possible gate function return values. */
export type GateResult = GateDescriptor | GateBypass | null;

// ── Resolved-state readers ─────────────────────────────────────────────────

/**
 * The permission check a descriptor already carries, or `null` when it
 * resolves nothing of its own.
 *
 * Every tool-call gate resolves its own state before the runner sees it: the
 * skill-read gate stamps the `preResolved` state it read off the matched skill entry. Constraint: this is
 * the one place that precedence is expressed, so the runner and the pre-emption
 * predicate cannot answer it differently.
 *
 * A `null` answer is not "allow": it means the caller must resolve the
 * descriptor itself.
 */
export function preResolvedCheckOf(
  descriptor: GateDescriptor,
): PermissionCheckResult | null {
  if (descriptor.preCheck) {
    return descriptor.preCheck;
  }
  if (descriptor.preResolved) {
    return {
      state: descriptor.preResolved.state,
      toolName: descriptor.surface,
      source: "tool",
      origin: descriptor.preResolved.origin,
      ...(descriptor.preResolved.ruleFloor === undefined
        ? {}
        : { ruleFloor: descriptor.preResolved.ruleFloor }),
    };
  }
  return null;
}

/**
 * Whether this gate blocks without escalating, whatever the other gates say.
 *
 * A `deny` is absorbing: wherever it sits in the pipeline's order, the call is
 * refused, so no other gate's answer — and no human's — can change the outcome.
 * That is what makes running it first an ordering change rather than a semantic
 * one.
 *
 * That holds while unrestricted mode is off. When it covers the node, the
 * runner allows this gate too and every other gate still runs, so running it
 * first changes nothing either way.
 *
 * Constraint: the same treatment is *not* extended to `ask` (#915), because two
 * asking gates ask two different questions.
 *
 * Constraint: a session-sourced `deny` counts too.
 * {@link GateRunner.runDescriptor}'s session fast path takes only a session
 * `allow`, so any other session-sourced check reaches the deny/ask/allow gate
 * and a `deny` blocks there. A session rule edited to `deny` in the rules view
 * produces one.
 */
export function isUnconditionalDeny(gate: GateResult): boolean {
  if (!isGateDescriptor(gate)) {
    return false;
  }
  const check = preResolvedCheckOf(gate);
  return check !== null && check.state === "deny";
}

/**
 * The gates in run order, with any unconditional deny moved to the front.
 *
 * Constraint: a stable partition, so two denying gates keep their relative
 * order (the earlier one still decides, exactly as before) and the remainder
 * keeps its own. With no deny present the array is returned unchanged.
 */
export function orderDenyFirst(gates: GateResult[]): GateResult[] {
  const denying = gates.filter((gate) => isUnconditionalDeny(gate));
  if (denying.length === 0) {
    return gates;
  }
  return [...denying, ...gates.filter((gate) => !isUnconditionalDeny(gate))];
}

// ── Type guard helpers ─────────────────────────────────────────────────────

/** Check whether a GateResult is a GateBypass (early allow). */
export function isGateBypass(result: GateResult): result is GateBypass {
  return result !== null && "action" in result;
}

/** Check whether a GateResult is a GateDescriptor (needs runner). */
export function isGateDescriptor(result: GateResult): result is GateDescriptor {
  return result !== null && !("action" in result);
}
