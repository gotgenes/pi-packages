import { isDeepStrictEqual } from "node:util";
import type { DialogKeyBindings, PromptAction } from "#src/config/dialog-keys";
import type { SaveScope } from "#src/config/rule-saver";
import type { SaveRow } from "#src/presentation/rule-save-summary";
import type {
  ApprovalGrant,
  SessionGrantWidth,
} from "#src/session/approval-grant";
import {
  createDeniedPermissionDecision,
  normalizePermissionDenialReason,
  type PromptSave,
  type RequestPermissionOptions,
  saveRowsFor,
  sessionApproval,
  type UnattributedDecision,
} from "./permission-dialog";

/**
 * Pure decision model for the inline keybind permission dialog.
 *
 * Constraint: the interaction logic — which hotkey produces which decision,
 * double-press arming, step transitions, and reason validation — lives here
 * with no SDK or TUI imports, so it is unit-testable directly. The
 * `ctx.ui.custom` component ({@link file://./permission-prompt-component.ts})
 * is a thin adapter that forwards keystrokes to {@link reducePrompt} and
 * renders the returned state.
 */

/** Which sub-view the dialog is showing. */
export type PromptStep = "decision" | "reason" | "scope" | "edit" | "save";

/**
 * The decisions in display order.
 *
 * `approveSessionBoth` is conditional: it appears only for an ask whose session
 * grant can be widened to both directions (#813), so the roster an ask actually
 * offers comes from {@link visibleActions} rather than from this list.
 */
const OPTION_ORDER: readonly PromptAction[] = [
  "approve",
  "approveSession",
  "approveSessionBoth",
  "deny",
  "denyWithReason",
  "editPattern",
  "saveRule",
];

/**
 * The decision step's options, in display order.
 *
 * Constraint: which options an ask offers is decided here, and the component
 * renders whatever it is handed — two copies of the roster would be two places
 * to teach about a conditional option. That is why this is a function of the
 * config rather than an exported constant.
 *
 * The width option is offered iff the ask supplied a label for it, so an ask
 * that proves no single direction is rendered and navigated exactly as before.
 */
export function visibleActions(
  config: PromptModelConfig,
): readonly PromptAction[] {
  return OPTION_ORDER.filter((action) => isOffered(action, config));
}

/**
 * Whether this ask offers `action`: one case per conditional row. A deny-only
 * prompt (re-shown after a failed deny save) offers nothing that approves.
 */
function isOffered(action: PromptAction, config: PromptModelConfig): boolean {
  const approves = config.restriction !== "deny-only";
  switch (action) {
    case "approveSessionBoth":
      return approves && config.widthLabel !== undefined;
    case "approve":
    case "approveSession":
      return approves;
    case "deny":
    case "denyWithReason":
      return true;
    case "editPattern":
      return (config.proposal?.length ?? 0) > 0;
    case "saveRule":
      return (config.proposal?.length ?? 0) > 0 && saveRows(config).length > 0;
  }
}

/**
 * The save step's rows, in display order: allow before deny, this project
 * before everywhere, and only the deny rows on a deny-only prompt.
 */
export function saveRows(config: PromptModelConfig): readonly SaveRow[] {
  return saveRowsFor(config.saveScopes, config.restriction);
}

/** Whether `action` opens another step rather than deciding. */
function opensStep(action: PromptAction): boolean {
  return action === "editPattern" || action === "saveRule";
}

const OPTION_VERBS: Record<PromptAction, string> = {
  approve: "approve",
  approveSession: "approve for this session",
  approveSessionBoth: "approve both directions for this session",
  deny: "deny",
  denyWithReason: "deny with a reason",
  editPattern: "edit the pattern",
  saveRule: "save as a rule",
};

