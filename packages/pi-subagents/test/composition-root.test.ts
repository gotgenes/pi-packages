/**
 * Composition-root tests for `subagentsExtension(pi)`.
 *
 * These assert the wiring contract that unit tests cannot see: what the root's
 * `io.createSession` hands to the SDK. The replay logic itself is covered by
 * `test/session/provider-inheritance.test.ts`, but those tests pass whether or
 * not the root calls it — only this file fails if the wiring is removed.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => {
  interface Recorded {
    native: unknown[];
    configured: Array<[string, unknown]>;
  }
  const childRegistrations: Recorded = { native: [], configured: [] };
  const childRuntime = { marker: "child-runtime" };
  return {
    childRegistrations,
    childRuntime,
    createRuntime: vi.fn(async (_paths: { authPath: string; modelsPath: string }): Promise<unknown> => childRuntime),
    createAgentSession: vi.fn(
      async (_options: Record<string, unknown>): Promise<unknown> => ({
        session: { marker: "session" },
      }),
    ),
    // Stands in for `new ModelRegistry(runtime)`; records what the root replays.
    ModelRegistry: vi.fn(function (this: Record<string, unknown>, runtime: unknown) {
      this.runtimeGivenToRegistry = runtime;
      this.registerProvider = (a: unknown, b?: unknown) => {
        if (b === undefined) childRegistrations.native.push(a);
        else childRegistrations.configured.push([a as string, b]);
      };
    }),
  };
});

vi.mock("@earendil-works/pi-coding-agent", async () => {
  const actual =
    await vi.importActual<typeof import("@earendil-works/pi-coding-agent")>(
      "@earendil-works/pi-coding-agent",
    );
  return {
    ...actual,
    createAgentSession: sdk.createAgentSession,
    ModelRegistry: sdk.ModelRegistry,
    ModelRuntime: { create: sdk.createRuntime },
  };
});

vi.mock("#src/lifecycle/create-subagent-session", async () => {
  const actual = await vi.importActual<typeof import("#src/lifecycle/create-subagent-session")>(
    "#src/lifecycle/create-subagent-session",
  );
  return { ...actual, createSubagentSession: vi.fn() };
});

import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent";
import subagentsExtension from "#src/index";
import { createSubagentSession } from "#src/lifecycle/create-subagent-session";
import { getSubagentsService } from "#src/service/service";
import { createSettingsDirs, type SettingsDirs } from "#test/helpers/tmp-settings-dirs";
import { createMockSession, createSubagentSessionStub, toSubagentSession } from "./helpers/mock-session";

/** An empty global agent directory, so a file on the host cannot change a result. */
let agentDir: string;

beforeEach(() => {
  agentDir = mkdtempSync(join(tmpdir(), "pi-root-agent-dir-"));
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(agentDir, { recursive: true, force: true });
});

function makePi() {
  const tools = new Map<string, any>();
  const handlers = new Map<string, any[]>();
  return {
    pi: {
      registerMessageRenderer: vi.fn(),
      registerTool: vi.fn((tool: any) => tools.set(tool.name, tool)),
      registerCommand: vi.fn(),
      on: vi.fn((event: string, handler: any) => {
        const registered = handlers.get(event);
        if (registered) registered.push(handler);
        else handlers.set(event, [handler]);
      }),
      events: { emit: vi.fn(), on: vi.fn(() => vi.fn()) },
      appendEntry: vi.fn(),
      sendMessage: vi.fn(),
      exec: vi.fn(),
      getAllTools: vi.fn((): { name: string }[] => []),
      getActiveTools: vi.fn((): string[] => []),
    } as any,
    tools,
    handlers,
    /**
     * Invoke every handler registered for `event`, in registration order.
     *
     * Pi fans an event out to all of one extension's handlers for it — "A single
     * extension may register multiple handlers for the same event" (the SDK's
     * `ExtensionRunner`). A fixture keyed one-handler-per-event would keep only the
     * last registration, hiding a second one instead of exercising it.
     */
    fire: async (event: string, ...args: any[]) => {
      for (const handler of handlers.get(event) ?? []) {
        await handler(...args);
      }
    },
  };
}

