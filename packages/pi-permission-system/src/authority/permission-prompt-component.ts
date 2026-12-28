import type {
  ExtensionContext,
  ExtensionUIContext,
  KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Input,
  type KeyId,
  matchesKey,
} from "@earendil-works/pi-tui";
import type { PromptNotificationChannel } from "#src/config/config-schema";
import type { DialogKeyBindings, PromptAction } from "#src/config/dialog-keys";
import {
  completeViewBudget,
  type DialogView,
  type RenderBudget,
  renderPromptDialog,
} from "#src/presentation/dialog-renderer";
import { fitLinesToWidth } from "#src/presentation/line-fitting";
import { buildEditedSessionLabels } from "#src/presentation/pattern-suggest";
import {
  type PromptNotice,
  renderPromptNotification,
} from "#src/presentation/prompt-notification";
import type { PromptPayload } from "#src/presentation/prompt-payload";
import {
  saveRowLabel,
  saveStepHeader,
} from "#src/presentation/rule-save-summary";
import { AnswerWindow } from "./answer-window";
import { collapsePastedNewlines } from "./bracketed-paste";
import type { Decider, UserDecisionSurface } from "./decider";
import {
  type PromptChoice,
  type RequestPermissionOptions,
  requestPermissionDecisionFromUi,
  type UnattributedChoice,
} from "./permission-dialog";
import {
  currentProposal,
  initialPromptState,
  type PromptEvent,
  type PromptModelConfig,
  type PromptViewState,
  reducePrompt,
  saveRows,
  visibleActions,
} from "./permission-prompt-decision";
import { CompanionDisplay, type PromptPresenter } from "./prompt-presenter";

/**
 * Inline `ctx.ui.custom` permission dialog for TUI sessions.
 *
 * All interaction logic lives in the pure {@link reducePrompt} model; this
 * module is the thin adapter that renders the model's state to lines, maps raw
 * keystrokes to {@link PromptEvent}s, and resolves the `ctx.ui.custom` promise
 * with the committed {@link PermissionPromptDecision}. The component renders
 * inline (never as an overlay), and declares itself a wait on a permission
 * decision, so Pi reports the session as blocked while it is shown.
 */

/** The subset of the session UI surface the inline dialog needs. */
export type PermissionPromptUi = Pick<
  ExtensionUIContext,
  | "select"
  | "input"
  | "custom"
  | "notify"
  | "getToolsExpanded"
  | "setToolsExpanded"
>;

/** The keybindings surface the dialog consults; only `matches` is read (ISP). */
type PromptKeybindings = Pick<KeybindingsManager, "matches">;

/** The resolved presentation context selected once per activation. */
export interface PermissionPromptView extends PromptPreferences {
  presenter?: PromptPresenter;
  mode: ExtensionContext["mode"];
  ui: PermissionPromptUi;
  /** What the inline dialog's terminal notification says; the fallback ignores it. */
  notice: PromptNotice;
}

/** Live prompt-behavior preferences read at prompt time (see `doublePressToConfirm`). */
export interface PromptPreferences {
  doublePressToConfirm: boolean;
  /** Show the summary before a project save; a global save always shows it. */
  projectSaveSummary: boolean;
  /** How much room a render has; the terminal width is added per frame. */
  budget: RenderBudget;
  /** The character bound to each decision. */
  dialogKeys: DialogKeyBindings;
  /** Terminal notifications the inline dialog emits as it opens; empty for none. */
  promptNotifications: readonly PromptNotificationChannel[];
  /** How long a shown prompt waits for an answer before it denies; absent for no timer. */
  promptTimeoutMs?: number;
}

