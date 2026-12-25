import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type KeyId,
  type OverlayOptions,
  type TuiMode,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { isConfigRule } from "#src/policy/rule-suspension";
import type { RuleInEffect } from "#src/policy/rules-in-effect";
import {
  handleRulesCommand,
  RULES_COMMAND,
  type RulesViewChoice,
  RulesViewComponent,
  registerRulesCommand,
} from "#src/session/rules-command";
import { ruleDetailText } from "#src/session/rules-view";
import { SessionRules } from "#src/session/session-rules";
import { SuspendedRules } from "#src/session/suspended-rules";

const UP = "\u001b[A";
const DOWN = "\u001b[B";
const ENTER = "\r";
const ESCAPE = "\u001b";
const CTRL_S = "\u0013";

/** The default key ids of the selection actions the view reads, as pi-tui binds them. */
const DEFAULT_KEY_IDS: Record<string, KeyId[]> = {
  "tui.select.up": ["up"],
  "tui.select.down": ["down"],
  "tui.select.pageUp": ["pageUp"],
  "tui.select.pageDown": ["pageDown"],
  "tui.select.confirm": ["enter"],
  "tui.select.cancel": ["escape", "ctrl+c"],
  "app.session.toggleSort": ["ctrl+s"],
};

/**
 * Keybindings whose `matches` reads the default bindings' input sequences and
 * whose `getKeys` reports `keyIds`, the defaults unless a test remaps one.
 */
function makeKeybindings(keyIds: Record<string, KeyId[]> = DEFAULT_KEY_IDS) {
  const sequences: Record<string, string> = {
    "tui.select.up": UP,
    "tui.select.down": DOWN,
    "tui.select.pageUp": "\u001b[5~",
    "tui.select.pageDown": "\u001b[6~",
    "tui.select.confirm": ENTER,
    "tui.select.cancel": ESCAPE,
    "app.session.toggleSort": CTRL_S,
  };
  return {
    matches(data: string, action: string): boolean {
      return sequences[action] === data;
    },
    getKeys(action: string): KeyId[] {
      return keyIds[action] ?? [];
    },
  };
}

const KEYBINDINGS = makeKeybindings();

const PLAIN_THEME = {
  fg(_color: string, text: string): string {
    return text;
  },
};

const GLOBAL = {
  layer: "config",
  scope: "global",
  file: "/agent/extensions/pi-permission-system/config.json",
} as const;

const DEFAULT_ROW: RuleInEffect = {
  position: 1,
  rule: {
    surface: "*",
    pattern: "*",
    action: "ask",
    origin: { layer: "default" },
  },
  suspended: false,
  shadowingDenies: [],
};
const GIT_ROW: RuleInEffect = {
  position: 2,
  rule: { surface: "bash", pattern: "git *", action: "allow", origin: GLOBAL },
  suspended: false,
  shadowingDenies: [],
};
const RM_ROW: RuleInEffect = {
  position: 3,
  rule: {
    surface: "bash",
    pattern: "rm *",
    action: "deny",
    reason: "Use trash",
    origin: GLOBAL,
  },
  suspended: false,
  shadowingDenies: [],
};
const NPM_SESSION_ROW: RuleInEffect = {
  position: 4,
  rule: {
    surface: "bash",
    pattern: "npm *",
    action: "allow",
    origin: { layer: "session", grantedBy: "prompt" },
  },
  suspended: false,
  shadowingDenies: [],
};
const ROWS = [DEFAULT_ROW, GIT_ROW, RM_ROW, NPM_SESSION_ROW];

/** A terminal tall enough that the view shows every row of `ROWS`. */
const TALL_TERMINAL_ROWS = 40;

function mountView(
  initialQuery = "",
  rows: readonly RuleInEffect[] = ROWS,
  terminalRows = TALL_TERMINAL_ROWS,
  keybindings = KEYBINDINGS,
) {
  const done = vi.fn<(choice: RulesViewChoice | undefined) => void>();
  const requestRender = vi.fn();
  const terminal = { rows: terminalRows };
  const view = new RulesViewComponent(
    rows,
    { query: initialQuery, order: "evaluation" },
    keybindings,
    PLAIN_THEME,
    { requestRender, terminal },
    done,
  );
  return { view, done, requestRender, terminal };
}