/** The parent registry the root reads runtime registrations from. */
function makeParentRegistry() {
  const native = { id: "native-bridge" };
  const config = { api: "anthropic-messages", apiKey: "not-used" };
  return {
    native,
    config,
    registry: {
      find: vi.fn(),
      getAvailable: vi.fn(() => []),
      getRegisteredProviderIds: vi.fn(() => ["claude-bridge", "native-bridge"]),
      getRegisteredNativeProvider: vi.fn((id: string) => (id === "native-bridge" ? native : undefined)),
      getRegisteredProviderConfig: vi.fn((id: string) => (id === "claude-bridge" ? config : undefined)),
    } as any,
  };
}

/** A UI context that records what the widget registers on it. */
function makeRecordingUI() {
  return { setStatus: vi.fn(), setWidget: vi.fn(), notify: vi.fn() };
}

/** The session context Pi hands a `session_start` handler. */
function makeSessionStartCtx(
  parentRegistry: unknown,
  ui: ReturnType<typeof makeRecordingUI>,
  hasUI = false,
) {
  return {
    hasUI,
    ui,
    cwd: "/tmp",
    model: undefined,
    modelRegistry: parentRegistry,
    sessionManager: {
      getSessionId: vi.fn(() => "session-1"),
      getSessionFile: vi.fn(() => "/sessions/parent.jsonl"),
      getBranch: vi.fn(() => []),
      getHeader: vi.fn(() => ({ type: "session", id: "session-1" })),
    },
    getSystemPrompt: vi.fn(() => "parent prompt"),
    isProjectTrusted: vi.fn(() => true),
  } as any;
}

/** Run the extension far enough to capture the deps bag the root assembled. */
async function captureSessionFactoryIO(parentRegistry: unknown) {
  vi.mocked(createSubagentSession).mockResolvedValue(
    toSubagentSession(createSubagentSessionStub(createMockSession(), "/sessions/child.jsonl")),
  );
  const { pi, tools, fire } = makePi();
  subagentsExtension(pi);
  const ctx = makeSessionStartCtx(parentRegistry, makeRecordingUI());
  await fire("session_start", {}, ctx);

  await tools.get("subagent").execute(
    "tool-call-1",
    {
      prompt: "hi",
      description: "child",
      subagent_type: "general-purpose",
      run_in_background: true,
    },
    undefined,
    undefined,
    ctx,
  );

  expect(createSubagentSession).toHaveBeenCalled();
  const [, deps] = vi.mocked(createSubagentSession).mock.calls[0];
  return deps;
}

describe("composition root: io.createSession", () => {
  it("gives the child its own model runtime carrying the parent's runtime-registered providers", async () => {
    sdk.childRegistrations.native.length = 0;
    sdk.childRegistrations.configured.length = 0;
    sdk.createAgentSession.mockClear();
    const { registry, native, config } = makeParentRegistry();

    const io = (await captureSessionFactoryIO(registry)).io;
    await io.createSession({
      cwd: "/tmp/child",
      agentDir: "/mock/agent-dir",
      sessionManager: {} as any,
      settingsManager: {} as any,
      modelRegistry: registry,
      tools: [],
      resourceLoader: {} as any,
    });

    // The child is handed a runtime, not the registry the SDK now ignores.
    expect(sdk.createAgentSession).toHaveBeenCalledTimes(1);
    const [options] = sdk.createAgentSession.mock.calls[0];
    expect(options.modelRuntime).toBe(sdk.childRuntime);
    expect(options).not.toHaveProperty("modelRegistry");

    // Both registration forms are replayed onto the child's own registry.
    expect(sdk.childRegistrations.native).toEqual([native]);
    expect(sdk.childRegistrations.configured).toEqual([["claude-bridge", config]]);
  });

  it("derives the child runtime's auth and models paths from the session's agent dir", async () => {
    sdk.createRuntime.mockClear();
    const { registry } = makeParentRegistry();

    const io = (await captureSessionFactoryIO(registry)).io;
    await io.createSession({
      cwd: "/tmp/child",
      agentDir: "/mock/agent-dir",
      sessionManager: {} as any,
      settingsManager: {} as any,
      modelRegistry: registry,
      tools: [],
      resourceLoader: {} as any,
    });

    expect(sdk.createRuntime).toHaveBeenCalledWith({
      authPath: "/mock/agent-dir/auth.json",
      modelsPath: "/mock/agent-dir/models.json",
    });
  });
});

