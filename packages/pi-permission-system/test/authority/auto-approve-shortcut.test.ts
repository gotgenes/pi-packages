import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { AutoApproval } from "#src/authority/auto-approval";
import type { AutoApproveCommandController } from "#src/authority/auto-approve-command";
import {
  AUTO_APPROVE_KEYBINDING_ID,
  DEFAULT_AUTO_APPROVE_SHORTCUT,
  isKeyId,
  registerAutoApproveShortcut,
  resolveAutoApproveShortcut,
  toggleAutoApprove,
} from "#src/authority/auto-approve-shortcut";

// ── helpers ────────────────────────────────────────────────────────────────

const temporaryDirectories: string[] = [];

function makeKeybindingsPath(): string {
  const directory = mkdtempSync(join(tmpdir(), "pi-permission-keybindings-"));
  temporaryDirectories.push(directory);
  return join(directory, "keybindings.json");
}

function writeKeybindings(text: string): string {
  const path = makeKeybindingsPath();
  writeFileSync(path, text);
  return path;
}

function writeBinding(value: unknown): string {
  return writeKeybindings(
    JSON.stringify({ [AUTO_APPROVE_KEYBINDING_ID]: value }),
  );
}

function setup(adjudicatesLocally = true) {
  const approval = new AutoApproval();
  const ctx = { ui: { notify: vi.fn(), setStatus: vi.fn() } };
  const controller: AutoApproveCommandController = {
    approval,
    role: { adjudicatesLocally: () => adjudicatesLocally },
  };
  return { approval, ctx, controller };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

// ── isKeyId ────────────────────────────────────────────────────────────────

describe("isKeyId", () => {
  it.each([
    "ctrl+alt+y",
    "y",
    "f9",
    "alt+-",
    "ctrl+alt+pageUp",
    "+",
    "ctrl++",
    "ctrl+shift+alt+super+y",
  ])("accepts %j", (value) => {
    expect(isKeyId(value)).toBe(true);
  });

  it.each([
    "Ctrl+Alt+Y",
    "ctrl+ctrl+y",
    "ctrl+",
    "",
    "ctrl+nosuchkey",
    "ctrl+alt+y+z",
    "ctrl shift y",
    "ctrl+alt+",
  ])("rejects %j", (value) => {
    expect(isKeyId(value)).toBe(false);
  });
});

// ── resolveAutoApproveShortcut ─────────────────────────────────────────────

describe("resolveAutoApproveShortcut", () => {
  it("uses the default when the file is absent", () => {
    expect(resolveAutoApproveShortcut(makeKeybindingsPath())).toEqual({
      key: DEFAULT_AUTO_APPROVE_SHORTCUT,
    });
  });

  it("falls back with a notice when the file cannot be read", () => {
    const path = makeKeybindingsPath();
    mkdirSync(path);

    const resolution = resolveAutoApproveShortcut(path);

    expect(resolution.key).toBe(DEFAULT_AUTO_APPROVE_SHORTCUT);
    expect(resolution.notice).toContain(path);
    expect(resolution.notice).toContain(DEFAULT_AUTO_APPROVE_SHORTCUT);
  });

  it("falls back with a notice when the file is not JSON", () => {
    const resolution = resolveAutoApproveShortcut(writeKeybindings("{ nope"));

    expect(resolution.key).toBe(DEFAULT_AUTO_APPROVE_SHORTCUT);
    expect(resolution.notice).toContain("not valid JSON");
  });

  it("falls back with a notice when the root is not an object", () => {
    const resolution = resolveAutoApproveShortcut(writeKeybindings("[]"));

    expect(resolution.key).toBe(DEFAULT_AUTO_APPROVE_SHORTCUT);
    expect(resolution.notice).toContain("not a JSON object");
  });

  it("uses the default in silence when the binding is absent", () => {
    const path = writeKeybindings(
      JSON.stringify({ "app.model.select": "ctrl+l" }),
    );

    expect(resolveAutoApproveShortcut(path)).toEqual({
      key: DEFAULT_AUTO_APPROVE_SHORTCUT,
    });
  });

  it("uses a valid binding", () => {
    expect(resolveAutoApproveShortcut(writeBinding("f9"))).toEqual({
      key: "f9",
    });
  });

  it("uses the first entry of a list", () => {
    expect(
      resolveAutoApproveShortcut(writeBinding(["f9", "ctrl+alt+y"])),
    ).toEqual({ key: "f9" });
  });

  it("uses the default in silence when the list is empty", () => {
    expect(resolveAutoApproveShortcut(writeBinding([]))).toEqual({
      key: DEFAULT_AUTO_APPROVE_SHORTCUT,
    });
  });

  it("falls back with a notice for a key that is not a key identifier", () => {
    const resolution = resolveAutoApproveShortcut(writeBinding("Ctrl+Alt+Y"));

    expect(resolution.key).toBe(DEFAULT_AUTO_APPROVE_SHORTCUT);
    expect(resolution.notice).toContain(AUTO_APPROVE_KEYBINDING_ID);
    expect(resolution.notice).toContain("not a key identifier");
  });

  it("falls back with a notice for a value that is not a string", () => {
    const resolution = resolveAutoApproveShortcut(writeBinding(13));

    expect(resolution.key).toBe(DEFAULT_AUTO_APPROVE_SHORTCUT);
    expect(resolution.notice).toContain("neither a key identifier");
  });

  it("does not consult a second entry when the first is unusable", () => {
    const resolution = resolveAutoApproveShortcut(
      writeBinding(["nope!!", "f9"]),
    );

    expect(resolution.key).toBe(DEFAULT_AUTO_APPROVE_SHORTCUT);
    expect(resolution.notice).toContain("first entry");
  });
});

// ── toggleAutoApprove ──────────────────────────────────────────────────────

describe("toggleAutoApprove", () => {
  it("turns the own and forwarded scopes on, shows the indicator, and says so", () => {
    const { approval, ctx, controller } = setup();

    toggleAutoApprove(ctx, controller);

    expect(approval.describe()).toBe("own (shortcut), forwarded (shortcut)");
    expect(ctx.ui.setStatus).toHaveBeenCalledWith(
      "pi-permission-system",
      "auto-approve",
    );
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "auto-approve: own (shortcut), forwarded (shortcut)",
      "info",
    );
  });

  it("turns every scope off when anything is on, the flag's included", () => {
    const { approval, ctx, controller } = setup();
    approval.enable({ kind: "own" }, "flag");

    toggleAutoApprove(ctx, controller);

    expect(approval.isActive()).toBe(false);
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith(
      "pi-permission-system",
      undefined,
    );
  });

  it("toggles back off", () => {
    const { approval, ctx, controller } = setup();
    toggleAutoApprove(ctx, controller);

    toggleAutoApprove(ctx, controller);

    expect(approval.describe()).toBe("off");
  });

  it("warns that a relaying session's own auto-approve does not apply", () => {
    const { approval, ctx, controller } = setup(false);

    toggleAutoApprove(ctx, controller);

    expect(approval.isActive()).toBe(true);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("relays its asks"),
      "warning",
    );
  });
});

