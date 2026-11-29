import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDialogQueue } from "#src/authority/ask-dialog-queue";
import { LocalUserAuthorizer } from "#src/authority/local-user-authorizer";
import type {
  PermissionPromptDecision,
  PromptChoice,
  RequestPermissionOptions,
} from "#src/authority/permission-dialog";
import {
  type confirmRuleSave,
  requestPermissionDecision,
} from "#src/authority/permission-prompt-component";
import type { PromptPermissionDetails } from "#src/authority/permission-prompter";
import type { NamedPromptResponder } from "#src/authority/prompt-responder";
import type {
  RuleSave,
  RuleSaveOutcome,
  RuleSavePreview,
  SaveScope,
} from "#src/config/rule-saver";
import type { NotificationSession } from "#src/presentation/prompt-notification";
import { DECIDED_BY_HUMAN } from "#test/helpers/decision-fixtures";
import {
  makePromptDetails,
  makePromptPayload,
} from "#test/helpers/prompt-details-fixtures";
import { makePromptPreferences } from "#test/helpers/prompt-view-fixtures";

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * This file's semantic defaults over the shared structural fixture: several
 * cases assert `agentName` and `toolName` on a no-override call.
 */
function makeDetails(
  overrides?: Partial<PromptPermissionDetails>,
): PromptPermissionDetails {
  return makePromptDetails({
    requestId: "req-123",
    agentName: "test-agent",
    toolName: "read",
    ...overrides,
  });
}

/** A `PermissionPromptUi` double; the tool-expansion accessors go unused here. */
function makePromptUi() {
  return {
    select: vi.fn(),
    input: vi.fn(),
    custom: vi.fn(),
    notify: vi.fn<(message: string, type?: string) => void>(),
    getToolsExpanded: vi.fn(() => false),
    setToolsExpanded: vi.fn(),
  };
}

const SAVED_FILE = "/agent/extensions/pi-permission-system/config.local.json";
const SHARED_FILE = "/agent/extensions/pi-permission-system/config.json";

/**
 * A `RuleSaving` double: both destinations, a preview of new rules, and a
 * save that lands. Unannotated so each method keeps its `vi.fn()` access.
 */
function makeRules() {
  return {
    destinations: vi.fn((): readonly SaveScope[] => ["project", "global"]),
    preview: vi.fn(
      (save: RuleSave): RuleSavePreview => ({
        kind: "ready",
        file: SAVED_FILE,
        rules: save.rules.map((rule) => ({ ...rule, action: save.action })),
      }),
    ),
    save: vi.fn(
      (_save: RuleSave, _requestId: string): RuleSaveOutcome => ({
        kind: "written",
        file: SAVED_FILE,
        sharedFile: SHARED_FILE,
      }),
    ),
  };
}

/**
 * A `PermissionEventBus` double. `onEmit` observes the emission without
 * replacing it, so a test that cares about emit-versus-present ordering can
 * still build its deps through {@link makeDeps}.
 */
function makeEvents(onEmit?: () => void) {
  return {
    emit: vi.fn(() => {
      onEmit?.();
    }),
    on: vi.fn().mockReturnValue(() => undefined),
  };
}

/**
 * The session-label options the dialog was handed: the label, the width row,
 * and the forwarded scope, each present only when set.
 *
 * A projection rather than the whole options object, so a test about labels
 * pins labels and not every other option a local ask carries.
 */
function labelOptionsOf(
  decisionFn: typeof requestPermissionDecision,
): Pick<
  RequestPermissionOptions,
  "sessionLabel" | "sessionWidth" | "sessionScope"
> {
  const options = vi.mocked(decisionFn).mock.calls[0]?.[3];
  return {
    ...(options?.sessionLabel === undefined
      ? {}
      : { sessionLabel: options.sessionLabel }),
    ...(options?.sessionWidth === undefined
      ? {}
      : { sessionWidth: options.sessionWidth }),
    ...(options?.sessionScope === undefined
      ? {}
      : { sessionScope: options.sessionScope }),
  };
}

/** Drain every pending microtask, so a queued presentation has had its turn. */
function settleMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** The responder wiring every prompt view carries for a `req-123` ask with none configured. */
const PROMPT_WIRING = {
  requestId: "req-123",
  responders: [],
  dismissed: expect.any(AbortSignal),
  onResponderWithdrew: expect.any(Function),
};

const APPROVED: PermissionPromptDecision = {
  approved: true,
  state: "approved",
  decidedBy: DECIDED_BY_HUMAN,
};

