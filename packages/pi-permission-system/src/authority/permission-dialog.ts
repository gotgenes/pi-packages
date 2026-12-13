import type { SaveScope } from "#src/config/rule-saver";
import type {
  ApprovalGrant,
  SessionGrantWidth,
} from "#src/session/approval-grant";
import type { Decider } from "./decider";

export type PermissionDecisionState =
  | "approved"
  | "approved_for_session"
  | "approved_for_serving_session"
  | "denied"
  | "denied_with_reason";

export type PermissionPromptDecision = {
  approved: boolean;
  state: PermissionDecisionState;
  denialReason?: string;
  /**
   * True when no human ever ruled on this ask: either no live authority was
   * reachable at all (`DenyingAuthorizer`, a no-UI non-subagent session) or the
   * forwarding path gave up before reaching one (`ParentAuthorizer` — target
   * unresolvable, request undeliverable, target not serving, or no answer
   * within the timeout), or a prompt was shown and nobody answered it within
   * its `promptTimeoutMs` window (`AnswerWindow`). Consumed by the gate (block reason) and
   * `PermissionPrompter` (review-entry resolution) to report
   * "confirmation_unavailable" rather than a plain user denial — a user who
   * was never asked denied nothing (#719). The decision-event resolution
   * reads the `unavailable` decider below instead (#772).
   */
  confirmationUnavailable?: true;
  /**
   * How wide a whole-session grant the human chose, when they chose one.
   *
   * Orthogonal to `state` rather than a value of it: the two directions and
   * the subagent/serving scope vary independently, and an unrecognized `state`
   * is rejected outright by the forwarded-response reader, where an
   * unrecognized field is merely dropped. Absent means `"proven"` — the
   * direction the gate named, which is what every producer chose before #813.
   */
  sessionGrantWidth?: SessionGrantWidth;
  /**
   * The grants a session-scoped answer covers when they differ from the gate's
   * suggestion: an authorizer link narrowed the ask before it was answered, or
   * the human edited the proposed patterns at the prompt (ADR 0016 §7). The
   * recorder grants what the human approved rather than the suggestion.
   *
   * Absent means the gate's own suggestion; empty means nothing. The two must
   * never be conflated: absence falls back to the wider grant.
   */
  narrowedGrants?: readonly ApprovalGrant[];
  /**
   * What decided this request, stamped by the site that decided it.
   *
   * Required: every decision names its decider, and the type is what
   * guarantees it rather than a convention each producer has to remember — the
   * same discipline `PromptPermissionDetails.payload` carries (#726).
   */
  decidedBy: Decider;
};

/**
 * A decision before its decider is known.
 *
 * The inner producers — the dialog's decision model, the `select`/`input`
 * fallback, the verdict mapper — state the outcome; which decider to attribute
 * it to is settled one layer up, at the site that chose the producer. The same
 * shape `GateBypass.decision` uses for the request id: a producer emits only
 * what it knows.
 */
export type UnattributedDecision = Omit<PermissionPromptDecision, "decidedBy">;

/**
 * A save the human chose at the prompt (ADR 0016 §4): the action, the scope,
 * and the grants to write as rules. Not a decision: the ask is decided only
 * once the authorizer has carried the save out.
 */
export interface PromptSave {
  readonly action: "allow" | "deny";
  readonly scope: SaveScope;
  readonly grants: readonly ApprovalGrant[];
}

/**
 * What a presenter answers: a decision, or a save for the authorizer to carry
 * out.
 *
 * A save is private to this node's own prompt: neither the public
 * `Authorizer` verdict nor the forwarding wire can carry one.
 */
export type UnattributedChoice =
  | UnattributedDecision
  | { readonly save: PromptSave };

/** A presenter's choice once the dispatcher has named the surface it came from. */
export type PromptChoice =
  | PermissionPromptDecision
  | { readonly save: PromptSave; readonly decidedBy: Decider };

/** Whether a choice is a save rather than a decision. */
export function isSaveChoice<T extends UnattributedChoice | PromptChoice>(
  choice: T,
): choice is Extract<T, { save: PromptSave }> {
  return "save" in choice;
}