describe("composition root: message renderers", () => {
  // The shutdown notice (`subagent-shutdown-notice`) is deliberately absent: it
  // is short, carries no result to collapse, and renders with Pi's default.
  it("registers a renderer for every result-carrying message type the extension sends", () => {
    const { pi } = makePi();
    subagentsExtension(pi);

    const registered = vi
      .mocked(pi.registerMessageRenderer)
      .mock.calls.map((call: unknown[]) => call[0] as string);

    expect(registered).toEqual([
      "subagent-notification",
      "subagent-update",
      "subagent-workspace-notice",
    ]);
  });
});

describe("composition root: widget activation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the widget for an agent spawned with no model tool call", async () => {
    vi.mocked(createSubagentSession).mockResolvedValue(
      toSubagentSession(createSubagentSessionStub(createMockSession(), "/sessions/child.jsonl")),
    );
    const { pi, fire } = makePi();
    subagentsExtension(pi);

    const ui = makeRecordingUI();
    await fire("session_start", {}, makeSessionStartCtx(makeParentRegistry().registry, ui, true));

    // The reported path: a command handler spawning through the published
    // service, so nothing in the parent loop ever emits a tool call.
    getSubagentsService()!.spawn("general-purpose", "hi", { description: "child" });

    expect(ui.setWidget).toHaveBeenCalled();

    await fire("session_shutdown", {}, {});
  });

  it("ages a finished agent out of the widget on the parent's next turn", async () => {
    vi.mocked(createSubagentSession).mockResolvedValue(
      toSubagentSession(createSubagentSessionStub(createMockSession(), "/sessions/child.jsonl")),
    );
    const { pi, fire } = makePi();
    subagentsExtension(pi);

    const ui = makeRecordingUI();
    await fire("session_start", {}, makeSessionStartCtx(makeParentRegistry().registry, ui, true));

    getSubagentsService()!.spawn("general-purpose", "hi", { description: "child" });
    await vi.advanceTimersByTimeAsync(300);

    // The run finished within this turn, so the row is seeded at age 0 and still shown.
    expect(ui.setWidget).toHaveBeenLastCalledWith("agents", expect.any(Function), expect.anything());

    await fire("turn_start", {}, { signal: undefined });

    expect(ui.setWidget).toHaveBeenLastCalledWith("agents", undefined);

    await fire("session_shutdown", {}, {});
  });

  it("no longer subscribes to tool_execution_start", () => {
    const { pi, handlers } = makePi();

    subagentsExtension(pi);

    expect(handlers.has("tool_execution_start")).toBe(false);
  });
});

describe("composition root: widget teardown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Run the extension and drive one background agent to completion, leaving the
   * widget registered and its interval live.
   *
   * The agent must be **terminal** before the shutdown. An agent still running
   * at shutdown is aborted by the lifecycle handler, and the notification that
   * abort settles lands after `manager.dispose()` has emptied the registry — so
   * `update()` takes its idle path into `clearWidget()` and tears the widget
   * down incidentally, whether or not anything called `dispose()`. A completed
   * agent produces no such notification (`disposeSession()` notifies no
   * observer), so the teardown is observable only if it was actually wired.
   */
  async function completeAgentIntoWidget() {
    vi.mocked(createSubagentSession).mockResolvedValue(
      toSubagentSession(createSubagentSessionStub(createMockSession(), "/sessions/child.jsonl")),
    );
    const { pi, fire } = makePi();
    subagentsExtension(pi);

    const ui = makeRecordingUI();
    await fire("session_start", {}, makeSessionStartCtx(makeParentRegistry().registry, ui, true));
    getSubagentsService()!.spawn("general-purpose", "hi", { description: "child" });
    await vi.advanceTimersByTimeAsync(300);

    // The run finished within this turn, so the row lingers and the widget stays up.
    expect(ui.setWidget).toHaveBeenLastCalledWith("agents", expect.any(Function), expect.anything());
    return { ui, fire };
  }

  it("stops the widget's update interval on session_shutdown", async () => {
    const { fire } = await completeAgentIntoWidget();
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await fire("session_shutdown", {}, {});

    expect(vi.getTimerCount()).toBe(0);
  });

  it("unregisters the widget and status entry on session_shutdown", async () => {
    const { ui, fire } = await completeAgentIntoWidget();

    await fire("session_shutdown", {}, {});

    expect(ui.setWidget).toHaveBeenLastCalledWith("agents", undefined);
    expect(ui.setStatus).toHaveBeenLastCalledWith("subagents", undefined);
  });
});

