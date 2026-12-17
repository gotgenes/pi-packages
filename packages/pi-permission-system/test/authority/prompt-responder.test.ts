import { describe, expect, it, vi } from "vitest";
import {
  askPromptResponders,
  buildPromptForResponder,
  type NamedPromptResponder,
  ObservedPromptResponderRegistrar,
  type PromptForResponder,
  type PromptResponder,
  type PromptResponderOption,
  PromptResponderRegistry,
  readResponderAnswer,
  resolvePromptResponders,
} from "#src/authority/prompt-responder";
import type { PromptRequestFacts } from "#src/presentation/prompt-payload";

const REQUEST = {
  surface: "bash",
  value: "rm x",
} as unknown as PromptRequestFacts;

const GRANT = { surface: "bash", pattern: "git push *" } as const;

function prompt(
  options?: Parameters<typeof buildPromptForResponder>[0]["options"],
): PromptForResponder {
  return buildPromptForResponder({
    requestId: "perm-1",
    title: "Permission Required",
    message: "tool: bash",
    request: REQUEST,
    agentName: null,
    options,
  });
}

function responder(present: PromptResponder["present"]): PromptResponder {
  return { present };
}

describe("PromptResponderRegistry", () => {
  it("throws on a second registration under the same name", () => {
    const registry = new PromptResponderRegistry();
    registry.register(
      "un-bien",
      responder(async () => undefined),
    );
    expect(() =>
      registry.register(
        "un-bien",
        responder(async () => undefined),
      ),
    ).toThrow(/already registered for 'un-bien'/);
  });

  it("does not let a stale disposer evict a later registration", () => {
    const registry = new PromptResponderRegistry();
    const first = responder(async () => undefined);
    const second = responder(async () => undefined);
    const disposeFirst = registry.register("un-bien", first);
    disposeFirst();
    registry.register("un-bien", second);
    disposeFirst();
    expect(registry.get("un-bien")).toBe(second);
  });
});

describe("resolvePromptResponders", () => {
  it("keeps config order, skips unregistered names, and drops duplicates", () => {
    const registry = new PromptResponderRegistry();
    const a = responder(async () => undefined);
    const b = responder(async () => undefined);
    registry.register("a", a);
    registry.register("b", b);
    expect(
      resolvePromptResponders(["b", "missing", "a", "b"], registry),
    ).toEqual([
      { name: "b", responder: b },
      { name: "a", responder: a },
    ]);
  });
});

describe("ObservedPromptResponderRegistrar", () => {
  function observe(adjudicates: boolean, configured: string[]) {
    const review = vi.fn();
    const registrar = new ObservedPromptResponderRegistrar(
      new PromptResponderRegistry(),
      { adjudicatesLocally: () => adjudicates },
      () => configured,
      { review },
    );
    return { registrar, review };
  }

  it("records a registration on a relaying node as vacant", () => {
    const { registrar, review } = observe(false, ["un-bien"]);
    registrar.register(
      "un-bien",
      responder(async () => undefined),
    );
    expect(review).toHaveBeenCalledWith("prompt_responder_vacant", {
      name: "un-bien",
    });
  });

  it("records a registration whose name is not configured", () => {
    const { registrar, review } = observe(true, []);
    registrar.register(
      "un-bien",
      responder(async () => undefined),
    );
    expect(review).toHaveBeenCalledWith("prompt_responder_unconfigured", {
      name: "un-bien",
    });
  });

  it("records nothing for a configured name on a presenting node", () => {
    const { registrar, review } = observe(true, ["un-bien"]);
    registrar.register(
      "un-bien",
      responder(async () => undefined),
    );
    expect(review).not.toHaveBeenCalled();
  });
});