/** Static configuration for a single prompt presentation. */
export interface PromptModelConfig {
  /** When true, a hotkey arms first and commits only on a second press. */
  doublePressToConfirm: boolean;
  /**
   * The character bound to each decision.
   *
   * Constraint: an option's identity and the key that selects it are separate
   * values. This is what the dialog matches keystrokes against and what it
   * renders, so nothing may read a decision out of the character itself.
   */
  keys: DialogKeyBindings;
  /** Label shown beside the approve-for-session option. */
  sessionLabel: string;
  /**
   * Label for the both-directions session option (#813).
   *
   * Its presence is what offers the option: an ask whose grants prove no
   * single direction supplies none, and the roster stays four keys.
   */
  widthLabel?: string;
  /**
   * Forwarded asks only: when set, confirming `s` opens a second step choosing
   * whether the grant applies to the requesting subagent only (least-privilege
   * default) or the whole serving session.
   */
  sessionScope?: NonNullable<RequestPermissionOptions["sessionScope"]>;
  /**
   * The session suggestion's grants, which the human may edit (ADR 0016 §7).
   *
   * Absent or empty offers no edit row.
   */
  proposal?: readonly ApprovalGrant[];
  /**
   * Where the proposal may be saved as a rule, in order; absent or empty
   * offers no save row. Only a local ask at this node's own prompt has any.
   */
  saveScopes?: readonly SaveScope[];
  /**
   * `"deny-only"` after a failed deny save: the prompt is shown again, and
   * every way out of it still denies.
   */
  restriction?: "deny-only";
  /** A line the decision step shows above the title: why a save did not land. */
  banner?: string;
  /** The proposal as already edited, when the prompt is shown again. */
  editedProposal?: readonly ApprovalGrant[];
}

/** The edit step's progress through the proposal, one grant at a time. */
export interface PromptEditState {
  /** The grant whose pattern the editor holds. */
  index: number;
  /** Every grant as edited so far; `null` marks one the human dropped. */
  pending: readonly (ApprovalGrant | null)[];
  /** Set when a submit would drop the last remaining grant. */
  error?: string;
}

/** The re-render view state the component draws from. */
export interface PromptViewState {
  step: PromptStep;
  highlightedAction: PromptAction;
  /** Set only while awaiting the confirming second press of a hotkey. */
  armedAction?: PromptAction;
  /** "Press y again to approve." while armed; empty otherwise. */
  hint: string;
  /** Set when an empty reason submit is rejected. */
  reasonError?: string;
  /** Scope step: false = subagent-only (default), true = whole serving session. */
  scopeServing: boolean;
  /**
   * The width the session option chosen so far would grant.
   *
   * Held on the state rather than passed to the scope step, because a
   * forwarded ask commits the two choices in different steps. Reset to
   * `"proven"` on every return to the decision step, so a width the user
   * backed out of cannot ride along with a later narrow choice.
   */
  grantWidth: SessionGrantWidth;
  /**
   * The proposal as the human edited it.
   *
   * Constraint: set only when it differs from the config's. Absent means
   * unedited, which is also what a session choice must carry on
   * `narrowedGrants`: absence there means the gate's suggestion.
   *
   * Constraint: see constraints.md, "An absent grant list means the gate's suggestion".
   */
  editedProposal?: readonly ApprovalGrant[];
  /** Set only on the edit step. */
  edit?: PromptEditState;
  /** The highlighted row of the save step; set only there. */
  saveHighlight?: number;
}

/** An input event the reducer understands. */
export type PromptEvent =
  | { type: "nav"; direction: "up" | "down" }
  | { type: "hotkey"; action: PromptAction }
  | { type: "confirm" }
  | { type: "cancel" }
  | { type: "submitReason"; draft: string }
  | { type: "submitPattern"; draft: string };

/** A re-render, a terminal decision, or a save for the caller to carry out. */
export type PromptOutcome =
  | { kind: "render"; state: PromptViewState }
  | { kind: "decision"; decision: UnattributedDecision }
  | { kind: "save"; save: PromptSave };

export function initialPromptState(config: PromptModelConfig): PromptViewState {
  return {
    step: "decision",
    highlightedAction: visibleActions(config)[0] ?? "approve",
    armedAction: undefined,
    hint: "",
    reasonError: undefined,
    scopeServing: false,
    grantWidth: "proven",
    editedProposal:
      config.editedProposal === undefined ||
      isDeepStrictEqual(config.editedProposal, config.proposal ?? [])
        ? undefined
        : config.editedProposal,
  };
}

