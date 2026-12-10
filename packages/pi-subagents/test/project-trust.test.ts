/**
 * Integration tests verifying parent `isProjectTrusted()` propagates through
 * `ParentSnapshot` and `createSubagentSession` into the child's real
 * `SettingsManager` and `DefaultResourceLoader`.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorkspace, makeWorkspaceProvider } from "#test/helpers/make-workspace";
import { createFactorySession } from "#test/helpers/subagent-session-io";

const sdk = vi.hoisted(() => ({
  agentDir: "",
  capturedSessions: [] as Array<{ settingsManager: SettingsManager; resourceLoader: DefaultResourceLoader }>,
  createRuntime: vi.fn(async (): Promise<unknown> => ({ marker: "child-runtime" })),
  ModelRegistry: vi.fn(function (this: Record<string, unknown>) {
    this.registerProvider = vi.fn();
  }),
  createAgentSession: vi.fn(
    async (options: { settingsManager: SettingsManager; resourceLoader: DefaultResourceLoader }): Promise<unknown> => {
      sdk.capturedSessions.push({
        settingsManager: options.settingsManager,
        resourceLoader: options.resourceLoader,
      });
      return { session: createFactorySession() };
    },
  ),
}));

vi.mock("@earendil-works/pi-coding-agent", async () => {
  const actual = await vi.importActual<typeof import("@earendil-works/pi-coding-agent")>(
    "@earendil-works/pi-coding-agent",
  );
  return {
    ...actual,
    getAgentDir: () => sdk.agentDir,
    createAgentSession: sdk.createAgentSession,
    ModelRegistry: sdk.ModelRegistry,
    ModelRuntime: { create: sdk.createRuntime },
  };
});

import subagentsExtension from "#src/index";
import { getSubagentsService } from "#src/service/service";

function makePi() {
  const tools = new Map<string, any>();
  const handlers = new Map<string, any[]>();
  return {
    pi: {
      registerMessageRenderer: vi.fn(),
      registerTool: vi.fn((tool: any) => tools.set(tool.name, tool)),
      registerCommand: vi.fn(),
      on: vi.fn((event: string, handler: any) => {
        const list = handlers.get(event);
        if (list) list.push(handler);
        else handlers.set(event, [handler]);
      }),
      events: { emit: vi.fn(), on: vi.fn(() => vi.fn()) },
      appendEntry: vi.fn(),
      sendMessage: vi.fn(),
      exec: vi.fn(async () => ({ stdout: "", stderr: "", code: 1 })),
      getAllTools: vi.fn((): { name: string }[] => []),
    } as any,
    tools,
    fire: async (event: string, ...args: any[]) => {
      for (const handler of handlers.get(event) ?? []) {
        await handler(...args);
      }
    },
  };
}

function makeParentCtx(cwd: string, agentDir: string, trusted: boolean) {
  return {
    hasUI: false,
    ui: { setStatus: vi.fn(), setWidget: vi.fn() },
    cwd,
    model: undefined,
    modelRegistry: {
      find: vi.fn(),
      getAvailable: vi.fn(() => []),
      getRegisteredProviderIds: vi.fn(() => []),
      getRegisteredNativeProvider: vi.fn(),
      getRegisteredProviderConfig: vi.fn(),
    },
    isProjectTrusted: () => trusted,
    sessionManager: {
      getSessionId: vi.fn(() => "parent-session-1"),
      getSessionFile: vi.fn(() => join(agentDir, "sessions", "parent.jsonl")),
      getBranch: vi.fn(() => []),
    },
    getSystemPrompt: vi.fn(() => "parent prompt"),
  } as any;
}

function populateProjectResources(dir: string): void {
  mkdirSync(join(dir, ".pi", "extensions"), { recursive: true });
  mkdirSync(join(dir, ".pi", "skills", "project-pi-skill"), { recursive: true });
  mkdirSync(join(dir, ".agents", "skills", "project-agents-skill"), { recursive: true });

  writeFileSync(join(dir, ".pi", "settings.json"), JSON.stringify({ theme: "dark" }));
  writeFileSync(
    join(dir, ".pi", "extensions", "project-ext.ts"),
    "export default function () {}\n",
  );
  writeFileSync(
    join(dir, ".pi", "skills", "project-pi-skill", "SKILL.md"),
    "---\nname: project-pi-skill\ndescription: Project pi skill\n---\nInstructions.\n",
  );
  writeFileSync(
    join(dir, ".agents", "skills", "project-agents-skill", "SKILL.md"),
    "---\nname: project-agents-skill\ndescription: Project agents skill\n---\nInstructions.\n",
  );
}

describe("child session project trust propagation", () => {
  let rootDir: string;
  let agentDir: string;
  let projectDir: string;

  beforeEach(() => {
    rootDir = realpathSync(mkdtempSync(join(tmpdir(), "pi-subagents-trust-")));
    agentDir = join(rootDir, "agent");
    projectDir = join(rootDir, "project");
    mkdirSync(join(agentDir, "sessions"), { recursive: true });
    mkdirSync(join(agentDir, "skills", "global-skill"), { recursive: true });
    writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "solarized" }));
    writeFileSync(
      join(agentDir, "skills", "global-skill", "SKILL.md"),
      "---\nname: global-skill\ndescription: Global skill\n---\nGlobal instructions.\n",
    );
    populateProjectResources(projectDir);

    sdk.agentDir = agentDir;
    sdk.capturedSessions.length = 0;
    sdk.createAgentSession.mockClear();
    vi.spyOn(process, "cwd").mockReturnValue(projectDir);
  });

  afterEach(() => {
    vi.mocked(process.cwd).mockRestore();
    rmSync(rootDir, { recursive: true, force: true });
  });

  it("ignores .pi/settings.json, .pi/extensions, and project skills when the parent is untrusted", async () => {
    const { pi, tools, fire } = makePi();
    subagentsExtension(pi);
    await fire("session_start", {}, makeParentCtx(projectDir, agentDir, false));

    await tools.get("subagent").execute(
      "tc-1",
      {
        prompt: "inspect",
        description: "untrusted child",
        subagent_type: "general-purpose",
        run_in_background: false,
      },
      undefined,
      undefined,
    );

    expect(sdk.capturedSessions).toHaveLength(1);
    const { settingsManager, resourceLoader } = sdk.capturedSessions[0];
    expect(settingsManager.isProjectTrusted()).toBe(false);
    expect(settingsManager.getProjectSettings()).toEqual({});
    expect(settingsManager.getThemeSetting()).toBe("solarized");
    expect(
      resourceLoader.getExtensions().extensions.some((ext) => ext.path.includes("project-ext.ts")),
    ).toBe(false);
    const skillNames = resourceLoader.getSkills().skills.map((skill) => skill.name);
    expect(skillNames).toContain("global-skill");
    expect(skillNames).not.toContain("project-pi-skill");
    expect(skillNames).not.toContain("project-agents-skill");

    await fire("session_shutdown", { type: "session_shutdown", reason: "quit" }, {});
  });

  it("propagates untrusted parent state to SubagentsService.spawn and relocated workspaces", async () => {
    const worktreeDir = join(rootDir, "worktree");
    populateProjectResources(worktreeDir);

    const { pi, fire } = makePi();
    subagentsExtension(pi);
    await fire("session_start", {}, makeParentCtx(projectDir, agentDir, false));

    const service = getSubagentsService()!;
    const unregister = service.registerWorkspaceProvider(
      makeWorkspaceProvider(makeWorkspace(worktreeDir)),
    );

    service.spawn("general-purpose", "inspect", { description: "service child" });
    await service.waitForAll();
    unregister();

    expect(sdk.capturedSessions).toHaveLength(1);
    const { settingsManager, resourceLoader } = sdk.capturedSessions[0];
    expect(settingsManager.isProjectTrusted()).toBe(false);
    expect(settingsManager.getProjectSettings()).toEqual({});
    expect(settingsManager.getThemeSetting()).toBe("solarized");
    expect(
      resourceLoader.getExtensions().extensions.some((ext) => ext.path.includes("project-ext.ts")),
    ).toBe(false);
    const skillNames = resourceLoader.getSkills().skills.map((skill) => skill.name);
    expect(skillNames).toContain("global-skill");
    expect(skillNames).not.toContain("project-pi-skill");
    expect(skillNames).not.toContain("project-agents-skill");

    await fire("session_shutdown", { type: "session_shutdown", reason: "quit" }, {});
  });

  it("keeps project settings and resources disabled when excludedExtensionPackages is configured", async () => {
    writeFileSync(
      join(agentDir, "subagents.json"),
      JSON.stringify({ excludedExtensionPackages: ["npm:excluded-pkg"] }),
    );

    const { pi, tools, fire } = makePi();
    subagentsExtension(pi);
    await fire("session_start", {}, makeParentCtx(projectDir, agentDir, false));

    await tools.get("subagent").execute(
      "tc-1",
      {
        prompt: "inspect",
        description: "untrusted with exclusions",
        subagent_type: "general-purpose",
        run_in_background: false,
      },
      undefined,
      undefined,
    );

    expect(sdk.capturedSessions).toHaveLength(1);
    const { settingsManager, resourceLoader } = sdk.capturedSessions[0];
    expect(settingsManager.isProjectTrusted()).toBe(false);
    expect(settingsManager.getProjectSettings()).toEqual({});
    expect(settingsManager.getThemeSetting()).toBe("solarized");
    expect(
      resourceLoader.getExtensions().extensions.some((ext) => ext.path.includes("project-ext.ts")),
    ).toBe(false);
    const skillNames = resourceLoader.getSkills().skills.map((skill) => skill.name);
    expect(skillNames).toContain("global-skill");
    expect(skillNames).not.toContain("project-pi-skill");
    expect(skillNames).not.toContain("project-agents-skill");

    await fire("session_shutdown", { type: "session_shutdown", reason: "quit" }, {});
  });

  it("loads project settings, extensions, and skills when the parent is trusted", async () => {
    const { pi, tools, fire } = makePi();
    subagentsExtension(pi);
    await fire("session_start", {}, makeParentCtx(projectDir, agentDir, true));

    await tools.get("subagent").execute(
      "tc-1",
      {
        prompt: "inspect",
        description: "trusted child",
        subagent_type: "general-purpose",
        run_in_background: false,
      },
      undefined,
      undefined,
    );

    expect(sdk.capturedSessions).toHaveLength(1);
    const { settingsManager, resourceLoader } = sdk.capturedSessions[0];
    expect(settingsManager.isProjectTrusted()).toBe(true);
    expect(settingsManager.getProjectSettings()).toEqual({ theme: "dark" });
    expect(settingsManager.getThemeSetting()).toBe("dark");
    expect(
      resourceLoader.getExtensions().extensions.some((ext) => ext.path.includes("project-ext.ts")),
    ).toBe(true);
    expect(
      resourceLoader.getSkills().skills.map((skill) => skill.name),
    ).toContain("project-pi-skill");
    expect(
      resourceLoader.getSkills().skills.map((skill) => skill.name),
    ).toContain("project-agents-skill");

    await fire("session_shutdown", { type: "session_shutdown", reason: "quit" }, {});
  });

  it("reflects mid-session changes to ctx.isProjectTrusted() on subsequent spawns", async () => {
    let trusted = false;
    const { pi, tools, fire } = makePi();
    subagentsExtension(pi);
    const ctx = makeParentCtx(projectDir, agentDir, false);
    ctx.isProjectTrusted = () => trusted;
    await fire("session_start", {}, ctx);

    await tools.get("subagent").execute(
      "tc-1",
      {
        prompt: "first",
        description: "before trust",
        subagent_type: "general-purpose",
        run_in_background: false,
      },
      undefined,
      undefined,
    );

    trusted = true;

    await tools.get("subagent").execute(
      "tc-2",
      {
        prompt: "second",
        description: "after trust",
        subagent_type: "general-purpose",
        run_in_background: false,
      },
      undefined,
      undefined,
    );

    expect(sdk.capturedSessions).toHaveLength(2);
    expect(sdk.capturedSessions[0].settingsManager.isProjectTrusted()).toBe(false);
    expect(sdk.capturedSessions[0].settingsManager.getProjectSettings()).toEqual({});
    expect(sdk.capturedSessions[1].settingsManager.isProjectTrusted()).toBe(true);
    expect(sdk.capturedSessions[1].settingsManager.getProjectSettings()).toEqual({ theme: "dark" });

    await fire("session_shutdown", { type: "session_shutdown", reason: "quit" }, {});
  });
});
