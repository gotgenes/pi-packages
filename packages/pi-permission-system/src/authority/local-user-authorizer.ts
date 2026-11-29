import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { RuleSave, RuleSaving } from "#src/config/rule-saver";
import type { ReviewLogger } from "#src/logging/session-logger";
import {
  buildDirectionalSessionLabels,
  buildForwardedScopeLabels,
  buildPathAccessSessionLabel,
  describeGrantTarget,
} from "#src/presentation/pattern-suggest";
import {
  describePromptNotice,
  type NotificationSession,
} from "#src/presentation/prompt-notification";
import {
  describeRuleSave,
  FORWARDED_SAVE_BANNER,
  ruleSaveFailureBanner,
  ruleSaveNotice,
} from "#src/presentation/rule-save-summary";
import {
  emitUiPromptEvent,
  type PermissionEventBus,
} from "#src/service/permission-events";
import { buildUiPrompt } from "#src/service/permission-ui-prompt";
import {
  type ApprovalGrant,
  provenDirectionOf,
} from "#src/session/approval-grant";
import type { AskDialogAdmission } from "./ask-dialog-queue";
import type { TerminalAuthorizer } from "./authorizer";
import type { Decider } from "./decider";
import {
  createDeniedPermissionDecision,
  isSaveChoice,
  type PermissionPromptDecision,
  type PromptSave,
  type RequestPermissionOptions,
} from "./permission-dialog";
import type {
  confirmRuleSave,
  PermissionPromptUi,
  PromptPreferences,
  requestPermissionDecision,
} from "./permission-prompt-component";
import type { PromptPermissionDetails } from "./permission-prompter";
import type { NamedPromptResponder } from "./prompt-responder";

/** Dependencies required by {@link LocalUserAuthorizer}. */
export interface LocalUserAuthorizerDeps {
  /** The active session's UI surface (select/input plus the inline `custom` dialog). */
  ui: PermissionPromptUi;
  /** The session run mode; the dispatcher renders the inline dialog only in `"tui"`. */
  mode: ExtensionContext["mode"];
  /** Event bus used for the `permissions:ui_prompt` broadcast. */
  events: PermissionEventBus;
  /** Serializes this session's dialogs so no ask replaces another (#965). */
  dialogs: AskDialogAdmission;
  /** Read live at prompt time so a settings-modal toggle takes effect on the next prompt. */
  getPromptPreferences: () => PromptPreferences;
  /** Injected for testability; production callers pass the real function. */
  requestPermissionDecision: typeof requestPermissionDecision;
  /** Injected for testability; production callers pass the real function. */
  confirmRuleSave: typeof confirmRuleSave;
  /** Read when each prompt opens, so a session named mid-session is picked up. */
  describeSession: () => NotificationSession;
  /** Where this node's own prompt may save a rule, and the saving (ADR 0016 §4). */
  rules: RuleSaving;
  /**
   * The configured prompt responders, read when each prompt opens so a config
   * edit or a late registration applies to the next prompt.
   */
  getPromptResponders: () => readonly NamedPromptResponder[];
  /** Records a responder that withdrew without deciding. */
  logger: Pick<ReviewLogger, "review">;
}

/**
 * Authorizer for a session with an active UI: prompt the human here.
 *
 * Emits the `permissions:ui_prompt` broadcast (moved here from
 * `PermissionPrompter`'s `ctx.hasUI` arm) before showing the dialog, so
 * observers know a decision is imminent. This is the single emit site: a
 * forwarded ask carries its provenance on `details.forwarding`, which this
 * class renders (populated `forwarding` context + "(Subagent)" title) so the
 * broadcast stays non-degraded (#292) without a second emission path.
 *
 * Every ask goes through the session's `AskDialogAdmission`, because the host
 * holds one inline dialog slot: a second presentation mounts over the first and
 * strands its promise (#965). A save's summary and a prompt re-shown after a
 * failed save run inside the same admission, so no other ask mounts between.
 */
export class LocalUserAuthorizer implements TerminalAuthorizer {
  constructor(private readonly deps: LocalUserAuthorizerDeps) {}

  authorize(
    details: PromptPermissionDetails,
  ): Promise<PermissionPromptDecision> {
    return this.deps.dialogs.run(
      (released) => this.present(details, released),
      releasedDecision,
    );
  }

