import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Input,
  type Keybinding,
  type KeybindingsManager,
  type KeyId,
  type OverlayOptions,
  type TUI,
  type TuiMode,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type { Rule } from "#src/policy/rule";
import { type ConfigRule, isConfigRule } from "#src/policy/rule-suspension";
import type { RuleInEffect } from "#src/policy/rules-in-effect";
import { labeledRule } from "./labeled-rule";
import {
  filterRulesInEffect,
  type RulesOrder,
  ruleDetailText,
  ruleRowText,
} from "./rules-view";
import type { SessionRules } from "./session-rules";
import type { SuspendedRules } from "./suspended-rules";

/** The command's name, inside the package's `/permission-system:` namespace. */
export const RULES_COMMAND = "permission-system:rules";

/** The share of the terminal's rows the view may take, chrome included. */
const VIEW_HEIGHT_PCT = 70;
/**
 * Rows Pi's default footer takes, which the fullscreen overlay leaves visible
 * beneath it.
 */
const PI_FOOTER_ROWS = 2;
/** Lines around the rows: the two rules, the search line, and the separator. */
const CHROME_LINES = 4;
/** The fewest rows a page holds, however short the terminal. */
const MIN_PAGE_ROWS = 3;

/** What the view opens with, and carries over when it reopens: the query and the order. */
interface RulesViewState {
  query: string;
  order: RulesOrder;
}

/** What the view resolves when a row is chosen: the row, and the query and order that found it. */
export interface RulesViewChoice extends RulesViewState {
  row: RuleInEffect;
}

/** The TUI surface the view reads: the terminal's height, and a repaint. */
type RulesViewTui = Pick<TUI, "requestRender"> & {
  terminal: Pick<TUI["terminal"], "rows">;
};

/**
 * The keybindings the view consults: `matches` to read a key, `getKeys` to
 * name the operator's bindings in the hints.
 */
type RulesViewKeybindings = Pick<KeybindingsManager, "matches" | "getKeys">;

interface RulesViewTheme {
  fg(color: "accent" | "muted" | "dim" | "border", text: string): string;
}

/**
 * The rules view: a search line over the rules in effect, narrowed as the
 * query is typed, in evaluation order or by best match. The selection keys
 * move the highlight, the sort key switches the order, confirm resolves the
 * highlighted row, cancel resolves `undefined`, and every other key edits
 * the query.
 */
export class RulesViewComponent implements Component {
  private readonly search = new Input({ prompt: "search: " });
  private order: RulesOrder;
  private visible: RuleInEffect[];
  private highlighted = 0;
  private firstShown = 0;

  constructor(
    private readonly rows: readonly RuleInEffect[],
    initial: RulesViewState,
    private readonly keybindings: RulesViewKeybindings,
    private readonly theme: RulesViewTheme,
    private readonly tui: RulesViewTui,
    private readonly done: (choice: RulesViewChoice | undefined) => void,
  ) {
    this.search.focused = true;
    // Delivered as a paste, which leaves the cursor after the text; `setValue`
    // would leave it at the start, and typing would land before the query.
    this.search.handleInput(`\u001b[200~${initial.query}\u001b[201~`);
    this.order = initial.order;
    this.visible = filterRulesInEffect(rows, initial.query, this.order);
  }

  // pi-tui's `Component` contract; the TUI calls it, which fallow cannot trace
  // through an interface from another package.
  // fallow-ignore-next-line unused-class-member
  invalidate(): void {
    this.search.invalidate();
  }

  /**
   * The view between two labeled rules in the style of Pi's editor border:
   * the top names the view and how many rows match, the bottom carries the
   * position and the key hints. Constraint: every line spans exactly `width`,
   * so a fullscreen overlay hides what is beneath it.
   */
  render(width: number): string[] {
    const paint = (rule: string): string => this.theme.fg("border", rule);
    const pageRows = this.pageRows();
    // The page follows the terminal's height, which can shrink between keys.
    this.keepHighlightShown(pageRows);
    const shown = this.visible.slice(
      this.firstShown,
      this.firstShown + pageRows,
    );
    const body = [
      ...this.search.render(width),
      paint("─".repeat(width)),
      ...this.rowLines(shown),
    ].map((line) => truncateToWidth(line, width, "…", true));
    return [
      labeledRule(width, paint, this.titleLabels()),
      ...body,
      labeledRule(
        width,
        paint,
        [this.theme.fg("muted", this.positionLabel(shown.length))],
        this.hintLabels().map((hints) => this.theme.fg("muted", hints)),
      ),
    ];
  }