/**
 * Route a permission ask to the inline keybind dialog in TUI mode, or the
 * `select()`/`input()` flow otherwise (RPC / frontend — the #519 constraint).
 *
 * The single entry the `LocalUserAuthorizer` calls; keeps the mode dispatch in
 * one place so the fallback and the inline component never both render.
 *
 * Constraint: it is also the one place a decision is attributed to the surface
 * the human answered on (#726), because it is the one place that knows which
 * surface that was. Having the dialog model and the fallback each name
 * themselves would be two sites that must agree with this branch.
 *
 * It also opens the prompt's {@link AnswerWindow} as the prompt is shown. A
 * surface the window dismissed answers `undefined`, and the window, which is
 * what decided, stamps the `unanswered` decision itself.
 */
export async function requestPermissionDecision(
  view: PermissionPromptView,
  title: string,
  payload: PromptPayload,
  options?: RequestPermissionOptions,
): Promise<PromptChoice> {
  const window = AnswerWindow.open(view.promptTimeoutMs);
  const surface = chooseDecisionSurface(view, title, payload, options);
  try {
    const answer = await surface.ask(window);
    return answer === undefined
      ? window.expiredDecision()
      : attributeToHuman(answer, surface.via);
  } finally {
    window.close();
  }
}

/**
 * One human-facing surface: how to ask on it, and the name it answers under.
 *
 * Constraint: `ask` answers `undefined` only when the window dismissed the
 * prompt, since the dispatcher reads `undefined` as the window's own decision.
 */
interface DecisionSurface {
  via: UserDecisionSurface;
  ask: (window: DialogClock) => Promise<UnattributedChoice | undefined>;
}

/**
 * The answer window as a surface uses it: the signal that dismisses the
 * prompt, and — for the inline dialog, which sees keystrokes — the
 * running length to show and the means to stop it once the human engages.
 */
export type DialogClock = Pick<
  AnswerWindow,
  "signal" | "pendingTimeoutMs" | "engage"
>;

function chooseDecisionSurface(
  view: PermissionPromptView,
  title: string,
  payload: PromptPayload,
  options?: RequestPermissionOptions,
): DecisionSurface {
  if (view.mode === "tui") {
    return {
      via: "dialog",
      ask: (window) =>
        presentInlinePermissionPrompt(view, title, payload, options, window),
    };
  }
  return {
    via: "select",
    ask: (window) =>
      askThroughFallback(view, title, payload, options, window.signal),
  };
}

function askThroughFallback(
  view: PermissionPromptView,
  title: string,
  payload: PromptPayload,
  options: RequestPermissionOptions | undefined,
  signal: AbortSignal | undefined,
): Promise<UnattributedChoice | undefined> {
  // The fallback renders once and cannot re-render, so it neither paints nor
  // offers an expansion; it substitutes a nominal width for the terminal size
  // it is never told, and the host's own select wraps from there.
  const rendered = renderPromptDialog(payload, {
    ...view.budget,
    width: FALLBACK_RENDER_WIDTH,
  });
  return requestPermissionDecisionFromUi(
    view.ui,
    title,
    rendered.lines.join("\n"),
    options,
    signal,
  );
}

function attributeToHuman(
  choice: UnattributedChoice,
  via: UserDecisionSurface,
): PromptChoice {
  const decidedBy: Decider = { kind: "user", via };
  return { ...choice, decidedBy };
}

/** The width the `select`/`input` fallback renders against. */
const FALLBACK_RENDER_WIDTH = 80;

/** Minimal theme surface the dialog uses; satisfied by the real SDK theme. */
interface PromptTheme {
  fg(color: string, text: string): string;
}

const DEFAULT_SESSION_LABEL = "Yes, for this session";

const OPTION_LABELS: Record<PromptAction, string> = {
  approve: "Yes",
  approveSession: DEFAULT_SESSION_LABEL,
  approveSessionBoth: "Yes, for this session in both directions",
  deny: "No",
  denyWithReason: "No, provide reason",
  editPattern: "Edit pattern",
  saveRule: "Save as a rule…",
};

/**
 * Show the inline dialog. The clock's signal dismisses it: an abort closes the
 * dialog and answers `undefined`, so a caller can tell a dismissal from a
 * human answer. The first keystroke engages the clock, stopping it.
 */