  /**
   * Announce the imminent prompt, then show it.
   *
   * Both live inside the queued region: `permissions:ui_prompt` is documented
   * as firing immediately before the user-facing UI is invoked, so an emit at
   * admission would alert a notification consumer for a dialog that is still
   * minutes of deliberation away. It is emitted once per ask: a prompt re-shown
   * after a failed save is the same prompt, answered by one decision.
   */
  private present(
    details: PromptPermissionDetails,
    released: AbortSignal,
  ): Promise<PermissionPromptDecision> {
    emitUiPromptEvent(this.deps.events, buildUiPrompt(details));
    return new LocalAsk(this.deps, details, released).ask();
  }
}

/**
 * What a prompt shown again carries over: the edited proposal, the reason the
 * last save did not land, and whether only the ways out that deny remain.
 */
interface FollowUp {
  readonly editedProposal?: readonly ApprovalGrant[];
  readonly banner?: string;
  readonly restriction?: "deny-only";
}

/**
 * One ask at this node's prompt, from its first presentation to its decision:
 * a save choice is previewed, confirmed, and written here, and a save that
 * does not land shows the prompt again (ADR 0016 §4).
 */
class LocalAsk {
  private readonly title: string;

  constructor(
    private readonly deps: LocalUserAuthorizerDeps,
    private readonly details: PromptPermissionDetails,
    private readonly released: AbortSignal,
  ) {
    this.title = details.forwarding
      ? "Permission Required (Subagent)"
      : "Permission Required";
  }

  /** Show the prompt; `followUp` is set when it is shown again. */
  async ask(followUp?: FollowUp): Promise<PermissionPromptDecision> {
    const preferences = this.deps.getPromptPreferences();
    const choice = await this.deps.requestPermissionDecision(
      {
        mode: this.deps.mode,
        ui: this.deps.ui,
        ...preferences,
        // The terminal was told when the prompt first opened.
        promptNotifications:
          followUp === undefined ? preferences.promptNotifications : [],
        notice: describePromptNotice(
          this.title,
          this.details.payload.request,
          this.deps.describeSession(),
        ),
        requestId: this.details.requestId,
        responders: this.deps.getPromptResponders(),
        dismissed: this.released,
        onResponderWithdrew: (name, cause) => {
          this.deps.logger.review("prompt_responder_withdrew", {
            requestId: this.details.requestId,
            name,
            cause,
          });
        },
      },
      this.title,
      this.details.payload,
      buildRequestOptions(this.details, this.deps.rules, followUp),
    );
    return isSaveChoice(choice)
      ? this.save(choice.save, choice.decidedBy, followUp)
      : choice;
  }

  /**
   * Carry out a save: preview it, confirm it when a summary is due, write it,
   * and decide the ask the way the rule decides it. A save that does not land
   * shows the prompt again with why; after a deny save, only denying remains.
   */
  private async save(
    save: PromptSave,
    decidedBy: Decider,
    followUp: FollowUp | undefined,
  ): Promise<PermissionPromptDecision> {
    // The dialog offers no save row on a forwarded ask; a save choice that
    // arrives anyway is refused here, before anything is read or written.
    if (this.details.forwarding) {
      return this.retry(save, FORWARDED_SAVE_BANNER);
    }
    const request: RuleSave = {
      scope: save.scope,
      action: save.action,
      rules: save.grants,
    };
    const preview = this.deps.rules.preview(request);
    if (preview.kind === "refused") {
      return this.retry(
        save,
        ruleSaveFailureBanner(preview.file, preview.issues.join("; ")),
      );
    }
    // A global save always shows its summary, since it applies everywhere;
    // a project summary is the operator's to turn off.
    const summarize =
      save.scope === "global" ||
      this.deps.getPromptPreferences().projectSaveSummary;
    const confirmed =
      !summarize ||
      (await this.deps.confirmRuleSave(
        { mode: this.deps.mode, ui: this.deps.ui },
        this.title,
        {
          lines: describeRuleSave({
            scope: save.scope,
            file: preview.file,
            rules: preview.rules,
          }),
          file: preview.file,
        },
      ));
    if (!confirmed) {
      return this.ask({
        editedProposal: save.grants,
        restriction: followUp?.restriction,
      });
    }
    // A human answering after the session let go of this ask decides nothing,
    // so nothing is written on their late answer.
    if (this.released.aborted) {
      return releasedDecision("The ask was released before the save.");
    }
    const outcome = this.deps.rules.save(request, this.details.requestId);
    if (outcome.kind !== "written") {
      return this.retry(
        save,
        ruleSaveFailureBanner(outcome.file, outcome.message),
      );
    }
    this.deps.ui.notify(
      ruleSaveNotice({
        scope: save.scope,
        action: save.action,
        rules: save.grants,
        file: outcome.file,
        sharedFile: outcome.sharedFile,
      }),
      "info",
    );
    return save.action === "allow"
      ? { approved: true, state: "approved", decidedBy }
      : { ...createDeniedPermissionDecision(), decidedBy };
  }