// ── registerAutoApproveShortcut ────────────────────────────────────────────

describe("registerAutoApproveShortcut", () => {
  it("registers the resolved key and toggles when it is pressed", () => {
    const registerShortcut = vi.fn();
    const { approval, ctx, controller } = setup();

    registerAutoApproveShortcut(
      { registerShortcut },
      controller,
      writeBinding("f9"),
    );

    expect(registerShortcut).toHaveBeenCalledWith(
      "f9",
      expect.objectContaining({
        description: expect.any(String),
        handler: expect.any(Function),
      }),
    );
    const options = registerShortcut.mock.calls[0]?.[1] as {
      handler: (ctx: unknown) => void;
    };
    options.handler(ctx);
    expect(approval.isActive()).toBe(true);
  });

  it("registers the default key and reports the fallback once", () => {
    const registerShortcut = vi.fn();
    const { ctx, controller } = setup();

    const shortcut = registerAutoApproveShortcut(
      { registerShortcut },
      controller,
      writeBinding("Ctrl+Alt+Y"),
    );

    expect(registerShortcut).toHaveBeenCalledWith(
      DEFAULT_AUTO_APPROVE_SHORTCUT,
      expect.anything(),
    );

    shortcut.reportFallback(ctx);
    shortcut.reportFallback(ctx);

    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining(AUTO_APPROVE_KEYBINDING_ID),
      "warning",
    );
  });

  it("reports nothing when the binding was usable", () => {
    const { ctx, controller } = setup();

    const shortcut = registerAutoApproveShortcut(
      { registerShortcut: vi.fn() },
      controller,
      writeBinding("f9"),
    );

    shortcut.reportFallback(ctx);

    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("reports nothing when the file is absent", () => {
    const { ctx, controller } = setup();

    const shortcut = registerAutoApproveShortcut(
      { registerShortcut: vi.fn() },
      controller,
      makeKeybindingsPath(),
    );

    shortcut.reportFallback(ctx);

    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });
});