/**
 * Advance the dialog by one input event, returning either the next view state
 * to render or the committed {@link UnattributedDecision}.
 *
 * The model states the outcome and not the decider: which human surface this
 * is gets attributed by the dispatcher that chose to render this dialog, so
 * the two cannot disagree about the surface.
 */
export function reducePrompt(
  config: PromptModelConfig,
  state: PromptViewState,
  event: PromptEvent,
): PromptOutcome {
  switch (state.step) {
    case "decision":
      return reduceDecisionStep(config, state, event);
    case "reason":
      return reduceReasonStep(state, event);
    case "scope":
      return reduceScopeStep(state, event);
    case "edit":
      return reduceEditStep(config, state, event);
    case "save":
      return reduceSaveStep(config, state, event);
  }
}

/** The proposal a choice made now would grant or save. */
export function currentProposal(
  config: PromptModelConfig,
  state: PromptViewState,
): readonly ApprovalGrant[] {
  return state.editedProposal ?? config.proposal ?? [];
}

function reduceDecisionStep(
  config: PromptModelConfig,
  state: PromptViewState,
  event: PromptEvent,
): PromptOutcome {
  switch (event.type) {
    case "nav":
      return render({
        ...state,
        highlightedAction: shiftAction(
          config,
          state.highlightedAction,
          event.direction,
        ),
        armedAction: undefined,
        hint: "",
      });
    case "hotkey":
      return visibleActions(config).includes(event.action)
        ? pressHotkey(config, state, event.action)
        : render(state);
    case "confirm":
      return commit(config, state, state.highlightedAction);
    case "cancel":
      return { kind: "decision", decision: createDeniedPermissionDecision() };
    case "submitReason":
    case "submitPattern":
      return render(state);
  }
}

function pressHotkey(
  config: PromptModelConfig,
  state: PromptViewState,
  action: PromptAction,
): PromptOutcome {
  if (
    !config.doublePressToConfirm ||
    state.armedAction === action ||
    opensStep(action)
  ) {
    return commit(config, state, action);
  }
  return render({
    ...state,
    highlightedAction: action,
    armedAction: action,
    hint: `Press ${config.keys[action]} again to ${OPTION_VERBS[action]}.`,
  });
}

function commit(
  config: PromptModelConfig,
  state: PromptViewState,
  action: PromptAction,
): PromptOutcome {
  switch (action) {
    case "approve":
      return {
        kind: "decision",
        decision: { approved: true, state: "approved" },
      };
    case "deny":
      return { kind: "decision", decision: createDeniedPermissionDecision() };
    case "editPattern":
      return render({
        ...state,
        step: "edit",
        highlightedAction: "editPattern",
        armedAction: undefined,
        hint: "",
        edit: { index: 0, pending: currentProposal(config, state) },
      });
    case "saveRule":
      return render({
        ...state,
        step: "save",
        highlightedAction: "saveRule",
        armedAction: undefined,
        hint: "",
        saveHighlight: 0,
      });
    case "denyWithReason":
      return render({
        ...state,
        step: "reason",
        highlightedAction: "denyWithReason",
        armedAction: undefined,
        hint: "",
        reasonError: undefined,
      });
    case "approveSession":
    case "approveSessionBoth": {
      // The two session options differ only in the width they grant; which
      // scope they land on is the forwarded scope step's separate question.
      const grantWidth: SessionGrantWidth =
        action === "approveSessionBoth" ? "family" : "proven";
      if (config.sessionScope) {
        return render({
          ...state,
          step: "scope",
          highlightedAction: action,
          armedAction: undefined,
          hint: "",
          scopeServing: false,
          grantWidth,
        });
      }
      return {
        kind: "decision",
        decision: sessionApproval(
          "approved_for_session",
          grantWidth,
          state.editedProposal,
        ),
      };
    }
  }
}