export function presentInlinePermissionPrompt(
  view: PermissionPromptView,
  title: string,
  payload: PromptPayload,
  options?: RequestPermissionOptions,
  clock?: DialogClock,
): Promise<UnattributedChoice | undefined> {
  const config: PromptModelConfig = {
    doublePressToConfirm: view.doublePressToConfirm,
    sessionLabel: options?.sessionLabel ?? DEFAULT_SESSION_LABEL,
    widthLabel: options?.sessionWidth?.label,
    sessionScope: options?.sessionScope,
    proposal: options?.proposal,
    saveScopes: options?.saveScopes,
    restriction: options?.restriction,
    banner: options?.banner,
    editedProposal: options?.editedProposal,
    keys: view.dialogKeys,
  };
  let component: PermissionPromptComponent | undefined;
  return view.ui
    .custom<UnattributedChoice | undefined>(
      (tui, theme, keybindings, done) => {
        // The host's `done` is idempotent, so a human answer racing the abort
        // settles whichever arrives first.
        clock?.signal?.addEventListener(
          "abort",
          () => {
            done(undefined);
          },
          { once: true },
        );
        // Constraint: the terminal notification is written here, once per
        // presented prompt. The factory runs once, as the dialog mounts, which is
        // the moment the human is being asked; a re-render does not come back
        // through here.
        const notification = renderPromptNotification(
          view.promptNotifications,
          view.notice,
        );
        if (notification) {
          tui.terminal.write(notification);
        }
        component = new PermissionPromptComponent(
          theme,
          config,
          title,
          payload,
          view.budget,
          (data) => handleToolsExpandAction(data, keybindings, view.ui),
          () => {
            tui.requestRender();
          },
          done,
          clock,
          view.presenter,
        );
        return component;
      },
      // Pi 1.5.0+ reports `blocked` (OSC 7501) while the dialog is shown and
      // restores the previous status when it closes; older Pi ignores the field.
      // Constraint: the message is the title, which names no command, path, or
      // target, since the status leaves the dialog for whatever reads the
      // terminal.
      { overlay: false, blocked: { kind: "permission", message: title } },
    )
    .finally(() => {
      component?.dispose();
    });
}

/** A save's summary as the confirmation shows it: its lines and its file. */
export interface RuleSaveSummary {
  readonly lines: readonly string[];
  readonly file: string;
}

/**
 * Ask the human to confirm a save before it writes (ADR 0016 §4), on the
 * same surface the prompt used: an inline component in the TUI, a `select`
 * otherwise. Answers `true` to save and `false` to go back; a dismissed
 * fallback dialog goes back too.
 */
export async function confirmRuleSave(
  view: Pick<PermissionPromptView, "mode" | "ui">,
  title: string,
  summary: RuleSaveSummary,
): Promise<boolean> {
  if (view.mode !== "tui") {
    const save = `Save to ${summary.file}`;
    const answer = await view.ui.select(
      `${title}\n${summary.lines.join("\n")}`,
      [save, "Back"],
    );
    return answer === save;
  }
  return view.ui.custom<boolean>(
    (tui, theme, _keybindings, done) =>
      new RuleSaveConfirmation(theme, title, summary, done, () => {
        tui.requestRender();
      }),
    // Declared like the prompt it continues, so the session still reads as
    // waiting on a permission decision.
    { overlay: false, blocked: { kind: "permission", message: title } },
  );
}

/** The inline confirmation: the summary, enter to save, escape to go back. */
class RuleSaveConfirmation implements Component {
  constructor(
    private readonly theme: PromptTheme,
    private readonly title: string,
    private readonly summary: RuleSaveSummary,
    private readonly done: (confirmed: boolean) => void,
    private readonly requestRender: () => void,
  ) {}

  invalidate(): void {
    // No cached rendering state to clear.
  }

