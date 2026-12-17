import { visibleWidth } from "@earendil-works/pi-tui";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import type {
  RequestPermissionOptions,
  UnattributedChoice,
} from "#src/authority/permission-dialog";
import {
  confirmRuleSave,
  type PermissionPromptUi,
  type PermissionPromptView,
  type PromptPreferences,
  presentInlinePermissionPrompt,
  requestPermissionDecision,
} from "#src/authority/permission-prompt-component";
import type {
  PromptForResponder,
  PromptResponder,
  PromptResponderAnswer,
} from "#src/authority/prompt-responder";
import { DEFAULT_DIALOG_KEYS } from "#src/config/dialog-keys";
import { DEFAULT_RENDER_BUDGET } from "#src/presentation/dialog-renderer";
import type { PromptNotice } from "#src/presentation/prompt-notification";
import type { PromptPayload } from "#src/presentation/prompt-payload";
import { makePromptPayload } from "#test/helpers/prompt-details-fixtures";
import {
  makePromptNotice,
  makePromptPreferences,
} from "#test/helpers/prompt-view-fixtures";

// ── Fake TUI view harness ────────────────────────────────────────────────────

function plainTheme() {
  return {
    fg(_color: string, text: string) {
      return text;
    },
    bg(_color: string, text: string) {
      return text;
    },
  };
}

interface CapturedComponent {
  render(width: number): string[];
  handleInput(data: string): void;
}

type PromptFactory = (
  tui: {
    requestRender: () => void;
    terminal: { write(data: string): void };
  },
  theme: ReturnType<typeof plainTheme>,
  keybindings: { matches(data: string, action: string): boolean },
  done: (decision: UnattributedChoice | undefined) => void,
) => CapturedComponent;

/** Pi's default binding for the `app.tools.expand` action. */
const CTRL_O = "\u000f";

/** The preferences a fake view overrides, plus the key bound to tool expansion. */
interface FakeViewOptions extends Partial<PromptPreferences> {
  expandKey?: string;
  notice?: PromptNotice;
}

function makeFakeView(
  doublePressToConfirm: boolean,
  options: FakeViewOptions = {},
) {
  const { expandKey = CTRL_O, notice, ...preferences } = options;
  const terminalWrite = vi.fn<(data: string) => void>();
  const captured: {
    component?: CapturedComponent;
    options?: unknown;
    /** The host's `done`, as the dialog received it. */
    done?: Mock<(decision: UnattributedChoice | undefined) => void>;
  } = {};
  let toolsExpanded = false;
  const getToolsExpanded = vi.fn(() => toolsExpanded);
  const setToolsExpanded = vi.fn((expanded: boolean) => {
    toolsExpanded = expanded;
  });
  const custom = (
    factory: PromptFactory,
    options: unknown,
  ): Promise<UnattributedChoice | undefined> => {
    captured.options = options;
    return new Promise<UnattributedChoice | undefined>((resolve) => {
      const done = vi.fn((decision: UnattributedChoice | undefined) => {
        resolve(decision);
      });
      captured.done = done;
      captured.component = factory(
        { requestRender: vi.fn(), terminal: { write: terminalWrite } },
        plainTheme(),
        {
          matches: (data, action) =>
            action === "app.tools.expand" && data === expandKey,
        },
        done,
      );
    });
  };
  const view = makeView(
    "tui",
    {
      select: vi.fn(),
      input: vi.fn(),
      custom,
      getToolsExpanded,
      setToolsExpanded,
    },
    { doublePressToConfirm, ...preferences },
    notice,
  );
  return { view, captured, getToolsExpanded, setToolsExpanded, terminalWrite };
}

/**
 * The view the dispatcher and the inline component take.
 *
 * Typed as `PermissionPromptView` so a field added to it is a compile error
 * here; the cast is confined to the `ui` double, whose generic `custom` a
 * plain `vi.fn()` cannot satisfy.
 */
function makeView(
  mode: PermissionPromptView["mode"],
  ui: unknown,
  preferences: Partial<PromptPreferences> = {},
  notice: PromptNotice = makePromptNotice(),
): PermissionPromptView {
  return {
    mode,
    ui: ui as PermissionPromptUi,
    ...makePromptPreferences(preferences),
    notice,
  };
}

const ARROW_DOWN = "\u001b[B";
const ENTER = "\r";
const ESCAPE = "\u001b";

/** How the terminal delivers a paste: one chunk, markers included. */
function paste(content: string): string {
  return `\u001b[200~${content}\u001b[201~`;
}

/** A path ask; `path : /repo/secret.txt` is its decision-relevant line. */
function makeAsk(value = "/repo/secret.txt"): PromptPayload {
  return makePromptPayload({
    kind: "path",
    request: {
      ...makePromptPayload().request,
      surface: "path",
      toolName: "read",
      value,
      matchedPattern: null,
    },
  });
}

const ASK = makeAsk();

/** Title, blank separator, four decision options, blank, hint. */
const DECISION_CHROME_ROWS = 8;

async function runPrompt(
  doublePressToConfirm: boolean,
  keys: string[],
  options?: RequestPermissionOptions,
): Promise<UnattributedChoice | undefined> {
  const { view, captured } = makeFakeView(doublePressToConfirm);
  const promise = presentInlinePermissionPrompt(
    view,
    "Permission Required",
    ASK,
    options,
  );
  for (const key of keys) {
    captured.component?.handleInput(key);
  }
  return promise;
}