/** What the fallback hands each host dialog: the signal that may dismiss it. */
export interface PermissionDialogOptions {
  signal?: AbortSignal;
}

export interface PermissionDecisionUi {
  select(
    title: string,
    options: string[],
    opts?: PermissionDialogOptions,
  ): Promise<string | undefined>;
  input(
    title: string,
    placeholder?: string,
    opts?: PermissionDialogOptions,
  ): Promise<string | undefined>;
}

const APPROVE_OPTION = "Yes";
const APPROVE_FOR_SESSION_OPTION = "Yes, for this session";
const DENY_OPTION = "No";
const DENY_WITH_REASON_OPTION = "No, provide reason";

/**
 * A session-granting decision, naming its width only when it is not the
 * default.
 *
 * Absent means `"proven"` everywhere this value travels (the decision, the
 * gate result, and the forwarded wire), so the narrow grant serializes
 * exactly as it did before the width option existed. Shared by the inline
 * dialog's model and the `select` fallback, so the two cannot disagree.
 *
 * `editedGrants` names the grants when the human edited the proposal; absent
 * leaves `narrowedGrants` absent, which means the gate's own suggestion.
 */
export function sessionApproval(
  state: "approved_for_session" | "approved_for_serving_session",
  width: SessionGrantWidth,
  editedGrants?: readonly ApprovalGrant[],
): UnattributedDecision {
  return {
    approved: true,
    state,
    ...(width === "family" ? { sessionGrantWidth: width } : {}),
    ...(editedGrants === undefined ? {} : { narrowedGrants: editedGrants }),
  };
}

export function normalizePermissionDenialReason(
  value: unknown,
): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function createDeniedPermissionDecision(
  denialReason?: string,
): UnattributedDecision {
  const normalizedReason = normalizePermissionDenialReason(denialReason);
  return normalizedReason
    ? {
        approved: false,
        state: "denied_with_reason",
        denialReason: normalizedReason,
      }
    : {
        approved: false,
        state: "denied",
      };
}

export function isPermissionDecisionState(
  value: unknown,
): value is PermissionDecisionState {
  return (
    value === "approved" ||
    value === "approved_for_session" ||
    value === "approved_for_serving_session" ||
    value === "denied" ||
    value === "denied_with_reason"
  );
}

export interface RequestPermissionOptions {
  /** Override the "for this session" option label (e.g. to show the suggested pattern). */
  sessionLabel?: string;
  /**
   * Present iff this ask's session grant can be widened to both directions:
   * its label is the extra option shown beside the proven-direction one
   * (#813). Absent leaves the prompt exactly four options.
   */
  sessionWidth?: { label: string };
  /**
   * Forwarded asks only: when set, choosing the "for this session" option opens
   * a second select asking whether the grant applies to the requesting subagent
   * only (the least-privilege default) or the whole serving session.
   */
  sessionScope?: {
    subagentLabel: string;
    servingSessionLabel: string;
  };
  /**
   * The session suggestion's grants, which the human may edit before granting
   * them (ADR 0016 §7). Absent offers no edit.
   */
  proposal?: readonly ApprovalGrant[];
  /**
   * Where the proposal may be saved as a rule: only a local ask at this
   * node's own prompt has any (ADR 0016 §4). Absent offers no save.
   */
  saveScopes?: readonly SaveScope[];
  /** `"deny-only"` re-shows the prompt with only the ways out that deny. */
  restriction?: "deny-only";
  /** Opens the prompt with this line above its title: why a save did not land. */
  banner?: string;
  /**
   * The proposal as the human already edited it, when the prompt is shown
   * again; `proposal` stays the gate's suggestion it is compared with.
   */
  editedProposal?: readonly ApprovalGrant[];
}

/**
 * Ask through the host's `select`/`input` dialogs.
 *
 * `signal` reaches every dialog, and the host resolves a dismissed one
 * `undefined` — the same value a human cancel produces. The two are told apart
 * by the signal: an `undefined` while it is aborted answers `undefined` (the
 * prompt was dismissed, so no human ruled), and one while it is live keeps its
 * meaning as the human's cancel.
 */