  render(width: number): string[] {
    return fitLinesToWidth(
      [
        this.theme.fg("accent", this.title),
        ...this.summary.lines,
        "",
        this.theme.fg("muted", "enter save · esc back"),
      ],
      width,
    );
  }

  handleInput(data: string): void {
    if (matchesKey(data, "enter")) {
      this.done(true);
    } else if (matchesKey(data, "escape")) {
      this.done(false);
    } else {
      this.requestRender();
    }
  }
}

/**
 * Forward Pi's tool-expansion action while the dialog holds keyboard focus.
 *
 * A focused `ctx.ui.custom` component consumes every keystroke, so `Ctrl+O`
 * would otherwise be dead for the duration of an ask — exactly when the user
 * most needs to see the full pending tool invocation. Returns `true` when the
 * keystroke was the action (and was handled), so the caller stops before
 * mapping it to a {@link PromptEvent}; expansion is a display concern and must
 * never reach the decision model.
 *
 * Deliberately does not request a render: `setToolsExpanded` re-renders the
 * host itself, and the dialog's own lines are unaffected by tool expansion.
 */
function handleToolsExpandAction(
  data: string,
  keybindings: PromptKeybindings,
  ui: PermissionPromptUi,
): boolean {
  if (!keybindings.matches(data, "app.tools.expand")) {
    return false;
  }
  ui.setToolsExpanded(!ui.getToolsExpanded());
  return true;
}

class PermissionPromptComponent implements Component {
  private state: PromptViewState;
  /**
   * The current step's line editor, rebuilt whenever the step's editor key
   * changes (see {@link lineEditorFor}); absent on a step with no text field.
   */
  private editor: Input | undefined;
  /** Whether the operator asked to see the complete request (ADR 0011 §4). */
  private expanded = false;
  private readonly companion: CompanionDisplay | undefined;
  private externalSelection = false;

  constructor(
    private readonly theme: PromptTheme,
    private readonly config: PromptModelConfig,
    private readonly title: string,
    private readonly payload: PromptPayload,
    private readonly budget: RenderBudget,
    private readonly handleAppAction: (data: string) => boolean,
    private readonly requestRender: () => void,
    private readonly done: (choice: UnattributedChoice) => void,
    private readonly clock: DialogClock | undefined,
    presenter?: PromptPresenter,
  ) {
    this.state = initialPromptState(config);
    this.editor = this.createLineEditor(this.lineEditorFor(this.state));
    if (presenter) {
      this.companion = new CompanionDisplay(
        presenter,
        requestRender,
        (action) => {
          if (
            this.state.step !== "decision" ||
            !visibleActions(this.config).includes(action)
          )
            return;
          this.externalSelection =
            action === "approve" ||
            action === "approveSession" ||
            action === "approveSessionBoth";
          this.state = {
            ...this.state,
            highlightedAction: action,
            armedAction: undefined,
            hint: "",
          };
          this.syncDisplay();
          this.requestRender();
        },
      );
      this.syncDisplay();
    }
  }

  dispose(): void {
    this.companion?.close();
  }

  private syncDisplay(): void {
    if (!this.companion) return;
    if (
      this.state.step !== "decision" ||
      this.expanded ||
      this.config.banner !== undefined
    ) {
      this.companion.close();
      return;
    }
    const { toolName, surface } = this.payload.request;
    const ask = renderPromptDialog(this.payload, {
      ...this.budget,
      width: 120,
    });
    this.companion.update({
      title: this.title,
      tool: toolName,
      surface,
      lines: ask.lines,
      selected: this.state.highlightedAction,
      hint: this.state.hint,
      actions: visibleActions(this.config).map((action) => ({
        action,
        key: this.boundKey(action),
        label: this.labelFor(action),
      })),
    });
  }

