import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { assert, describe, expect, it, vi } from "vitest";
import { AutoApproval } from "#src/authority/auto-approval";
import {
  AUTO_APPROVE_COMMAND,
  handleAutoApproveCommand,
  parseAutoApproveArgs,
  registerAutoApproveCommand,
} from "#src/authority/auto-approve-command";

describe("parseAutoApproveArgs", () => {
  it.each([
    ["", { kind: "summary" }],
    ["status", { kind: "status" }],
    ["help", { kind: "help" }],
    ["on", { kind: "on", scopes: [{ kind: "own" }, { kind: "forwarded" }] }],
    ["ON", { kind: "on", scopes: [{ kind: "own" }, { kind: "forwarded" }] }],
    ["on own", { kind: "on", scopes: [{ kind: "own" }] }],
    ["on forwarded", { kind: "on", scopes: [{ kind: "forwarded" }] }],
    [
      "on agent reviewer",
      { kind: "on", scopes: [{ kind: "agent", agentName: "reviewer" }] },
    ],
    [
      "  on   agent   Reviewer  ",
      {
        kind: "on",
        scopes: [{ kind: "agent", agentName: "Reviewer" }],
      },
    ],
    ["off", { kind: "off" }],
    ["off own", { kind: "off", scope: { kind: "own" } }],
    ["off forwarded", { kind: "off", scope: { kind: "forwarded" } }],
    [
      "off agent reviewer",
      { kind: "off", scope: { kind: "agent", agentName: "reviewer" } },
    ],
  ])("parses %j", (args, expected) => {
    expect(parseAutoApproveArgs(args)).toEqual(expected);
  });

  it.each([
    "yes",
    "on everything",
    "on agent",
    "on agent a b",
    "on own forwarded",
    "off agent",
    "status now",
  ])("reads %j as a usage error", (args) => {
    expect(parseAutoApproveArgs(args)).toEqual({ kind: "usage" });
  });
});

describe("handleAutoApproveCommand", () => {
  function setup(adjudicatesLocally = true) {
    const approval = new AutoApproval();
    const ctx = { ui: { notify: vi.fn(), setStatus: vi.fn() } };
    const controller = {
      approval,
      role: { adjudicatesLocally: () => adjudicatesLocally },
    };
    return { approval, ctx, controller };
  }

  it("turns on the own and forwarded scopes, shows the indicator, and says what is on", () => {
    const { approval, ctx, controller } = setup();

    handleAutoApproveCommand("on", ctx, controller);

    expect(approval.describe()).toBe("own (command), forwarded (command)");
    expect(ctx.ui.setStatus).toHaveBeenCalledWith(
      "pi-permission-system",
      "auto-approve",
    );
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "auto-approve: own (command), forwarded (command)",
      "info",
    );
  });

  it("turns one scope off and keeps the rest", () => {
    const { approval, ctx, controller } = setup();
    handleAutoApproveCommand("on", ctx, controller);

    handleAutoApproveCommand("off forwarded", ctx, controller);

    expect(approval.describe()).toBe("own (command)");
  });

  it("turns everything off and clears the indicator", () => {
    const { approval, ctx, controller } = setup();
    handleAutoApproveCommand("on agent reviewer", ctx, controller);

    handleAutoApproveCommand("off", ctx, controller);

    expect(approval.isActive()).toBe(false);
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith(
      "pi-permission-system",
      undefined,
    );
  });

  it("shows the current state and usage when run without arguments", () => {
    const { approval, ctx, controller } = setup();

    handleAutoApproveCommand("", ctx, controller);
    approval.enable({ kind: "own" }, "flag");
    handleAutoApproveCommand("  ", ctx, controller);

    const usage = "Usage: on|off [own|forwarded|agent <name>] | status | help";
    expect(ctx.ui.notify.mock.calls).toEqual([
      [`auto-approve: off\n${usage}`, "info"],
      [`auto-approve: own (flag)\n${usage}`, "info"],
    ]);
    expect(ctx.ui.setStatus).not.toHaveBeenCalled();
  });

  it("reports the state without changing it", () => {
    const { approval, ctx, controller } = setup();
    approval.enable({ kind: "own" }, "flag");

    handleAutoApproveCommand("status", ctx, controller);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "auto-approve: own (flag)",
      "info",
    );
    expect(ctx.ui.setStatus).not.toHaveBeenCalled();
  });

  it("warns on an unknown argument and changes nothing", () => {
    const { approval, ctx, controller } = setup();

    handleAutoApproveCommand("on everything", ctx, controller);

    expect(approval.isActive()).toBe(false);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining(`Usage: /${AUTO_APPROVE_COMMAND}`),
      "warning",
    );
  });

  it("warns that a relaying session's own auto-approve does not apply", () => {
    const { approval, ctx, controller } = setup(false);

    handleAutoApproveCommand("on own", ctx, controller);

    expect(approval.isActive()).toBe(true);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("relays its asks"),
      "warning",
    );
  });

  it("does not warn a session that decides its own asks", () => {
    const { ctx, controller } = setup(true);

    handleAutoApproveCommand("on own", ctx, controller);

    expect(ctx.ui.notify).not.toHaveBeenCalledWith(
      expect.anything(),
      "warning",
    );
  });
});

describe("registerAutoApproveCommand", () => {
  function setup() {
    const registerCommand = vi.fn<ExtensionAPI["registerCommand"]>();
    const approval = new AutoApproval();
    registerAutoApproveCommand(
      { registerCommand },
      { approval, role: { adjudicatesLocally: () => true } },
    );
    const complete = registerCommand.mock.calls[0][1].getArgumentCompletions;
    assert.isDefined(complete);
    return { registerCommand, approval, complete };
  }

  it("suggests executable arguments with their literal labels", async () => {
    const { complete } = setup();
    const values = [
      "on",
      "off",
      "on own",
      "on forwarded",
      "off own",
      "off forwarded",
      "status",
      "help",
    ];

    expect(await complete("")).toEqual(
      values.map((value) => ({ value, label: value })),
    );
    expect(await complete("on ")).toEqual([
      { value: "on own", label: "on own" },
      { value: "on forwarded", label: "on forwarded" },
    ]);
    expect(await complete("on  o")).toEqual([
      { value: "on own", label: "on own" },
    ]);
    expect(await complete("OFF f")).toEqual([
      { value: "off forwarded", label: "off forwarded" },
    ]);
    expect(await complete("on agent ")).toBeNull();
    expect(await complete("bogus")).toBeNull();
  });

  it("completes off agent with the exact names currently enabled", async () => {
    const { complete, approval } = setup();
    const reviewer = { kind: "agent", agentName: "Reviewer" } as const;
    approval.enable(reviewer, "command");
    approval.enable({ kind: "agent", agentName: "worker" }, "command");

    expect(await complete("off  agent  R")).toEqual([
      { value: "off agent Reviewer", label: "off agent Reviewer" },
    ]);
    approval.disable(reviewer);
    expect(await complete("off agent ")).toEqual([
      { value: "off agent worker", label: "off agent worker" },
    ]);
  });

  it("registers the command in the package's namespace", () => {
    const { registerCommand } = setup();
    expect(registerCommand).toHaveBeenCalledWith(
      "permission-system:auto-approve",
      expect.objectContaining({
        description: "on|off [scope] status help · Tab→o",
        handler: expect.any(Function),
      }),
    );
  });
});