describe("composition root: prompt-inheritance wiring", () => {
  /**
   * Run the extension through one parent turn and one spawn, and return what
   * the root handed `createSubagentSession`.
   *
   * Only this file fails if the `before_agent_start` capture or the resolver
   * entry is dropped from the deps bag — the unit tests for each half pass
   * whether or not the root wires them together.
   */
  async function spawnAfterParentTurn(systemPromptOptions?: unknown) {
    // The module mock is shared across this file, so drop earlier tests' calls
    // before reading back the one this spawn makes.
    vi.mocked(createSubagentSession).mockClear();
    vi.mocked(createSubagentSession).mockResolvedValue(
      toSubagentSession(createSubagentSessionStub(createMockSession(), "/sessions/child.jsonl")),
    );
    const { pi, tools, fire } = makePi();
    subagentsExtension(pi);
    const ctx = makeSessionStartCtx(makeParentRegistry().registry, makeRecordingUI());
    await fire("session_start", {}, ctx);
    if (systemPromptOptions !== undefined) {
      await fire("before_agent_start", { systemPromptOptions });
    }

    await tools.get("subagent").execute(
      "tool-call-1",
      {
        prompt: "hi",
        description: "child",
        subagent_type: "general-purpose",
        run_in_background: true,
      },
      undefined,
      undefined,
      ctx,
    );

    return vi.mocked(createSubagentSession).mock.calls[0];
  }

  it("captures the parent's prompt options and renders them into the spawn snapshot", async () => {
    // Pi hands over the whole options object, project context included, so the
    // exact assertion is what pins that the snapshot leaves that block behind
    // for each child to resolve against its own directory (#918).
    const [params] = await spawnAfterParentTurn({
      customPrompt: "You are a specialist.",
      contextFiles: [{ path: "/repo/AGENTS.md", content: "Repo rules." }],
    });

    expect(params.snapshot.portablePrompt).toBe("You are a specialist.");
  });

  it("leaves the snapshot's portable parts absent when the parent has run no turn", async () => {
    const [params] = await spawnAfterParentTurn();

    expect(params.snapshot.portablePrompt).toBeUndefined();
  });

  describe("the session factory's inheritance resolver", () => {
    let projectDir: string;

    beforeEach(() => {
      projectDir = mkdtempSync(join(tmpdir(), "pi-root-inherit-"));
      mkdirSync(join(projectDir, ".pi"), { recursive: true });
      writeFileSync(
        join(projectDir, ".pi", "subagents.json"),
        JSON.stringify({ promptInheritance: { "claude-bridge": "portable" } }),
      );
      // The root reads settings from process.cwd(), so point it at the fixture.
      vi.spyOn(process, "cwd").mockReturnValue(projectDir);
    });

    afterEach(() => {
      vi.mocked(process.cwd).mockRestore();
      rmSync(projectDir, { recursive: true, force: true });
    });

    it("answers portable for a provider the operator configured", async () => {
      const [, deps] = await spawnAfterParentTurn();

      expect(deps.resolvePromptInheritance("claude-bridge")).toBe("portable");
    });

    it("answers full for a provider the operator did not configure", async () => {
      const [, deps] = await spawnAfterParentTurn();

      expect(deps.resolvePromptInheritance("anthropic")).toBe("full");
    });
  });

  describe("the session factory's project-context loader", () => {
    let workspace: string;

    beforeEach(() => {
      workspace = mkdtempSync(join(tmpdir(), "pi-root-context-"));
      writeFileSync(join(workspace, "AGENTS.md"), "Worktree rules.");
    });

    afterEach(() => {
      rmSync(workspace, { recursive: true, force: true });
    });

    it("reads the directory it is asked about, not the parent's", async () => {
      const [, deps] = await spawnAfterParentTurn();

      expect(deps.io.assemblerIO.loadProjectContext(workspace)).toContain(
        `<project_instructions path="${join(workspace, "AGENTS.md")}">`,
      );
    });
  });
});