  /**
   * The text field `state`'s step shows, or `undefined` for a step without one.
   *
   * The key names one visit to one field: a new key builds a fresh editor.
   */
  private lineEditorFor(state: PromptViewState): LineEditorSpec | undefined {
    switch (state.step) {
      case "reason":
        return {
          key: "reason",
          toEvent: (draft) => ({ type: "submitReason", draft }),
        };
      case "edit": {
        const index = state.edit?.index ?? 0;
        return {
          key: `edit:${index}`,
          initial: state.edit?.pending[index]?.pattern,
          toEvent: (draft) => ({ type: "submitPattern", draft }),
        };
      }
      case "decision":
      case "scope":
      case "save":
        return undefined;
    }
  }

  /**
   * Constraint: a fresh editor per visit to a text field.
   *
   * The framework editor carries an undo stack and a kill ring, so reusing one
   * instance would let text the operator backed out of be restored into a
   * later field.
   */
  private createLineEditor(
    spec: LineEditorSpec | undefined,
  ): Input | undefined {
    if (spec === undefined) return undefined;
    const editor = new Input();
    // Emits pi-tui's zero-width cursor marker, which positions the hardware
    // cursor for IME composition.
    editor.focused = true;
    editor.onSubmit = (draft) => {
      this.apply(spec.toEvent(draft));
    };
    editor.onEscape = () => {
      this.apply({ type: "cancel" });
    };
    if (spec.initial !== undefined) {
      // Delivered as a paste, which leaves the cursor after the text whatever
      // the user's keybindings; `setValue` would leave it at the start.
      editor.handleInput(`\u001b[200~${spec.initial}\u001b[201~`);
    }
    return editor;
  }

  invalidate(): void {
    // No cached rendering state to clear.
  }

  render(width: number): string[] {
    return fitLinesToWidth(this.renderStep(width), width);
  }

  private renderStep(width: number): string[] {
    switch (this.state.step) {
      case "decision":
        return this.renderDecision(width);
      case "reason":
        return this.renderReason(width);
      case "scope":
        return this.renderScope();
      case "save":
        return this.renderSave();
      case "edit":
        return this.renderEdit(width);
    }
  }

  /**
   * The ask itself, bounded to the budget at this frame's width.
   *
   * Rendered per frame rather than once, because the row budget is a function
   * of the width the host gives us, which a resize changes.
   */
  private renderAsk(width: number): DialogView {
    return renderPromptDialog(
      this.payload,
      this.expanded ? completeViewBudget(width) : { ...this.budget, width },
      (text) => this.theme.fg("warning", text),
    );
  }

  /**
   * The key hints, naming the expansion only when it would do something.
   *
   * An affordance advertised when there is nothing to expand is noise; one
   * left unadvertised when the render dropped something is a decision made
   * without the evidence.
   */
  private hint(view: DialogView): string {
    const keys = [
      "↑/↓ move",
      "enter confirm",
      "esc deny",
      "press a letter, then again to confirm",
    ];
    if (this.expanded) {
      keys.push("ctrl+o collapse");
    } else if (view.elided) {
      keys.push("ctrl+o full request");
    }
    const pendingTimeoutMs = this.clock?.pendingTimeoutMs;
    if (pendingTimeoutMs !== undefined) {
      keys.push(`unanswered, denies in ${pendingTimeoutMs / 1000}s`);
    }
    return this.theme.fg("muted", keys.join(" · "));
  }

  handleInput(data: string): void {
    this.engageClock();
    // Constraint: a keystroke belongs to the text field while one is open, so
    // the tool-expansion action is matched only on a step without one. Matching
    // it first would steal a character the human is typing.
    if (this.editor !== undefined) {
      this.handleEditorInput(this.editor, data);
      return;
    }
    if (this.handleAppAction(data)) {
      // One "expand" for the operator: the host expands its pending tool call
      // and the dialog expands its own render, on the same keystroke.
      this.expanded = !this.expanded;
      this.syncDisplay();
      this.requestRender();
      return;
    }
    const event = this.toEvent(data);
    if (event) {
      this.apply(event);
    }
  }