  /**
   * The key hints, naming the keys the operator bound: the first key of each
   * action, and no segment for an action left wholly unbound. The paging and
   * sort hints are the first a narrow rule drops.
   */
  private hintLabels(): string[] {
    const segment = (keys: string, does: string): string =>
      keys === "" ? "" : `${keys} ${does}`;
    const move = segment(
      this.firstKeys("tui.select.up", "tui.select.down"),
      "move",
    );
    const page = segment(
      this.firstKeys("tui.select.pageUp", "tui.select.pageDown"),
      "page",
    );
    const sort = segment(this.firstKeys("app.session.toggleSort"), "sort");
    const details = segment(this.firstKeys("tui.select.confirm"), "details");
    const close = segment(this.firstKeys("tui.select.cancel"), "close");
    return [
      [move, page, sort, details, close],
      [move, details, close],
    ]
      .map((segments) => segments.filter((text) => text !== "").join(" · "))
      .filter((hints) => hints !== "");
  }

  /**
   * The first key of each binding, joined: `PageUp/PageDown` for a pair, the
   * bound side alone when the other is unbound, and empty when none is bound.
   */
  private firstKeys(...keybindings: Keybinding[]): string {
    return keybindings
      .flatMap((keybinding) => this.keybindings.getKeys(keybinding).slice(0, 1))
      .map(displayKey)
      .join("/");
  }

  /** The title, most to least informative, for the rule to fit. */
  private titleLabels(): string[] {
    const count = `${this.visible.length} of ${this.rows.length}`;
    const order =
      this.order === "best-match" ? "best match" : "evaluation order";
    return [
      `Rules in effect · ${count} · ${order}`,
      `Rules in effect · ${count}`,
      count,
    ].map((label) => this.theme.fg("accent", label));
  }

  private positionLabel(shownCount: number): string {
    if (shownCount === 0) return "no rows";
    const first = this.firstShown + 1;
    return `rows ${first}–${first + shownCount - 1} of ${this.visible.length}`;
  }

  private rowLines(shown: readonly RuleInEffect[]): string[] {
    if (shown.length === 0) return [this.theme.fg("dim", "  No rule matches")];
    return shown.map((row, index) =>
      this.firstShown + index === this.highlighted
        ? this.theme.fg("accent", `› ${ruleRowText(row)}`)
        : `  ${ruleRowText(row)}`,
    );
  }

  handleInput(data: string): void {
    if (this.keybindings.matches(data, "tui.select.cancel")) {
      this.done(undefined);
      return;
    }
    if (this.keybindings.matches(data, "tui.select.confirm")) {
      const row = this.visible.at(this.highlighted);
      if (row !== undefined) {
        this.done({ row, query: this.search.getValue(), order: this.order });
      }
      return;
    }
    const step = this.highlightStep(data);
    if (step !== undefined) {
      this.moveHighlight(step);
    } else {
      if (this.keybindings.matches(data, "app.session.toggleSort")) {
        this.order = this.order === "evaluation" ? "best-match" : "evaluation";
      } else {
        this.search.handleInput(data);
      }
      this.refilter();
    }
    this.tui.requestRender();
  }

  /** Match the rows against the query in the current order, from the top. */
  private refilter(): void {
    this.visible = filterRulesInEffect(
      this.rows,
      this.search.getValue(),
      this.order,
    );
    this.highlighted = 0;
    this.firstShown = 0;
  }

  /**
   * How many rows a page holds: the view's share of the terminal less its
   * chrome, and never fewer than `MIN_PAGE_ROWS`. A shorter list shows only
   * its own rows.
   */
  private pageRows(): number {
    const share = Math.floor((this.tui.terminal.rows * VIEW_HEIGHT_PCT) / 100);
    return Math.max(MIN_PAGE_ROWS, share - CHROME_LINES);
  }

  private highlightStep(data: string): number | undefined {
    if (this.keybindings.matches(data, "tui.select.up")) return -1;
    if (this.keybindings.matches(data, "tui.select.down")) return 1;
    if (this.keybindings.matches(data, "tui.select.pageUp")) {
      return -this.pageRows();
    }
    if (this.keybindings.matches(data, "tui.select.pageDown")) {
      return this.pageRows();
    }
    return undefined;
  }

  private moveHighlight(step: number): void {
    const last = Math.max(this.visible.length - 1, 0);
    this.highlighted = Math.min(Math.max(this.highlighted + step, 0), last);
    this.keepHighlightShown(this.pageRows());
  }

  /**
   * Move the first shown row the least that brings the highlight into the
   * page, and no further down than the last full page, so a page that grows
   * back fills with the rows above rather than empty slots.
   */
  private keepHighlightShown(pageRows: number): void {
    if (this.highlighted < this.firstShown) {
      this.firstShown = this.highlighted;
    } else if (this.highlighted >= this.firstShown + pageRows) {
      this.firstShown = this.highlighted - pageRows + 1;
    }
    const lastFullPage = Math.max(this.visible.length - pageRows, 0);
    this.firstShown = Math.min(this.firstShown, lastFullPage);
  }
}