/** The hotkeys of the decision step's option rows, in rendered order. */
function decisionOptionKeys(captured: { component?: CapturedComponent }) {
  return (captured.component?.render(80) ?? [])
    .map((line) => /^[ ▶] \((\w)\) /.exec(line)?.[1])
    .filter((key) => key !== undefined);
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe("presentInlinePermissionPrompt", () => {
  describe("host dialog options", () => {
    it.each(["Permission Required", "Permission Required (Subagent)"])(
      "mounts inline and reports the wait as blocked on a permission titled %s",
      (title) => {
        const { view, captured } = makeFakeView(true);
        void presentInlinePermissionPrompt(view, title, ASK);
        expect(captured.options).toEqual({
          overlay: false,
          blocked: { kind: "permission", message: title },
        });
      },
    );
  });

  it("renders the request facts and hotkey labels", () => {
    const { view, captured } = makeFakeView(true);
    void presentInlinePermissionPrompt(view, "Permission Required", ASK);
    const text = captured.component?.render(80).join("\n") ?? "";
    expect(text).toContain("tool : read");
    expect(text).toContain("path : /repo/secret.txt");
    expect(text).toContain("Yes");
    expect(text).toContain("No, provide reason");
    expect(text).toContain("y");
    expect(text).toContain("r");
  });

  it("renders the decision options in the model's display order", () => {
    const { view, captured } = makeFakeView(true);
    void presentInlinePermissionPrompt(view, "Permission Required", ASK);
    expect(decisionOptionKeys(captured)).toEqual(["y", "s", "n", "r"]);
  });

  it("clips every rendered line to the terminal width", () => {
    const { view, captured } = makeFakeView(true);
    void presentInlinePermissionPrompt(
      view,
      "Permission Required",
      makeAsk(`~/.pi/agent/sessions/${"a".repeat(300)}`),
    );
    const width = 40;
    const lines = captured.component?.render(width) ?? [];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
  });

  describe("double-press to confirm (enabled)", () => {
    it("resolves approved on y, y", async () => {
      expect(await runPrompt(true, ["y", "y"])).toEqual({
        approved: true,
        state: "approved",
      });
    });

    it("does not resolve on a single armed press", async () => {
      const { view, captured } = makeFakeView(true);
      const promise = presentInlinePermissionPrompt(
        view,
        "Permission Required",
        ASK,
      );
      let settled = false;
      void promise.then(() => {
        settled = true;
      });
      captured.component?.handleInput("y");
      await Promise.resolve();
      expect(settled).toBe(false);
      const text = captured.component?.render(80).join("\n") ?? "";
      expect(text).toContain("Press y again to approve.");
    });

    it("resolves denied on n, n", async () => {
      expect(await runPrompt(true, ["n", "n"])).toEqual({
        approved: false,
        state: "denied",
      });
    });
  });

  describe("configured hotkey bindings", () => {
    const DIGITS = {
      approve: "1",
      approveSession: "2",
      approveSessionBoth: "3",
      deny: "4",
      denyWithReason: "5",
    } as const;
    /** Approve and deny traded, so a character alone cannot predict the outcome. */
    const SWAPPED = {
      ...DEFAULT_DIALOG_KEYS,
      approve: "n",
      deny: "y",
    } as const;

    it("renders each decision row with its configured binding", () => {
      const { view, captured } = makeFakeView(true, { dialogKeys: DIGITS });
      void presentInlinePermissionPrompt(view, "Permission Required", ASK);
      expect(decisionOptionKeys(captured)).toEqual(["1", "2", "4", "5"]);
    });

    it("commits the decision whose configured binding was pressed", async () => {
      const { view, captured } = makeFakeView(true, { dialogKeys: DIGITS });
      const promise = presentInlinePermissionPrompt(
        view,
        "Permission Required",
        ASK,
      );
      captured.component?.handleInput("4");
      captured.component?.handleInput("4");
      expect(await promise).toEqual({ approved: false, state: "denied" });
    });

    it("routes a keystroke by the action it is bound to, not by its letter", async () => {
      const { view, captured } = makeFakeView(false, { dialogKeys: SWAPPED });
      const promise = presentInlinePermissionPrompt(
        view,
        "Permission Required",
        ASK,
      );
      captured.component?.handleInput("y");
      expect(await promise).toEqual({ approved: false, state: "denied" });
    });
  });

  describe("terminal notification on open", () => {
    it("writes the configured channels once, before any keystroke", () => {
      const { view, terminalWrite } = makeFakeView(true, {
        promptNotifications: ["bell", "osc777"],
        notice: { title: "the notice title", body: "the notice body" },
      });
      void presentInlinePermissionPrompt(view, "Permission Required", ASK);

      // The view's notice, not the dialog title: the notice is composed from
      // labels only, so the path being decided never reaches the terminal's
      // notification history.
      expect(terminalWrite).toHaveBeenCalledExactlyOnceWith(
        "\x07\x1b]777;notify;the notice title;the notice body\x07",
      );
    });

    it("does not signal again when the dialog re-renders", () => {
      const { view, captured, terminalWrite } = makeFakeView(true, {
        promptNotifications: ["bell"],
      });
      void presentInlinePermissionPrompt(view, "Permission Required", ASK);

      captured.component?.handleInput("y"); // arms, and re-renders
      captured.component?.render(80);

      expect(terminalWrite).toHaveBeenCalledTimes(1);
    });

    it("writes nothing when no channel is configured", () => {
      const { view, terminalWrite } = makeFakeView(true, {
        promptNotifications: [],
      });
      void presentInlinePermissionPrompt(view, "Permission Required", ASK);

      expect(terminalWrite).not.toHaveBeenCalled();
    });
  });

  describe("double-press to confirm (disabled)", () => {
    it("resolves approved on a single y", async () => {
      expect(await runPrompt(false, ["y"])).toEqual({
        approved: true,
        state: "approved",
      });
    });
  });

  describe("navigation and escape", () => {
    it("resolves the highlighted option on enter", async () => {
      // y -> s -> n, then enter
      expect(await runPrompt(true, [ARROW_DOWN, ARROW_DOWN, ENTER])).toEqual({
        approved: false,
        state: "denied",
      });
    });

    it("denies on escape at the decision step", async () => {
      expect(await runPrompt(true, [ESCAPE])).toEqual({
        approved: false,
        state: "denied",
      });
    });

    it("never decides on a stray paste at the decision step", async () => {
      const { view, captured } = makeFakeView(false);
      const promise = presentInlinePermissionPrompt(view, "Title", ASK);
      let settled = false;
      void promise.then(() => {
        settled = true;
      });

      captured.component?.handleInput(paste("y"));
      captured.component?.handleInput(paste("some copied text"));
      await Promise.resolve();

      expect(settled).toBe(false);
      captured.component?.handleInput("n");
      expect(await promise).toEqual({ approved: false, state: "denied" });
    });
  });

  describe("deny with reason", () => {
    it("collects a typed reason and resolves denied_with_reason", async () => {
      const decision = await runPrompt(false, ["r", "n", "o", "p", "e", ENTER]);
      expect(decision).toEqual({
        approved: false,
        state: "denied_with_reason",
        denialReason: "nope",
      });
    });

    it("rejects an empty reason and shows an error, then accepts a real one", async () => {
      const { view, captured } = makeFakeView(false);
      const promise = presentInlinePermissionPrompt(view, "T", ASK);
      captured.component?.handleInput("r"); // opens reason step
      captured.component?.handleInput(ENTER); // empty submit -> rejected
      const text = captured.component?.render(80).join("\n") ?? "";
      expect(text).toContain("A reason is required.");
      captured.component?.handleInput("x");
      captured.component?.handleInput(ENTER);
      expect(await promise).toEqual({
        approved: false,
        state: "denied_with_reason",
        denialReason: "x",
      });
    });

    it("supports backspace while editing the reason", async () => {
      const decision = await runPrompt(false, [
        "r",
        "a",
        "b",
        "\u007f", // backspace removes "b"
        ENTER,
      ]);
      expect(decision).toEqual({
        approved: false,
        state: "denied_with_reason",
        denialReason: "a",
      });
    });

    it("accepts pasted text into the reason", async () => {
      expect(
        await runPrompt(false, ["r", paste("pasted text"), ENTER]),
      ).toEqual({
        approved: false,
        state: "denied_with_reason",
        denialReason: "pasted text",
      });
    });

    it("flattens a multi-line paste into one readable line", async () => {
      expect(
        await runPrompt(false, [
          "r",
          paste("denied because it touches\n~/.ssh"),
          ENTER,
        ]),
      ).toEqual({
        approved: false,
        state: "denied_with_reason",
        denialReason: "denied because it touches ~/.ssh",
      });
    });

    it("keeps a pasted reason on one row, however long it is", () => {
      const { view, captured } = makeFakeView(false);
      void presentInlinePermissionPrompt(view, "Title", ASK);
      captured.component?.handleInput("r");
      const before = captured.component?.render(40) ?? [];

      // "q" appears nowhere else in this render; "x" would match `secret.txt`.
      captured.component?.handleInput(paste("q".repeat(500)));
      const after = captured.component?.render(40) ?? [];

      expect(after).toHaveLength(before.length);
      expect(after.join("\n")).toContain("qqq");
      for (const line of after) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(40);
      }
    });

    it("drops the expand key instead of typing it into the reason", async () => {
      const { view, captured, setToolsExpanded } = makeFakeView(false);
      const promise = presentInlinePermissionPrompt(view, "Title", ASK);

      captured.component?.handleInput("r");
      captured.component?.handleInput("a");
      captured.component?.handleInput(CTRL_O);
      captured.component?.handleInput(ENTER);

      expect(await promise).toEqual({
        approved: false,
        state: "denied_with_reason",
        denialReason: "a",
      });
      expect(setToolsExpanded).not.toHaveBeenCalled();
    });

    it("navigates back to the decision step on escape from the reason step", async () => {
      // r opens reason, esc returns to decision, then n deny
      expect(await runPrompt(false, ["r", ESCAPE, "n"])).toEqual({
        approved: false,
        state: "denied",
      });
    });
  });

  describe("requestPermissionDecision dispatch", () => {
    it("renders the inline dialog in TUI mode", async () => {
      const { view, captured } = makeFakeView(true);
      const promise = requestPermissionDecision(view, "Title", ASK);
      expect(captured.component).toBeDefined();
      captured.component?.handleInput("y");
      captured.component?.handleInput("y");
      expect(await promise).toEqual({
        approved: true,
        state: "approved",
        decidedBy: { kind: "user", via: "dialog" },
      });
    });

    it("bounds a pathological forwarded ask instead of filling the viewport", () => {
      const { view, captured } = makeFakeView(true);
      const body = Array.from(
        { length: 200 },
        () => "- a finding line about some module in the codebase",
      ).join("\n");
      const command = `@'\n${body}\n'@ | Out-File -FilePath report.md`;

      void presentInlinePermissionPrompt(
        view,
        "Permission Required (Subagent)",
        makePromptPayload({
          kind: "forwarded",
          request: {
            ...makePromptPayload().request,
            requester: {
              agentName: "scout",
              forwarded: true,
              sessionId: "abc123",
            },
            surface: "bash",
            toolName: null,
            value: command,
            matchedPattern: null,
          },
          evidence: [{ label: "requested", text: command, detail: null }],
        }),
      );
      const lines = captured.component?.render(120) ?? [];

      // The same ask renders 205 rows through the unbounded flat message.
      expect(lines.length).toBeLessThanOrEqual(
        DEFAULT_RENDER_BUDGET.maxRows + DECISION_CHROME_ROWS,
      );
      expect(lines).toContain("subagent  : scout · session abc123");
    });

    it("falls back to the select flow outside TUI mode", async () => {
      const custom = vi.fn();
      const select = vi.fn().mockResolvedValue("Yes");
      const view = makeView("rpc", {
        select,
        input: vi.fn(),
        custom,
      });

      const decision = await requestPermissionDecision(view, "Title", ASK);

      expect(custom).not.toHaveBeenCalled();
      expect(select).toHaveBeenCalledWith(
        "Title\ntool : read\npath : /repo/secret.txt",
        expect.any(Array),
        { signal: undefined },
      );
      expect(decision).toEqual({
        approved: true,
        state: "approved",
        decidedBy: { kind: "user", via: "select" },
      });
    });

    it("attributes a denial to the surface the human answered on", async () => {
      const select = vi.fn().mockResolvedValue("No");
      const view = makeView("rpc", {
        select,
        input: vi.fn(),
        custom: vi.fn(),
      });

      const decision = await requestPermissionDecision(view, "Title", ASK);

      // The denial is the human's, and which surface they used is what
      // separates "the operator declined" from "a prompt they never saw".
      expect(decision).toEqual({
        approved: false,
        state: "denied",
        decidedBy: { kind: "user", via: "select" },
      });
    });
  });

  describe("answer window", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const UNANSWERED = {
      approved: false,
      state: "denied",
      confirmationUnavailable: true,
      decidedBy: { kind: "unanswered", timeoutMs: 60_000 },
    };

    /** Track whether a promise has settled, without awaiting it. */
    function settlement<T>(promise: Promise<T>) {
      const state = { settled: false };
      void promise.then(() => {
        state.settled = true;
      });
      return state;
    }

    it("dismisses an inline prompt nobody answered and denies it as unanswered", async () => {
      const { view, captured } = makeFakeView(true, {
        promptTimeoutMs: 60_000,
      });
      const promise = requestPermissionDecision(view, "Title", ASK);

      await vi.advanceTimersByTimeAsync(60_000);

      expect(await promise).toStrictEqual(UNANSWERED);
      expect(captured.done).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it("keeps a human answer given inside the window, and never dismisses afterwards", async () => {
      const { view, captured } = makeFakeView(true, {
        promptTimeoutMs: 60_000,
      });
      const promise = requestPermissionDecision(view, "Title", ASK);

      await vi.advanceTimersByTimeAsync(30_000);
      captured.component?.handleInput("y");
      captured.component?.handleInput("y");
      const decision = await promise;
      await vi.advanceTimersByTimeAsync(60_000);

      expect(decision).toEqual({
        approved: true,
        state: "approved",
        decidedBy: { kind: "user", via: "dialog" },
      });
      expect(captured.done).toHaveBeenCalledOnce();
    });

    it("stops the clock once the human presses a key, then waits for the answer", async () => {
      const { view, captured } = makeFakeView(true, {
        promptTimeoutMs: 60_000,
      });
      const promise = requestPermissionDecision(view, "Title", ASK);
      const state = settlement(promise);

      await vi.advanceTimersByTimeAsync(30_000);
      captured.component?.handleInput(ARROW_DOWN);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(state.settled).toBe(false);

      captured.component?.handleInput("y");
      captured.component?.handleInput("y");
      expect(await promise).toEqual({
        approved: true,
        state: "approved",
        decidedBy: { kind: "user", via: "dialog" },
      });
    });

    it("names the window in the hint while the clock runs", () => {
      const { view, captured } = makeFakeView(true, {
        promptTimeoutMs: 60_000,
      });
      void requestPermissionDecision(view, "Title", ASK);

      expect(captured.component?.render(200).at(-1)).toBe(
        "↑/↓ move · enter confirm · esc deny · press a letter, then again to confirm · unanswered, denies in 60s",
      );
    });

    it("drops the window from the hint once the human engages", () => {
      const { view, captured } = makeFakeView(true, {
        promptTimeoutMs: 60_000,
      });
      void requestPermissionDecision(view, "Title", ASK);

      captured.component?.handleInput(ARROW_DOWN);

      expect(captured.component?.render(200).at(-1)).toBe(
        "↑/↓ move · enter confirm · esc deny · press a letter, then again to confirm",
      );
    });

    it("names no window in the hint when none is configured", () => {
      const { view, captured } = makeFakeView(true);
      void requestPermissionDecision(view, "Title", ASK);

      expect(captured.component?.render(200).at(-1)).toBe(
        "↑/↓ move · enter confirm · esc deny · press a letter, then again to confirm",
      );
    });

    it("leaves a prompt open indefinitely when no window is configured", async () => {
      const { view, captured } = makeFakeView(true);
      const state = settlement(requestPermissionDecision(view, "Title", ASK));

      await vi.advanceTimersByTimeAsync(600_000);

      expect(state.settled).toBe(false);
      expect(captured.done).not.toHaveBeenCalled();
    });

    it("dismisses a fallback prompt nobody answered and denies it as unanswered", async () => {
      const select = vi.fn(
        (_title: string, _options: string[], opts?: { signal?: AbortSignal }) =>
          new Promise<string | undefined>((resolve) => {
            opts?.signal?.addEventListener(
              "abort",
              () => {
                resolve(undefined);
              },
              { once: true },
            );
          }),
      );
      const view = makeView(
        "rpc",
        { select, input: vi.fn(), custom: vi.fn() },
        { promptTimeoutMs: 60_000 },
      );
      const promise = requestPermissionDecision(view, "Title", ASK);

      await vi.advanceTimersByTimeAsync(60_000);

      expect(await promise).toStrictEqual(UNANSWERED);
    });

    it("still attributes a fallback cancel inside the window to the human", async () => {
      const select = vi.fn().mockResolvedValue(undefined);
      const view = makeView(
        "rpc",
        { select, input: vi.fn(), custom: vi.fn() },
        { promptTimeoutMs: 60_000 },
      );

      expect(await requestPermissionDecision(view, "Title", ASK)).toEqual({
        approved: false,
        state: "denied",
        decidedBy: { kind: "user", via: "select" },
      });
    });
  });

  describe("prompt responders", () => {
    /** A responder the test answers by hand, recording what it was handed. */
    function makeResponder() {
      const handed: {
        prompt?: PromptForResponder;
        signal?: AbortSignal;
      } = {};
      const { promise, resolve } = Promise.withResolvers<
        PromptResponderAnswer | undefined
      >();
      const present = vi.fn(
        (prompt: PromptForResponder, signal: AbortSignal) => {
          handed.prompt = prompt;
          handed.signal = signal;
          return promise;
        },
      );
      return { present, handed, answer: resolve };
    }

    function withResponders(
      view: PermissionPromptView,
      responders: { name: string; present: PromptResponder["present"] }[],
      extra: Partial<PermissionPromptView> = {},
    ): PermissionPromptView {
      return {
        ...view,
        requestId: "perm-1",
        responders: responders.map(({ name, present }) => ({
          name,
          responder: { present },
        })),
        ...extra,
      };
    }

    it("hands each responder the prompt as the dialog offers it", () => {
      const { view } = makeFakeView(true);
      const remote = makeResponder();
      void requestPermissionDecision(
        withResponders(view, [{ name: "un-bien", present: remote.present }]),
        "Title",
        ASK,
      );

      expect(remote.handed.prompt).toMatchObject({
        version: 1,
        requestId: "perm-1",
        title: "Title",
        message: "tool : read\npath : /repo/secret.txt",
        request: ASK.request,
        agentName: null,
      });
      expect(remote.handed.prompt?.options.map((option) => option.id)).toEqual([
        "approve",
        "approveSession",
        "deny",
        "denyWithReason",
      ]);
      expect(remote.handed.signal?.aborted).toBe(false);
    });

    it("decides on a remote answer, attributes it, and closes the dialog", async () => {
      const { view, captured } = makeFakeView(true);
      const remote = makeResponder();
      const promise = requestPermissionDecision(
        withResponders(view, [{ name: "un-bien", present: remote.present }]),
        "Title",
        ASK,
      );

      remote.answer({ optionId: "denyWithReason", reason: "wrong repo" });

      expect(await promise).toEqual({
        approved: false,
        state: "denied_with_reason",
        denialReason: "wrong repo",
        decidedBy: { kind: "user", via: "responder", responder: "un-bien" },
      });
      expect(captured.done).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(remote.handed.signal?.aborted).toBe(true);
    });

    it("dismisses every responder when the human answers locally", async () => {
      const { view, captured } = makeFakeView(true);
      const remote = makeResponder();
      const promise = requestPermissionDecision(
        withResponders(view, [{ name: "un-bien", present: remote.present }]),
        "Title",
        ASK,
      );

      captured.component?.handleInput("y");
      captured.component?.handleInput("y");

      expect(await promise).toEqual({
        approved: true,
        state: "approved",
        decidedBy: { kind: "user", via: "dialog" },
      });
      expect(remote.handed.signal?.aborted).toBe(true);
    });

    it("leaves the decision to the dialog when a responder withdraws", async () => {
      const { view, captured } = makeFakeView(true);
      const onResponderWithdrew = vi.fn();
      const remote = makeResponder();
      const promise = requestPermissionDecision(
        withResponders(view, [{ name: "un-bien", present: remote.present }], {
          onResponderWithdrew,
        }),
        "Title",
        ASK,
      );

      remote.answer({ optionId: "approveSessionBoth" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(captured.done).not.toHaveBeenCalled();
      expect(onResponderWithdrew).toHaveBeenCalledWith(
        "un-bien",
        'option "approveSessionBoth" was not offered',
      );

      captured.component?.handleInput("n");
      captured.component?.handleInput("n");
      expect(await promise).toEqual({
        approved: false,
        state: "denied",
        decidedBy: { kind: "user", via: "dialog" },
      });
    });

    it("closes the dialog and every responder when the ask is released", async () => {
      const { view, captured } = makeFakeView(true);
      const remote = makeResponder();
      const release = new AbortController();
      void requestPermissionDecision(
        withResponders(view, [{ name: "un-bien", present: remote.present }], {
          dismissed: release.signal,
        }),
        "Title",
        ASK,
      );

      release.abort();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(captured.done).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(remote.handed.signal?.aborted).toBe(true);
    });

    it("closes the dialog on release when no responder is configured", async () => {
      const { view, captured } = makeFakeView(true);
      const release = new AbortController();
      void requestPermissionDecision(
        { ...view, dismissed: release.signal },
        "Title",
        ASK,
      );

      release.abort();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(captured.done).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it("races the select fallback outside TUI mode", async () => {
      const dismissedSelects: string[] = [];
      const select = vi.fn(
        (title: string, _options: string[], opts?: { signal?: AbortSignal }) =>
          new Promise<string | undefined>((resolve) => {
            opts?.signal?.addEventListener(
              "abort",
              () => {
                dismissedSelects.push(title);
                resolve(undefined);
              },
              { once: true },
            );
          }),
      );
      const view = makeView("rpc", { select, input: vi.fn(), custom: vi.fn() });
      const remote = makeResponder();
      const promise = requestPermissionDecision(
        withResponders(view, [{ name: "un-bien", present: remote.present }]),
        "Title",
        ASK,
      );

      remote.answer({ optionId: "approve" });

      expect(await promise).toEqual({
        approved: true,
        state: "approved",
        decidedBy: { kind: "user", via: "responder", responder: "un-bien" },
      });
      expect(dismissedSelects).toHaveLength(1);
    });

    it("dismisses every responder when the answer window expires", async () => {
      vi.useFakeTimers();
      try {
        const { view } = makeFakeView(true, { promptTimeoutMs: 60_000 });
        const remote = makeResponder();
        const promise = requestPermissionDecision(
          withResponders(view, [{ name: "un-bien", present: remote.present }]),
          "Title",
          ASK,
        );

        await vi.advanceTimersByTimeAsync(60_000);

        expect(await promise).toMatchObject({
          decidedBy: { kind: "unanswered", timeoutMs: 60_000 },
        });
        expect(remote.handed.signal?.aborted).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("both-directions session grant (#813)", () => {
    const sessionWidth = {
      label: 'Yes, allow reads and writes to "/tmp/*" for this session',
    };

    it("renders the width row after the session row when the ask is widenable", () => {
      const { view, captured } = makeFakeView(true);
      void presentInlinePermissionPrompt(view, "Permission Required", ASK, {
        sessionLabel: 'Yes, allow writes to "/tmp/*" for this session',
        sessionWidth,
      });
      expect(decisionOptionKeys(captured)).toEqual(["y", "s", "b", "n", "r"]);
      expect(captured.component?.render(120).join("\n")).toContain(
        sessionWidth.label,
      );
    });

    it("renders no width row for an ask that is not widenable", () => {
      const { view, captured } = makeFakeView(true);
      void presentInlinePermissionPrompt(view, "Permission Required", ASK);
      expect(decisionOptionKeys(captured)).toEqual(["y", "s", "n", "r"]);
    });

    it("commits the family width on the b hotkey", async () => {
      expect(await runPrompt(false, ["b"], { sessionWidth })).toEqual({
        approved: true,
        state: "approved_for_session",
        sessionGrantWidth: "family",
      });
    });

    it("leaves the s hotkey at the proven width", async () => {
      expect(await runPrompt(false, ["s"], { sessionWidth })).toEqual({
        approved: true,
        state: "approved_for_session",
      });
    });
  });

  describe("approve-for-session scope (forwarded asks)", () => {
    const options: RequestPermissionOptions = {
      sessionScope: {
        subagentLabel: "This subagent only",
        servingSessionLabel: "The whole session",
      },
    };

    it("commits the subagent scope by default", async () => {
      expect(await runPrompt(false, ["s", ENTER], options)).toEqual({
        approved: true,
        state: "approved_for_session",
      });
    });

    it("commits the serving-session scope when the second option is chosen", async () => {
      expect(await runPrompt(false, ["s", ARROW_DOWN, ENTER], options)).toEqual(
        { approved: true, state: "approved_for_serving_session" },
      );
    });
  });

  describe("tool expansion", () => {
    const scopeOptions: RequestPermissionOptions = {
      sessionScope: {
        subagentLabel: "This subagent only",
        servingSessionLabel: "The whole session",
      },
    };

    it("toggles tool expansion without settling the decision", async () => {
      const { view, captured, getToolsExpanded, setToolsExpanded } =
        makeFakeView(true);
      const promise = presentInlinePermissionPrompt(view, "Title", ASK);
      let settled = false;
      void promise.then(() => {
        settled = true;
      });

      captured.component?.handleInput(CTRL_O);
      await Promise.resolve();
      expect(setToolsExpanded).toHaveBeenNthCalledWith(1, true);
      expect(settled).toBe(false);

      captured.component?.handleInput(CTRL_O);
      await Promise.resolve();
      expect(setToolsExpanded).toHaveBeenNthCalledWith(2, false);
      expect(settled).toBe(false);
      expect(getToolsExpanded).toHaveBeenCalledTimes(2);

      captured.component?.handleInput("y");
      captured.component?.handleInput("y");
      // Unattributed: the inline component states the outcome, and the
      // dispatcher above it names the surface the human answered on.
      expect(await promise).toEqual({ approved: true, state: "approved" });
    });

    it("toggles during the scope step without committing the grant", async () => {
      const { view, captured, setToolsExpanded } = makeFakeView(false);
      const promise = presentInlinePermissionPrompt(
        view,
        "Title",
        ASK,
        scopeOptions,
      );

      captured.component?.handleInput("s"); // decision -> scope
      captured.component?.handleInput(CTRL_O);
      expect(setToolsExpanded).toHaveBeenNthCalledWith(1, true);

      captured.component?.handleInput(ENTER);
      expect(await promise).toEqual({
        approved: true,
        state: "approved_for_session",
      });
    });

    it("expands the dialog to the complete request and back", () => {
      const { view, captured, setToolsExpanded } = makeFakeView(true, {
        budget: { maxRows: 24, fieldMaxWidth: 10 },
      });
      void presentInlinePermissionPrompt(
        view,
        "Title",
        makeAsk("/repo/a/very/long/secret.txt"),
      );
      const bounded = captured.component?.render(120) ?? [];
      expect(bounded).toContain("path : /repo/a/ve…");
      expect(bounded.at(-1)).toContain("ctrl+o full request");

      captured.component?.handleInput(CTRL_O);
      const expanded = captured.component?.render(120) ?? [];
      expect(expanded).toContain("path : /repo/a/very/long/secret.txt");
      expect(expanded.at(-1)).toContain("ctrl+o collapse");
      // The host's own tool expansion still follows the same keystroke (#642).
      expect(setToolsExpanded).toHaveBeenCalledWith(true);

      captured.component?.handleInput(CTRL_O);
      expect(captured.component?.render(120)).toEqual(bounded);
    });

    it("advertises the affordance only when the render left something out", () => {
      const { view, captured } = makeFakeView(true);
      void presentInlinePermissionPrompt(view, "Title", ASK);

      expect(captured.component?.render(120).at(-1)).not.toContain("ctrl+o");
    });

    it("does not intercept the expand key while a denial reason is typed", async () => {
      // Bound to a printable key on purpose: the default Ctrl+O is a control
      // character the reason editor rejects anyway, so it cannot discriminate.
      const { view, captured, setToolsExpanded } = makeFakeView(false, {
        expandKey: "e",
      });
      const promise = presentInlinePermissionPrompt(view, "Title", ASK);

      captured.component?.handleInput("r"); // decision -> reason
      captured.component?.handleInput("e"); // typed literally, not an app action
      captured.component?.handleInput(ENTER);

      expect(await promise).toEqual({
        approved: false,
        state: "denied_with_reason",
        denialReason: "e",
      });
      expect(setToolsExpanded).not.toHaveBeenCalled();
    });
  });

  describe("save as a rule", () => {
    const PROPOSAL = [{ surface: "bash", pattern: "git push *" }];

    it("opens with the banner above the title", () => {
      const { view, captured } = makeFakeView(false);
      void presentInlinePermissionPrompt(view, "T", ASK, {
        banner: "Could not save to /a/config.local.json: torn",
      });
      expect(captured.component?.render(80).slice(0, 2)).toEqual([
        "Could not save to /a/config.local.json: torn",
        "T",
      ]);
    });

    it("lists where the proposal can be saved, and hands back the chosen row", async () => {
      const { view, captured } = makeFakeView(false);
      const promise = presentInlinePermissionPrompt(view, "T", ASK, {
        proposal: PROPOSAL,
        saveScopes: ["project", "global"],
      });
      expect(decisionOptionKeys(captured)).toEqual([
        "y",
        "s",
        "n",
        "r",
        "e",
        "p",
      ]);

      captured.component?.handleInput("p");
      expect(captured.component?.render(80)).toEqual([
        "T",
        'Save "git push *" as:',
        "",
        "▶ Allow in this project",
        "  Allow everywhere",
        "  Deny in this project",
        "  Deny everywhere",
        "",
        "↑/↓ move · enter confirm · esc back",
      ]);

      captured.component?.handleInput(ARROW_DOWN);
      captured.component?.handleInput(ENTER);
      expect(await promise).toEqual({
        save: { action: "allow", scope: "global", grants: PROPOSAL },
      });
    });

    it("renders a row with no hotkey when a remapped decision took its letter", () => {
      const { view, captured } = makeFakeView(false, {
        dialogKeys: {
          approve: "y",
          approveSession: "s",
          approveSessionBoth: "b",
          deny: "p",
          denyWithReason: "r",
          editPattern: "e",
        },
      });
      void presentInlinePermissionPrompt(view, "T", ASK, {
        proposal: PROPOSAL,
        saveScopes: ["global"],
      });
      expect(captured.component?.render(80)).toContain("  Save as a rule…");
      expect(decisionOptionKeys(captured)).toEqual(["y", "s", "p", "r", "e"]);
    });
  });

  describe("edit pattern", () => {
    const PROPOSAL = [
      { surface: "path_read", pattern: "/repo" },
      { surface: "path_read", pattern: "/repo/*" },
    ];

    it("offers the edit row only for an ask with a proposal", () => {
      const { view, captured } = makeFakeView(false);
      void presentInlinePermissionPrompt(view, "T", ASK, {
        proposal: PROPOSAL,
      });
      expect(decisionOptionKeys(captured)).toEqual(["y", "s", "n", "r", "e"]);
      expect(captured.component?.render(80)).toContain("  (e) Edit pattern");
    });

    it("shows each grant's surface and pattern in a prefilled editor", () => {
      const { view, captured } = makeFakeView(false);
      void presentInlinePermissionPrompt(view, "T", ASK, {
        proposal: PROPOSAL,
      });
      captured.component?.handleInput("e");
      const lines = captured.component?.render(80) ?? [];
      expect(lines).toContain("Pattern 1 of 2 (path_read):");
      expect(lines.join("\n")).toContain("/repo");
    });

    it("appends typing at the end of the prefilled pattern, and grants the edited patterns", async () => {
      const decision = await runPrompt(
        false,
        ["e", "/", "a", ENTER, ESCAPE, ESCAPE],
        {
          proposal: PROPOSAL,
        },
      );
      // Escape from the second grant backs out with the proposal unchanged,
      // and escape on the decision step denies.
      expect(decision).toEqual({ approved: false, state: "denied" });

      const granted = await runPrompt(
        false,
        ["e", "/", "a", ENTER, ENTER, "s"],
        { proposal: PROPOSAL },
      );
      expect(granted).toEqual({
        approved: true,
        state: "approved_for_session",
        narrowedGrants: [
          { surface: "path_read", pattern: "/repo/a" },
          { surface: "path_read", pattern: "/repo/*" },
        ],
      });
    });

    it("labels the session row with the edited patterns", () => {
      const { view, captured } = makeFakeView(false);
      void presentInlinePermissionPrompt(view, "T", ASK, {
        sessionLabel: 'Yes, allow reads to "/repo/*" for this session',
        proposal: [{ surface: "bash", pattern: "git push *" }],
      });
      captured.component?.handleInput("e");
      captured.component?.handleInput("\u007f");
      captured.component?.handleInput("\u007f");
      captured.component?.handleInput(paste(" origin *"));
      captured.component?.handleInput(ENTER);
      expect(captured.component?.render(80)).toContain(
        '  (s) Yes, for this session: "git push origin *"',
      );
    });

    it("shows the error when the last grant would be dropped", () => {
      const { view, captured } = makeFakeView(false);
      void presentInlinePermissionPrompt(view, "T", ASK, {
        proposal: [{ surface: "bash", pattern: "ls" }],
      });
      captured.component?.handleInput("e");
      captured.component?.handleInput("\u007f");
      captured.component?.handleInput("\u007f");
      captured.component?.handleInput(ENTER);
      expect(captured.component?.render(80)).toContain(
        "At least one pattern is required.",
      );
    });
  });
});

describe("confirmRuleSave", () => {
  const SUMMARY = {
    file: "/a/config.local.json",
    lines: [
      "allow  bash  git push *",
      "",
      "Scope: everywhere (global)",
      "File:  /a/config.local.json",
    ],
  };

  describe("in the TUI", () => {
    it("shows the summary, declared as a wait on a permission decision", () => {
      const { view, captured } = makeFakeView(false);
      void confirmRuleSave(view, "Permission Required", SUMMARY);
      expect(captured.component?.render(80)).toEqual([
        "Permission Required",
        ...SUMMARY.lines,
        "",
        "enter save · esc back",
      ]);
      expect(captured.options).toEqual({
        overlay: false,
        blocked: { kind: "permission", message: "Permission Required" },
      });
    });

    it("confirms on enter", async () => {
      const { view, captured } = makeFakeView(false);
      const confirmed = confirmRuleSave(view, "T", SUMMARY);
      captured.component?.handleInput(ENTER);
      await expect(confirmed).resolves.toBe(true);
    });

    it("backs out on escape", async () => {
      const { view, captured } = makeFakeView(false);
      const confirmed = confirmRuleSave(view, "T", SUMMARY);
      captured.component?.handleInput(ESCAPE);
      await expect(confirmed).resolves.toBe(false);
    });
  });

  describe("through the select fallback", () => {
    function makeSelectView(answer: string | undefined) {
      const select = vi.fn(
        (_title: string, _options: string[]): Promise<string | undefined> =>
          Promise.resolve(answer),
      );
      const view = makeView("rpc", {
        select,
        input: vi.fn(),
        custom: vi.fn(),
        getToolsExpanded: vi.fn(() => false),
        setToolsExpanded: vi.fn(),
      });
      return { view, select };
    }

    it("asks with the summary, confirming on the save option", async () => {
      const { view, select } = makeSelectView("Save to /a/config.local.json");
      await expect(confirmRuleSave(view, "T", SUMMARY)).resolves.toBe(true);
      expect(select).toHaveBeenCalledWith(`T\n${SUMMARY.lines.join("\n")}`, [
        "Save to /a/config.local.json",
        "Back",
      ]);
    });

    it.each([["Back"], [undefined]])("backs out on %s", async (answer) => {
      const { view } = makeSelectView(answer);
      await expect(confirmRuleSave(view, "T", SUMMARY)).resolves.toBe(false);
    });
  });
});
