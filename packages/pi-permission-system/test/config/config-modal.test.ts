import type { Component } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import {
  registerPermissionSystemCommand,
  type SessionAutoApproveToggle,
} from "#src/config/config-modal";
import type { CommandConfigStore } from "#src/config/config-store";
import {
  DEFAULT_EXTENSION_CONFIG,
  type PermissionSystemExtensionConfig,
  type RuntimeKnobValues,
} from "#src/config/extension-config";

const DOWN = "\u001b[B";
const UP = "\u001b[A";
const ESCAPE = "\u001b";
const PLAIN_THEME = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
};

type Notification = { message: string; level: "info" | "warning" | "error" };

type CommandContextStub = {
  hasUI: boolean;
  ui: {
    notify(message: string, level: "info" | "warning" | "error"): void;
    custom<T>(
      renderer: (...args: unknown[]) => Component,
      options?: unknown,
    ): Promise<T>;
  };
};

interface CommandDefinition {
  description: string;
  getArgumentCompletions?: (
    argumentPrefix: string,
  ) => Array<{ value: string; label: string; description?: string }> | null;
  handler: (args: string, ctx: CommandContextStub) => Promise<void>;
}

function createCommandContext(hasUI: boolean, keys: string[] = []) {
  const notifications: Notification[] = [];
  const mounts: unknown[] = [];
  const lines: string[] = [];
  const ctx: CommandContextStub = {
    hasUI,
    ui: {
      notify(message, level) {
        notifications.push({ message, level });
      },
      custom<T>(
        renderer: (...args: unknown[]) => Component,
        options?: unknown,
      ) {
        mounts.push(options);
        return new Promise<T>((resolve) => {
          const modal = renderer(
            { terminal: { rows: 24 } },
            PLAIN_THEME,
            undefined,
            resolve,
          );
          for (const key of keys) modal.handleInput?.(key);
          lines.push(...modal.render(86));
          modal.handleInput?.(ESCAPE);
        });
      },
    },
  };
  return { ctx, notifications, mounts, lines };
}

function lastNotification(notifications: Notification[]): Notification {
  return notifications[notifications.length - 1];
}

/**
 * A store that keeps the knobs it is told to save, or, with `saves: false`,
 * one whose every save is refused: it reports `false` and changes nothing.
 */
function makeConfigStore(
  initial: PermissionSystemExtensionConfig,
  { saves = true }: { saves?: boolean } = {},
) {
  let config = { ...initial };
  const save = vi.fn((knobs: Partial<RuntimeKnobValues>): boolean => {
    if (saves) config = { ...config, ...knobs };
    return saves;
  });
  const store: CommandConfigStore = { current: () => config, save };
  return { store, save };
}

/** A session auto-approve toggle that remembers what it was told. */
function makeAutoApprove(initial = false) {
  let active = initial;
  return {
    isActive: () => active,
    describe: () => (active ? "own (command), forwarded (command)" : "off"),
    setAll: vi.fn((on: boolean): void => {
      active = on;
    }),
  };
}

/** Register the command against a recorder and return what was registered. */
function captureCommand(options: {
  store: CommandConfigStore;
  configPath?: string;
  localConfigPath?: string;
  autoApprove?: SessionAutoApproveToggle;
}): { name: string; definition: CommandDefinition } {
  const registered: { name: string; definition: CommandDefinition }[] = [];
  registerPermissionSystemCommand(
    {
      registerCommand(name: string, definition: CommandDefinition) {
        registered.push({ name, definition });
      },
    },
    {
      config: options.store,
      configPath: options.configPath ?? "/fake/config.json",
      localConfigPath: options.localConfigPath ?? "/fake/config.local.json",
      autoApprove: options.autoApprove ?? makeAutoApprove(),
    },
  );
  expect(registered).toHaveLength(1);
  return registered[0];
}

const USAGE =
  "Usage: /permission-system:settings [show|path|reset|help] (or run /permission-system:settings with no arguments to open the settings modal)";