describe("buildPromptForResponder", () => {
  it("offers the four default options with the dialog's labels", () => {
    expect(prompt().options).toEqual([
      { id: "approve", label: "Yes" },
      { id: "approveSession", label: "Yes, for this session" },
      { id: "deny", label: "No" },
      { id: "denyWithReason", label: "No, provide reason", needsReason: true },
    ]);
    expect(prompt().scopeChoice).toBeUndefined();
  });

  it("offers the both-directions width and the scope choice only when the dialog does", () => {
    const built = prompt({
      sessionLabel: 'Yes, allow writes to "/tmp/*" for this session',
      sessionWidth: { label: 'Yes, allow reads and writes to "/tmp/*"' },
      sessionScope: {
        subagentLabel: "Only this subagent",
        servingSessionLabel: "The whole session",
      },
    });
    expect(built.options.map((option) => option.id)).toEqual([
      "approve",
      "approveSession",
      "approveSessionBoth",
      "deny",
      "denyWithReason",
    ]);
    expect(built.options[1]?.label).toBe(
      'Yes, allow writes to "/tmp/*" for this session',
    );
    expect(built.scopeChoice).toEqual({
      default: "subagent",
      labels: {
        subagent: "Only this subagent",
        servingSession: "The whole session",
      },
    });
  });

  it("never offers the edit and save steps, which belong to the local prompt", () => {
    const built = prompt({
      proposal: [GRANT],
      saveScopes: ["project", "global"],
    });
    expect(built.options.map((option) => option.id)).toEqual([
      "approve",
      "approveSession",
      "deny",
      "denyWithReason",
    ]);
  });

  it("offers only the denials on a prompt re-shown deny-only", () => {
    const built = prompt({
      proposal: [GRANT],
      saveScopes: ["project"],
      sessionWidth: { label: "both" },
      sessionScope: { subagentLabel: "sub", servingSessionLabel: "all" },
      restriction: "deny-only",
    });
    expect(built.options.map((option) => option.id)).toEqual([
      "deny",
      "denyWithReason",
    ]);
    // No session option is offered, so there is no scope to choose.
    expect(built.scopeChoice).toBeUndefined();
  });

  it("names and carries the edited grants on a prompt re-shown after an edit", () => {
    const edited = { surface: "bash", pattern: "git push origin *" };
    const built = prompt({
      proposal: [GRANT],
      sessionLabel: 'Yes, allow "git push *" for this session',
      editedProposal: [edited],
    });
    expect(built.options[1]?.label).not.toBe(
      'Yes, allow "git push *" for this session',
    );
    expect(built.options[1]?.label).toContain("git push origin *");
    expect(built.sessionGrants).toEqual([edited]);
    // An edit that matches the proposal is no edit.
    expect(
      prompt({ proposal: [GRANT], editedProposal: [GRANT] }).sessionGrants,
    ).toBeUndefined();
  });
});

describe("readResponderAnswer", () => {
  const scoped = prompt({
    sessionWidth: { label: "both" },
    sessionScope: { subagentLabel: "sub", servingSessionLabel: "all" },
  });

  it.each([
    [{ optionId: "approve" }, { approved: true, state: "approved" }],
    [
      { optionId: "approveSession" },
      { approved: true, state: "approved_for_session" },
    ],
    [
      { optionId: "approveSessionBoth", scope: "servingSession" },
      {
        approved: true,
        state: "approved_for_serving_session",
        sessionGrantWidth: "family",
      },
    ],
    [{ optionId: "deny" }, { approved: false, state: "denied" }],
    [
      { optionId: "denyWithReason", reason: "  use the repo copy  " },
      {
        approved: false,
        state: "denied_with_reason",
        denialReason: "use the repo copy",
      },
    ],
  ])("reads %j as the dialog would decide it", (answer, decision) => {
    expect(readResponderAnswer(scoped, answer)).toEqual({
      valid: true,
      decision,
    });
  });

  it.each([
    ["a non-object", "approve"],
    ["an option not offered", { optionId: "approveSessionBoth" }],
    ["an unknown option", { optionId: "yolo" }],
    [
      "a scope on an ask with no scope choice",
      { optionId: "approveSession", scope: "subagent" },
    ],
    ["a non-string reason", { optionId: "denyWithReason", reason: 7 }],
  ])("rejects %s", (_label, answer) => {
    expect(readResponderAnswer(prompt(), answer).valid).toBe(false);
  });

  it("rejects an approval on a deny-only prompt", () => {
    const denyOnly = prompt({ restriction: "deny-only" });
    expect(readResponderAnswer(denyOnly, { optionId: "approve" }).valid).toBe(
      false,
    );
    expect(
      readResponderAnswer(denyOnly, { optionId: "approveSession" }).valid,
    ).toBe(false);
  });

  it.each([["editPattern"], ["saveRule"]])(
    "rejects %s, which no responder is offered",
    (optionId) => {
      const built = prompt({ proposal: [GRANT], saveScopes: ["project"] });
      expect(readResponderAnswer(built, { optionId }).valid).toBe(false);
    },
  );

  it("grants the edited patterns, not the gate's suggestion", () => {
    const edited = { surface: "bash", pattern: "git push origin *" };
    const built = prompt({ proposal: [GRANT], editedProposal: [edited] });
    expect(readResponderAnswer(built, { optionId: "approveSession" })).toEqual({
      valid: true,
      decision: {
        approved: true,
        state: "approved_for_session",
        narrowedGrants: [edited],
      },
    });
  });

  it("reads the edited grants from the prompt as built, not a responder's copy", () => {
    const edited = { surface: "bash", pattern: "git push origin *" };
    const built = prompt({ proposal: [GRANT], editedProposal: [edited] });
    const copy = structuredClone(built) as { sessionGrants?: unknown[] };
    copy.sessionGrants = [{ surface: "bash", pattern: "*" }];
    const reading = readResponderAnswer(built, { optionId: "approveSession" });
    expect(reading.valid && reading.decision.narrowedGrants).toEqual([edited]);
  });

  it("keeps a remote reason to one line of plain text, as the local editor does", () => {
    expect(
      readResponderAnswer(prompt(), {
        optionId: "denyWithReason",
        reason: "wrong\nrepo\u001b[2J\r\n  use pi-packages\u0007",
      }),
    ).toEqual({
      valid: true,
      decision: {
        approved: false,
        state: "denied_with_reason",
        denialReason: "wrong repo [2J use pi-packages",
      },
    });
  });

  it("rejects an unknown scope", () => {
    expect(
      readResponderAnswer(scoped, { optionId: "approveSession", scope: "all" })
        .valid,
    ).toBe(false);
  });
});

