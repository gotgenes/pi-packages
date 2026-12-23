import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BashExternalPath } from "#src/access-intent/bash/bash-path-resolver";
import type { AskEscalator } from "#src/authority/authorizer-selection";
import {
  foldDeclaredCommandEffects,
  NO_DECLARED_COMMAND_EFFECTS,
} from "#src/config/command-effects-config";
import { isGateDescriptor } from "#src/handlers/gates/descriptor";
import { ToolCallGatePipeline } from "#src/handlers/gates/tool-call-gate-pipeline";
import { PathNormalizer } from "#src/path/path-normalizer";
import type { InfrastructureReadScope } from "#src/path/pi-infrastructure-read";
import {
  makeDenyCoverage,
  makeGateInputs,
  makeGateRunner,
  makeResolver,
  makeSurfaceDenyingResolver,
  makeTcc,
} from "#test/helpers/gate-fixtures";
import { makeCheckResult } from "#test/helpers/handler-fixtures";

// ── BashProgram.parse mock ─────────────────────────────────────────────────

const { mockBashProgramParse } = vi.hoisted(() => ({
  mockBashProgramParse: vi.fn(),
}));

vi.mock("#src/access-intent/bash/program", () => ({
  BashProgram: { parse: mockBashProgramParse },
}));

// Mock node:fs so realpathSync (used by canonicalizePath) is controllable for
// the per-tool symlink-resolution test. Default implementation is identity.
const realpathSync = vi.hoisted(() => {
  const fn = vi.fn<(path: string) => string>((p) => p);
  // `native` is the same spy, so the POSIX canonicalizer is controlled too.
  return Object.assign(fn, { native: fn });
});
vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  return {
    ...actual,
    realpathSync,
    default: { ...actual, realpathSync },
  };
});

function makeMockBashProgram(command = "echo hello") {
  return {
    commandText: vi.fn(() => command),
    commands: vi.fn<() => []>(() => []),
    pathRuleCandidates: vi.fn<() => []>(() => []),
    externalAccesses: vi.fn<() => BashExternalPath[]>(() => []),
  };
}

// ── ToolCallGatePipeline ───────────────────────────────────────────────────

