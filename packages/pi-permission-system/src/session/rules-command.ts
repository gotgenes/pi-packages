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
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type { Rule } from "#src/policy/rule";
import type { RuleInEffect } from "#src/policy/rules-in-effect";
import { labeledRule } from "./labeled-rule";
import { filterRulesInEffect, ruleDetailText, ruleRowText } from "./rules-view";
import type { SessionRules } from "./session-rules";

/** The command's name, inside the package's `/permission-system:` namespace. */
export const RULES_COMMAND = "permission-system:rules";

/** The share of the terminal's rows the view may take, chrome included. */
const VIEW_HEIGHT_PCT = 70;
/** Lines around the rows: the two rules, the search line, and the separator. */
const CHROME_LINES = 4;
/** The fewest rows a page holds, however short the terminal. */
const MIN_PAGE_ROWS = 3;

/** What the view resolves when a row is chosen: the row, and the query that found it. */
export interface RulesViewChoice {
  row: RuleInEffect;
  query: string;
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
 * query is typed and kept in evaluation order. The selection keys move the
 * highlight, confirm resolves the highlighted row, cancel resolves
 * `undefined`, and every other key edits the query.
 */
export class RulesViewComponent implements Component {
  private readonly search = new Input({ prompt: "search: " });
  private visible: RuleInEffect[];
  private highlighted = 0;
  private firstShown = 0;

  constructor(
    private readonly rows: readonly RuleInEffect[],
    initialQuery: string,
    private readonly keybindings: RulesViewKeybindings,
    private readonly theme: RulesViewTheme,
    private readonly tui: RulesViewTui,
    private readonly done: (choice: RulesViewChoice | undefined) => void,
  ) {
    this.search.focused = true;
    // Delivered as a paste, which leaves the cursor after the text; `setValue`
    // would leave it at the start, and typing would land before the query.
    this.search.handleInput(`\u001b[200~${initialQuery}\u001b[201~`);
    this.visible = filterRulesInEffect(rows, initialQuery);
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
   * position and the key hints. Every line spans exactly `width`, so a
   * fullscreen overlay hides what is beneath it.
   */
  render(width: number): string[] {
    const paint = (rule: string): string => this.theme.fg("border", rule);
    const shown = this.visible.slice(
      this.firstShown,
      this.firstShown + this.pageRows(),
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
   * selection action, and no segment for an action left wholly unbound. The
   * paging hint is the first a narrow rule drops.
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
    const details = segment(this.firstKeys("tui.select.confirm"), "details");
    const close = segment(this.firstKeys("tui.select.cancel"), "close");
    return [
      [move, page, details, close],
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
    return [
      `Rules in effect · ${count} · evaluation order`,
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
        this.done({ row, query: this.search.getValue() });
      }
      return;
    }
    const step = this.highlightStep(data);
    if (step !== undefined) {
      this.moveHighlight(step);
    } else {
      this.search.handleInput(data);
      this.visible = filterRulesInEffect(this.rows, this.search.getValue());
      this.highlighted = 0;
      this.firstShown = 0;
    }
    this.tui.requestRender();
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
    const pageRows = this.pageRows();
    this.highlighted = Math.min(Math.max(this.highlighted + step, 0), last);
    if (this.highlighted < this.firstShown) {
      this.firstShown = this.highlighted;
    } else if (this.highlighted >= this.firstShown + pageRows) {
      this.firstShown = this.highlighted - pageRows + 1;
    }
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
 * session layer it edits, and the review log each edit is written to.
 */
export interface RulesCommandController {
  listRules(): readonly RuleInEffect[];
  sessionLayer: Pick<SessionRules, "remove" | "setAction">;
  log: { review(event: string, details: Record<string, unknown>): void };
}

const REMOVE = "Remove";

/** The action choices, in the order the view offers them. */
const ACTION_CHOICES: ReadonlyArray<{ label: string; action: Rule["action"] }> =
  [
    { label: "Allow", action: "allow" },
    { label: "Ask", action: "ask" },
    { label: "Deny", action: "deny" },
  ];

/** Builds the view as `ctx.ui.custom` mounts it. */
type RulesViewFactory = (
  tui: RulesViewTui,
  theme: RulesViewTheme,
  keybindings: RulesViewKeybindings,
  done: (choice: RulesViewChoice | undefined) => void,
) => RulesViewComponent;

/**
 * The part of a command context the command uses. `custom` is the SDK's
 * generic mount narrowed to the one view it mounts, so the SDK's context
 * satisfies it and a test double can too.
 */
export interface RulesCommandContext {
  hasUI: boolean;
  ui: Pick<ExtensionCommandContext["ui"], "notify" | "select"> & {
    custom(
      factory: RulesViewFactory,
      options: { overlay: boolean; overlayOptions: OverlayOptions },
    ): Promise<RulesViewChoice | undefined>;
  };
}

/**
 * Show the rules in effect. With a UI, open the view prefilled with the
 * arguments as its query; a chosen config row shows its detail, a chosen
 * session rule can be removed or given another action, and the view reopens
 * with the same query until it is closed. Without one, notify the rows the
 * arguments match and edit nothing.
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
  let choice = await showRulesView(ctx, controller.listRules(), query);
  while (choice !== undefined) {
    if (choice.row.rule.origin.layer === "session") {
      await editSessionRule(ctx, controller, choice.row);
    } else {
      ctx.ui.notify(ruleDetailText(choice.row), "info");
    }
    choice = await showRulesView(ctx, controller.listRules(), choice.query);
  }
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
  rows: readonly RuleInEffect[],
  query: string,
): Promise<RulesViewChoice | undefined> {
  return ctx.ui.custom(
    (tui, theme, keybindings, done) =>
      new RulesViewComponent(rows, query, keybindings, theme, tui, done),
    {
      overlay: true,
      overlayOptions: {
        anchor: "center",
        width: "90%",
        maxHeight: "85%",
        margin: 1,
      },
    },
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