function reduceReasonStep(
  state: PromptViewState,
  event: PromptEvent,
): PromptOutcome {
  if (event.type === "cancel") {
    return render(returnToDecision(state));
  }
  if (event.type === "submitReason") {
    const reason = normalizePermissionDenialReason(event.draft);
    if (reason === undefined) {
      return render({
        ...state,
        reasonError: "A reason is required.",
      });
    }
    return {
      kind: "decision",
      decision: createDeniedPermissionDecision(reason),
    };
  }
  return render(state);
}

function reduceScopeStep(
  state: PromptViewState,
  event: PromptEvent,
): PromptOutcome {
  switch (event.type) {
    case "nav":
      return render({ ...state, scopeServing: event.direction === "down" });
    case "confirm":
      return {
        kind: "decision",
        decision: sessionApproval(
          state.scopeServing
            ? "approved_for_serving_session"
            : "approved_for_session",
          state.grantWidth,
          state.editedProposal,
        ),
      };
    case "cancel":
      return render(returnToDecision(state));
    default:
      return render(state);
  }
}

/**
 * The edit step: each submit sets the current grant's pattern (an empty one
 * drops the grant) and moves on; the last submit returns to the decision step
 * with the edited proposal, and escape returns with it unchanged.
 */
function reduceEditStep(
  config: PromptModelConfig,
  state: PromptViewState,
  event: PromptEvent,
): PromptOutcome {
  const { edit } = state;
  if (edit === undefined) return render(returnToDecision(state));
  if (event.type === "cancel") return render(returnToDecision(state));
  if (event.type !== "submitPattern") return render(state);

  const pattern = event.draft.trim();
  const current = edit.pending[edit.index];
  const others = edit.pending.filter(
    (grant, index) => index !== edit.index && grant !== null,
  );
  if (pattern === "" && others.length === 0) {
    return render({
      ...state,
      edit: { ...edit, error: "At least one pattern is required." },
    });
  }
  const pending = edit.pending.with(
    edit.index,
    pattern === "" || current === null
      ? null
      : { surface: current.surface, pattern },
  );
  if (edit.index + 1 < pending.length) {
    return render({ ...state, edit: { index: edit.index + 1, pending } });
  }
  const edited = pending.filter((grant) => grant !== null);
  return render({
    ...returnToDecision(state),
    editedProposal: isDeepStrictEqual(edited, config.proposal ?? [])
      ? undefined
      : edited,
  });
}

/**
 * The save step: ↑/↓ move between the rows, enter hands the highlighted row
 * and the current proposal to the caller to save, and escape backs out.
 */
function reduceSaveStep(
  config: PromptModelConfig,
  state: PromptViewState,
  event: PromptEvent,
): PromptOutcome {
  const rows = saveRows(config);
  const highlight = state.saveHighlight ?? 0;
  switch (event.type) {
    case "nav": {
      const delta = event.direction === "down" ? 1 : -1;
      return render({
        ...state,
        saveHighlight: (highlight + delta + rows.length) % rows.length,
      });
    }
    case "confirm": {
      const row = rows.at(highlight);
      if (row === undefined) return render(returnToDecision(state));
      return {
        kind: "save",
        save: { ...row, grants: currentProposal(config, state) },
      };
    }
    case "cancel":
      return render(returnToDecision(state));
    default:
      return render(state);
  }
}

/**
 * Back out of a follow-up step to the decision step, clearing everything the
 * step left behind: an armed key, its hint, a reason error, an edit in
 * progress, a save row, and a width the user chose on the way in, so none of
 * them rides along with a later choice.
 */
function returnToDecision(state: PromptViewState): PromptViewState {
  return {
    ...state,
    step: "decision",
    armedAction: undefined,
    hint: "",
    reasonError: undefined,
    grantWidth: "proven",
    edit: undefined,
    saveHighlight: undefined,
  };
}

function shiftAction(
  config: PromptModelConfig,
  current: PromptAction,
  direction: "up" | "down",
): PromptAction {
  const actions = visibleActions(config);
  const index = actions.indexOf(current);
  const delta = direction === "down" ? 1 : -1;
  const next = (index + delta + actions.length) % actions.length;
  return actions[next] ?? current;
}

function render(state: PromptViewState): PromptOutcome {
  return { kind: "render", state };
}