/** A key id in Pi's display style: `ctrl+c` → `Ctrl+C`, `pageUp` → `PageUp`. */
function displayKey(key: KeyId): string {
  return key
    .split("+")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("+");
}

/**
 * What the command drives: the rules in effect for the active agent, the
 * session layer it edits, the config rules it suspends, and the review log each
 * change is written to.
 */
export interface RulesCommandController {
  listRules(): readonly RuleInEffect[];
  sessionLayer: Pick<SessionRules, "remove" | "setAction">;
  suspendedRules: Pick<SuspendedRules, "suspend" | "restore">;
  log: { review(event: string, details: Record<string, unknown>): void };
}

const REMOVE = "Remove";
const BACK = "Back";

/** The action choices, in the order the view offers them. */
const ACTION_CHOICES: ReadonlyArray<{ label: string; action: Rule["action"] }> =
  [
    { label: "Allow", action: "allow" },
    { label: "Ask", action: "ask" },
    { label: "Deny", action: "deny" },
  ];

/** What the view offers for an active config rule. */
const SUSPEND = {
  label: "Suspend for this session",
  apply: "suspend",
  event: "config_rule.suspended",
  outcome: "is suspended for this session",
} as const;

/** What the view offers for a suspended config rule. */
const RESTORE = {
  label: "Restore",
  apply: "restore",
  event: "config_rule.restored",
  outcome: "is back in effect",
} as const;

/** Builds the view as `ctx.ui.custom` mounts it. */
type RulesViewFactory = (
  tui: RulesViewTui,
  theme: RulesViewTheme,
  keybindings: RulesViewKeybindings,
  done: (choice: RulesViewChoice | undefined) => void,
) => RulesViewComponent;

/** The mode probe as `ctx.ui.custom` runs it: it closes with the TUI's mode. */
type ModeProbeFactory = (
  tui: Pick<TUI, "mode">,
  theme: unknown,
  keybindings: unknown,
  done: (mode: TuiMode) => void,
) => Component;

/** How the view mounts: docked in place of the editor, or as an overlay. */
type RulesViewMount =
  | { overlay: false }
  | { overlay: true; overlayOptions: OverlayOptions };

/**
 * Where the fullscreen view floats: the region it docks into in regular mode,
 * above Pi's footer.
 */
const FULLSCREEN_MOUNT: RulesViewMount = {
  overlay: true,
  overlayOptions: {
    anchor: "bottom-center",
    width: "100%",
    maxHeight: `${VIEW_HEIGHT_PCT}%`,
    margin: { bottom: PI_FOOTER_ROWS },
  },
};

/** What the mode probe mounts: nothing, since it closes before Pi would mount it. */
const NOTHING: Component = { render: () => [], invalidate: () => {} };

/**
 * The part of a command context the command uses. `custom` is the SDK's
 * generic mount narrowed to the two shapes the command mounts, the view and
 * the mode probe, so the SDK's context satisfies it and a test double can too.
 */
export interface RulesCommandContext {
  hasUI: boolean;
  ui: Pick<ExtensionCommandContext["ui"], "notify" | "select"> & {
    custom(
      factory: RulesViewFactory,
      options: RulesViewMount,
    ): Promise<RulesViewChoice | undefined>;
    custom(factory: ModeProbeFactory): Promise<TuiMode | undefined>;
  };
}

/**
 * Show the rules in effect. With a UI, open the view prefilled with the
 * arguments as its query; a chosen config rule can be suspended or restored, a
 * chosen session rule can be removed or given another action, any other row
 * shows its detail, and the view reopens with the same query until it is
 * closed. Without one, notify the rows the arguments match and edit nothing.
 */
export async function handleRulesCommand(
  args: string,
  ctx: RulesCommandContext,
  controller: RulesCommandController,
): Promise<void> {
  const query = args.trim();
  if (!ctx.hasUI) {
    ctx.ui.notify(listingText(controller.listRules(), query), "info");
    return;
  }
  const mount = rulesViewMount(await probeTuiMode(ctx));
  let choice = await showRulesView(ctx, mount, controller.listRules(), {
    query,
    order: "evaluation",
  });
  while (choice !== undefined) {
    const { rule } = choice.row;
    if (rule.origin.layer === "session") {
      await editSessionRule(ctx, controller, choice.row);
    } else if (isConfigRule(rule)) {
      await toggleSuspension(ctx, controller, choice.row, rule);
    } else {
      // Constraint: a dialog rather than `notify`, which would land in the chat
      // above the view and be gone from sight as the view reopens.
      await ctx.ui.select(ruleDetailText(choice.row), [BACK]);
    }
    choice = await showRulesView(ctx, mount, controller.listRules(), choice);
  }
}

