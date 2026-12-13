import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── Module mocks (hoisted) ─────────────────────────────────────────────────

const {
  mockLoadAndMergeConfigs,
  mockBuildResolvedConfigLogEntry,
  mockLoadUnifiedConfig,
} = vi.hoisted(() => ({
  mockLoadAndMergeConfigs: vi.fn(),
  mockBuildResolvedConfigLogEntry: vi.fn(),
  mockLoadUnifiedConfig: vi.fn(),
}));

// Only the merge is replaced: `save()` reads the global file through the real
// loader, against the real temporary directory each test stages.
// The post-write read-back is spied rather than replaced, so a test can make
// one save's read-back fail while every other read stays real.
vi.mock("#src/config/config-loader", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#src/config/config-loader")>();
  mockLoadUnifiedConfig.mockImplementation(actual.loadUnifiedConfig);
  return {
    ...actual,
    loadAndMergeConfigs: mockLoadAndMergeConfigs,
    loadUnifiedConfig: mockLoadUnifiedConfig,
  };
});

vi.mock("#src/config/config-reporter", () => ({
  buildResolvedConfigLogEntry: mockBuildResolvedConfigLogEntry,
}));

// ── Imports ────────────────────────────────────────────────────────────────

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  foldDeclaredCommandEffects,
  NO_DECLARED_COMMAND_EFFECTS,
} from "#src/config/command-effects-config";
import { ConfigFileReader } from "#src/config/config-file-reader";
import type { MergedConfigResult } from "#src/config/config-loader";
import {
  getGlobalConfigDir,
  getGlobalLocalConfigPath,
  getLegacyGlobalPolicyPath,
  getProjectConfigPath,
} from "#src/config/config-paths";
import {
  ConfigStore,
  type ConfigStoreDeps,
  type ResolvedPolicyPathProvider,
} from "#src/config/config-store";
import { DEFAULT_EXTENSION_CONFIG } from "#src/config/extension-config";
import type { ResolvedPolicyPaths } from "#src/config/policy-loader";
import {
  advanceStamp,
  createTmpFixture,
  type TmpFixture,
} from "#test/helpers/tmp-fixture";

// ── Helpers ────────────────────────────────────────────────────────────────

function makePolicyPathProvider(): ResolvedPolicyPathProvider {
  return {
    getResolvedPolicyPaths: vi.fn(
      (): ResolvedPolicyPaths => [
        { name: "global", path: "/agent/config.json", exists: false },
        { name: "project", path: null, exists: false },
        { name: "agent", path: "/agent/agents", exists: false },
        { name: "project-agent", path: null, exists: false },
      ],
    ),
  };
}

function makeLogger() {
  return {
    debug: vi.fn<(event: string, details?: Record<string, unknown>) => void>(),
    review: vi.fn<(event: string, details?: Record<string, unknown>) => void>(),
  };
}

function makeCommandCtx(
  overrides: Partial<ExtensionCommandContext> = {},
): ExtensionCommandContext {
  return {
    cwd: "/test/project",
    ui: { notify: vi.fn(), setStatus: vi.fn() },
    ...overrides,
  } as unknown as ExtensionCommandContext;
}

/** What a mocked `loadAndMergeConfigs` returns: a clean, default load unless overridden. */
function mergeResult(
  overrides: Partial<MergedConfigResult> = {},
): MergedConfigResult {
  return {
    merged: { ...DEFAULT_EXTENSION_CONFIG },
    declaredCommandEffects: NO_DECLARED_COMMAND_EFFECTS,
    issues: [],
    sources: [],
    ...overrides,
  };
}