describe("composition root: the parent's tools", () => {
  /** Spawn one child, and return the parent's API with the tool lists the root handed the factory. */
  async function spawnChild() {
    vi.mocked(createSubagentSession).mockClear();
    vi.mocked(createSubagentSession).mockResolvedValue(
      toSubagentSession(createSubagentSessionStub(createMockSession(), "/sessions/child.jsonl")),
    );
    const { pi, tools, fire } = makePi();
    subagentsExtension(pi);
    const ctx = makeSessionStartCtx(makeParentRegistry().registry, makeRecordingUI());
    await fire("session_start", {}, ctx);
    await tools.get("subagent").execute(
      "tool-call-1",
      { prompt: "hi", description: "child", subagent_type: "general-purpose", run_in_background: true },
      undefined,
      undefined,
      ctx,
    );
    const [, { parentTools }] = vi.mocked(createSubagentSession).mock.calls[0];
    return { pi, parentTools };
  }

  it("reads the registered tools when a child asks, not when the extension loads", async () => {
    const { pi, parentTools } = await spawnChild();

    // An MCP server connects in the background, so its tools register after load.
    vi.mocked(pi.getAllTools).mockReturnValue([{ name: "read" }, { name: "mcp__github__get_issue" }]);

    expect(parentTools.registeredNames()).toEqual(["read", "mcp__github__get_issue"]);
  });

  it("reads the active tools when a child asks, not the registered ones", async () => {
    const { pi, parentTools } = await spawnChild();
    vi.mocked(pi.getAllTools).mockReturnValue([{ name: "bash" }, { name: "powershell" }]);

    vi.mocked(pi.getActiveTools).mockReturnValue(["bash"]);
    expect(parentTools.activeNames()).toEqual(["bash"]);

    vi.mocked(pi.getActiveTools).mockReturnValue(["powershell"]);
    expect(parentTools.activeNames()).toEqual(["powershell"]);
  });
});

