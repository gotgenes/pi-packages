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
import type { ConfigRule } from "#src/policy/rule";

vi.mock("@earendil-works/pi-coding-agent", () => ({
  getSettingsListTheme: () => ({}),
}));

interface RecordedSettingsList {
  items: { id: string; currentValue: string }[];
  onChange: (id: string, newValue: string) => void;
  updates: [string, string][];
}

const settingsLists = vi.hoisted((): RecordedSettingsList[] => []);

vi.mock("@earendil-works/pi-tui", () => ({
  SettingsList: class {
    readonly updates: [string, string][] = [];
    constructor(
      readonly items: { id: string; currentValue: string }[],
      _maxVisible: number,
      _theme: unknown,
      readonly onChange: (id: string, newValue: string) => void,
    ) {
      settingsLists.push(this);
    }
    handleInput(): void {}
    updateValue(id: string, newValue: string): void {
      this.updates.push([id, newValue]);
    }
    render(): string[] {
      return [];
    }
    invalidate(): void {}
  },
}));

type Notification = { message: string; level: "info" | "warning" | "error" };

type CommandContextStub = {
  hasUI: boolean;
  ui: {
    notify(message: string, level: "info" | "warning" | "error"): void;
    custom<T>(
      renderer: (...args: unknown[]) => unknown,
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

function createCommandContext(hasUI: boolean): {
  ctx: CommandContextStub;
  notifications: Notification[];
  getCustomCalls(): number;
} {
  const notifications: Notification[] = [];
  let customCalls = 0;

  return {
    ctx: {
      hasUI,
      ui: {
        notify(message: string, level: "info" | "warning" | "error") {
          notifications.push({ message, level });
        },
        async custom<T>(
          renderer: (...args: unknown[]) => unknown,
          _options?: unknown,
        ): Promise<T> {
          customCalls += 1;
          renderer(undefined, undefined, undefined, () => {});
          return undefined as T;
        },
      },
    },
    notifications,
    getCustomCalls: () => customCalls,
  };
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
  rules?: readonly ConfigRule[];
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
    } as never,
    {
      config: options.store,
      configPath: options.configPath ?? "/fake/config.json",
      localConfigPath: options.localConfigPath ?? "/fake/config.local.json",
      getActiveAgentConfigRules: () => options.rules ?? [],
      autoApprove: options.autoApprove ?? makeAutoApprove(),
    },
  );
  expect(registered).toHaveLength(1);
  return registered[0];
}

describe("/permission-system command", () => {
  it("registers under the permission-system name", () => {
    const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
    const { name, definition } = captureCommand({ store });
    expect(name).toBe("permission-system");
    expect(definition.description).toContain("Configure pi-permission-system");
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

    it("lists each config rule with its scope, and a floored rule as floored", async () => {
      const rules: ConfigRule[] = [
        {
          surface: "read",
          pattern: "*",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/g.json" },
        },
        {
          surface: "bash",
          pattern: "rm *",
          action: "ask",
          origin: { layer: "config", scope: "project", file: "/p.json" },
          floor: "fail-closed",
        },
      ];
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { definition } = captureCommand({ store, rules });
      const { ctx, notifications } = createCommandContext(true);

      await definition.handler("show", ctx);

      const msg = lastNotification(notifications).message;
      // The knob summary ahead of it is pinned by its own tests.
      expect(msg).toContain(
        '\n  rules: read=allow (global), bash["rm *"]=ask (project, fail-closed)',
      );
    });

    it("omits the rule summary when no config rule applies", async () => {
      const { store } = makeConfigStore({
        ...DEFAULT_EXTENSION_CONFIG,
        debugLog: true,
      });
      const { definition } = captureCommand({ store });
      const { ctx, notifications } = createCommandContext(true);

      await definition.handler("show", ctx);

      const msg = lastNotification(notifications).message;
      expect(msg).toContain("debugLog=on");
      expect(msg).not.toContain("(global)");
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

      expect(lastNotification(notifications).level).toBe("info");
      expect(lastNotification(notifications).message).toContain(
        "Usage: /permission-system",
      );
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

      expect(lastNotification(notifications).level).toBe("warning");
      expect(lastNotification(notifications).message).toContain(
        "Usage: /permission-system",
      );
    });
  });

  describe("no argument", () => {
    it("refuses without an interactive UI", async () => {
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { definition } = captureCommand({ store });
      const { ctx, notifications, getCustomCalls } =
        createCommandContext(false);

      await definition.handler("", ctx);

      expect(lastNotification(notifications)).toEqual({
        message: "/permission-system requires interactive TUI mode.",
        level: "warning",
      });
      expect(getCustomCalls()).toBe(0);
    });

    it("opens the settings modal", async () => {
      const { store } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { definition } = captureCommand({ store });
      const { ctx, getCustomCalls } = createCommandContext(true);

      await definition.handler("", ctx);

      expect(getCustomCalls()).toBe(1);
    });
  });

  describe("the settings modal", () => {
    async function openModal(
      store: CommandConfigStore,
      autoApprove: SessionAutoApproveToggle = makeAutoApprove(),
    ): Promise<{
      list: RecordedSettingsList;
      ctx: CommandContextStub;
    }> {
      const { definition } = captureCommand({ store, autoApprove });
      const { ctx } = createCommandContext(true);
      settingsLists.length = 0;
      await definition.handler("", ctx);
      expect(settingsLists).toHaveLength(1);
      return { list: settingsLists[0], ctx };
    }

    it("lists auto-approve, then the four knobs, with their current values", async () => {
      const { store } = makeConfigStore({
        ...DEFAULT_EXTENSION_CONFIG,
        debugLog: true,
      });
      const { list } = await openModal(store, makeAutoApprove(true));

      expect(
        list.items.map(({ id, currentValue }) => [id, currentValue]),
      ).toEqual([
        ["autoApprove", "on"],
        ["permissionReviewLog", "on"],
        ["debugLog", "on"],
        ["doublePressToConfirm", "on"],
        ["projectSaveSummary", "on"],
      ]);
    });

    it("turns this session's auto-approve on and off without writing the file", async () => {
      const { store, save } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const autoApprove = makeAutoApprove();
      const { list, ctx } = await openModal(store, autoApprove);

      list.onChange("autoApprove", "on");
      list.onChange("autoApprove", "off");

      expect(autoApprove.setAll.mock.calls).toEqual([
        [true, ctx],
        [false, ctx],
      ]);
      expect(save).not.toHaveBeenCalled();
      expect(list.updates.slice(0, 5)).toEqual([
        ["autoApprove", "on"],
        ["permissionReviewLog", "on"],
        ["debugLog", "off"],
        ["doublePressToConfirm", "on"],
        ["projectSaveSummary", "on"],
      ]);
    });

    it("puts a toggle back when the store refuses the save", async () => {
      const { store, save } = makeConfigStore(DEFAULT_EXTENSION_CONFIG, {
        saves: false,
      });
      const { list } = await openModal(store);

      list.onChange("debugLog", "on");

      expect(save).toHaveBeenCalledTimes(1);
      expect(list.updates).toEqual([
        ["autoApprove", "off"],
        ["permissionReviewLog", "on"],
        ["debugLog", "off"],
        ["doublePressToConfirm", "on"],
        ["projectSaveSummary", "on"],
      ]);
    });

    it("saves a toggled knob and re-syncs the list from the store", async () => {
      const { store, save } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { list, ctx } = await openModal(store);

      list.onChange("debugLog", "on");

      expect(save).toHaveBeenCalledWith({ debugLog: true }, ctx);
      expect(list.updates).toEqual([
        ["autoApprove", "off"],
        ["permissionReviewLog", "on"],
        ["debugLog", "on"],
        ["doublePressToConfirm", "on"],
        ["projectSaveSummary", "on"],
      ]);
    });

    it("saves none of the knobs it was not asked to change", async () => {
      // The store's current config is merged: a trusted project may have set
      // debugLog, and a toggle must not copy that into the global file.
      const { store, save } = makeConfigStore({
        ...DEFAULT_EXTENSION_CONFIG,
        debugLog: true,
      });
      const { list, ctx } = await openModal(store);

      list.onChange("doublePressToConfirm", "off");

      expect(save).toHaveBeenCalledExactlyOnceWith(
        { doublePressToConfirm: false },
        ctx,
      );
    });

    it("turns the project save summary off, saving only that knob", async () => {
      const { store, save } = makeConfigStore(DEFAULT_EXTENSION_CONFIG);
      const { list, ctx } = await openModal(store);

      list.onChange("projectSaveSummary", "off");

      expect(save).toHaveBeenCalledExactlyOnceWith(
        { projectSaveSummary: false },
        ctx,
      );
    });
  });
});