/** What a save wrote: the global machine-local file, parsed. */
function readSavedConfig(agentDir: string): unknown {
  return JSON.parse(readFileSync(getGlobalLocalConfigPath(agentDir), "utf-8"));
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe("ConfigStore", () => {
  let fixture: TmpFixture;
  let agentDir: string;

  function makeStore(overrides: Partial<ConfigStoreDeps> = {}): {
    store: ConfigStore;
    logger: ReturnType<typeof makeLogger>;
    configFiles: ConfigFileReader;
  } {
    const logger = makeLogger();
    const configFiles = new ConfigFileReader();
    const deps: ConfigStoreDeps = {
      agentDir,
      configFiles,
      policyPaths: makePolicyPathProvider(),
      coreCommandWords: new Set(["sed"]),
      wrapperCommandWords: new Set(["xargs"]),
      logger,
      ...overrides,
    };
    return { store: new ConfigStore(deps), logger, configFiles };
  }

  function writeGlobalConfig(content: string): string {
    return fixture.file(getGlobalConfigDir(agentDir), "config.json", content);
  }

  /** Stage the file a save writes: the global `config.local.json`. */
  function writeSavedConfig(content: string): string {
    return fixture.file(
      getGlobalConfigDir(agentDir),
      "config.local.json",
      content,
    );
  }

  beforeEach(() => {
    fixture = createTmpFixture();
    agentDir = fixture.dir("config-store-agent-");
    mockLoadAndMergeConfigs.mockReset().mockReturnValue(mergeResult());
    mockBuildResolvedConfigLogEntry
      .mockReset()
      .mockReturnValue({ resolved: true });
  });

  afterEach(() => {
    fixture.cleanup();
  });

  // ── current() ─────────────────────────────────────────────────────────

  describe("current()", () => {
    it("returns DEFAULT_EXTENSION_CONFIG before any refresh", () => {
      const { store } = makeStore();
      expect(store.current()).toEqual(DEFAULT_EXTENSION_CONFIG);
    });

    it("is typed read-only, so a write into the shared parse fails to compile", () => {
      // Never called: the claims are the `@ts-expect-error` directives, which
      // `tsc` reports as unused if a write here ever compiles.
      const writeInto = (store: ConfigStore): void => {
        const config = store.current();
        // @ts-expect-error the authorizer chain is the cached parse's array
        config.authorizerChain?.push("judge");
        if (config.shellTools) {
          // @ts-expect-error a shellTools entry is the cached parse's object
          config.shellTools.exec_command = { commandArgument: "cmd" };
        }
        for (const { entry } of Object.values(store.declaredCommandEffects())) {
          // @ts-expect-error a commandEffects entry is the cached parse's object
          entry.effects = "read";
        }
      };
      expect(writeInto).toBeTypeOf("function");
    });
  });

  // ── getConfigIssues() ─────────────────────────────────────────────────

  describe("getConfigIssues()", () => {
    it("answers empty before any refresh", () => {
      const { store } = makeStore();
      expect(store.getConfigIssues()).toEqual([]);
    });

    it("answers the issues the last load produced", () => {
      const { store } = makeStore();
      mockLoadAndMergeConfigs.mockReturnValue(
        mergeResult({
          issues: ["first issue", "second issue"],
        }),
      );
      store.refresh("/test/project", true);
      expect(store.getConfigIssues()).toEqual(["first issue", "second issue"]);
    });

    it("answers empty again once a reload finds the config clean", () => {
      const { store } = makeStore();
      mockLoadAndMergeConfigs.mockReturnValue(
        mergeResult({
          issues: ["transient issue"],
        }),
      );
      store.refresh("/test/project", true);
      mockLoadAndMergeConfigs.mockReturnValue(mergeResult());
      store.refresh("/test/project", true);
      expect(store.getConfigIssues()).toEqual([]);
    });

    it("appends a declaration the pure-reader core shadows", () => {
      const { store } = makeStore();
      mockLoadAndMergeConfigs.mockReturnValue(
        mergeResult({
          declaredCommandEffects: foldDeclaredCommandEffects(
            NO_DECLARED_COMMAND_EFFECTS,
            {
              sed: { effects: "read" },
              xargs: { effects: "read" },
              git: { effects: "read" },
            },
            "global",
          ),
          issues: ["first issue"],
        }),
      );
      store.refresh("/test/project", true);
      expect(store.getConfigIssues()).toEqual([
        "first issue",
        "commandEffects declares 'sed', a pure-reader core command. The core decides its effects, so the declaration is ignored; remove it.",
        "commandEffects declares 'xargs', a wrapper. A declaration describes a command's own arguments, never the command a wrapper runs, so it is ignored; remove it.",
      ]);
    });
  });

  // ── refresh() ─────────────────────────────────────────────────────────

  describe("refresh()", () => {
    it("uses the passed cwd for loadAndMergeConfigs and includes the project scope when trusted", () => {
      const { store, configFiles } = makeStore();
      store.refresh("/my/project", true);
      expect(mockLoadAndMergeConfigs).toHaveBeenCalledWith(
        configFiles,
        agentDir,
        "/my/project",
        { includeProjectScope: true },
      );
    });

    it("withholds the project scope when the project is untrusted", () => {
      const { store, configFiles } = makeStore();
      store.refresh("/my/project", false);
      expect(mockLoadAndMergeConfigs).toHaveBeenCalledWith(
        configFiles,
        agentDir,
        "/my/project",
        { includeProjectScope: false },
      );
    });

    it("uses empty string cwd when no cwd is provided", () => {
      const { store, configFiles } = makeStore();
      store.refresh(undefined, true);
      expect(mockLoadAndMergeConfigs).toHaveBeenCalledWith(
        configFiles,
        agentDir,
        "",
        { includeProjectScope: true },
      );
    });

    it("updates current() with normalized merged result", () => {
      const { store } = makeStore();
      mockLoadAndMergeConfigs.mockReturnValue(
        mergeResult({
          merged: {
            debugLog: true,
            permissionReviewLog: false,
            yoloMode: false,
          },
        }),
      );
      store.refresh(undefined, true);
      expect(store.current().debugLog).toBe(true);
      expect(store.current().permissionReviewLog).toBe(false);
    });

    it("writes config.loaded debug log", () => {
      const { store, logger } = makeStore();
      store.refresh(undefined, true);
      expect(logger.debug).toHaveBeenCalledWith(
        "config.loaded",
        expect.objectContaining({ debugLog: false }),
      );
    });

    // `config.loaded` is the durable record of what the load found, for
    // whoever is diagnosing after the fact. The operator-facing notification
    // is `ConfigIssueReporter`'s job; this field is not.
    it("records the issues on config.loaded as one joined string", () => {
      const { store, logger } = makeStore();
      mockLoadAndMergeConfigs.mockReturnValue(
        mergeResult({
          issues: ["first issue", "second issue"],
        }),
      );
      store.refresh(undefined, true);
      expect(logger.debug).toHaveBeenCalledWith(
        "config.loaded",
        expect.objectContaining({ warning: "first issue\nsecond issue" }),
      );
    });

    it("records a null warning on config.loaded when the config is clean", () => {
      const { store, logger } = makeStore();
      store.refresh(undefined, true);
      expect(logger.debug).toHaveBeenCalledWith(
        "config.loaded",
        expect.objectContaining({ warning: null }),
      );
    });

    it("carries piInfrastructureReadPaths from merged config into current()", () => {
      const { store } = makeStore();
      mockLoadAndMergeConfigs.mockReturnValue(
        mergeResult({
          merged: { piInfrastructureReadPaths: ["/extra/path"] },
        }),
      );
      store.refresh(undefined, true);
      expect(store.current().piInfrastructureReadPaths).toEqual([
        "/extra/path",
      ]);
    });
  });

  // ── declaredCommandEffects() ──────────────────────────────────────────

  describe("declaredCommandEffects()", () => {
    const declared = foldDeclaredCommandEffects(
      NO_DECLARED_COMMAND_EFFECTS,
      { git: { subcommands: { log: "read" } } },
      "project",
    );

    it("answers none before any refresh", () => {
      const { store } = makeStore();
      expect(store.declaredCommandEffects()).toBe(NO_DECLARED_COMMAND_EFFECTS);
    });

    it("answers what the last refresh loaded", () => {
      const { store } = makeStore();
      mockLoadAndMergeConfigs.mockReturnValue(
        mergeResult({
          declaredCommandEffects: declared,
        }),
      );
      store.refresh("/test/project", true);
      expect(store.declaredCommandEffects()).toBe(declared);
    });

    it("survives a save", () => {
      const { store } = makeStore();
      mockLoadAndMergeConfigs.mockReturnValue(
        mergeResult({
          declaredCommandEffects: declared,
        }),
      );
      store.refresh("/test/project", true);
      store.save(
        { ...DEFAULT_EXTENSION_CONFIG, debugLog: true },
        makeCommandCtx(),
      );
      expect(readSavedConfig(agentDir)).toEqual(
        expect.objectContaining({ debugLog: true }),
      );
      expect(store.declaredCommandEffects()).toBe(declared);
    });
  });

  // ── save() ─────────────────────────────────────────────────────────────

  describe("save()", () => {
    describe("when the write lands", () => {
      it("writes the knobs to the global local file and reports it saved", () => {
        const { store } = makeStore();
        const saved = store.save(
          { ...DEFAULT_EXTENSION_CONFIG, debugLog: true },
          makeCommandCtx(),
        );
        expect(saved).toBe(true);
        expect(readSavedConfig(agentDir)).toEqual({
          debugLog: true,
          permissionReviewLog: true,
          doublePressToConfirm: true,
          projectSaveSummary: true,
        });
      });

      it("leaves the global config.json byte-identical", () => {
        const original = '{\n  // mine\n  "debugLog": false\n}\n';
        const path = writeGlobalConfig(original);
        const { store } = makeStore();

        store.save({ debugLog: true }, makeCommandCtx());

        expect(readFileSync(path, "utf-8")).toBe(original);
        expect(readSavedConfig(agentDir)).toEqual({ debugLog: true });
      });

      it("keeps the keys of a valid existing file that it does not set", () => {
        writeSavedConfig(
          JSON.stringify({
            permission: { bash: { "rm *": "deny" } },
            piInfrastructureReadPaths: ["/extra/path"],
            toolInputPreviewMaxLength: 800,
          }),
        );
        const { store } = makeStore();
        store.save(
          { ...DEFAULT_EXTENSION_CONFIG, debugLog: true },
          makeCommandCtx(),
        );
        expect(readSavedConfig(agentDir)).toEqual({
          permission: { bash: { "rm *": "deny" } },
          piInfrastructureReadPaths: ["/extra/path"],
          toolInputPreviewMaxLength: 800,
          debugLog: true,
          permissionReviewLog: true,
          doublePressToConfirm: true,
          projectSaveSummary: true,
        });
      });

      it("writes only the knobs it is given, keeping the file's others", () => {
        writeSavedConfig(JSON.stringify({ permissionReviewLog: false }));
        const { store } = makeStore();

        store.save({ debugLog: true }, makeCommandCtx());

        expect(readSavedConfig(agentDir)).toEqual({
          debugLog: true,
          permissionReviewLog: false,
        });
      });

      it("writes the config.saved debug log", () => {
        const { store, logger } = makeStore();
        store.save({ ...DEFAULT_EXTENSION_CONFIG }, makeCommandCtx());
        expect(logger.debug).toHaveBeenCalledWith(
          "config.saved",
          expect.objectContaining({ debugLog: false }),
        );
      });
    });

    describe("when the write fails", () => {
      it("notifies an error and leaves current() and the log alone", () => {
        // An agent dir that is a regular file: creating the config directory
        // beneath it fails with ENOTDIR.
        agentDir = fixture.file(fixture.dir(), "not-a-directory");
        const mockNotify = vi.fn();
        const ctx = makeCommandCtx({ ui: { notify: mockNotify } as never });
        const { store, logger } = makeStore();
        const saved = store.save(
          { ...DEFAULT_EXTENSION_CONFIG, debugLog: true },
          ctx,
        );
        expect(saved).toBe(false);
        expect(mockNotify).toHaveBeenCalledWith(
          expect.stringContaining("Failed to save"),
          "error",
        );
        expect(store.current()).toEqual(DEFAULT_EXTENSION_CONFIG);
        expect(logger.debug).not.toHaveBeenCalledWith(
          "config.saved",
          expect.anything(),
        );
      });
    });

    describe("when the saved file does not read back", () => {
      it("notifies an error and reports it unsaved, leaving the file as it was", () => {
        const path = writeSavedConfig('{ "debugLog": false }');
        mockLoadUnifiedConfig.mockReturnValueOnce({
          config: {},
          issues: ["Failed to read config: torn"],
        });
        const mockNotify = vi.fn();
        const ctx = makeCommandCtx({ ui: { notify: mockNotify } as never });
        const { store } = makeStore();

        expect(store.save({ debugLog: true }, ctx)).toBe(false);

        expect(mockNotify).toHaveBeenCalledWith(
          `Failed to save permission-system config at '${path}': '${path}' did not read back after the save (Failed to read config: torn); the original was restored.`,
          "error",
        );
        expect(readFileSync(path, "utf-8")).toBe('{ "debugLog": false }');
      });
    });

    describe("when the existing file is invalid", () => {
      it("refuses, keeping every rule the file holds", () => {
        const original =
          '{\n  "permission": { "bash": { "rm *": "deny" } },\n  "typoKey": true\n}\n';
        const path = writeSavedConfig(original);
        const mockNotify = vi.fn();
        const ctx = makeCommandCtx({ ui: { notify: mockNotify } as never });
        const { store, logger } = makeStore();

        const saved = store.save(
          { ...DEFAULT_EXTENSION_CONFIG, debugLog: true },
          ctx,
        );

        expect(saved).toBe(false);
        expect(readFileSync(path, "utf-8")).toBe(original);
        expect(mockNotify).toHaveBeenCalledWith(
          `Refusing to save permission-system settings: '${path}' has problems a save would overwrite. Fix them by hand, then try again:\n- Unrecognized config key 'typoKey'.`,
          "error",
        );
        expect(store.current()).toEqual(DEFAULT_EXTENSION_CONFIG);
        expect(logger.debug).not.toHaveBeenCalledWith(
          "config.saved",
          expect.anything(),
        );
      });

      it("refuses a config path that is a directory, leaving nothing beside it", () => {
        const configDir = getGlobalConfigDir(agentDir);
        fixture.subdir(configDir, "config.local.json");
        const mockNotify = vi.fn();
        const ctx = makeCommandCtx({ ui: { notify: mockNotify } as never });
        const { store } = makeStore();

        expect(store.save({ ...DEFAULT_EXTENSION_CONFIG }, ctx)).toBe(false);

        expect(mockNotify).toHaveBeenCalledWith(
          expect.stringContaining("Refusing to save"),
          "error",
        );
        expect(readdirSync(configDir)).toEqual(["config.local.json"]);
      });
    });

    // POSIX symlinks; creating one on win32 needs a privilege CI lacks.
    describe.skipIf(process.platform === "win32")(
      "when the file is a symbolic link",
      () => {
        it("refuses, leaving the link and the file it points to as they were", () => {
          const dotfile = fixture.file(fixture.dir(), "pi.json", "{}");
          const path = fixture.symlink(
            getGlobalConfigDir(agentDir),
            "config.local.json",
            dotfile,
          );
          const mockNotify = vi.fn();
          const ctx = makeCommandCtx({ ui: { notify: mockNotify } as never });
          const { store } = makeStore();

          expect(store.save({ debugLog: true }, ctx)).toBe(false);

          expect(mockNotify).toHaveBeenCalledWith(
            `Refusing to save permission-system settings: '${path}' has problems a save would overwrite. Fix them by hand, then try again:\n- '${path}' is a symbolic link; saving would replace the link rather than the file it points to.`,
            "error",
          );
          expect(lstatSync(path).isSymbolicLink()).toBe(true);
          expect(readFileSync(dotfile, "utf-8")).toBe("{}");
        });
      },
    );
  });

  // ── logResolvedPaths() ─────────────────────────────────────────────────

  describe("logResolvedPaths()", () => {
    it("writes config.resolved to both review and debug logs", () => {
      const { store, logger } = makeStore();
      store.logResolvedPaths();
      expect(logger.review).toHaveBeenCalledWith(
        "config.resolved",
        expect.any(Object),
      );
      expect(logger.debug).toHaveBeenCalledWith(
        "config.resolved",
        expect.any(Object),
      );
    });

    it("calls getResolvedPolicyPaths from the provider", () => {
      const mockProvider = makePolicyPathProvider();
      const { store } = makeStore({ policyPaths: mockProvider });
      store.logResolvedPaths();
      expect(mockProvider.getResolvedPolicyPaths).toHaveBeenCalled();
    });

    it("reports a legacy global policy file found in the agent dir", () => {
      fixture.file(agentDir, "pi-permissions.jsonc", "{}");
      expect(getLegacyGlobalPolicyPath(agentDir)).toBe(
        join(agentDir, "pi-permissions.jsonc"),
      );
      const { store } = makeStore();
      store.logResolvedPaths("/some/project");
      expect(mockBuildResolvedConfigLogEntry).toHaveBeenCalledWith({
        policyPaths: makePolicyPathProvider().getResolvedPolicyPaths(),
        legacyGlobalPolicyDetected: true,
        legacyProjectPolicyDetected: false,
      });
    });

    it("reports a legacy project policy file found under the given cwd", () => {
      const cwd = fixture.dir("config-store-project-");
      fixture.file(join(cwd, ".pi", "agent"), "pi-permissions.jsonc", "{}");
      const { store } = makeStore();
      store.logResolvedPaths(cwd);
      expect(mockBuildResolvedConfigLogEntry).toHaveBeenCalledWith({
        policyPaths: makePolicyPathProvider().getResolvedPolicyPaths(),
        legacyGlobalPolicyDetected: false,
        legacyProjectPolicyDetected: true,
      });
    });

    it("reports no legacy project policy when no cwd is provided", () => {
      const { store } = makeStore();
      store.logResolvedPaths();
      expect(mockBuildResolvedConfigLogEntry).toHaveBeenCalledWith({
        policyPaths: makePolicyPathProvider().getResolvedPolicyPaths(),
        legacyGlobalPolicyDetected: false,
        legacyProjectPolicyDetected: false,
      });
    });
  });

  // ── against real files ─────────────────────────────────────────────────

  describe("against real files", () => {
    beforeEach(async () => {
      const { loadAndMergeConfigs } = await vi.importActual<
        typeof import("#src/config/config-loader")
      >("#src/config/config-loader");
      mockLoadAndMergeConfigs.mockImplementation(loadAndMergeConfigs);
    });

    it("persists the double-press setting across the next refresh", () => {
      const { store } = makeStore();
      store.refresh(undefined, true);

      store.save(
        { ...store.current(), doublePressToConfirm: false },
        makeCommandCtx(),
      );
      store.refresh(undefined, true);

      expect(store.current().doublePressToConfirm).toBe(false);
    });

    describe("after a save", () => {
      it("answers the saved knob, read back from the file", () => {
        const { store } = makeStore();
        store.refresh(undefined, true);

        store.save(
          { ...DEFAULT_EXTENSION_CONFIG, debugLog: true },
          makeCommandCtx(),
        );

        expect(store.current().debugLog).toBe(true);
      });

      it("keeps the loaded settings it does not write", () => {
        writeGlobalConfig(
          JSON.stringify({
            shellTools: { exec_command: { commandArgument: "cmd" } },
          }),
        );
        const { store } = makeStore();
        store.refresh(undefined, true);

        store.save(
          {
            permissionReviewLog: true,
            debugLog: false,
            doublePressToConfirm: true,
          },
          makeCommandCtx(),
        );

        expect(store.current().shellTools).toEqual({
          exec_command: { commandArgument: "cmd" },
        });
      });

      it("copies no knob a trusted project set into the global file", () => {
        const cwd = fixture.dir("config-store-project-");
        fixture.file(
          dirname(getProjectConfigPath(cwd)),
          "config.json",
          JSON.stringify({ debugLog: true }),
        );
        const { store } = makeStore();
        store.refresh(cwd, true);

        store.save({ doublePressToConfirm: false }, makeCommandCtx());

        expect(readSavedConfig(agentDir)).toEqual({
          doublePressToConfirm: false,
        });
      });

      it("answers a trusted project's value for a knob the project also sets", () => {
        const cwd = fixture.dir("config-store-project-");
        fixture.file(
          dirname(getProjectConfigPath(cwd)),
          "config.json",
          JSON.stringify({ debugLog: true }),
        );
        const { store } = makeStore();
        store.refresh(cwd, true);

        store.save(
          { ...DEFAULT_EXTENSION_CONFIG, debugLog: false },
          makeCommandCtx(),
        );

        expect(readSavedConfig(agentDir)).toEqual(
          expect.objectContaining({ debugLog: false }),
        );
        expect(store.current().debugLog).toBe(true);
      });
    });

    describe("an edit after the last refresh", () => {
      it("is in current() at the next read, in both directions", () => {
        const path = writeGlobalConfig(JSON.stringify({ debugLog: false }));
        const { store } = makeStore();
        store.refresh(undefined, true);

        advanceStamp(path, JSON.stringify({ debugLog: true }));
        expect(store.current().debugLog).toBe(true);

        advanceStamp(path, JSON.stringify({ debugLog: false }));
        expect(store.current().debugLog).toBe(false);
      });

      it("is in current() at the next read when it lands in the global local file", () => {
        const path = fixture.file(
          getGlobalConfigDir(agentDir),
          "config.local.json",
          JSON.stringify({ debugLog: false }),
        );
        const { store } = makeStore();
        store.refresh(undefined, true);

        advanceStamp(path, JSON.stringify({ debugLog: true }));

        expect(store.current().debugLog).toBe(true);
      });

      it("is in declaredCommandEffects() at the next read", () => {
        const path = writeGlobalConfig("{}");
        const { store } = makeStore();
        store.refresh(undefined, true);

        advanceStamp(
          path,
          JSON.stringify({ commandEffects: { mytool: { effects: "read" } } }),
        );

        expect(store.declaredCommandEffects()).toEqual(
          foldDeclaredCommandEffects(
            NO_DECLARED_COMMAND_EFFECTS,
            { mytool: { effects: "read" } },
            "global",
          ),
        );
      });

      it("is in getConfigIssues() at the next read", () => {
        const path = writeGlobalConfig("{}");
        const { store } = makeStore();
        store.refresh(undefined, true);

        advanceStamp(path, JSON.stringify({ debugLo: true }));

        expect(store.getConfigIssues()).toEqual([
          `'${path}': Unrecognized config key 'debugLo'.`,
        ]);
      });

      it("to an untrusted project's file loads nothing", () => {
        const cwd = fixture.dir("config-store-project-");
        const projectPath = fixture.file(
          dirname(getProjectConfigPath(cwd)),
          "config.json",
          "{}",
        );
        const { store, logger } = makeStore();
        store.refresh(cwd, false);

        advanceStamp(projectPath, JSON.stringify({ debugLog: true }));

        expect(store.current().debugLog).toBe(false);
        expect(loadedEntries(logger)).toBe(1);
      });

      it("is loaded once, though the logger reads current() while it records the load", () => {
        const path = writeGlobalConfig(JSON.stringify({ debugLog: false }));
        const { store, logger } = makeStore();
        logger.debug.mockImplementation(() => {
          store.current();
        });
        store.refresh(undefined, true);

        advanceStamp(path, JSON.stringify({ debugLog: true }));
        store.current();

        expect(loadedEntries(logger)).toBe(2);
      });
    });

    it("loads an unchanged file once however often it is read", () => {
      writeGlobalConfig(JSON.stringify({ debugLog: true }));
      const { store, logger } = makeStore();
      store.refresh(undefined, true);

      store.current();
      store.declaredCommandEffects();
      store.getConfigIssues();

      expect(loadedEntries(logger)).toBe(1);
    });
  });
});

/** How many `config.loaded` entries the store has written. */
function loadedEntries(logger: ReturnType<typeof makeLogger>): number {
  return logger.debug.mock.calls.filter(([event]) => event === "config.loaded")
    .length;
}