  /** Show the prompt again, headed by why a save did not land. */
  private retry(
    save: PromptSave,
    banner: string,
  ): Promise<PermissionPromptDecision> {
    return this.ask({
      editedProposal: save.grants,
      banner,
      ...(save.action === "deny" ? { restriction: "deny-only" } : {}),
    });
  }
}

/**
 * The answer an ask gets when the session released it before a human ruled.
 *
 * Mirrors `ParentAuthorizer`'s abandonment: `confirmationUnavailable` keeps it
 * out of the "User denied" family, since a user who was never asked denied
 * nothing (#719), and the agent-facing reason and the provenance record reuse
 * one string so what the model is told and what the log attributes cannot
 * drift (#726).
 */
function releasedDecision(reason: string): PermissionPromptDecision {
  return {
    approved: false,
    state: "denied",
    confirmationUnavailable: true,
    denialReason: reason,
    decidedBy: { kind: "unavailable", reason },
  };
}

/**
 * The dialog options this ask offers, composed from four independent groups.
 *
 * The label names what the session grant covers: the proven direction and
 * target for a directional path ask, else a gate-supplied label, else the
 * target alone for a path ask that proves no direction. An ask whose grants
 * all prove the same direction additionally offers the both-directions width
 * (#813). A label built here from the grants names the config denies each
 * width's grant would cover; a gate-supplied label already names its own. A
 * forwarded ask additionally offers the scope choice (subagent vs whole
 * session). An ask with a suggestion offers its grants for editing, and a
 * local one also offers to save them as a rule wherever `rules` allows now;
 * a forwarded ask is never saved (ADR 0016 §4). A prompt shown again adds
 * what `followUp` carries over.
 *
 * They compose rather than exclude: a forwarded path ask offers all three, and
 * an ask that qualifies for none passes `undefined` so the dialog keeps its
 * defaults.
 */
function buildRequestOptions(
  details: PromptPermissionDetails,
  rules: Pick<RuleSaving, "destinations">,
  followUp: FollowUp | undefined,
): RequestPermissionOptions | undefined {
  const grants = details.sessionApproval?.grants ?? [];
  const direction = provenDirectionOf(grants);
  const widths = direction
    ? buildDirectionalSessionLabels(
        direction,
        describeGrantTarget(grants),
        details.coveredDenies,
      )
    : null;
  const sessionLabel =
    widths?.sessionLabel ??
    details.sessionLabel ??
    buildPathAccessSessionLabel(grants, details.coveredDenies?.proven) ??
    undefined;

  const options: RequestPermissionOptions = {
    ...(sessionLabel ? { sessionLabel } : {}),
    ...(widths ? { sessionWidth: { label: widths.widenedLabel } } : {}),
    ...(details.forwarding && grants.length > 0
      ? {
          sessionScope: buildForwardedScopeLabels(
            details.forwarding.requesterAgentName,
            grants,
          ),
        }
      : {}),
    // Local and forwarded alike: an edited grant rides `narrowedGrants`, which
    // the forwarded response already carries to the child.
    ...(grants.length > 0 ? { proposal: grants } : {}),
    ...(grants.length > 0 && !details.forwarding
      ? { saveScopes: rules.destinations() }
      : {}),
    ...followUp,
  };
  return Object.keys(options).length > 0 ? options : undefined;
}