export async function requestPermissionDecisionFromUi(
  ui: PermissionDecisionUi,
  title: string,
  message: string,
  options?: RequestPermissionOptions,
  signal?: AbortSignal,
): Promise<UnattributedDecision | undefined> {
  const dialogs = new FallbackDialogs(ui, title, signal);
  const sessionOption = options?.sessionLabel ?? APPROVE_FOR_SESSION_OPTION;
  const widthOption = options?.sessionWidth?.label;
  const decisionOptions = [
    APPROVE_OPTION,
    sessionOption,
    ...(widthOption ? [widthOption] : []),
    DENY_OPTION,
    DENY_WITH_REASON_OPTION,
  ];

  const selected = await dialogs.select(message, decisionOptions);
  if (selected === DISMISSED) {
    return undefined;
  }

  if (selected === APPROVE_OPTION) {
    return {
      approved: true,
      state: "approved",
    };
  }

  if (selected === sessionOption || (widthOption && selected === widthOption)) {
    // The two session options differ only in the width they grant; the scope
    // question is the same for both.
    const width: SessionGrantWidth =
      selected === widthOption ? "family" : "proven";
    return options?.sessionScope
      ? askSessionScope(dialogs, options.sessionScope, width)
      : sessionApproval("approved_for_session", width);
  }

  if (selected === DENY_WITH_REASON_OPTION) {
    return askDenialReason(dialogs);
  }

  return createDeniedPermissionDecision();
}

/** A follow-up dialog the answer window dismissed, which no human answered. */
const DISMISSED = Symbol("dismissed");

/**
 * The host's dialogs for one fallback ask: each shows the ask's title and
 * reaches the answer window's signal, and answers {@link DISMISSED} when the
 * window dismissed it rather than a human cancelling it.
 */
class FallbackDialogs {
  constructor(
    private readonly ui: PermissionDecisionUi,
    private readonly title: string,
    private readonly signal: AbortSignal | undefined,
  ) {}

  async select(
    question: string,
    options: string[],
  ): Promise<string | undefined | typeof DISMISSED> {
    return this.settle(
      await this.ui.select(`${this.title}\n${question}`, options, {
        signal: this.signal,
      }),
    );
  }

  async input(
    question: string,
    placeholder: string,
  ): Promise<string | undefined | typeof DISMISSED> {
    return this.settle(
      await this.ui.input(`${this.title}\n${question}`, placeholder, {
        signal: this.signal,
      }),
    );
  }

  private settle(
    answer: string | undefined,
  ): string | undefined | typeof DISMISSED {
    return answer === undefined && this.signal?.aborted === true
      ? DISMISSED
      : answer;
  }
}

/** A forwarded ask's second question: the requesting subagent, or the whole session. */
async function askSessionScope(
  dialogs: FallbackDialogs,
  scope: NonNullable<RequestPermissionOptions["sessionScope"]>,
  width: SessionGrantWidth,
): Promise<UnattributedDecision | undefined> {
  const chosen = await dialogs.select("Apply this session grant to:", [
    scope.subagentLabel,
    scope.servingSessionLabel,
  ]);
  if (chosen === DISMISSED) {
    return undefined;
  }
  return sessionApproval(
    // A cancelled scope select (undefined) falls back to the least-privilege
    // subagent scope.
    chosen === scope.servingSessionLabel
      ? "approved_for_serving_session"
      : "approved_for_session",
    width,
  );
}

/** The optional reason a denial is shown back to the agent with. */
async function askDenialReason(
  dialogs: FallbackDialogs,
): Promise<UnattributedDecision | undefined> {
  const typed = await dialogs.input(
    "Share why this request was denied (optional).",
    "Reason shown back to the agent",
  );
  if (typed === DISMISSED) {
    return undefined;
  }
  return createDeniedPermissionDecision(normalizePermissionDenialReason(typed));
}