describe("composition root: child project trust", () => {
  /**
   * Start a parent session whose project trust is `trusted`, spawn one child,
   * and return what the root handed `createSubagentSession`.
   */
  async function spawnUnderParentTrust(trusted: boolean) {
    vi.mocked(createSubagentSession).mockClear();
    vi.mocked(createSubagentSession).mockResolvedValue(
      toSubagentSession(createSubagentSessionStub(createMockSession(), "/sessions/child.jsonl")),
    );
    const { pi, tools, fire } = makePi();
    subagentsExtension(pi);
    const ctx = makeSessionStartCtx(makeParentRegistry().registry, makeRecordingUI());
    ctx.isProjectTrusted = vi.fn(() => trusted);
    await fire("session_start", {}, ctx);

    await tools.get("subagent").execute(
      "tool-call-1",
      { prompt: "hi", description: "child", subagent_type: "general-purpose", run_in_background: true },
      undefined,
      undefined,
      ctx,
    );

    return vi.mocked(createSubagentSession).mock.calls[0];
  }

  it("carries an untrusted parent's decision into the spawn snapshot", async () => {
    await spawnUnderParentTrust(false);

    expect(createSubagentSession).toHaveBeenCalledWith(
      expect.objectContaining({ snapshot: expect.objectContaining({ projectTrusted: false }) }),
      expect.anything(),
    );
  });

  describe("the child's settings and resources", () => {
    let dirs: SettingsDirs;

    beforeEach(() => {
      dirs = createSettingsDirs("settings.json");
      dirs.writeGlobal({ theme: "solarized" });
      writeSkill(join(dirs.globalDir, "skills"), "global-skill");
      dirs.writeProject({ theme: "dark" });
      mkdirSync(join(dirs.projectDir, ".pi", "extensions"), { recursive: true });
      writeFileSync(
        join(dirs.projectDir, ".pi", "extensions", "project-ext.ts"),
        "export default function () {}\n",
      );
      writeSkill(join(dirs.projectDir, ".pi", "skills"), "project-pi-skill");
      writeSkill(join(dirs.projectDir, ".agents", "skills"), "project-agents-skill");
    });

    afterEach(() => {
      dirs.dispose();
    });

    /**
     * Build a child's settings and resources through the root's own IO, the way
     * `createSubagentSession` composes them, over the fixture directories.
     */
    async function loadChild(projectTrusted: boolean) {
      const [, deps] = await spawnUnderParentTrust(projectTrusted);
      const settings = deps.io.createSettingsManager(dirs.projectDir, dirs.globalDir, { projectTrusted });
      const loader = deps.io.createResourceLoader({
        cwd: dirs.projectDir,
        agentDir: dirs.globalDir,
        settingsManager: deps.io.createLoaderSettingsManager(settings),
      });
      if (!(loader instanceof DefaultResourceLoader)) throw new Error("expected Pi's DefaultResourceLoader");
      await loader.reload();
      return {
        settings,
        loadsProjectExtension: loader
          .getExtensions()
          .extensions.some((extension) => extension.path.endsWith("project-ext.ts")),
        skillNames: loader.getSkills().skills.map((skill) => skill.name),
      };
    }

    it("loads none of an untrusted project's settings, extensions, or skills", async () => {
      const child = await loadChild(false);

      expect(child.settings.isProjectTrusted()).toBe(false);
      expect(child.settings.getProjectSettings()).toEqual({});
      expect(child.loadsProjectExtension).toBe(false);
      // Membership, not the whole list: the host's user-level ~/.agents/skills
      // also loads, and it varies by machine.
      expect(child.skillNames).toContain("global-skill");
      expect(child.skillNames).not.toContain("project-pi-skill");
      expect(child.skillNames).not.toContain("project-agents-skill");
    });

    it("loads a trusted project's settings, extensions, and skills", async () => {
      const child = await loadChild(true);

      expect(child.settings.isProjectTrusted()).toBe(true);
      expect(child.settings.getProjectSettings()).toEqual({ theme: "dark" });
      expect(child.loadsProjectExtension).toBe(true);
      // Membership, for the same host-dependence as above.
      expect(child.skillNames).toContain("project-pi-skill");
      expect(child.skillNames).toContain("project-agents-skill");
    });
  });

  describe("under excludedExtensionPackages", () => {
    let settingsDir: string;

    beforeEach(() => {
      settingsDir = mkdtempSync(join(tmpdir(), "pi-root-trust-"));
      mkdirSync(join(settingsDir, ".pi"), { recursive: true });
      writeFileSync(
        join(settingsDir, ".pi", "subagents.json"),
        JSON.stringify({ excludedExtensionPackages: ["npm:excluded-pkg"] }),
      );
      // The root reads its own settings from process.cwd(), so point it at the fixture.
      vi.spyOn(process, "cwd").mockReturnValue(settingsDir);
    });

    afterEach(() => {
      vi.mocked(process.cwd).mockRestore();
      rmSync(settingsDir, { recursive: true, force: true });
    });

    it("keeps the session's untrusted decision in the loader's filtered view", async () => {
      const [, deps] = await spawnUnderParentTrust(false);
      const settings = deps.io.createSettingsManager(settingsDir, settingsDir, { projectTrusted: false });

      const loaderSettings = deps.io.createLoaderSettingsManager(settings);

      expect(loaderSettings).not.toBe(settings);
      expect(loaderSettings.isProjectTrusted()).toBe(false);
    });
  });
});