/**
 * The TUI's render mode, read before the view mounts. Pi decides overlay
 * versus docked before it runs a `ui.custom` factory and exposes no mode
 * accessor, so this mounts a factory that closes with `tui.mode` before
 * returning; Pi then never mounts what it returns. A UI that runs no factory
 * resolves `undefined`, read as regular.
 */
async function probeTuiMode(ctx: RulesCommandContext): Promise<TuiMode> {
  const mode = await ctx.ui.custom((tui, _theme, _keybindings, done) => {
    done(tui.mode);
    return NOTHING;
  });
  return mode === "fullscreen" ? "fullscreen" : "regular";
}

/**
 * Constraint: docked in place of the editor in regular mode, where an overlay
 * is composited into the frame that backs scrollback and would leave its chrome
 * in terminal history.
 *
 * Constraint: an overlay at the bottom in fullscreen mode, where Pi's viewport
 * claims the paging keys before a docked component.
 */
function rulesViewMount(mode: TuiMode): RulesViewMount {
  return mode === "fullscreen" ? FULLSCREEN_MOUNT : { overlay: false };
}

/**
 * Offer removal and the two actions the rule does not hold, apply the one
 * chosen to the session layer, and review-log it with its before and after.
 */
async function editSessionRule(
  ctx: RulesCommandContext,
  { sessionLayer, log }: RulesCommandController,
  row: RuleInEffect,
): Promise<void> {
  const { surface, pattern, action } = row.rule;
  const actions = ACTION_CHOICES.filter((choice) => choice.action !== action);
  const answer = await ctx.ui.select(ruleDetailText(row), [
    REMOVE,
    ...actions.map(({ label }) => label),
  ]);
  const named = `Session rule ${surface} "${pattern}"`;
  if (answer === REMOVE) {
    const before = sessionLayer.remove(surface, pattern);
    if (before === undefined) return;
    log.review("session_rule.removed", {
      surface,
      pattern,
      before: actionAndOrigin(before),
    });
    ctx.ui.notify(`${named} removed.`, "info");
    return;
  }
  const chosen = actions.find(({ label }) => label === answer);
  if (chosen === undefined) return;
  const change = sessionLayer.setAction(surface, pattern, chosen.action);
  if (change === undefined) return;
  log.review("session_rule.changed", {
    surface,
    pattern,
    before: actionAndOrigin(change.before),
    after: actionAndOrigin(change.after),
  });
  ctx.ui.notify(`${named} is now ${chosen.action}.`, "info");
}

/**
 * Offer to suspend the config `rule` that `row` lists, or to restore it when it
 * is suspended, and review-log the change with its before and after.
 */
async function toggleSuspension(
  ctx: RulesCommandContext,
  { suspendedRules, log }: RulesCommandController,
  row: RuleInEffect,
  rule: ConfigRule,
): Promise<void> {
  const change = row.suspended ? RESTORE : SUSPEND;
  const answer = await ctx.ui.select(ruleDetailText(row), [change.label, BACK]);
  if (answer !== change.label) return;
  if (!suspendedRules[change.apply](rule)) return;
  const { surface, pattern, action, origin } = rule;
  log.review(change.event, {
    surface,
    pattern,
    action,
    origin,
    before: { suspended: row.suspended },
    after: { suspended: !row.suspended },
  });
  ctx.ui.notify(
    `Config rule ${surface} "${pattern}" ${change.outcome}.`,
    "info",
  );
}

function actionAndOrigin({
  action,
  origin,
}: Rule): Pick<Rule, "action" | "origin"> {
  return { action, origin };
}

function listingText(rows: readonly RuleInEffect[], query: string): string {
  const matching = filterRulesInEffect(rows, query);
  return [
    `Rules in effect, in evaluation order (${matching.length} of ${rows.length}):`,
    ...matching.map(ruleRowText),
  ].join("\n");
}

function showRulesView(
  ctx: RulesCommandContext,
  mount: RulesViewMount,
  rows: readonly RuleInEffect[],
  { query, order }: RulesViewState,
): Promise<RulesViewChoice | undefined> {
  return ctx.ui.custom(
    (tui, theme, keybindings, done) =>
      new RulesViewComponent(
        rows,
        { query, order },
        keybindings,
        theme,
        tui,
        done,
      ),
    mount,
  );
}

/** Register `/permission-system:rules`. */
export function registerRulesCommand(
  pi: Pick<ExtensionAPI, "registerCommand">,
  controller: RulesCommandController,
): void {
  pi.registerCommand(RULES_COMMAND, {
    description:
      "[search] — every rule in effect for this session, in evaluation order, filtered as you type",
    handler: (args, ctx) => handleRulesCommand(args, ctx, controller),
  });
}