/** `count` session allows, positions 1..count, each its own pattern. */
function manyRows(count: number): RuleInEffect[] {
  return Array.from({ length: count }, (_, index) => ({
    position: index + 1,
    rule: {
      surface: "bash",
      pattern: `tool${index + 1} *`,
      action: "allow",
      origin: GLOBAL,
    },
    suspended: false,
    shadowingDenies: [],
  }));
}

/** The lines between the view's two rules, each without its padding. */
function framedContent(lines: readonly string[]): string[] {
  return lines.slice(1, -1).map((line) => line.trimEnd());
}

/** The rendered rule rows: every framed line that leads with a highlight gutter. */
function renderedRows(view: RulesViewComponent): string[] {
  return framedContent(view.render(120)).filter(
    (line) => line.startsWith("› ") || line.startsWith("  "),
  );
}

describe("RulesViewComponent", () => {
  describe("chrome", () => {
    it("opens with a rule naming the view and how many rows match", () => {
      const { view } = mountView();

      expect(view.render(60)[0]).toBe(
        `── Rules in effect · 4 of 4 · evaluation order ${"─".repeat(13)}`,
      );
    });

    it("closes with a rule carrying the position and the key hints", () => {
      const { view } = mountView();

      expect(view.render(120).at(-1)).toBe(
        `── rows 1–4 of 4 ${"─".repeat(19)} Up/Down move · PageUp/PageDown page · Ctrl+S sort · Enter details · Escape close ──`,
      );
    });

    it("drops the paging hint before the hints leave the rule", () => {
      const { view } = mountView();

      expect(view.render(70).at(-1)).toBe(
        `── rows 1–4 of 4 ${"─".repeat(6)} Up/Down move · Enter details · Escape close ──`,
      );
    });

    it("names a remapped key as it is bound", () => {
      const { view } = mountView(
        "",
        ROWS,
        TALL_TERMINAL_ROWS,
        makeKeybindings({ ...DEFAULT_KEY_IDS, "tui.select.confirm": ["tab"] }),
      );

      expect(view.render(120).at(-1)).toBe(
        `── rows 1–4 of 4 ${"─".repeat(21)} Up/Down move · PageUp/PageDown page · Ctrl+S sort · Tab details · Escape close ──`,
      );
    });

    it("drops the hint of an action left unbound", () => {
      const { view } = mountView(
        "",
        ROWS,
        TALL_TERMINAL_ROWS,
        makeKeybindings({ ...DEFAULT_KEY_IDS, "tui.select.cancel": [] }),
      );

      expect(view.render(120).at(-1)).toBe(
        `── rows 1–4 of 4 ${"─".repeat(34)} Up/Down move · PageUp/PageDown page · Ctrl+S sort · Enter details ──`,
      );
    });

    it("draws no box around itself", () => {
      const { view } = mountView();

      expect(view.render(60).filter((line) => /[│╭╮╰╯]/.test(line))).toEqual(
        [],
      );
    });

    it("fills every line to the width, so nothing beneath shows through", () => {
      const { view } = mountView();

      const lines = view.render(60);

      expect(lines.map((line) => visibleWidth(line))).toEqual(
        lines.map(() => 60),
      );
    });

    it("names the rows shown and how many match once paged", () => {
      const { view } = mountView("", manyRows(45), 30);

      view.handleInput("\u001b[6~");

      expect(view.render(120).at(-1)?.startsWith("── rows 2–18 of 45 ─")).toBe(
        true,
      );
    });

    it("separates the search line from the rows", () => {
      const { view } = mountView();

      expect(framedContent(view.render(60))[1]).toBe("─".repeat(60));
    });
  });

  it("renders every rule in evaluation order, the first highlighted", () => {
    const { view } = mountView();

    expect(renderedRows(view)).toEqual([
      "› 1  ask  *  *  default",
      "  2  allow  bash  git *  global",
      "  3  deny  bash  rm *  global",
      "  4  allow  bash  npm *  session (prompt)",
    ]);
  });

  describe("order", () => {
    const scattered: RuleInEffect = {
      position: 1,
      rule: {
        surface: "bash",
        pattern: "tar -m -p *",
        action: "allow",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    };
    const literal: RuleInEffect = {
      position: 2,
      rule: {
        surface: "read",
        pattern: "/private/var/folders/xtmp/*",
        action: "allow",
        origin: GLOBAL,
      },
      suspended: false,
      shadowingDenies: [],
    };

    it("switches to best match on the sort key, and names it in the title", () => {
      const { view, done } = mountView("tmp", [scattered, literal]);

      view.handleInput(CTRL_S);

      expect(view.render(60)[0]).toBe(
        `── Rules in effect · 2 of 2 · best match ${"─".repeat(19)}`,
      );
      expect(renderedRows(view)).toEqual([
        "› 2  allow  read  /private/var/folders/xtmp/*  global",
        "  1  allow  bash  tar -m -p *  global",
      ]);
      view.handleInput(ENTER);
      expect(done).toHaveBeenCalledWith({
        row: literal,
        query: "tmp",
        order: "best-match",
      });
    });

    it("switches back to evaluation order on the sort key again", () => {
      const { view } = mountView("tmp", [scattered, literal]);

      view.handleInput(CTRL_S);
      view.handleInput(CTRL_S);

      expect(renderedRows(view)).toEqual([
        "› 1  allow  bash  tar -m -p *  global",
        "  2  allow  read  /private/var/folders/xtmp/*  global",
      ]);
    });
  });

  describe("height", () => {
    it("sizes the row list to a short list rather than padding it", () => {
      const { view } = mountView("", ROWS, 30);

      expect(view.render(120)).toHaveLength(4 + ROWS.length);
    });

    it("caps the row list at 70% of the terminal, less the chrome", () => {
      const { view } = mountView("", manyRows(45), 30);

      // floor(30 × 0.7) = 21 lines, less the two rules, the search line, and the separator.
      expect(renderedRows(view)).toHaveLength(17);
    });

    it("shows at least three rows on a short terminal", () => {
      const { view } = mountView("", manyRows(45), 6);

      expect(renderedRows(view)).toHaveLength(3);
    });

    it("keeps the highlighted row in view when the terminal shrinks", () => {
      const { view, terminal } = mountView("", manyRows(45), 30);
      for (let step = 0; step < 16; step += 1) view.handleInput(DOWN);

      terminal.rows = 20;

      // floor(20 × 0.7) = 14 lines, less the chrome: rows 8–17, the highlight last.
      expect(renderedRows(view).at(-1)).toBe(
        "› 17  allow  bash  tool17 *  global",
      );
    });

    it("fills the page again when the terminal grows back", () => {
      const { view, terminal } = mountView("", manyRows(20), 30);
      for (let step = 0; step < 16; step += 1) view.handleInput(DOWN);
      terminal.rows = 20;
      view.render(120);

      terminal.rows = 30;

      // A page of 17 again: rows 4–20, not rows 8–20 and four empty slots.
      expect(renderedRows(view)).toHaveLength(17);
      expect(renderedRows(view)[0]).toBe("  4  allow  bash  tool4 *  global");
    });

    it("pages down by the row list's height", () => {
      const rows = manyRows(45);
      const { view, done } = mountView("", rows, 30);

      view.handleInput("\u001b[6~");
      view.handleInput(ENTER);

      expect(done).toHaveBeenCalledWith({
        row: rows[17],
        query: "",
        order: "evaluation",
      });
    });
  });

  it("narrows the rows as the query is typed", () => {
    const { view, requestRender } = mountView();

    for (const key of "deny") view.handleInput(key);

    expect(renderedRows(view)).toEqual(["› 3  deny  bash  rm *  global"]);
    expect(requestRender).toHaveBeenCalled();
  });

  it("prefills the search line with the initial query", () => {
    const { view } = mountView("npm");

    // The search line carries the input's cursor marker after the text.
    expect(framedContent(view.render(120))[0].startsWith("search: npm")).toBe(
      true,
    );
    expect(renderedRows(view)).toEqual([
      "› 4  allow  bash  npm *  session (prompt)",
    ]);
  });

  it("continues the prefilled query where it ends", () => {
    const { view, done } = mountView("np");

    view.handleInput("m");
    view.handleInput(ENTER);

    expect(done).toHaveBeenCalledWith({
      row: NPM_SESSION_ROW,
      query: "npm",
      order: "evaluation",
    });
  });

  it("resolves the highlighted row and the query on confirm", () => {
    const { view, done } = mountView();
    for (const key of "bash") view.handleInput(key);

    view.handleInput(DOWN);
    view.handleInput(ENTER);

    expect(done).toHaveBeenCalledWith({
      row: RM_ROW,
      query: "bash",
      order: "evaluation",
    });
  });

  it("keeps the highlight within the visible rows", () => {
    const { view, done } = mountView();

    view.handleInput(UP);
    view.handleInput(ENTER);

    expect(done).toHaveBeenCalledWith({
      row: DEFAULT_ROW,
      query: "",
      order: "evaluation",
    });
  });

  it("resolves nothing on confirm when no row matches", () => {
    const { view, done } = mountView("zzzz");

    view.handleInput(ENTER);

    expect(done).not.toHaveBeenCalled();
  });

  it("resolves undefined on cancel", () => {
    const { view, done } = mountView();

    view.handleInput(ESCAPE);

    expect(done).toHaveBeenCalledWith(undefined);
  });
});

/** How `ui.custom` was asked to mount a component. */
interface MountOptions {
  overlay: boolean;
  overlayOptions?: OverlayOptions;
}

/**
 * A UI ctx whose `custom` answers the mode probe (the one mount without
 * options) with `mode`, and otherwise mounts the view and answers with each
 * scripted key run in turn; its `select` answers `selectAnswer`.
 */
function makeUiCtx(
  keyRuns: readonly string[][],
  selectAnswer?: string,
  mode: TuiMode = "regular",
) {
  const notify = vi.fn<(message: string, level?: string) => void>();
  const renders: Array<readonly string[]> = [];
  const mounts: MountOptions[] = [];
  let probes = 0;
  let run = 0;
  const tui = {
    requestRender: vi.fn(),
    terminal: { rows: TALL_TERMINAL_ROWS },
    mode,
  };
  function custom<T>(
    factory: (
      fakeTui: typeof tui,
      theme: typeof PLAIN_THEME,
      keybindings: typeof KEYBINDINGS,
      done: (result: T) => void,
    ) => Component,
    options?: MountOptions,
  ): Promise<T> {
    return new Promise((resolve) => {
      const component = factory(tui, PLAIN_THEME, KEYBINDINGS, resolve);
      if (options === undefined) {
        probes += 1;
        return;
      }
      mounts.push(options);
      renders.push(component.render(120));
      for (const key of keyRuns[run] ?? [ESCAPE]) component.handleInput?.(key);
      run += 1;
    });
  }
  const select = vi.fn(
    (_title: string, _options: string[]): Promise<string | undefined> =>
      Promise.resolve(selectAnswer),
  );
  const ctx = { hasUI: true, ui: { notify, custom, select } };
  return { ctx, notify, select, renders, mounts, probes: () => probes };
}

/** A controller over `rows`, with a session layer and a review log to tell. */
function makeController(listRules: () => readonly RuleInEffect[] = () => ROWS) {
  const sessionLayer = new SessionRules();
  sessionLayer.approve("bash", "npm *", "prompt");
  const log = {
    review: vi.fn<(event: string, details: Record<string, unknown>) => void>(),
  };
  return {
    listRules,
    sessionLayer,
    suspendedRules: new SuspendedRules(),
    log,
  };
}

/** A controller whose listing marks the rows its store has suspended. */
function makeSuspendingController() {
  const controller = makeController(() =>
    ROWS.map((row) => ({
      ...row,
      suspended: controller.suspendedRules.isSuspended(row.rule),
    })),
  );
  return controller;
}

describe("handleRulesCommand", () => {
  const controller = makeController();

  describe("without a UI", () => {
    it("notifies the rows the arguments match", async () => {
      const notify = vi.fn();
      const ctx = {
        hasUI: false,
        ui: { notify, custom: vi.fn(), select: vi.fn() },
      };

      await handleRulesCommand("bash deny", ctx, controller);

      expect(notify).toHaveBeenCalledWith(
        "Rules in effect, in evaluation order (1 of 4):\n3  deny  bash  rm *  global",
        "info",
      );
      expect(ctx.ui.custom).not.toHaveBeenCalled();
    });

    it("notifies every row for no arguments", async () => {
      const notify = vi.fn();
      const ctx = {
        hasUI: false,
        ui: { notify, custom: vi.fn(), select: vi.fn() },
      };

      await handleRulesCommand("", ctx, controller);

      expect(notify).toHaveBeenCalledWith(
        [
          "Rules in effect, in evaluation order (4 of 4):",
          "1  ask  *  *  default",
          "2  allow  bash  git *  global",
          "3  deny  bash  rm *  global",
          "4  allow  bash  npm *  session (prompt)",
        ].join("\n"),
        "info",
      );
    });
  });

  describe("mounting", () => {
    it("docks in place of the editor in regular mode", async () => {
      const { ctx, mounts } = makeUiCtx([[ESCAPE]], undefined, "regular");

      await handleRulesCommand("", ctx, controller);

      expect(mounts).toStrictEqual([{ overlay: false }]);
    });

    it("floats at the bottom of the screen in fullscreen mode", async () => {
      const { ctx, mounts } = makeUiCtx([[ESCAPE]], undefined, "fullscreen");

      await handleRulesCommand("", ctx, controller);

      expect(mounts).toStrictEqual([
        {
          overlay: true,
          overlayOptions: {
            anchor: "bottom-center",
            width: "100%",
            maxHeight: "70%",
            margin: { bottom: 2 },
          },
        },
      ]);
    });

    it("docks when the UI runs no factory", async () => {
      const mounts: Array<MountOptions | undefined> = [];
      const ctx = {
        hasUI: true,
        ui: {
          notify: vi.fn(),
          select: vi.fn(),
          custom(
            _factory: unknown,
            options?: MountOptions,
          ): Promise<undefined> {
            mounts.push(options);
            return Promise.resolve(undefined);
          },
        },
      };

      await handleRulesCommand("", ctx, controller);

      expect(mounts).toStrictEqual([undefined, { overlay: false }]);
    });

    it("probes the mode once, however often the view reopens", async () => {
      const { ctx, mounts, probes } = makeUiCtx([[ENTER], [ESCAPE]], "Ask");

      await handleRulesCommand("npm", ctx, makeController());

      expect([probes(), mounts.length]).toEqual([1, 2]);
    });
  });

  describe("with a UI", () => {
    it("closes on cancel without notifying", async () => {
      const { ctx, notify, mounts } = makeUiCtx([[ESCAPE]]);

      await handleRulesCommand("", ctx, controller);

      expect(mounts).toHaveLength(1);
      expect(notify).not.toHaveBeenCalled();
    });

    it("shows a read-only row's detail in a dialog that waits to be dismissed, then reopens the view with the same query", async () => {
      const { ctx, notify, select, mounts, renders } = makeUiCtx([
        [ENTER],
        [ESCAPE],
      ]);

      await handleRulesCommand("default", ctx, controller);

      expect(select).toHaveBeenCalledWith(
        [
          "1  ask  *  *",
          "Origin: default",
          "No policy file wrote this rule; this view cannot change it.",
        ].join("\n"),
        ["Back"],
      );
      expect(notify).not.toHaveBeenCalled();
      expect(mounts).toHaveLength(2);
      expect(
        framedContent(renders[1]).filter((line) => line.startsWith("› ")),
      ).toEqual(["› 1  ask  *  *  default"]);
      expect(framedContent(renders[1])[0].startsWith("search: default")).toBe(
        true,
      );
    });

    it("reads the rules again each time the view reopens", async () => {
      const listRules = vi.fn(() => ROWS);
      const { ctx } = makeUiCtx([[ENTER], [ESCAPE]]);

      await handleRulesCommand("", ctx, makeController(listRules));

      expect(listRules).toHaveBeenCalledTimes(2);
    });
  });

  describe("editing a session rule", () => {
    const PROMPT_ORIGIN = { layer: "session", grantedBy: "prompt" } as const;
    const COMMAND_ORIGIN = { layer: "session", grantedBy: "command" } as const;

    it("offers removal and the two actions a session allow does not hold", async () => {
      const { ctx, select } = makeUiCtx([[ENTER], [ESCAPE]]);

      await handleRulesCommand("npm", ctx, makeController());

      expect(select).toHaveBeenCalledWith(ruleDetailText(NPM_SESSION_ROW), [
        "Remove",
        "Ask",
        "Deny",
      ]);
    });

    it("offers removal and the two actions a session deny does not hold", async () => {
      const npmDeny: RuleInEffect = {
        position: 2,
        rule: { ...NPM_SESSION_ROW.rule, action: "deny" },
        suspended: false,
        shadowingDenies: [],
      };
      const { ctx, select } = makeUiCtx([[DOWN, ENTER], [ESCAPE]]);

      await handleRulesCommand(
        "",
        ctx,
        makeController(() => [DEFAULT_ROW, npmDeny]),
      );

      expect(select).toHaveBeenCalledWith(ruleDetailText(npmDeny), [
        "Remove",
        "Allow",
        "Ask",
      ]);
    });

    it("changes the rule's action and review-logs its before and after", async () => {
      const controller = makeController();
      const { ctx, notify } = makeUiCtx([[ENTER], [ESCAPE]], "Deny");

      await handleRulesCommand("npm", ctx, controller);

      expect(controller.sessionLayer.getRuleset()).toEqual([
        {
          surface: "bash",
          pattern: "npm *",
          action: "deny",
          origin: COMMAND_ORIGIN,
        },
      ]);
      expect(controller.log.review.mock.calls).toEqual([
        [
          "session_rule.changed",
          {
            surface: "bash",
            pattern: "npm *",
            before: { action: "allow", origin: PROMPT_ORIGIN },
            after: { action: "deny", origin: COMMAND_ORIGIN },
          },
        ],
      ]);
      expect(notify).toHaveBeenCalledWith(
        'Session rule bash "npm *" is now deny.',
        "info",
      );
    });

    it("removes the rule and review-logs what it was", async () => {
      const controller = makeController();
      const { ctx, notify } = makeUiCtx([[ENTER], [ESCAPE]], "Remove");

      await handleRulesCommand("npm", ctx, controller);

      expect(controller.sessionLayer.getRuleset()).toEqual([]);
      expect(controller.log.review.mock.calls).toEqual([
        [
          "session_rule.removed",
          {
            surface: "bash",
            pattern: "npm *",
            before: { action: "allow", origin: PROMPT_ORIGIN },
          },
        ],
      ]);
      expect(notify).toHaveBeenCalledWith(
        'Session rule bash "npm *" removed.',
        "info",
      );
    });

    it("changes and logs nothing when the choice is dismissed", async () => {
      const controller = makeController();
      const { ctx, notify } = makeUiCtx([[ENTER], [ESCAPE]], undefined);

      await handleRulesCommand("npm", ctx, controller);

      expect(controller.sessionLayer.getRuleset()).toEqual([
        {
          surface: "bash",
          pattern: "npm *",
          action: "allow",
          origin: PROMPT_ORIGIN,
        },
      ]);
      expect(controller.log.review).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });

    it("reopens the view in the same order after an edit", async () => {
      const { ctx, renders } = makeUiCtx([[CTRL_S, ENTER], [ESCAPE]], "Ask");

      await handleRulesCommand("npm", ctx, makeController());

      expect(renders[1][0]).toMatch(
        /^── Rules in effect · 1 of 4 · best match ─/,
      );
    });

    it("reopens the view with the same query after an edit", async () => {
      const { ctx, mounts, renders } = makeUiCtx([[ENTER], [ESCAPE]], "Ask");

      await handleRulesCommand("npm", ctx, makeController());

      expect(mounts).toHaveLength(2);
      expect(framedContent(renders[1])[0].startsWith("search: npm")).toBe(true);
    });
  });
});

describe("handleRulesCommand on a config rule", () => {
  const SUSPEND = "Suspend for this session";
  const RESTORE = "Restore";
  const SUSPENDED_RM_ROW: RuleInEffect = { ...RM_ROW, suspended: true };

  it("offers to suspend an active rule, of any action", async () => {
    for (const row of [GIT_ROW, RM_ROW]) {
      const { ctx, select } = makeUiCtx([[ENTER], [ESCAPE]]);

      await handleRulesCommand(
        "",
        ctx,
        makeController(() => [row]),
      );

      expect(select.mock.calls).toEqual([
        [ruleDetailText(row), [SUSPEND, "Back"]],
      ]);
    }
  });

  it("offers to restore a suspended rule", async () => {
    const { ctx, select } = makeUiCtx([[ENTER], [ESCAPE]]);

    await handleRulesCommand(
      "",
      ctx,
      makeController(() => [SUSPENDED_RM_ROW]),
    );

    expect(select.mock.calls).toEqual([
      [ruleDetailText(SUSPENDED_RM_ROW), [RESTORE, "Back"]],
    ]);
  });

  it("suspends the chosen rule, review-logs it, and marks its row on reopening", async () => {
    const controller = makeSuspendingController();
    const { ctx, notify, renders } = makeUiCtx([[ENTER], [ESCAPE]], SUSPEND);

    await handleRulesCommand("deny", ctx, controller);

    expect(controller.suspendedRules.isSuspended(RM_ROW.rule)).toBe(true);
    expect(controller.suspendedRules.isSuspended(GIT_ROW.rule)).toBe(false);
    expect(controller.log.review.mock.calls).toEqual([
      [
        "config_rule.suspended",
        {
          surface: "bash",
          pattern: "rm *",
          action: "deny",
          origin: GLOBAL,
          before: { suspended: false },
          after: { suspended: true },
        },
      ],
    ]);
    expect(notify.mock.calls).toEqual([
      ['Config rule bash "rm *" is suspended for this session.', "info"],
    ]);
    expect(framedContent(renders[1])).toContain(
      "› 3  deny  bash  rm *  global  · suspended",
    );
  });

  it("restores the chosen rule and review-logs it", async () => {
    const controller = makeSuspendingController();
    const { rule } = RM_ROW;
    if (!isConfigRule(rule)) throw new Error("expected a config rule");
    controller.suspendedRules.suspend(rule);
    const { ctx, notify } = makeUiCtx([[ENTER], [ESCAPE]], RESTORE);

    await handleRulesCommand("deny", ctx, controller);

    expect(controller.suspendedRules.isActive()).toBe(false);
    expect(controller.log.review.mock.calls).toEqual([
      [
        "config_rule.restored",
        {
          surface: "bash",
          pattern: "rm *",
          action: "deny",
          origin: GLOBAL,
          before: { suspended: true },
          after: { suspended: false },
        },
      ],
    ]);
    expect(notify.mock.calls).toEqual([
      ['Config rule bash "rm *" is back in effect.', "info"],
    ]);
  });

  it.each([["Back"], [undefined]])(
    "changes and logs nothing when the answer is %j",
    async (answer) => {
      const controller = makeSuspendingController();
      const { ctx, notify } = makeUiCtx([[ENTER], [ESCAPE]], answer);

      await handleRulesCommand("deny", ctx, controller);

      expect(controller.suspendedRules.isActive()).toBe(false);
      expect(controller.log.review).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it("logs nothing when the rule was suspended already", async () => {
    // The listing is stale: it was read before the rule was suspended.
    const controller = makeController(() => [RM_ROW]);
    const { rule } = RM_ROW;
    if (!isConfigRule(rule)) throw new Error("expected a config rule");
    controller.suspendedRules.suspend(rule);
    const { ctx, notify } = makeUiCtx([[ENTER], [ESCAPE]], SUSPEND);

    await handleRulesCommand("", ctx, controller);

    expect(controller.log.review).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("reopens the view with the same query and order", async () => {
    const { ctx, renders } = makeUiCtx([[CTRL_S, ENTER], [ESCAPE]], SUSPEND);

    await handleRulesCommand("deny", ctx, makeSuspendingController());

    expect(renders[1][0]).toMatch(
      /^── Rules in effect · 1 of 4 · best match ─/,
    );
    expect(framedContent(renders[1])[0].startsWith("search: deny")).toBe(true);
  });
});

describe("registerRulesCommand", () => {
  it("registers the command in the package's namespace, its description leading with the syntax", () => {
    const registerCommand = vi.fn<ExtensionAPI["registerCommand"]>();

    registerRulesCommand({ registerCommand }, makeController());

    expect(RULES_COMMAND).toBe("permission-system:rules");
    expect(registerCommand).toHaveBeenCalledWith(
      "permission-system:rules",
      expect.objectContaining({
        description:
          "[search] — every rule in effect for this session, in evaluation order, filtered as you type",
        handler: expect.any(Function),
      }),
    );
  });
});