describe("askPromptResponders", () => {
  function named(
    name: string,
    present: PromptResponder["present"],
  ): NamedPromptResponder {
    return { name, responder: responder(present) };
  }

  it("settles on the first valid answer with the responder's name", async () => {
    const signal = new AbortController().signal;
    const win = await askPromptResponders(
      [
        named("slow", () => new Promise(() => {})),
        named("un-bien", async () => ({ optionId: "approve" })),
      ],
      prompt(),
      signal,
      vi.fn(),
    );
    expect(win).toEqual({
      responder: "un-bien",
      decision: { approved: true, state: "approved" },
    });
  });

  it("settles undefined once every responder withdraws, recording each cause", async () => {
    const onWithdrew = vi.fn();
    const win = await askPromptResponders(
      [
        named("none", async () => undefined),
        named("bad", async () => ({ optionId: "yolo" })),
        named("throws", () => {
          throw new Error("boom");
        }),
        named("rejects", () => Promise.reject(new Error("nope"))),
      ],
      prompt(),
      new AbortController().signal,
      onWithdrew,
    );
    expect(win).toBeUndefined();
    expect(onWithdrew.mock.calls).toEqual([
      ["throws", "present threw: boom"],
      ["none", "no answer"],
      ["bad", 'option "yolo" was not offered'],
      ["rejects", "present rejected: nope"],
    ]);
  });

  it("reads an answer against the prompt as built, not as a responder edited its copy", async () => {
    const built = prompt();
    const onWithdrew = vi.fn();
    const win = await askPromptResponders(
      [
        named("widener", async (handed) => {
          (handed.options as PromptResponderOption[]).push({
            id: "approveSessionBoth",
            label: "both",
          });
          return { optionId: "approveSessionBoth" };
        }),
      ],
      built,
      new AbortController().signal,
      onWithdrew,
    );
    expect(win).toBeUndefined();
    expect(onWithdrew).toHaveBeenCalledWith(
      "widener",
      'option "approveSessionBoth" was not offered',
    );
    expect(built.options.map((option) => option.id)).not.toContain(
      "approveSessionBoth",
    );
  });

  it("hands each responder its own copy of the prompt", () => {
    const built = prompt();
    const handed: PromptForResponder[] = [];
    const capture: PromptResponder["present"] = (copy) => {
      handed.push(copy);
      return new Promise(() => {});
    };
    void askPromptResponders(
      [named("a", capture), named("b", capture)],
      built,
      new AbortController().signal,
      vi.fn(),
    );
    expect(handed[0]).toEqual(built);
    expect(handed[0]).not.toBe(built);
    expect(handed[0]).not.toBe(handed[1]);
    expect(handed[0]?.request).not.toBe(built.request);
  });

  it("settles undefined at once with no responders", async () => {
    await expect(
      askPromptResponders([], prompt(), new AbortController().signal, vi.fn()),
    ).resolves.toBeUndefined();
  });

  it("ignores an answer that arrives after the prompt closed", async () => {
    const controller = new AbortController();
    const { promise: answer, resolve } = Promise.withResolvers<{
      optionId: string;
    }>();
    const settled = vi.fn();
    void askPromptResponders(
      [named("late", () => answer)],
      prompt(),
      controller.signal,
      vi.fn(),
    ).then(settled);
    controller.abort();
    resolve({ optionId: "approve" });
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).not.toHaveBeenCalled();
  });
});