describe("/permission-system:settings command", () => {
  it("registers in the package's namespace, its description leading with the syntax", () => {
    const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
    const { name, definition } = captureCommand({ store });
    expect(name).toBe("permission-system:settings");
    expect(definition.description).toBe(
      "[show|path|reset|help] — configure logging, the permission dialog, and this session's auto-approve",
    );
  });

  describe("argument completions", () => {
    it("expose the top-level config actions, filtered by prefix", () => {
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { definition } = captureCommand({ store });

      expect(definition.getArgumentCompletions).toBeTypeOf("function");
      const topLevel = definition.getArgumentCompletions?.("");
      expect(topLevel?.map((item) => item.value)).toEqual([
        "show",
        "path",
        "reset",
        "help",
      ]);
      expect(
        definition.getArgumentCompletions?.("pa")?.map((item) => item.value),
      ).toEqual(["path"]);
      expect(definition.getArgumentCompletions?.("path extra")).toBe(null);
      expect(definition.getArgumentCompletions?.("zzz")).toBe(null);
    });
  });

  describe("show", () => {
    it("summarizes the runtime knobs and this session's auto-approve", async () => {
      const { store } = makeConfigStore({
        ...DEFAULT_EXTENSION_CONFIG,
        debugLog: true,
        permissionReviewLog: false,
        doublePressToConfirm: false,
      });
      const { definition } = captureCommand({
        store,
        autoApprove: makeAutoApprove(true),
      });
      const { ctx, notifications } = createCommandContext(true);

      await definition.handler("show", ctx);

      expect(lastNotification(notifications)).toEqual({
        message:
          "permission-system: permissionReviewLog=off, debugLog=on, doublePressToConfirm=off, projectSaveSummary=on, autoApprove=own (command), forwarded (command)",
        level: "info",
      });
    });
  });

  describe("path", () => {
    it("names the global config file and the file settings are saved to", async () => {
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { definition } = captureCommand({
        store,
        configPath: "/agent/config.json",
        localConfigPath: "/agent/config.local.json",
      });
      const { ctx, notifications } = createCommandContext(true);

      await definition.handler("path", ctx);

      expect(lastNotification(notifications)).toEqual({
        message:
          "permission-system config: /agent/config.json\nsettings saved to: /agent/config.local.json",
        level: "info",
      });
    });
  });

  describe("help", () => {
    it("shows the usage", async () => {
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { definition } = captureCommand({ store });
      const { ctx, notifications } = createCommandContext(true);

      await definition.handler("help", ctx);

      expect(lastNotification(notifications)).toEqual({
        message: USAGE,
        level: "info",
      });
    });
  });

  describe("reset", () => {
    it("saves the default knobs and says so", async () => {
      const { store, save } = makeConfigStore({
        ...DEFAULT_EXTENSION_CONFIG,
        debugLog: true,
        permissionReviewLog: false,
        doublePressToConfirm: false,
      });
      const { definition } = captureCommand({ store });
      const { ctx, notifications } = createCommandContext(true);

      await definition.handler("reset", ctx);

      expect(save).toHaveBeenCalledWith(DEFAULT_EXTENSION_CONFIG, ctx);
      expect(store.current()).toEqual(DEFAULT_EXTENSION_CONFIG);
      expect(lastNotification(notifications)).toEqual({
        message: "Permission system settings reset to defaults.",
        level: "info",
      });
    });

    it("does not claim a reset the store did not save", async () => {
      const { store, save } = makeConfigStore(
        { ...DEFAULT_EXTENSION_CONFIG, debugLog: true },
        { saves: false },
      );
      const { definition } = captureCommand({ store });
      const { ctx, notifications } = createCommandContext(true);

      await definition.handler("reset", ctx);

      expect(save).toHaveBeenCalledWith(DEFAULT_EXTENSION_CONFIG, ctx);
      expect(notifications).toEqual([]);
    });
  });

  describe("an unknown argument", () => {
    it("warns with the usage", async () => {
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { definition } = captureCommand({ store });
      const { ctx, notifications } = createCommandContext(true);

      await definition.handler("unknown", ctx);

      expect(lastNotification(notifications)).toEqual({
        message: USAGE,
        level: "warning",
      });
    });
  });

  describe("no argument", () => {
    it("refuses without an interactive UI", async () => {
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { definition } = captureCommand({ store });
      const { ctx, notifications, mounts } = createCommandContext(false);

      await definition.handler("", ctx);

      expect(lastNotification(notifications)).toEqual({
        message: "/permission-system:settings requires interactive TUI mode.",
        level: "warning",
      });
      expect(mounts).toEqual([]);
    });
  });

  describe("the settings modal", () => {
    async function openModal(
      store: CommandConfigStore,
      keys: string[],
      autoApprove: SessionAutoApproveToggle = makeAutoApprove(),
    ) {
      const { definition } = captureCommand({ store, autoApprove });
      const ui = createCommandContext(true, keys);
      await definition.handler("", ui.ctx);
      return ui;
    }

    it("opens a centered, framed overlay with auto-approve followed by the four current settings", async () => {
      const { store } = makeConfigStore({
        ...DEFAULT_EXTENSION_CONFIG,
        debugLog: true,
        permissionReviewLog: false,
      });
      const { mounts, lines } = await openModal(
        store,
        [],
        makeAutoApprove(true),
      );
      expect(mounts).toEqual([
        {
          overlay: true,
          overlayOptions: {
            anchor: "center",
            width: 86,
            maxHeight: "85%",
            margin: 1,
          },
        },
      ]);
      expect(lines[2].trim()).toMatch(/^│ +Permission system · Settings +│$/);
      expect(
        lines.slice(4, 9).map((line) => line.trim().replace(/ +/g, " ")),
      ).toEqual([
        "│ › Auto-approve (this session) on │",
        "│ Permission review log off │",
        "│ Debug logging on │",
        "│ Double-press to confirm on │",
        "│ Project save summary on │",
      ]);
    });

    it("turns this session's auto-approve on and off without writing the file", async () => {
      const { store, save } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const autoApprove = makeAutoApprove();
      const { ctx } = await openModal(store, [" ", " "], autoApprove);
      expect(autoApprove.setAll.mock.calls).toEqual([
        [true, ctx],
        [false, ctx],
      ]);
      expect(save).not.toHaveBeenCalled();
    });

    it("refreshes the session toggle from its actual state after a change", async () => {
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const autoApprove = makeAutoApprove();
      autoApprove.setAll.mockImplementationOnce(() => {});
      const { ctx, lines } = await openModal(store, [" "], autoApprove);
      expect(autoApprove.setAll).toHaveBeenCalledExactlyOnceWith(true, ctx);
      expect(lines.find((line) => line.includes("›"))).toMatch(
        /› Auto-approve \(this session\) +off /,
      );
    });

    it("restores the displayed value after the store refuses a save", async () => {
      const { store, save } = makeConfigStore(DEFAULT_EXTENSION_CONFIG, {
        saves: false,
      });
      const { ctx, lines } = await openModal(store, [DOWN, DOWN, " "]);
      expect(save).toHaveBeenCalledExactlyOnceWith({ debugLog: true }, ctx);
      expect(lines.find((line) => line.includes("›"))).toMatch(
        /› Debug logging +off /,
      );
    });

    it("shows the project's effective value after a successful global save", async () => {
      const { store, save } = makeConfigStore({
        ...DEFAULT_EXTENSION_CONFIG,
        debugLog: true,
      });
      // The global write succeeds, but the project still overrides it.
      save.mockReturnValueOnce(true);
      const { ctx, lines } = await openModal(store, [DOWN, DOWN, " "]);
      expect(save).toHaveBeenCalledExactlyOnceWith({ debugLog: false }, ctx);
      expect(lines.find((line) => line.includes("›"))).toMatch(
        /› Debug logging +on /,
      );
    });

    // The merged config may contain project overrides. Save only the selected knob.
    it.each([
      { keys: [DOWN], knob: "permissionReviewLog" },
      { keys: [DOWN, DOWN], knob: "debugLog" },
      { keys: [UP, UP], knob: "doublePressToConfirm" },
      { keys: [UP], knob: "projectSaveSummary" },
    ])("saves only $knob", async ({ keys, knob }) => {
      const { store, save } = makeConfigStore({
        ...DEFAULT_EXTENSION_CONFIG,
        debugLog: true,
      });
      const { ctx, lines } = await openModal(store, [...keys, "\r"]);
      expect(save).toHaveBeenCalledExactlyOnceWith({ [knob]: false }, ctx);
      expect(lines.find((line) => line.includes("›"))).toMatch(/ off +│/);
    });
  });
});