  /**
   * Stop the answer window on the human's first keystroke.
   *
   * The window bounds a prompt nobody is attending to; a keystroke proves
   * someone is, so the dialog waits for them to finish rather than vanishing
   * mid-answer. Re-renders so the hint stops advertising a deadline.
   */
  private engageClock(): void {
    if (this.clock?.pendingTimeoutMs === undefined) {
      return;
    }
    this.clock.engage();
    this.requestRender();
  }

  /**
   * Hand the keystroke to the framework line editor.
   *
   * Delegating is what makes the field accept a paste: a paste arrives as one
   * multi-character chunk wrapped in bracketed-paste markers, which the editor
   * understands and a per-character reader cannot. Submit and cancel come back
   * through the editor's callbacks, so the decision model still owns them.
   */
  private handleEditorInput(editor: Input, data: string): void {
    editor.handleInput(collapsePastedNewlines(data));
    // The editor mutates its own buffer silently; only the dialog can repaint.
    this.requestRender();
  }

  private toEvent(data: string): PromptEvent | undefined {
    if (matchesKey(data, "up") || matchesKey(data, "k")) {
      return { type: "nav", direction: "up" };
    }
    if (matchesKey(data, "down") || matchesKey(data, "j")) {
      return { type: "nav", direction: "down" };
    }
    if (matchesKey(data, "enter")) {
      return { type: "confirm" };
    }
    if (matchesKey(data, "escape")) {
      return { type: "cancel" };
    }
    if (this.state.step === "decision") {
      const action = visibleActions(this.config).find((option) => {
        const key = this.boundKey(option);
        return key !== undefined && matchesKey(data, key);
      });
      if (action) {
        return { type: "hotkey", action };
      }
    }
    return undefined;
  }

  private apply(event: PromptEvent): void {
    // Never let an external cursor movement change what a pending Enter grants.
    // The first Enter returns an externally selected grant to local review.
    const review = this.externalSelection && event.type === "confirm";
    this.externalSelection = false;
    if (review) {
      this.companion?.close();
      this.expanded = true;
      this.requestRender();
      return;
    }
    const outcome = reducePrompt(this.config, this.state, event);
    if (outcome.kind === "decision") {
      this.done(outcome.decision);
      return;
    }
    if (outcome.kind === "save") {
      this.done({ save: outcome.save });
      return;
    }
    const next = this.lineEditorFor(outcome.state);
    if (next?.key !== this.lineEditorFor(this.state)?.key) {
      this.editor = this.createLineEditor(next);
    }
    this.state = outcome.state;
    this.syncDisplay();
    this.requestRender();
  }

  private renderDecision(width: number): string[] {
    const ask = this.renderAsk(width);
    if (this.companion?.visible) {
      return [
        this.theme.fg("accent", this.title) +
          " · " +
          this.rowText(this.state.highlightedAction),
        this.state.hint || this.hint(ask),
      ];
    }
    const lines = [
      ...(this.config.banner === undefined
        ? []
        : [this.theme.fg("error", this.config.banner)]),
      this.theme.fg("accent", this.title),
      ...ask.lines,
      "",
      ...this.renderOptionRows(
        visibleActions(this.config).map((action) => ({
          text: this.rowText(action),
          selected: this.state.highlightedAction === action,
        })),
      ),
    ];
    lines.push("");
    lines.push(this.state.hint || this.hint(ask));
    return lines;
  }

  /**
   * The character that selects an option, as a key identifier.
   *
   * The cast is total by construction: a binding is one printable character,
   * which is exactly what pi-tui's matcher accepts as a `KeyId`. An edit or
   * save action whose default a remapped decision took has none.
   */
  private boundKey(action: PromptAction): KeyId | undefined {
    return this.config.keys[action] as KeyId | undefined;
  }

  /** An option row: its hotkey, when it has one, and its label. */
  private rowText(action: PromptAction): string {
    const key = this.boundKey(action);
    const label = this.labelFor(action);
    return key === undefined ? label : `(${key}) ${label}`;
  }

