import { describe, expect, it, vi } from "vitest";
import {
  handleUnrestrictedCommand,
  parseUnrestrictedArgs,
  registerUnrestrictedCommand,
  UNRESTRICTED_COMMAND,
} from "#src/authority/unrestricted-command";
import { UnrestrictedMode } from "#src/authority/unrestricted-mode";

const STATUS_KEY = "pi-permission-system:unrestricted";

/** A root node's mode: no ancestor, and a publication nobody reads. */
function makeMode(): UnrestrictedMode {
  return new UnrestrictedMode(
    () => false,
    { publish: () => {}, withdraw: () => {} },
    { findFirst: () => undefined },
  );
}

describe("parseUnrestrictedArgs", () => {
  it.each([
    ["", { kind: "status" }],
    ["status", { kind: "status" }],
    ["help", { kind: "help" }],
    ["on", { kind: "on", scopes: ["own", "spawned"] }],
    ["ON", { kind: "on", scopes: ["own", "spawned"] }],
    ["on both", { kind: "on", scopes: ["own", "spawned"] }],
    ["on own", { kind: "on", scopes: ["own"] }],
    ["  on   spawned  ", { kind: "on", scopes: ["spawned"] }],
    ["off", { kind: "off" }],
    ["off both", { kind: "off" }],
    ["off own", { kind: "off", scope: "own" }],
    ["off spawned", { kind: "off", scope: "spawned" }],
  ])("parses %j", (args, expected) => {
    expect(parseUnrestrictedArgs(args)).toEqual(expected);
  });

  it.each([
    "yes",
    "on everything",
    "on forwarded",
    "on own spawned",
    "off agent",
    "off own now",
    "status now",
  ])("reads %j as a usage error", (args) => {
    expect(parseUnrestrictedArgs(args)).toEqual({ kind: "usage" });
  });
});

describe("handleUnrestrictedCommand", () => {
  function setup() {
    const mode = makeMode();
    const ctx = { ui: { notify: vi.fn(), setStatus: vi.fn() } };
    return { mode, ctx };
  }

  it("turns both scopes on with the command as setter, shows the indicator, and says what is on", () => {
    const { mode, ctx } = setup();

    handleUnrestrictedCommand("on", ctx, { mode });

    expect(mode.describe()).toBe("own (command), spawned (command)");
    expect(ctx.ui.setStatus).toHaveBeenCalledWith(STATUS_KEY, "unrestricted");
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "unrestricted: own (command), spawned (command)",
      "info",
    );
  });

  it("warns on enabling that config denies no longer hold", () => {
    const { mode, ctx } = setup();

    handleUnrestrictedCommand("on own", ctx, { mode });

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("config denies no longer hold"),
      "warning",
    );
  });

  it("turns one scope off, keeps the rest, and does not warn", () => {
    const { mode, ctx } = setup();
    mode.enable("own", "flag");
    mode.enable("spawned", "flag");

    handleUnrestrictedCommand("off spawned", ctx, { mode });

    expect(mode.describe()).toBe("own (flag)");
    expect(ctx.ui.notify).not.toHaveBeenCalledWith(
      expect.anything(),
      "warning",
    );
  });

  it("turns everything off, the flag's scopes included, and clears the indicator", () => {
    const { mode, ctx } = setup();
    mode.enable("own", "flag");
    mode.enable("spawned", "flag");

    handleUnrestrictedCommand("off", ctx, { mode });

    expect(mode.isActive()).toBe(false);
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith(STATUS_KEY, undefined);
    expect(ctx.ui.notify).toHaveBeenCalledWith("unrestricted: off", "info");
  });

  it("reports the state without changing it", () => {
    const { mode, ctx } = setup();
    mode.enable("own", "flag");

    handleUnrestrictedCommand("", ctx, { mode });

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "unrestricted: own (flag)",
      "info",
    );
    expect(ctx.ui.setStatus).not.toHaveBeenCalled();
  });

  it("warns on an unknown argument and changes nothing", () => {
    const { mode, ctx } = setup();

    handleUnrestrictedCommand("on everything", ctx, { mode });

    expect(mode.isActive()).toBe(false);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining(`Usage: /${UNRESTRICTED_COMMAND}`),
      "warning",
    );
  });
});

describe("registerUnrestrictedCommand", () => {
  it("registers the command in the package's namespace", () => {
    const registerCommand = vi.fn();

    registerUnrestrictedCommand({ registerCommand }, { mode: makeMode() });

    expect(registerCommand).toHaveBeenCalledWith(
      "permission-system:unrestricted",
      expect.objectContaining({ handler: expect.any(Function) }),
    );
  });
});
