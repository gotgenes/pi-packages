import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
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

const UP = "\u001b[A";
const DOWN = "\u001b[B";
const ENTER = "\r";
const ESCAPE = "\u001b";

/** The default bindings of the selection actions the view reads. */
const KEYBINDINGS = {
  matches(data: string, action: string): boolean {
    const keys: Record<string, string> = {
      "tui.select.up": UP,
      "tui.select.down": DOWN,
      "tui.select.pageUp": "\u001b[5~",
      "tui.select.pageDown": "\u001b[6~",
      "tui.select.confirm": ENTER,
      "tui.select.cancel": ESCAPE,
    };
    return keys[action] === data;
  },
};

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
  shadowingDenies: [],
};
const GIT_ROW: RuleInEffect = {
  position: 2,
  rule: { surface: "bash", pattern: "git *", action: "allow", origin: GLOBAL },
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
  shadowingDenies: [],
};
const ROWS = [DEFAULT_ROW, GIT_ROW, RM_ROW, NPM_SESSION_ROW];

function mountView(initialQuery = "") {
  const done = vi.fn<(choice: RulesViewChoice | undefined) => void>();
  const requestRender = vi.fn();
  const view = new RulesViewComponent(
    ROWS,
    initialQuery,
    KEYBINDINGS,
    PLAIN_THEME,
    requestRender,
    done,
  );
  return { view, done, requestRender };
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

      expect(view.render(60).at(-1)).toBe(
        "── rows 1–4 of 4 ─── ↑/↓ move · enter details · esc close ──",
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

    expect(done).toHaveBeenCalledWith({ row: NPM_SESSION_ROW, query: "npm" });
  });

  it("resolves the highlighted row and the query on confirm", () => {
    const { view, done } = mountView();
    for (const key of "bash") view.handleInput(key);

    view.handleInput(DOWN);
    view.handleInput(ENTER);

    expect(done).toHaveBeenCalledWith({ row: RM_ROW, query: "bash" });
  });

  it("keeps the highlight within the visible rows", () => {
    const { view, done } = mountView();

    view.handleInput(UP);
    view.handleInput(ENTER);

    expect(done).toHaveBeenCalledWith({ row: DEFAULT_ROW, query: "" });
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

/**
 * A UI ctx whose `custom` mounts the view and answers with each scripted key
 * run in turn, and whose `select` answers `selectAnswer`.
 */
function makeUiCtx(keyRuns: readonly string[][], selectAnswer?: string) {
  const notify = vi.fn<(message: string, level?: string) => void>();
  const renders: string[][] = [];
  let run = 0;
  const custom = vi.fn(
    (
      factory: (
        tui: { requestRender(): void },
        theme: typeof PLAIN_THEME,
        keybindings: typeof KEYBINDINGS,
        done: (choice: RulesViewChoice | undefined) => void,
      ) => RulesViewComponent,
    ): Promise<RulesViewChoice | undefined> =>
      new Promise((resolve) => {
        const view = factory(
          { requestRender: vi.fn() },
          PLAIN_THEME,
          KEYBINDINGS,
          resolve,
        );
        renders.push(view.render(120));
        for (const key of keyRuns[run] ?? [ESCAPE]) view.handleInput(key);
        run += 1;
      }),
  );
  const select = vi.fn(
    (_title: string, _options: string[]): Promise<string | undefined> =>
      Promise.resolve(selectAnswer),
  );
  const ctx = { hasUI: true, ui: { notify, custom, select } };
  return { ctx, notify, custom, select, renders };
}

/** A controller over `rows`, with a session layer and a review log to tell. */
function makeController(listRules: () => readonly RuleInEffect[] = () => ROWS) {
  const sessionLayer = new SessionRules();
  sessionLayer.approve("bash", "npm *", "prompt");
  const log = {
    review: vi.fn<(event: string, details: Record<string, unknown>) => void>(),
  };
  return { listRules, sessionLayer, log };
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

  describe("with a UI", () => {
    it("closes on cancel without notifying", async () => {
      const { ctx, notify, custom } = makeUiCtx([[ESCAPE]]);

      await handleRulesCommand("", ctx, controller);

      expect(custom).toHaveBeenCalledTimes(1);
      expect(notify).not.toHaveBeenCalled();
    });

    it("notifies a config row's detail and reopens the view with the same query", async () => {
      const { ctx, notify, custom, renders } = makeUiCtx([
        [DOWN, ENTER],
        [ESCAPE],
      ]);

      await handleRulesCommand("bash", ctx, controller);

      expect(notify).toHaveBeenCalledWith(
        [
          "3  deny  bash  rm *",
          "Origin: global (/agent/extensions/pi-permission-system/config.json)",
          "Reason: Use trash",
          "A config rule is edited in its file; this view edits session rules only.",
        ].join("\n"),
        "info",
      );
      expect(custom).toHaveBeenCalledTimes(2);
      expect(
        framedContent(renders[1]).filter((line) => line.startsWith("  ")),
      ).toEqual([
        "  3  deny  bash  rm *  global",
        "  4  allow  bash  npm *  session (prompt)",
      ]);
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

    it("reopens the view with the same query after an edit", async () => {
      const { ctx, custom, renders } = makeUiCtx([[ENTER], [ESCAPE]], "Ask");

      await handleRulesCommand("npm", ctx, makeController());

      expect(custom).toHaveBeenCalledTimes(2);
      expect(framedContent(renders[1])[0].startsWith("search: npm")).toBe(true);
    });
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