  /**
   * The row label for a key: the two session options carry ask-supplied text
   * naming what they grant, and the rest are fixed.
   */
  private labelFor(action: PromptAction): string {
    const edited =
      this.state.editedProposal === undefined
        ? undefined
        : buildEditedSessionLabels(this.state.editedProposal);
    if (action === "approveSession") {
      return edited?.sessionLabel ?? this.config.sessionLabel;
    }
    if (action === "approveSessionBoth") {
      return (
        edited?.widenedLabel ??
        this.config.widthLabel ??
        OPTION_LABELS.approveSessionBoth
      );
    }
    return OPTION_LABELS[action];
  }

  /** The edit step: which grant of how many, its surface, and the editor. */
  private renderEdit(width: number): string[] {
    const edit = this.state.edit;
    const index = edit?.index ?? 0;
    const total = edit?.pending.length ?? 0;
    const surface = edit?.pending[index]?.surface ?? "";
    const lines = [
      this.theme.fg("accent", this.title),
      ...this.renderAsk(width).lines,
      "",
      `Pattern ${index + 1} of ${total} (${surface}):`,
      ...(this.editor?.render(width) ?? []),
    ];
    if (edit?.error) {
      lines.push(this.theme.fg("error", edit.error));
    }
    lines.push("");
    lines.push(
      this.theme.fg(
        "muted",
        `enter ${index + 1 < total ? "next" : "done"} · empty drops it · esc back`,
      ),
    );
    return lines;
  }

  private renderReason(width: number): string[] {
    const lines = [
      this.theme.fg("accent", this.title),
      ...this.renderAsk(width).lines,
      "",
      "Reason (required):",
      // Exactly one row, whatever its length: the editor scrolls horizontally.
      ...(this.editor?.render(width) ?? []),
    ];
    if (this.state.reasonError) {
      lines.push(this.theme.fg("error", this.state.reasonError));
    }
    lines.push("");
    lines.push(this.theme.fg("muted", "enter submit · esc back"));
    return lines;
  }

  private renderScope(): string[] {
    const scope = this.config.sessionScope;
    const subagentLabel = scope?.subagentLabel ?? "This subagent only";
    const servingLabel = scope?.servingSessionLabel ?? "The whole session";
    const lines = [
      this.theme.fg("accent", this.title),
      "Apply this session grant to:",
      "",
      ...this.renderOptionRows([
        { text: subagentLabel, selected: !this.state.scopeServing },
        { text: servingLabel, selected: this.state.scopeServing },
      ]),
    ];
    lines.push("");
    lines.push(this.theme.fg("muted", "↑/↓ move · enter confirm · esc back"));
    return lines;
  }

  /** The save step: what is being saved, and one row per action and scope. */
  private renderSave(): string[] {
    const proposal = currentProposal(this.config, this.state);
    const highlight = this.state.saveHighlight ?? 0;
    return [
      this.theme.fg("accent", this.title),
      saveStepHeader(proposal),
      "",
      ...this.renderOptionRows(
        saveRows(this.config).map((row, index) => ({
          text: saveRowLabel(row),
          selected: index === highlight,
        })),
      ),
      "",
      this.theme.fg("muted", "↑/↓ move · enter confirm · esc back"),
    ];
  }

  /** One row per option, the selected one marked and highlighted. */
  private renderOptionRows(
    rows: readonly { text: string; selected: boolean }[],
  ): string[] {
    return rows.map(({ text, selected }) => {
      const row = `${selected ? "▶" : " "} ${text}`;
      return selected ? this.theme.fg("accent", row) : row;
    });
  }
}

/** A step's text field: the key naming one visit, and what a submit means. */
interface LineEditorSpec {
  readonly key: string;
  /** The text the field opens with; absent opens it empty. */
  readonly initial?: string;
  readonly toEvent: (draft: string) => PromptEvent;
}