describe("ToolCallGatePipeline", () => {
  beforeEach(() => {
    mockBashProgramParse.mockReset();
    mockBashProgramParse.mockResolvedValue(makeMockBashProgram());
    realpathSync.mockReset();
    realpathSync.mockImplementation((p: string) => p);
  });

  // ── non-bash tools ───────────────────────────────────────────────────────

  describe("evaluate — non-bash tool", () => {
    it("returns allow when all gates pass", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      const result = await pipeline.evaluate(
        makeTcc({ toolName: "read", input: {} }),
        runner,
      );

      expect(result).toEqual({ action: "allow" });
    });

    it("returns block when the tool gate denies", async () => {
      const resolver = makeResolver(
        makeCheckResult({ state: "deny", matchedPattern: "*" }),
      );
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      const result = await pipeline.evaluate(
        makeTcc({ toolName: "read", input: {} }),
        runner,
      );

      expect(result).toMatchObject({ action: "block" });
    });

    it("short-circuits after the first blocking gate without evaluating later ones", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const runSpy = vi
        .spyOn(runner, "run")
        .mockResolvedValue({ action: "block", reason: "first gate blocked" });

      const pipeline = new ToolCallGatePipeline(resolver, inputs);
      const result = await pipeline.evaluate(
        makeTcc({ toolName: "read", input: {} }),
        runner,
      );

      expect(result).toEqual({ action: "block", reason: "first gate blocked" });
      // Pipeline looped to the first gate, got block, and stopped — not all 7 gates.
      expect(runSpy).toHaveBeenCalledTimes(1);
    });

    it("calls getToolPreviewLimits() during evaluate", async () => {
      const getToolPreviewLimits = vi.fn(() => ({
        toolInputPreviewMaxLength: 500,
        toolTextSummaryMaxLength: 100,
      }));
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs({ getToolPreviewLimits });
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(makeTcc({ toolName: "read", input: {} }), runner);

      expect(getToolPreviewLimits).toHaveBeenCalled();
    });

    it("calls getInfrastructureReadScope() during evaluate", async () => {
      const getInfrastructureReadScope = vi.fn<() => InfrastructureReadScope>(
        () => ({ dirs: [], excludedDirs: [] }),
      );
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs({ getInfrastructureReadScope });
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(makeTcc({ toolName: "read", input: {} }), runner);

      expect(getInfrastructureReadScope).toHaveBeenCalled();
    });

    it("calls getActiveSkillEntries() during evaluate", async () => {
      const getActiveSkillEntries = vi.fn<() => []>(() => []);
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs({ getActiveSkillEntries });
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({ toolName: "read", input: { path: "notes.md" } }),
        runner,
      );

      expect(getActiveSkillEntries).toHaveBeenCalled();
    });

    it("does not call BashProgram.parse for non-bash tools", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(makeTcc({ toolName: "read", input: {} }), runner);

      expect(mockBashProgramParse).not.toHaveBeenCalled();
    });
  });

  // ── deny pre-emption (#899) ──────────────────────────────────────────────

  describe("evaluate — a deny pre-empts a gate that would prompt", () => {
    // The `path` gate (#2) asks and the per-tool gate (#6) denies, which is the
    // reported ordering: an `ask` suspended the call before the deny was
    // consulted.
    function askingPathDenyingTool() {
      const resolver = makeResolver();
      resolver.resolve.mockImplementation((intent) =>
        intent.surface === "read"
          ? makeCheckResult({ state: "deny", matchedPattern: "secret*" })
          : makeCheckResult({ state: "ask", matchedPattern: "*" }),
      );
      return resolver;
    }

    it("runs the denying gate first and never reaches the asking one", async () => {
      const resolver = askingPathDenyingTool();
      const { runner, deps } = makeGateRunner();
      const runSpy = vi.spyOn(runner, "run");
      const pipeline = new ToolCallGatePipeline(resolver, makeGateInputs());

      const result = await pipeline.evaluate(
        makeTcc({ toolName: "read", input: { path: "secrets.txt" } }),
        runner,
      );

      expect(result).toMatchObject({ action: "block" });
      expect(runSpy).toHaveBeenCalledTimes(1);
      const firstGate = runSpy.mock.calls[0][0];
      expect(isGateDescriptor(firstGate) && firstGate.surface).toBe("read");
      expect(deps.escalate).not.toHaveBeenCalled();
    });

    it("still prompts when no gate denies", async () => {
      const resolver = makeResolver(
        makeCheckResult({ state: "ask", matchedPattern: "*" }),
      );
      const { runner, deps } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, makeGateInputs());

      await pipeline.evaluate(
        makeTcc({ toolName: "read", input: { path: "secrets.txt" } }),
        runner,
      );

      expect(deps.escalate).toHaveBeenCalled();
    });
  });

  describe("evaluate — self-protection", () => {
    const agentsDir = "/test/cwd/.pi/agents";

    it("asks a human about a write to a protected root the rules allow", async () => {
      const { runner, deps } = makeGateRunner({
        escalate: vi.fn<AskEscalator["escalate"]>().mockResolvedValue({
          approved: false,
          state: "denied",
          decidedBy: { kind: "user", via: "dialog" },
        }),
      });
      const pipeline = new ToolCallGatePipeline(
        makeResolver(makeCheckResult()),
        makeGateInputs({
          getSelfProtectedRoots: () => [
            { path: agentsDir, kind: "policy-file" },
          ],
        }),
      );

      const result = await pipeline.evaluate(
        makeTcc({ toolName: "write", input: { path: `${agentsDir}/a.md` } }),
        runner,
      );

      expect(result).toMatchObject({ action: "block" });
      expect(deps.escalate).toHaveBeenCalledWith(
        expect.objectContaining({
          accessIntent: expect.objectContaining({
            selfProtection: "policy-file",
          }),
        }),
      );
    });

    it("allows the same write when nothing is protected", async () => {
      const { runner, deps } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(
        makeResolver(makeCheckResult()),
        makeGateInputs(),
      );

      const result = await pipeline.evaluate(
        makeTcc({ toolName: "write", input: { path: `${agentsDir}/a.md` } }),
        runner,
      );

      expect(result).toEqual({ action: "allow" });
      expect(deps.escalate).not.toHaveBeenCalled();
    });
  });

  // ── bash tool ────────────────────────────────────────────────────────────

  describe("evaluate — bash tool", () => {
    it("returns allow when the bash command is permitted", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      const result = await pipeline.evaluate(
        makeTcc({ toolName: "bash", input: { command: "echo hello" } }),
        runner,
      );

      expect(result).toEqual({ action: "allow" });
    });

    it("parses BashProgram exactly once per evaluate for bash tools with a command", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({ toolName: "bash", input: { command: "echo hello" } }),
        runner,
      );

      expect(mockBashProgramParse).toHaveBeenCalledTimes(1);
      expect(mockBashProgramParse).toHaveBeenCalledWith(
        "echo hello",
        expect.any(PathNormalizer),
        { workdir: undefined, commandEffects: NO_DECLARED_COMMAND_EFFECTS },
      );
    });

    it("does not parse BashProgram when the bash command is empty", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({ toolName: "bash", input: { command: "" } }),
        runner,
      );

      expect(mockBashProgramParse).not.toHaveBeenCalled();
    });

    it("parses a bash command with no policy input — candidacy is not rule-driven (#645)", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({
          toolName: "bash",
          input: { command: "cat id_rsa" },
          agentName: "my-agent",
        }),
        runner,
      );

      expect(mockBashProgramParse).toHaveBeenCalledWith(
        "cat id_rsa",
        expect.any(PathNormalizer),
        { workdir: undefined, commandEffects: NO_DECLARED_COMMAND_EFFECTS },
      );
    });
  });

  // ── aliased shell tool (#574) ────────────────────────────────────────────

  describe("evaluate — commandEffects declarations", () => {
    it("hands the session's declarations to BashProgram.parse", async () => {
      const declared = foldDeclaredCommandEffects(
        NO_DECLARED_COMMAND_EFFECTS,
        { git: { subcommands: { log: "read" } } },
        "project",
      );
      const getCommandEffects = vi.fn(() => declared);
      const inputs = makeGateInputs({ getCommandEffects });
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(
        makeResolver(makeCheckResult()),
        inputs,
      );

      await pipeline.evaluate(
        makeTcc({ input: { command: "git log ~/x" } }),
        runner,
      );

      expect(mockBashProgramParse).toHaveBeenCalledWith(
        "git log ~/x",
        expect.any(PathNormalizer),
        { workdir: undefined, commandEffects: declared },
      );
    });
  });

  describe("evaluate — aliased shell tool (#574)", () => {
    const execAliases = {
      exec_command: { commandArgument: "cmd", workdirArgument: "workdir" },
    };

    function bashProgramWithCommand(text: string) {
      return {
        commandText: vi.fn(() => text),
        commands: vi.fn(() => [{ text }]),
        pathRuleCandidates: vi.fn<() => []>(() => []),
        externalAccesses: vi.fn<() => BashExternalPath[]>(() => []),
      };
    }

    it("consults getShellToolAliases and parses the aliased command argument", async () => {
      const getShellToolAliases = vi.fn(() => execAliases);
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs({ getShellToolAliases });
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({ toolName: "exec_command", input: { cmd: "npm install" } }),
        runner,
      );

      expect(getShellToolAliases).toHaveBeenCalled();
      expect(mockBashProgramParse).toHaveBeenCalledWith(
        "npm install",
        expect.any(PathNormalizer),
        { workdir: undefined, commandEffects: NO_DECLARED_COMMAND_EFFECTS },
      );
    });

    it("threads the aliased workdir argument into BashProgram.parse (#574)", async () => {
      const inputs = makeGateInputs({
        getShellToolAliases: () => execAliases,
      });
      const resolver = makeResolver(makeCheckResult());
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({
          toolName: "exec_command",
          input: { cmd: "cat file", workdir: "/etc" },
        }),
        runner,
      );

      expect(mockBashProgramParse).toHaveBeenCalledWith(
        "cat file",
        expect.any(PathNormalizer),
        { workdir: "/etc", commandEffects: NO_DECLARED_COMMAND_EFFECTS },
      );
    });

    it("resolves the aliased per-tool check on the bash surface, never the tool's own", async () => {
      mockBashProgramParse.mockResolvedValue(
        bashProgramWithCommand("npm install"),
      );
      const resolver = makeResolver(
        makeCheckResult({ source: "bash", command: "npm install" }),
      );
      const inputs = makeGateInputs({
        getShellToolAliases: () => execAliases,
      });
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({ toolName: "exec_command", input: { cmd: "npm install" } }),
        runner,
      );

      const bashCall = resolver.resolve.mock.calls.find(
        ([intent]) => intent.surface === "bash",
      );
      expect(bashCall?.[0]).toEqual({
        kind: "bash-command",
        surface: "bash",
        command: "npm install",
        spellings: [],
        agentName: undefined,
      });
      const aliasCall = resolver.resolve.mock.calls.find(
        ([intent]) => intent.surface === "exec_command",
      );
      expect(aliasCall).toBeUndefined();
    });

    it("blocks an aliased command denied on the bash surface", async () => {
      mockBashProgramParse.mockResolvedValue(
        bashProgramWithCommand("npm install"),
      );
      const resolver = makeResolver();
      resolver.resolve.mockImplementation((intent) =>
        intent.surface === "bash"
          ? makeCheckResult({
              state: "deny",
              source: "bash",
              command: "npm install",
              matchedPattern: "npm *",
            })
          : makeCheckResult(),
      );
      const inputs = makeGateInputs({
        getShellToolAliases: () => execAliases,
      });
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      const result = await pipeline.evaluate(
        makeTcc({ toolName: "exec_command", input: { cmd: "npm install" } }),
        runner,
      );

      expect(result).toMatchObject({ action: "block" });
    });

    it("does not treat an extension tool as a shell without a shellTools alias", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs(); // getShellToolAliases → undefined
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({ toolName: "exec_command", input: { cmd: "npm install" } }),
        runner,
      );

      expect(mockBashProgramParse).not.toHaveBeenCalled();
    });
  });

  // ── extractors option threading (#352) ───────────────────────────────────

  describe("evaluate — extractors option threading (#352)", () => {
    const extractors = {
      resolve: (name: string) =>
        name === "ffgrep"
          ? {
              extractor: (input: Record<string, unknown>) =>
                typeof input.target === "string" ? input.target : undefined,
              origin: "local" as const,
            }
          : undefined,
    };

    it("forwards extractors so a custom-shaped tool is path-gated", async () => {
      // Deny only the cross-cutting `path` surface, so a block can only come
      // from the path gate seeing the extracted path.
      const resolver = makeSurfaceDenyingResolver("path");
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs, {
        extractors,
      });

      const result = await pipeline.evaluate(
        makeTcc({
          toolName: "ffgrep",
          input: { target: "/test/project/secret.env" },
        }),
        runner,
      );

      expect(result).toMatchObject({ action: "block" });
    });

    it("without extractors the custom-shaped tool is not path-gated", async () => {
      const resolver = makeSurfaceDenyingResolver("path");
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      const result = await pipeline.evaluate(
        makeTcc({
          toolName: "ffgrep",
          input: { target: "/test/project/secret.env" },
        }),
        runner,
      );

      expect(result).toEqual({ action: "allow" });
    });
  });

  // ── per-tool path-bearing gate (#502) ────────────────────────────────────

  describe("evaluate — per-tool path-bearing gate (#502)", () => {
    it("emits an access-path intent on the tool-name surface for a path-bearing tool", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(
        makeTcc({ toolName: "read", input: { path: "/test/cwd/foo.ts" } }),
        runner,
      );

      const perTool = resolver.resolve.mock.calls.find(
        ([intent]) => intent.surface === "read",
      );
      expect(perTool?.[0].kind).toBe("access-path");
    });

    it("keeps a path-bearing tool with no path on the tool intent", async () => {
      const resolver = makeResolver(makeCheckResult());
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      await pipeline.evaluate(makeTcc({ toolName: "read", input: {} }), runner);

      const perTool = resolver.resolve.mock.calls.find(
        ([intent]) => intent.surface === "read",
      );
      expect(perTool?.[0].kind).toBe("tool");
    });

    it("blocks when a per-tool rule matches the symlink-resolved form", async () => {
      // /test/cwd/foo.env is a symlink to /vault/foo.env; the per-tool rule is
      // keyed on the resolved target, which is only reachable via matchValues().
      realpathSync.mockImplementation((p: string) =>
        p === "/test/cwd/foo.env" ? "/vault/foo.env" : p,
      );
      const resolver = makeResolver();
      resolver.resolve.mockImplementation((intent) =>
        intent.kind === "access-path" &&
        intent.surface === "read" &&
        intent.path.matchValues().includes("/vault/foo.env")
          ? makeCheckResult({ state: "deny", matchedPattern: "*.env" })
          : makeCheckResult(),
      );
      const inputs = makeGateInputs();
      const { runner } = makeGateRunner();
      const pipeline = new ToolCallGatePipeline(resolver, inputs);

      const result = await pipeline.evaluate(
        makeTcc({ toolName: "read", input: { path: "/test/cwd/foo.env" } }),
        runner,
      );

      expect(result).toMatchObject({ action: "block" });
    });
  });

  // ── deny-aware path suggestions ─────────────────────────────────────────────

  describe("evaluate — deny coverage reaches the path suggestions", () => {
    it("narrows the path gate's and the per-tool gate's grants to the exact path", async () => {
      const resolver = makeResolver(
        makeCheckResult({ state: "ask", matchedPattern: "*" }),
      );
      const denyCoverage = makeDenyCoverage({
        path_write: { "/test/cwd/src/*": ["/test/cwd/src/secrets/*"] },
        write: { "/test/cwd/src/*": ["/test/cwd/src/secrets/*"] },
      });
      const { runner } = makeGateRunner();
      const run = vi
        .spyOn(runner, "run")
        .mockResolvedValue({ action: "allow" });
      const pipeline = new ToolCallGatePipeline(resolver, makeGateInputs(), {
        denyCoverage,
      });

      await pipeline.evaluate(
        makeTcc({
          toolName: "write",
          agentName: "ops",
          input: { path: "/test/cwd/src/a.ts", content: "x" },
        }),
        runner,
      );

      const descriptors = run.mock.calls
        .map(([gate]) => gate)
        .filter(isGateDescriptor);
      expect(
        descriptors.map((desc) => desc.sessionApproval?.grants),
      ).toStrictEqual([
        [{ surface: "path_write", pattern: "/test/cwd/src/a.ts" }],
        [{ surface: "write", pattern: "/test/cwd/src/a.ts" }],
      ]);
      expect(descriptors[1]?.promptDetails.sessionLabel).toBe(
        'Yes, allow write "/test/cwd/src/a.ts" for this session (config denies "/test/cwd/src/secrets/*")',
      );
      expect(denyCoverage.denyPatternsCoveredBy).toHaveBeenCalledWith(
        "path_write",
        ["/test/cwd/src/*", "src/*"],
        "ops",
      );
    });
  });
});