function makeDeps(
  overrides: {
    events?: ReturnType<typeof makeEvents>;
    dialogs?: AskDialogQueue;
    requestPermissionDecision?: typeof requestPermissionDecision;
    responders?: readonly NamedPromptResponder[];
  } = {},
) {
  const getPromptResponders = vi.fn(() => overrides.responders ?? []);
  const logger = { review: vi.fn() };
  const describeSession = vi.fn(
    (): NotificationSession => ({ name: "refactor-auth", cwd: "/w/repo" }),
  );
  const events = overrides.events ?? makeEvents();
  const dialogs = overrides.dialogs ?? new AskDialogQueue();
  const ui = makePromptUi();
  const decisionFn =
    overrides.requestPermissionDecision ??
    vi.fn<typeof requestPermissionDecision>().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    });
  const rules = makeRules();
  const confirmFn = vi.fn<typeof confirmRuleSave>().mockResolvedValue(true);
  return {
    deps: {
      ui,
      mode: "tui" as const,
      events,
      dialogs,
      getPromptPreferences: () => makePromptPreferences(),
      requestPermissionDecision: decisionFn,
      confirmRuleSave: confirmFn,
      describeSession,
      rules,
      getPromptResponders,
      logger,
    },
    describeSession,
    getPromptResponders,
    logger,
    events,
    dialogs,
    ui,
    decisionFn,
    rules,
    confirmFn,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe("LocalUserAuthorizer", () => {
  it("emits a UI prompt event with normalized surface and value", async () => {
    const { deps, events } = makeDeps();
    const authorizer = new LocalUserAuthorizer(deps);

    await authorizer.authorize(
      makeDetails({
        toolName: "bash",
        command: "git push",
        toolInputPreview: "git push",
      }),
    );

    expect(events.emit).toHaveBeenCalledWith("permissions:ui_prompt", {
      requestId: "req-123",
      source: "tool_call",
      surface: "bash",
      value: "git push",
      agentName: "test-agent",
      request: makePromptPayload().request,
      forwarding: null,
    });
  });

  it("normalizes skill prompt events to the skill surface", async () => {
    const { deps, events } = makeDeps();
    const authorizer = new LocalUserAuthorizer(deps);

    await authorizer.authorize(
      makeDetails({
        source: "skill_input",
        toolName: undefined,
        skillName: "deploy-helper",
      }),
    );

    expect(events.emit).toHaveBeenCalledWith("permissions:ui_prompt", {
      requestId: "req-123",
      source: "skill_input",
      surface: "skill",
      value: "deploy-helper",
      agentName: "test-agent",
      request: makePromptPayload().request,
      forwarding: null,
    });
  });

  it("calls requestPermissionDecision with the threaded view, title, and payload", async () => {
    const { deps, ui, decisionFn } = makeDeps();
    const authorizer = new LocalUserAuthorizer(deps);
    const details = makeDetails();

    await authorizer.authorize(details);

    expect(decisionFn).toHaveBeenCalledWith(
      {
        mode: "tui",
        ui,
        ...makePromptPreferences(),
        notice: {
          title: "pi \u2014 refactor-auth",
          body: "Permission Required: read",
        },
        requestId: "req-123",
        responders: [],
        dismissed: expect.any(AbortSignal),
        onResponderWithdrew: expect.any(Function),
      },
      "Permission Required",
      details.payload,
      undefined,
    );
  });

  describe("prompt responders", () => {
    const UN_BIEN: NamedPromptResponder = {
      name: "un-bien",
      responder: { present: () => new Promise(() => {}) },
    };

    it("mirrors each prompt to the responders configured when it opens", async () => {
      const { deps, decisionFn, getPromptResponders } = makeDeps({
        responders: [UN_BIEN],
      });
      const authorizer = new LocalUserAuthorizer(deps);
      expect(getPromptResponders).not.toHaveBeenCalled();

      await authorizer.authorize(makeDetails());

      expect(vi.mocked(decisionFn).mock.calls[0]?.[0].responders).toEqual([
        UN_BIEN,
      ]);
    });

    it("records a responder that withdrew, keyed by the ask", async () => {
      const { deps, decisionFn, logger } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(makeDetails());
      vi.mocked(decisionFn).mock.calls[0]?.[0].onResponderWithdrew?.(
        "un-bien",
        "no answer",
      );

      expect(logger.review).toHaveBeenCalledWith("prompt_responder_withdrew", {
        requestId: "req-123",
        name: "un-bien",
        cause: "no answer",
      });
    });

    it("hands the prompt the queue's release signal", async () => {
      const dialogs = new AskDialogQueue();
      const { promise, resolve } =
        Promise.withResolvers<PermissionPromptDecision>();
      const decisionFn = vi
        .fn<typeof requestPermissionDecision>()
        .mockReturnValue(promise);
      const { deps } = makeDeps({
        dialogs,
        requestPermissionDecision: decisionFn,
      });
      const authorizer = new LocalUserAuthorizer(deps);

      void authorizer.authorize(makeDetails());
      await settleMicrotasks();
      const dismissed = decisionFn.mock.calls[0]?.[0].dismissed;
      expect(dismissed?.aborted).toBe(false);

      dialogs.releaseAll("the session ended");
      expect(dismissed?.aborted).toBe(true);
      resolve(APPROVED);
    });
  });

  describe("notification notice", () => {
    it("reads the session when each prompt opens, not when the authorizer is built", async () => {
      const { deps, describeSession, decisionFn, ui } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(makeDetails());
      describeSession.mockReturnValue({ name: "renamed", cwd: "/w/repo" });
      await authorizer.authorize(makeDetails());

      expect(decisionFn).toHaveBeenLastCalledWith(
        {
          mode: "tui",
          ui,
          ...makePromptPreferences(),
          notice: {
            title: "pi \u2014 renamed",
            body: "Permission Required: read",
          },
          ...PROMPT_WIRING,
        },
        "Permission Required",
        expect.anything(),
        undefined,
      );
    });
  });

  it("passes the sessionLabel option when present", async () => {
    const { deps, decisionFn } = makeDeps();
    const authorizer = new LocalUserAuthorizer(deps);

    await authorizer.authorize(
      makeDetails({ sessionLabel: "Yes, for 'read' tool" }),
    );

    expect(labelOptionsOf(decisionFn)).toEqual({
      sessionLabel: "Yes, for 'read' tool",
    });
  });

  describe("session label for a path ask that proves no direction", () => {
    it("names a bare external_directory directory approval by its contents glob", async () => {
      const { deps, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          sessionApproval: {
            grants: [
              { surface: "external_directory", pattern: "/r/a" },
              { surface: "external_directory", pattern: "/r/a/*" },
            ],
          },
        }),
      );

      expect(labelOptionsOf(decisionFn)).toEqual({
        sessionLabel: 'Yes, allow access to "/r/a/*" for this session',
      });
    });

    it("names a bare path approval by its pattern", async () => {
      const { deps, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          sessionApproval: { grants: [{ surface: "path", pattern: "/r/*" }] },
        }),
      );

      expect(labelOptionsOf(decisionFn)).toEqual({
        sessionLabel: 'Yes, allow access to "/r/*" for this session',
      });
    });

    it("keeps a gate-supplied label over the fallback", async () => {
      const { deps, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          sessionLabel: 'Yes, allow edit "/r/*" for this session',
          sessionApproval: { grants: [{ surface: "path", pattern: "/r/*" }] },
        }),
      );

      expect(labelOptionsOf(decisionFn)).toEqual({
        sessionLabel: 'Yes, allow edit "/r/*" for this session',
      });
    });

    it("adds no label for a grant on a non-path surface", async () => {
      const { deps, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          sessionApproval: { grants: [{ surface: "bash", pattern: "git *" }] },
        }),
      );

      expect(labelOptionsOf(decisionFn)).toEqual({});
    });
  });

  it("emits the UI event before calling requestPermissionDecision", async () => {
    const calls: string[] = [];
    const decisionFn = vi.fn<typeof requestPermissionDecision>(() => {
      calls.push("dialog");
      return Promise.resolve({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      });
    });
    const { deps } = makeDeps({
      events: makeEvents(() => {
        calls.push("emit");
      }),
      requestPermissionDecision: decisionFn,
    });
    const authorizer = new LocalUserAuthorizer(deps);

    await authorizer.authorize(makeDetails());

    expect(calls).toEqual(["emit", "dialog"]);
  });

  describe("forwarded provenance", () => {
    it("emits a non-degraded forwarded event with populated forwarding and the child's display projection", async () => {
      const { deps, events } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          source: "tool_call",
          agentName: "Explore",
          surface: "bash",
          value: "git push",
          forwarding: {
            requesterAgentName: "Explore",
            requesterSessionId: "child-session",
          },
        }),
      );

      expect(events.emit).toHaveBeenCalledWith("permissions:ui_prompt", {
        requestId: "req-123",
        source: "tool_call",
        surface: "bash",
        value: "git push",
        agentName: "Explore",
        request: makePromptPayload().request,
        forwarding: {
          requesterAgentName: "Explore",
          requesterSessionId: "child-session",
        },
      });
    });

    it("uses the '(Subagent)' dialog title when the ask is forwarded", async () => {
      const { deps, ui, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);
      const details = makeDetails({
        forwarding: {
          requesterAgentName: "Explore",
          requesterSessionId: "child-session",
        },
      });

      await authorizer.authorize(details);

      // The notice carries the same forwarded title the dialog does.
      expect(decisionFn).toHaveBeenCalledWith(
        {
          mode: "tui",
          ui,
          ...makePromptPreferences(),
          notice: {
            title: "pi \u2014 refactor-auth",
            body: "Permission Required (Subagent): read",
          },
          ...PROMPT_WIRING,
        },
        "Permission Required (Subagent)",
        details.payload,
        undefined,
      );
    });

    it("offers a sessionScope and the proposal when the forwarded ask carries a suggestion", async () => {
      const { deps, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          toolName: "bash",
          command: "git push",
          forwarding: {
            requesterAgentName: "Explore",
            requesterSessionId: "child-session",
          },
          sessionApproval: { grants: [{ surface: "bash", pattern: "git *" }] },
        }),
      );

      expect(decisionFn).toHaveBeenCalledWith(
        expect.anything(),
        "Permission Required (Subagent)",
        expect.anything(),
        {
          sessionScope: {
            subagentLabel: "This subagent ('Explore') only",
            servingSessionLabel:
              'The whole session — allow bash "git *" for parent and all subagents',
          },
          proposal: [{ surface: "bash", pattern: "git *" }],
        },
      );
    });

    it("names every path in the scope label when the ask covers several", async () => {
      const { deps, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          toolName: "bash",
          command: "cat /outside/a.ts > /elsewhere/b.ts",
          forwarding: {
            requesterAgentName: "Explore",
            requesterSessionId: "child-session",
          },
          sessionApproval: {
            grants: [
              { surface: "external_directory_read", pattern: "/outside/*" },
              { surface: "external_directory_write", pattern: "/elsewhere/*" },
            ],
          },
        }),
      );

      expect(decisionFn).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(String),
        expect.anything(),
        expect.objectContaining({
          sessionScope: expect.objectContaining({
            servingSessionLabel:
              "The whole session — allow external_directory 2 paths for parent and all subagents",
          }),
        }),
      );
    });

    it("names every pattern of a forwarded bash chain's grants in the scope label", async () => {
      const { deps, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          toolName: "bash",
          command: "cd sub",
          forwarding: {
            requesterAgentName: "Explore",
            requesterSessionId: "child-session",
          },
          sessionApproval: {
            grants: [
              { surface: "bash", pattern: "cd sub*" },
              { surface: "bash", pattern: "npm test*" },
            ],
          },
        }),
      );

      expect(labelOptionsOf(decisionFn)).toEqual({
        sessionScope: {
          subagentLabel: "This subagent ('Explore') only",
          servingSessionLabel:
            'The whole session — allow bash "cd sub*", "npm test*" for parent and all subagents',
        },
      });
    });

    it("offers no sessionScope for a forwarded ask without a suggestion", async () => {
      const { deps, decisionFn } = makeDeps();
      const authorizer = new LocalUserAuthorizer(deps);

      await authorizer.authorize(
        makeDetails({
          forwarding: {
            requesterAgentName: "Explore",
            requesterSessionId: "child-session",
          },
        }),
      );

      expect(decisionFn).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(String),
        expect.anything(),
        undefined,
      );
    });
  });

  describe("saving a rule", () => {
    const GRANTS = [{ surface: "bash", pattern: "git push *" }];

    function bashAsk(overrides: Partial<PromptPermissionDetails> = {}) {
      return makeDetails({
        toolName: "bash",
        sessionApproval: { grants: GRANTS },
        ...overrides,
      });
    }

    /** A decision function answering each presentation in turn. */
    function answering(...answers: PromptChoice[]) {
      const fn = vi.fn<typeof requestPermissionDecision>();
      for (const answer of answers) fn.mockResolvedValueOnce(answer);
      return fn;
    }

    function saveChoice(
      action: "allow" | "deny",
      scope: SaveScope,
    ): PromptChoice {
      return {
        save: { action, scope, grants: GRANTS },
        decidedBy: DECIDED_BY_HUMAN,
      };
    }

    describe("where a save may go", () => {
      it("offers a local ask the destinations the saver allows now", async () => {
        const { deps, decisionFn, rules } = makeDeps();
        rules.destinations.mockReturnValue(["global"]);

        await new LocalUserAuthorizer(deps).authorize(bashAsk());

        expect(vi.mocked(decisionFn).mock.calls[0]?.[3]?.saveScopes).toEqual([
          "global",
        ]);
      });

      it("offers a forwarded ask nowhere", async () => {
        const { deps, decisionFn, rules } = makeDeps();

        await new LocalUserAuthorizer(deps).authorize(
          bashAsk({
            forwarding: {
              requesterAgentName: "Explore",
              requesterSessionId: "child-session",
            },
          }),
        );

        expect(
          vi.mocked(decisionFn).mock.calls[0]?.[3]?.saveScopes,
        ).toBeUndefined();
        expect(rules.destinations).not.toHaveBeenCalled();
      });

      describe("a save choice on a forwarded ask", () => {
        const forwarded = {
          forwarding: {
            requesterAgentName: "Explore",
            requesterSessionId: "child-session",
          },
        };

        it("is refused without writing, and the prompt is shown again with why", async () => {
          const decisionFn = answering(saveChoice("allow", "global"), APPROVED);
          const { deps, rules, confirmFn } = makeDeps({
            requestPermissionDecision: decisionFn,
          });

          expect(
            await new LocalUserAuthorizer(deps).authorize(bashAsk(forwarded)),
          ).toEqual(APPROVED);

          expect(rules.preview).not.toHaveBeenCalled();
          expect(confirmFn).not.toHaveBeenCalled();
          expect(rules.save).not.toHaveBeenCalled();
          const options = decisionFn.mock.calls[1]?.[3];
          expect(options?.banner).toBe(
            "A subagent's request cannot be saved as a rule; nothing was saved.",
          );
          expect(options?.restriction).toBeUndefined();
        });

        it("leaves only the ways out that deny after a deny save", async () => {
          const decisionFn = answering(saveChoice("deny", "global"), APPROVED);
          const { deps } = makeDeps({ requestPermissionDecision: decisionFn });

          await new LocalUserAuthorizer(deps).authorize(bashAsk(forwarded));

          expect(decisionFn.mock.calls[1]?.[3]?.restriction).toBe("deny-only");
        });
      });
    });

    describe("a save that lands", () => {
      it("approves an allow save once, writing the rule and telling the human where", async () => {
        const { deps, rules, ui, confirmFn } = makeDeps({
          requestPermissionDecision: answering(saveChoice("allow", "global")),
        });

        const decision = await new LocalUserAuthorizer(deps).authorize(
          bashAsk(),
        );

        expect(decision).toEqual({
          approved: true,
          state: "approved",
          decidedBy: DECIDED_BY_HUMAN,
        });
        expect(confirmFn).toHaveBeenCalledWith(
          { mode: "tui", ui },
          "Permission Required",
          {
            lines: [
              "allow  bash  git push *",
              "",
              "Scope: everywhere (global)",
              `File:  ${SAVED_FILE}`,
            ],
            file: SAVED_FILE,
          },
        );
        expect(rules.save).toHaveBeenCalledWith(
          { scope: "global", action: "allow", rules: GRANTS },
          "req-123",
        );
        expect(ui.notify).toHaveBeenCalledWith(
          `Saved allow bash "git push *" to ${SAVED_FILE}. To share it, move it into ${SHARED_FILE}, by hand or by asking the agent.`,
          "info",
        );
      });

      it("denies a deny save, after confirming the project summary too", async () => {
        const { deps, rules, confirmFn } = makeDeps({
          requestPermissionDecision: answering(saveChoice("deny", "project")),
        });

        const decision = await new LocalUserAuthorizer(deps).authorize(
          bashAsk(),
        );

        expect(decision).toEqual({
          approved: false,
          state: "denied",
          decidedBy: DECIDED_BY_HUMAN,
        });
        expect(confirmFn).toHaveBeenCalledTimes(1);
        expect(rules.save).toHaveBeenCalledWith(
          { scope: "project", action: "deny", rules: GRANTS },
          "req-123",
        );
      });
    });

    describe("with the project save summary turned off", () => {
      function withoutProjectSummary(
        deps: ReturnType<typeof makeDeps>["deps"],
      ) {
        return {
          ...deps,
          getPromptPreferences: () =>
            makePromptPreferences({ projectSaveSummary: false }),
        };
      }

      it("saves a project rule without the summary", async () => {
        const { deps, rules, confirmFn } = makeDeps({
          requestPermissionDecision: answering(saveChoice("allow", "project")),
        });

        await new LocalUserAuthorizer(withoutProjectSummary(deps)).authorize(
          bashAsk(),
        );

        expect(confirmFn).not.toHaveBeenCalled();
        expect(rules.save).toHaveBeenCalledTimes(1);
      });

      it("still shows the summary for a global save", async () => {
        const { deps, confirmFn } = makeDeps({
          requestPermissionDecision: answering(saveChoice("allow", "global")),
        });

        await new LocalUserAuthorizer(withoutProjectSummary(deps)).authorize(
          bashAsk(),
        );

        expect(confirmFn).toHaveBeenCalledTimes(1);
      });
    });

    describe("backing out of the summary", () => {
      it("shows the prompt again with the save's patterns, writing nothing", async () => {
        const edited = [{ surface: "bash", pattern: "git push origin *" }];
        const decisionFn = answering(
          {
            save: { action: "allow", scope: "global", grants: edited },
            decidedBy: DECIDED_BY_HUMAN,
          },
          APPROVED,
        );
        const { deps, rules, confirmFn } = makeDeps({
          requestPermissionDecision: decisionFn,
        });
        confirmFn.mockResolvedValueOnce(false);

        const decision = await new LocalUserAuthorizer(deps).authorize(
          bashAsk(),
        );

        expect(decision).toEqual(APPROVED);
        expect(rules.save).not.toHaveBeenCalled();
        expect(decisionFn).toHaveBeenCalledTimes(2);
        expect(decisionFn.mock.calls[1]?.[3]?.editedProposal).toEqual(edited);
        expect(decisionFn.mock.calls[1]?.[3]?.proposal).toEqual(GRANTS);
      });
    });

    describe("a save that does not land", () => {
      it("shows the prompt again with why, when the preview is refused", async () => {
        const decisionFn = answering(saveChoice("allow", "global"), APPROVED);
        const { deps, rules, confirmFn } = makeDeps({
          requestPermissionDecision: decisionFn,
        });
        rules.preview.mockReturnValueOnce({
          kind: "refused",
          file: SAVED_FILE,
          issues: ["Unrecognized config key 'typoKey'.", "Second issue."],
        });

        expect(
          await new LocalUserAuthorizer(deps).authorize(bashAsk()),
        ).toEqual(APPROVED);

        expect(confirmFn).not.toHaveBeenCalled();
        expect(rules.save).not.toHaveBeenCalled();
        const options = decisionFn.mock.calls[1]?.[3];
        expect(options?.banner).toBe(
          `Could not save to ${SAVED_FILE}: Unrecognized config key 'typoKey'.; Second issue.`,
        );
        expect(options?.restriction).toBeUndefined();
        expect(options?.editedProposal).toEqual(GRANTS);
      });

      it.each(["refused", "failed", "restored"] as const)(
        "shows the prompt again with why, when the write is %s",
        async (kind) => {
          const decisionFn = answering(saveChoice("allow", "global"), APPROVED);
          const { deps, rules } = makeDeps({
            requestPermissionDecision: decisionFn,
          });
          rules.save.mockReturnValueOnce({
            kind,
            file: SAVED_FILE,
            message: "it went wrong",
          });

          await new LocalUserAuthorizer(deps).authorize(bashAsk());

          expect(decisionFn.mock.calls[1]?.[3]?.banner).toBe(
            `Could not save to ${SAVED_FILE}: it went wrong`,
          );
        },
      );

      it("offers only the ways out that deny after a failed deny save", async () => {
        const decisionFn = answering(saveChoice("deny", "project"), APPROVED);
        const { deps, rules } = makeDeps({
          requestPermissionDecision: decisionFn,
        });
        rules.save.mockReturnValueOnce({
          kind: "failed",
          file: SAVED_FILE,
          message: "EACCES",
        });

        await new LocalUserAuthorizer(deps).authorize(bashAsk());

        expect(decisionFn.mock.calls[1]?.[3]?.restriction).toBe("deny-only");
      });

      it("keeps the prompt deny-only when the human backs out of a later summary", async () => {
        const decisionFn = answering(
          saveChoice("deny", "project"),
          saveChoice("deny", "global"),
          APPROVED,
        );
        const { deps, rules, confirmFn } = makeDeps({
          requestPermissionDecision: decisionFn,
        });
        rules.save.mockReturnValueOnce({
          kind: "failed",
          file: SAVED_FILE,
          message: "EACCES",
        });
        confirmFn.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

        await new LocalUserAuthorizer(deps).authorize(bashAsk());

        expect(decisionFn.mock.calls[2]?.[3]?.restriction).toBe("deny-only");
      });

      it("announces the prompt once and rings the terminal once", async () => {
        const decisionFn = answering(saveChoice("allow", "global"), APPROVED);
        const { deps, rules, events } = makeDeps({
          requestPermissionDecision: decisionFn,
        });
        const withBell = {
          ...deps,
          getPromptPreferences: () =>
            makePromptPreferences({ promptNotifications: ["bell"] }),
        };
        rules.save.mockReturnValueOnce({
          kind: "failed",
          file: SAVED_FILE,
          message: "EACCES",
        });

        await new LocalUserAuthorizer(withBell).authorize(bashAsk());

        expect(events.emit).toHaveBeenCalledTimes(1);
        expect(decisionFn.mock.calls[0]?.[0].promptNotifications).toEqual([
          "bell",
        ]);
        expect(decisionFn.mock.calls[1]?.[0].promptNotifications).toEqual([]);
      });

      it("writes the rule when the human saves again from the prompt shown again", async () => {
        const decisionFn = answering(
          saveChoice("allow", "global"),
          saveChoice("allow", "global"),
        );
        const { deps, rules } = makeDeps({
          requestPermissionDecision: decisionFn,
        });
        rules.save.mockReturnValueOnce({
          kind: "failed",
          file: SAVED_FILE,
          message: "EBUSY",
        });

        expect(
          await new LocalUserAuthorizer(deps).authorize(bashAsk()),
        ).toEqual({
          approved: true,
          state: "approved",
          decidedBy: DECIDED_BY_HUMAN,
        });
        expect(rules.save).toHaveBeenCalledTimes(2);
      });
    });

    describe("while the summary is open", () => {
      it("writes nothing once the ask was released", async () => {
        const dialogs = new AskDialogQueue();
        const summary = Promise.withResolvers<boolean>();
        const { deps, rules, confirmFn } = makeDeps({
          dialogs,
          requestPermissionDecision: answering(saveChoice("allow", "global")),
        });
        confirmFn.mockReturnValueOnce(summary.promise);

        const decision = new LocalUserAuthorizer(deps).authorize(bashAsk());
        await settleMicrotasks();
        dialogs.releaseAll("the session ended");
        summary.resolve(true);
        await settleMicrotasks();

        await expect(decision).resolves.toEqual({
          approved: false,
          state: "denied",
          confirmationUnavailable: true,
          denialReason: "the session ended",
          decidedBy: { kind: "unavailable", reason: "the session ended" },
        });
        expect(rules.save).not.toHaveBeenCalled();
      });

      it("presents no other ask", async () => {
        const dialogs = new AskDialogQueue();
        const summary = Promise.withResolvers<boolean>();
        const decisionFn = answering(saveChoice("allow", "global"), APPROVED);
        const { deps, confirmFn } = makeDeps({
          dialogs,
          requestPermissionDecision: decisionFn,
        });
        confirmFn.mockReturnValueOnce(summary.promise);
        const authorizer = new LocalUserAuthorizer(deps);

        const first = authorizer.authorize(bashAsk());
        await settleMicrotasks();
        const second = authorizer.authorize(makeDetails());
        await settleMicrotasks();

        expect(decisionFn).toHaveBeenCalledTimes(1);
        summary.resolve(true);
        await first;
        await second;
        expect(decisionFn).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe("editable proposal", () => {
    it("offers a local ask's grants for editing", async () => {
      const { deps, decisionFn } = makeDeps();
      const grants = [
        { surface: "bash", pattern: "cd sub*" },
        { surface: "bash", pattern: "npm test*" },
      ];

      await new LocalUserAuthorizer(deps).authorize(
        makeDetails({ toolName: "bash", sessionApproval: { grants } }),
      );

      expect(vi.mocked(decisionFn).mock.calls[0]?.[3]?.proposal).toEqual(
        grants,
      );
    });

    it("offers nothing to edit for an ask with no suggestion", async () => {
      const { deps, decisionFn } = makeDeps();

      await new LocalUserAuthorizer(deps).authorize(
        makeDetails({ sessionApproval: { grants: [] } }),
      );

      expect(
        vi.mocked(decisionFn).mock.calls[0]?.[3]?.proposal,
      ).toBeUndefined();
    });
  });

  describe("both-directions session grant (#813)", () => {
    /** Assert the options a bash ask with these grants reaches the dialog with. */
    async function expectOptionsFor(
      grants: { surface: string; pattern: string }[],
      expected: unknown,
    ) {
      const { deps, decisionFn } = makeDeps();
      await new LocalUserAuthorizer(deps).authorize(
        makeDetails({ toolName: "bash", sessionApproval: { grants } }),
      );
      expect(labelOptionsOf(decisionFn)).toEqual(expected ?? {});
    }

    it("offers the width option when every grant proves one direction", async () => {
      await expectOptionsFor(
        [{ surface: "external_directory_write", pattern: "/tmp/*" }],
        {
          sessionLabel: 'Yes, allow writes to "/tmp/*" for this session',
          sessionWidth: {
            label: 'Yes, allow reads and writes to "/tmp/*" for this session',
          },
        },
      );
    });

    it("counts the paths when several grants prove the same direction", async () => {
      await expectOptionsFor(
        [
          { surface: "external_directory_read", pattern: "/outside/a/*" },
          { surface: "external_directory_read", pattern: "/outside/b/*" },
        ],
        {
          sessionLabel: "Yes, allow reads to 2 paths for this session",
          sessionWidth: {
            label: "Yes, allow reads and writes to 2 paths for this session",
          },
        },
      );
    });

    it("offers no width option when the grants prove different directions", async () => {
      await expectOptionsFor(
        [
          { surface: "external_directory_read", pattern: "/outside/a/*" },
          { surface: "external_directory_write", pattern: "/outside/b/*" },
        ],
        { sessionLabel: "Yes, allow access to 2 paths for this session" },
      );
    });

    it("offers no width option for a non-directional surface", async () => {
      await expectOptionsFor(
        [{ surface: "bash", pattern: "git *" }],
        undefined,
      );
    });

    it("offers no width option for an ask with no suggestion at all", async () => {
      const { deps, decisionFn } = makeDeps();
      await new LocalUserAuthorizer(deps).authorize(makeDetails());
      expect(decisionFn).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(String),
        expect.anything(),
        undefined,
      );
    });
  });

  describe("covered denies", () => {
    /** Assert the options an ask with these details reaches the dialog with. */
    async function expectOptionsFor(
      overrides: Partial<PromptPermissionDetails>,
      expected: unknown,
    ) {
      const { deps, decisionFn } = makeDeps();
      await new LocalUserAuthorizer(deps).authorize(makeDetails(overrides));
      expect(labelOptionsOf(decisionFn)).toEqual(expected ?? {});
    }

    it("names each width's own denies on a directional ask's two rows", async () => {
      await expectOptionsFor(
        {
          sessionApproval: {
            grants: [{ surface: "path_read", pattern: "/proj/src/*" }],
          },
          coveredDenies: {
            proven: [],
            family: ["src/secrets/*"],
          },
        },
        {
          sessionLabel: 'Yes, allow reads to "/proj/src/*" for this session',
          sessionWidth: {
            label:
              'Yes, allow reads and writes to "/proj/src/*" for this session (config denies "src/secrets/*")',
          },
        },
      );
    });

    it("names the proven denies on both rows when the proven row narrowed", async () => {
      await expectOptionsFor(
        {
          sessionApproval: {
            grants: [{ surface: "path_write", pattern: "/proj/src/a.ts" }],
          },
          coveredDenies: {
            proven: ["/proj/src/secrets/*"],
            family: ["/proj/src/secrets/*", "/proj/src/keys/*"],
          },
        },
        {
          sessionLabel:
            'Yes, allow writes to "/proj/src/a.ts" for this session (config denies "/proj/src/secrets/*")',
          sessionWidth: {
            label:
              'Yes, allow reads and writes to "/proj/src/a.ts" for this session (config denies "/proj/src/secrets/*", "/proj/src/keys/*")',
          },
        },
      );
    });

    it("names the proven denies on an undirected path ask's label", async () => {
      await expectOptionsFor(
        {
          sessionApproval: {
            grants: [{ surface: "path", pattern: "/proj/src/a.ts" }],
          },
          coveredDenies: {
            proven: ["/proj/src/secrets/*"],
            family: ["/proj/src/secrets/*"],
          },
        },
        {
          sessionLabel:
            'Yes, allow access to "/proj/src/a.ts" for this session (config denies "/proj/src/secrets/*")',
        },
      );
    });

    it("keeps a gate-supplied label verbatim", async () => {
      await expectOptionsFor(
        {
          sessionLabel: 'Yes, allow write "/proj/src/a.ts" for this session',
          sessionApproval: {
            grants: [{ surface: "write", pattern: "/proj/src/a.ts" }],
          },
          coveredDenies: {
            proven: ["/proj/src/secrets/*"],
            family: ["/proj/src/secrets/*"],
          },
        },
        { sessionLabel: 'Yes, allow write "/proj/src/a.ts" for this session' },
      );
    });
  });

  it("returns the decision from requestPermissionDecision", async () => {
    const decision: PermissionPromptDecision = {
      approved: false,
      state: "denied",
      decidedBy: DECIDED_BY_HUMAN,
    };
    const { deps } = makeDeps({
      requestPermissionDecision: vi
        .fn<typeof requestPermissionDecision>()
        .mockResolvedValue(decision),
    });
    const authorizer = new LocalUserAuthorizer(deps);

    const result = await authorizer.authorize(makeDetails());

    expect(result).toEqual(decision);
  });

  describe("one dialog at a time", () => {
    /**
     * A pair of asks whose first dialog stays open until the test answers it,
     * so "the second one has not been shown yet" is observable.
     */
    function makeOverlappingAsks() {
      const open = Promise.withResolvers<PermissionPromptDecision>();
      const decisionFn = vi
        .fn<typeof requestPermissionDecision>()
        .mockReturnValueOnce(open.promise)
        .mockResolvedValue(APPROVED);
      const { deps, events, dialogs } = makeDeps({
        requestPermissionDecision: decisionFn,
      });
      const authorizer = new LocalUserAuthorizer(deps);
      return {
        decisionFn,
        events,
        dialogs,
        answerFirst: () => {
          open.resolve(APPROVED);
        },
        first: authorizer.authorize(makeDetails()),
        second: authorizer.authorize(makeDetails()),
      };
    }

    describe("with an answer window", () => {
      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it("times each ask from when its own dialog is shown, not from when it queued", async () => {
        const { deps } = makeDeps({ requestPermissionDecision });
        // Pi's select resolves undefined when its signal dismisses it.
        deps.ui.select.mockImplementation(
          (
            _title: string,
            _options: string[],
            opts?: { signal?: AbortSignal },
          ) =>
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
        const authorizer = new LocalUserAuthorizer({
          ...deps,
          mode: "rpc",
          getPromptPreferences: () =>
            makePromptPreferences({ promptTimeoutMs: 60_000 }),
        });
        const unanswered = {
          approved: false,
          state: "denied",
          confirmationUnavailable: true,
          decidedBy: { kind: "unanswered", timeoutMs: 60_000 },
        };
        let secondSettled = false;

        const first = authorizer.authorize(makeDetails());
        const second = authorizer.authorize(makeDetails());
        void second.then(() => {
          secondSettled = true;
        });

        await vi.advanceTimersByTimeAsync(60_000);
        await expect(first).resolves.toStrictEqual(unanswered);
        expect(deps.ui.select).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(59_999);
        expect(secondSettled).toBe(false);

        await vi.advanceTimersByTimeAsync(1);
        await expect(second).resolves.toStrictEqual(unanswered);
      });
    });

    it("does not present a second ask while the first dialog is open", async () => {
      const asks = makeOverlappingAsks();
      await settleMicrotasks();

      expect(asks.decisionFn).toHaveBeenCalledTimes(1);

      asks.answerFirst();
      await expect(asks.first).resolves.toEqual(APPROVED);
      await expect(asks.second).resolves.toEqual(APPROVED);
      expect(asks.decisionFn).toHaveBeenCalledTimes(2);
    });

    it("announces the second ask only when its dialog is presented", async () => {
      const asks = makeOverlappingAsks();
      await settleMicrotasks();

      expect(asks.events.emit).toHaveBeenCalledTimes(1);

      asks.answerFirst();
      await asks.first;
      await settleMicrotasks();

      expect(asks.events.emit).toHaveBeenCalledTimes(2);
      await asks.second;
    });

    it("answers a released ask as unavailable, never as a user denial", async () => {
      const asks = makeOverlappingAsks();
      await settleMicrotasks();

      asks.dialogs.releaseAll("the session ended");

      await expect(asks.first).resolves.toEqual({
        approved: false,
        state: "denied",
        confirmationUnavailable: true,
        denialReason: "the session ended",
        decidedBy: { kind: "unavailable", reason: "the session ended" },
      });
      await expect(asks.second).resolves.toEqual({
        approved: false,
        state: "denied",
        confirmationUnavailable: true,
        denialReason: "the session ended",
        decidedBy: { kind: "unavailable", reason: "the session ended" },
      });
    });
  });
});