describe("composition root: agent files that cannot be loaded", () => {
  let projectDir: string;

  beforeEach(() => {
    projectDir = mkdtempSync(join(tmpdir(), "pi-root-agents-"));
    mkdirSync(join(projectDir, ".pi", "agents"), { recursive: true });
    // The root reads project agents from process.cwd(), so point it at the fixture.
    vi.spyOn(process, "cwd").mockReturnValue(projectDir);
  });

  afterEach(() => {
    vi.mocked(process.cwd).mockRestore();
    rmSync(projectDir, { recursive: true, force: true });
  });

  /** Write an agent file whose frontmatter is not a mapping, and return the warning it earns. */
  function writeBrokenAgent(name: string): string {
    const path = join(projectDir, ".pi", "agents", `${name}.md`);
    writeFileSync(path, "---\ntools:read\n---\n\nPrompt.\n");
    return `Agent type "${name}" is unavailable: ${path} could not be loaded: the frontmatter must be a YAML mapping`;
  }

  it("loads the extension, and warns at session start", async () => {
    const warning = writeBrokenAgent("reviewer");
    const { pi, fire } = makePi();
    subagentsExtension(pi);
    const ui = makeRecordingUI();

    await fire("session_start", {}, makeSessionStartCtx(makeParentRegistry().registry, ui, true));

    expect(ui.notify).toHaveBeenCalledExactlyOnceWith(warning, "warning");
  });

  it("warns about a file that broke during the session on the next subagent call, which it refuses", async () => {
    const { pi, tools, fire } = makePi();
    subagentsExtension(pi);
    const ui = makeRecordingUI();
    const ctx = makeSessionStartCtx(makeParentRegistry().registry, ui, true);
    await fire("session_start", {}, ctx);
    expect(ui.notify).not.toHaveBeenCalled();

    const warning = writeBrokenAgent("reviewer");
    const result = await tools.get("subagent").execute(
      "tool-call-1",
      { prompt: "hi", description: "child", subagent_type: "reviewer" },
      undefined,
      undefined,
      ctx,
    );

    expect(ui.notify).toHaveBeenCalledExactlyOnceWith(warning, "warning");
    expect(result.content).toEqual([{ type: "text", text: warning }]);
  });

  it("warns on stderr when the session has no UI", async () => {
    const warning = writeBrokenAgent("reviewer");
    const { pi, fire } = makePi();
    subagentsExtension(pi);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      await fire("session_start", {}, makeSessionStartCtx(makeParentRegistry().registry, makeRecordingUI()));

      expect(warn).toHaveBeenCalledExactlyOnceWith(`[pi-subagents] ${warning}`);
    } finally {
      warn.mockRestore();
    }
  });
});

/** Write a minimal skill named `name` under `skillsDir`. */
function writeSkill(skillsDir: string, name: string): void {
  mkdirSync(join(skillsDir, name), { recursive: true });
  writeFileSync(
    join(skillsDir, name, "SKILL.md"),
    `---\nname: ${name}\ndescription: Fixture skill ${name}\n---\nInstructions.\n`,
  );
}

describe("composition root: shutdown notice", () => {
  it("tells the parent session which running agents a reload stopped", async () => {
    const stub = createSubagentSessionStub(createMockSession(), "/sessions/child.jsonl");
    // The child's turn loop never settles, so it is still running at shutdown.
    stub.runTurnLoop.mockReturnValue(new Promise(() => {}));
    vi.mocked(createSubagentSession).mockResolvedValue(toSubagentSession(stub));
    const { pi, fire } = makePi();
    subagentsExtension(pi);
    await fire("session_start", {}, makeSessionStartCtx(makeParentRegistry().registry, makeRecordingUI()));

    const service = getSubagentsService()!;
    const id = service.spawn("general-purpose", "hi", { description: "child" });
    await vi.waitFor(() => {
      expect(service.getRecord(id)?.outputFile).toBe("/sessions/child.jsonl");
    });

    await fire("session_shutdown", { type: "session_shutdown", reason: "reload" }, {});

    expect(pi.sendMessage).toHaveBeenCalledWith(
      {
        customType: "subagent-shutdown-notice",
        content: [
          "`/reload` stopped these subagents before they finished, so their results will not arrive:",
          `- \`${id}\` (general-purpose) "child": was running. Transcript: \`/sessions/child.jsonl\``,
          "Spawn them again if the work is still needed.",
        ].join("\n"),
        display: true,
      },
      { triggerTurn: false },
    );
  });
});
