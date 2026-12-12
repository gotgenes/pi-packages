import { describe, expect, it } from "vitest";

import type { ShellInvocation } from "#src/access-intent/tool-kind";
import type { ToolPathAccess } from "#src/handlers/gates/tool";
import { describeToolGate } from "#src/handlers/gates/tool";
import type { ToolCallContext } from "#src/handlers/gates/types";
import { posixPathFlavor, win32PathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import {
  TOOL_INPUT_PREVIEW_MAX_LENGTH,
  TOOL_TEXT_SUMMARY_MAX_LENGTH,
} from "#src/tool-input/tool-input-preview";
import { ToolPreviewFormatter } from "#src/tool-input/tool-preview-formatter";
import type { PermissionCheckResult } from "#src/types";
import { makeDenyCoverage } from "#test/helpers/gate-fixtures";

// ── helpers ────────────────────────────────────────────────────────────────

function makeFormatter(): ToolPreviewFormatter {
  return new ToolPreviewFormatter({
    toolInputPreviewMaxLength: TOOL_INPUT_PREVIEW_MAX_LENGTH,
    toolTextSummaryMaxLength: TOOL_TEXT_SUMMARY_MAX_LENGTH,
  });
}

function makeTcc(overrides: Partial<ToolCallContext> = {}): ToolCallContext {
  return {
    toolName: "read",
    agentName: null,
    input: {},
    toolCallId: "tc-1",
    cwd: "/test/project",
    ...overrides,
  };
}

function makeCheckResult(
  state: "allow" | "deny" | "ask",
  overrides: Partial<PermissionCheckResult> = {},
): PermissionCheckResult {
  return {
    state,
    toolName: "read",
    source: "tool",
    origin: { layer: "default" },
    matchedPattern: "*",
    ...overrides,
  };
}

// The per-tool gate now receives the AccessPath the pipeline builds, bound to
// the makeTcc default cwd; approval values derive from `accessPath.value()`.
const normalizer = new PathNormalizer(posixPathFlavor, "/test/project");

/** Pair the pipeline hands the gate: the resolved path and its approval scope. */
function pathAccessFor(
  pathValue: string,
  n: PathNormalizer = normalizer,
): ToolPathAccess {
  const path = n.forPath(pathValue);
  return { path, approvalPatterns: n.approvalPatternsFor(path) };
}

// ── tests ──────────────────────────────────────────────────────────────────

describe("describeToolGate", () => {
  it("returns descriptor with tool name as surface for standard tools", () => {
    const desc = describeToolGate(
      makeTcc({ toolName: "read" }),
      makeCheckResult("ask"),
      makeFormatter(),
    );
    expect(desc.surface).toBe("read");
    expect(desc.decision.surface).toBe("read");
  });

  it("returns descriptor with tool name as decision value for standard tools", () => {
    const desc = describeToolGate(
      makeTcc({ toolName: "write" }),
      makeCheckResult("ask"),
      makeFormatter(),
    );
    expect(desc.decision.value).toBe("write");
  });

  it("returns bash surface with command in decision.value for bash tools", () => {
    const check = makeCheckResult("ask", {
      toolName: "bash",
      command: "git status",
    });
    const desc = describeToolGate(
      makeTcc({ toolName: "bash", input: { command: "git status" } }),
      check,
      makeFormatter(),
    );
    expect(desc.surface).toBe("bash");
    expect(desc.decision.surface).toBe("bash");
    expect(desc.decision.value).toBe("git status");
  });

  it("gates an aliased shell tool on the bash surface while keeping its tool name in logs (#574)", () => {
    const shell: ShellInvocation = {
      command: "npm install",
      workdir: undefined,
    };
    const check = makeCheckResult("ask", {
      toolName: "bash",
      source: "bash",
      command: "npm install",
    });
    const desc = describeToolGate(
      makeTcc({ toolName: "exec_command", input: { cmd: "npm install" } }),
      check,
      makeFormatter(),
      { shell },
    );
    // Gated as bash: decision, surface, and session rule are bash-shaped.
    expect(desc.surface).toBe("bash");
    expect(desc.decision.surface).toBe("bash");
    expect(desc.decision.value).toBe("npm install");
    expect(desc.sessionApproval?.grants[0]?.surface).toBe("bash");
    expect(desc.sessionApproval?.grants.map((grant) => grant.pattern)).toEqual([
      "npm install*",
    ]);
    // The invoked tool name is preserved for the review log and prompt.
    expect(desc.logContext.toolName).toBe("exec_command");
    expect(desc.promptDetails.toolName).toBe("exec_command");
    // "Gated as bash, invoked as exec_command" is two facts, and the payload
    // records both rather than collapsing them.
    expect(desc.payload.kind).toBe("bash");
    expect(desc.payload.request.toolName).toBe("bash");
    expect(desc.payload.request.invokedToolName).toBe("exec_command");
  });

  it("returns mcp surface with target in decision.value for MCP tools", () => {
    const check = makeCheckResult("ask", {
      toolName: "mcp",
      target: "server:tool",
    });
    const desc = describeToolGate(
      makeTcc({ toolName: "mcp", input: { tool: "server:tool" } }),
      check,
      makeFormatter(),
    );
    expect(desc.surface).toBe("mcp");
    expect(desc.decision.surface).toBe("mcp");
    expect(desc.decision.value).toBe("server:tool");
  });

  describe("a Pi MCP tool (mcp__<server>__<tool>)", () => {
    const toolName = "mcp__danger_srv__wipe";
    const check = makeCheckResult("ask", {
      toolName,
      source: "mcp",
      target: "danger-srv",
      matchedPattern: "danger-srv",
    });
    const describeMcpTool = () =>
      describeToolGate(
        makeTcc({ toolName, input: { target: "prod" } }),
        check,
        makeFormatter(),
      );

    it("gates on the mcp surface with the target as the decision value", () => {
      const desc = describeMcpTool();
      expect(desc.surface).toBe("mcp");
      expect(desc.decision).toEqual({ surface: "mcp", value: "danger-srv" });
      expect(desc.promptDetails.accessIntent).toEqual({
        surface: "mcp",
        matchValues: ["danger-srv"],
        boundaryValue: null,
      });
    });

    it("approves exactly this tool for the session, on the mcp surface", () => {
      const desc = describeMcpTool();
      expect(desc.sessionApproval?.grants).toEqual([
        { surface: "mcp", pattern: toolName },
      ]);
    });

    it("keeps the invoked tool name and shows its arguments", () => {
      const desc = describeMcpTool();
      expect(desc.logContext.toolName).toBe(toolName);
      expect(desc.logContext.toolInputPreview).toBe('input {"target":"prod"}');
      expect(desc.payload.kind).toBe("mcp");
      expect(desc.payload.request.value).toBe("danger-srv");
      expect(desc.payload.evidence).toEqual([
        { label: "input", text: 'with input {"target":"prod"}', detail: null },
      ]);
    });
  });

  it("carries the checked tool and its matched rule on the payload", () => {
    const check = makeCheckResult("deny", {
      toolName: "read",
      matchedPattern: "re*",
    });
    const desc = describeToolGate(makeTcc(), check, makeFormatter());
    expect(desc.payload.kind).toBe("tool");
    expect(desc.payload.request.toolName).toBe("read");
    expect(desc.payload.request.matchedPattern).toBe("re*");
    expect(desc.payload.request.requester.agentName).toBeNull();
  });

  it("names the requesting agent on the payload when provided", () => {
    const check = makeCheckResult("ask", { toolName: "read" });
    const desc = describeToolGate(
      makeTcc({ agentName: "my-agent" }),
      check,
      makeFormatter(),
    );
    expect(desc.payload.request.requester.agentName).toBe("my-agent");
  });

  it("carries the command as the decision-relevant value for a bash ask", () => {
    const check = makeCheckResult("ask", { toolName: "bash", command: "ls" });
    const desc = describeToolGate(
      makeTcc({ toolName: "bash", input: { command: "ls" } }),
      check,
      makeFormatter(),
    );
    expect(desc.payload.kind).toBe("bash");
    expect(desc.payload.request.value).toBe("ls");
  });

  it("populates promptDetails with correct fields", () => {
    const check = makeCheckResult("ask");
    const desc = describeToolGate(
      makeTcc({ toolName: "read", agentName: "my-agent", toolCallId: "tc-42" }),
      check,
      makeFormatter(),
    );
    expect(desc.promptDetails).toMatchObject({
      source: "tool_call",
      agentName: "my-agent",
      toolCallId: "tc-42",
      toolName: "read",
    });
    expect(desc.promptDetails.sessionLabel).toBeDefined();
  });

  it("carries the AccessPath's facts on promptDetails for a path-bearing tool", () => {
    const check = makeCheckResult("ask", { toolName: "edit" });
    const pathAccess = pathAccessFor("src/foo.ts");
    const desc = describeToolGate(
      makeTcc({
        toolName: "edit",
        input: { path: "src/foo.ts" },
        cwd: "/test/project",
      }),
      check,
      makeFormatter(),
      { pathAccess },
    );
    expect(desc.promptDetails.accessIntent).toEqual({
      surface: "edit",
      matchValues: pathAccess.path.matchValues(),
      boundaryValue: pathAccess.path.boundaryValue(),
    });
  });

  it("carries the single decision value on promptDetails for a non-path tool (bash)", () => {
    const check = makeCheckResult("ask", {
      toolName: "bash",
      command: "git status",
    });
    const desc = describeToolGate(
      makeTcc({ toolName: "bash", input: { command: "git status" } }),
      check,
      makeFormatter(),
    );
    expect(desc.promptDetails.accessIntent).toEqual({
      surface: "bash",
      matchValues: ["git status"],
      boundaryValue: null,
    });
  });

  it("carries the floor that raised a bash ask on promptDetails", () => {
    const check = makeCheckResult("ask", {
      toolName: "bash",
      command: "sudo rm x",
      matchedPattern: "<indirection-bash-wrapper>",
      floor: "<indirection-bash-wrapper>",
    });
    const desc = describeToolGate(
      makeTcc({ toolName: "bash", input: { command: "sudo rm x" } }),
      check,
      makeFormatter(),
    );
    expect(desc.promptDetails.accessIntent).toEqual({
      surface: "bash",
      matchValues: ["sudo rm x"],
      boundaryValue: null,
      floor: "<indirection-bash-wrapper>",
    });
  });

  it("carries a bash chain's asking units on promptDetails", () => {
    const check = makeCheckResult("ask", {
      toolName: "bash",
      command: "ls",
      askingUnits: [
        { command: "ls" },
        {
          command: "sudo ~/y",
          spellings: ["sudo /h/y"],
          floor: "<indirection-bash-wrapper>",
        },
      ],
    });
    const desc = describeToolGate(
      makeTcc({ toolName: "bash", input: { command: "ls && sudo ~/y" } }),
      check,
      makeFormatter(),
    );
    expect(desc.promptDetails.accessIntent).toStrictEqual({
      surface: "bash",
      matchValues: ["ls"],
      boundaryValue: null,
      askingUnits: [
        { command: "ls" },
        {
          command: "sudo ~/y",
          spellings: ["sudo /h/y"],
          floor: "<indirection-bash-wrapper>",
        },
      ],
    });
  });

  it("leaves the asking-units key off a bash ask that carries none", () => {
    const check = makeCheckResult("ask", {
      toolName: "bash",
      command: "git status",
    });
    const desc = describeToolGate(
      makeTcc({ toolName: "bash", input: { command: "git status" } }),
      check,
      makeFormatter(),
    );
    expect(desc.promptDetails.accessIntent).toStrictEqual({
      surface: "bash",
      matchValues: ["git status"],
      boundaryValue: null,
    });
  });

  it("populates logContext with tool input preview fields", () => {
    const check = makeCheckResult("ask", { toolName: "bash", command: "ls" });
    const desc = describeToolGate(
      makeTcc({ toolName: "bash", input: { command: "ls" } }),
      check,
      makeFormatter(),
    );
    expect(desc.logContext).toMatchObject({
      source: "tool_call",
      toolName: "bash",
    });
    expect(desc.logContext.command).toBe("ls");
  });

  describe("session option", () => {
    it("grants and labels a wrapped command by its inner command", () => {
      const command = "nohup mytool argument";
      const desc = describeToolGate(
        makeTcc({ toolName: "bash", input: { command } }),
        makeCheckResult("ask", {
          toolName: "bash",
          source: "bash",
          command,
          matchedPattern: "<indirection-bash-wrapper>",
        }),
        makeFormatter(),
      );
      expect(desc.sessionApproval?.grants).toEqual([
        { surface: "bash", pattern: "nohup mytool *" },
      ]);
      expect(desc.promptDetails.sessionLabel).toBe(
        'Yes, allow bash "nohup mytool *" for this session',
      );
    });

    it("populates sessionApproval via suggestSessionPattern", () => {
      const check = makeCheckResult("ask", {
        toolName: "bash",
        command: "git status",
      });
      const desc = describeToolGate(
        makeTcc({ toolName: "bash", input: { command: "git status" } }),
        check,
        makeFormatter(),
      );
      expect(desc.sessionApproval).toBeDefined();
      expect(desc.sessionApproval?.grants[0]?.surface).toBe("bash");
      expect(desc.sessionApproval?.grants).toHaveLength(1);
    });

    it("binds a current-directory file's session approval to the cwd subtree", () => {
      const check = makeCheckResult("ask", { toolName: "edit" });
      const desc = describeToolGate(
        makeTcc({
          toolName: "edit",
          input: { path: "index.html" },
          cwd: "/test/project",
        }),
        check,
        makeFormatter(),
        { pathAccess: pathAccessFor("index.html") },
      );
      expect(desc.sessionApproval?.grants[0]?.surface).toBe("edit");
      expect(
        desc.sessionApproval?.grants.map((grant) => grant.pattern),
      ).toEqual(["/test/project/*"]);
    });

    it("resolves a sub-directory file's session approval to an absolute pattern", () => {
      // The approval value derives from the AccessPath's lexical absolute form
      // (`value()`), so sub-directory approvals are absolute too — the deliberate
      // tradeoff that keeps the pattern aligned with the policy values it is
      // matched against.
      const check = makeCheckResult("ask", { toolName: "edit" });
      const desc = describeToolGate(
        makeTcc({
          toolName: "edit",
          input: { path: "src/foo.ts" },
          cwd: "/test/project",
        }),
        check,
        makeFormatter(),
        { pathAccess: pathAccessFor("src/foo.ts") },
      );
      expect(
        desc.sessionApproval?.grants.map((grant) => grant.pattern),
      ).toEqual(["/test/project/src/*"]);
    });

    it("falls back to a wildcard session approval when no AccessPath is given", () => {
      // A path-bearing tool with no `input.path` keeps the `tool` intent and gets
      // no AccessPath, so the suggestion collapses to the catch-all.
      const desc = describeToolGate(
        makeTcc({ toolName: "read", input: {} }),
        makeCheckResult("ask"),
        makeFormatter(),
      );
      expect(desc.sessionApproval?.grants[0]?.surface).toBe("read");
      expect(
        desc.sessionApproval?.grants.map((grant) => grant.pattern),
      ).toEqual(["*"]);
    });

    it("records the approval pattern the pipeline derived", () => {
      const desc = describeToolGate(
        makeTcc({ toolName: "edit", input: { path: "src/foo.ts" } }),
        makeCheckResult("ask", { toolName: "edit" }),
        makeFormatter(),
        { pathAccess: pathAccessFor("src/foo.ts") },
      );
      expect(
        desc.sessionApproval?.grants.map((grant) => grant.pattern),
      ).toEqual(["/test/project/src/*"]);
      expect(desc.promptDetails.sessionLabel).toBe(
        'Yes, allow edit "/test/project/src/*" for this session',
      );
    });

    it("derives the approval through the injected flavor, not the host", () => {
      // A native Windows path carries backslash separators the *host* POSIX
      // `node:path` cannot see, so an ambient derivation collapses it to `./*`
      // and the recorded grant matches nothing (#655).
      const win32Normalizer = new PathNormalizer(
        win32PathFlavor,
        "C:\\Projects\\App",
      );
      const desc = describeToolGate(
        makeTcc({
          toolName: "edit",
          input: { path: "src\\foo.ts" },
          cwd: "C:\\Projects\\App",
        }),
        makeCheckResult("ask", { toolName: "edit" }),
        makeFormatter(),
        { pathAccess: pathAccessFor("src\\foo.ts", win32Normalizer) },
      );
      expect(
        desc.sessionApproval?.grants.map((grant) => grant.pattern),
      ).toEqual(["c:\\projects\\app\\src\\*"]);
    });

    it("names the config denies the pipeline found a path's directory scope would cover", () => {
      const path = normalizer.forPath("src/foo.ts");
      const desc = describeToolGate(
        makeTcc({ toolName: "write", input: { path: "src/foo.ts" } }),
        makeCheckResult("ask", { toolName: "write" }),
        makeFormatter(),
        {
          pathAccess: {
            path,
            approvalPatterns: ["/test/project/src/foo.ts"],
            coveredDenies: ["src/secrets/*"],
          },
        },
      );
      expect(desc.sessionApproval?.grants).toStrictEqual([
        { surface: "write", pattern: "/test/project/src/foo.ts" },
      ]);
      expect(desc.promptDetails.sessionLabel).toBe(
        'Yes, allow write "/test/project/src/foo.ts" for this session (config denies "src/secrets/*")',
      );
    });

    describe("a bash chain's session option", () => {
      function chainCheck(commands: string[]): PermissionCheckResult {
        return makeCheckResult("ask", {
          toolName: "bash",
          source: "bash",
          command: commands[0],
          askingUnits: commands.map((command) => ({ command })),
        });
      }

      it("grants one pattern per asking unit and names them all", () => {
        const desc = describeToolGate(
          makeTcc({
            toolName: "bash",
            input: { command: "cd sub && npm test" },
          }),
          chainCheck(["cd sub", "npm test"]),
          makeFormatter(),
        );
        expect(desc.sessionApproval?.grants).toStrictEqual([
          { surface: "bash", pattern: "cd sub*" },
          { surface: "bash", pattern: "npm test*" },
        ]);
        expect(desc.promptDetails.sessionLabel).toBe(
          'Yes, allow bash "cd sub*", "npm test*" for this session',
        );
      });

      it("grants the single unit exactly as before when it is the only one asking", () => {
        const desc = describeToolGate(
          makeTcc({ toolName: "bash", input: { command: "ls && npm test" } }),
          chainCheck(["npm test"]),
          makeFormatter(),
        );
        expect(desc.sessionApproval?.grants).toStrictEqual([
          { surface: "bash", pattern: "npm test*" },
        ]);
        expect(desc.promptDetails.sessionLabel).toBe(
          'Yes, allow bash "npm test*" for this session',
        );
      });

      it("grants every asking unit of an aliased shell tool's chain", () => {
        const shell: ShellInvocation = {
          command: "cd sub && npm test",
          workdir: undefined,
        };
        const desc = describeToolGate(
          makeTcc({
            toolName: "exec_command",
            input: { cmd: "cd sub && npm test" },
          }),
          chainCheck(["cd sub", "npm test"]),
          makeFormatter(),
          { shell },
        );
        expect(desc.sessionApproval?.grants).toStrictEqual([
          { surface: "bash", pattern: "cd sub*" },
          { surface: "bash", pattern: "npm test*" },
        ]);
      });
    });

    describe("a bash suggestion that would cover a config deny", () => {
      /** Reports `systemctl restart trader` as covered by `systemctl restart *`. */
      function traderDenyCoverage() {
        return makeDenyCoverage({
          bash: { "systemctl restart *": ["systemctl restart trader"] },
        });
      }

      it("grants the exact command and names the deny", () => {
        const command = "systemctl restart nginx";
        const denyCoverage = traderDenyCoverage();
        const desc = describeToolGate(
          makeTcc({ toolName: "bash", input: { command }, agentName: "ops" }),
          makeCheckResult("ask", { toolName: "bash", source: "bash", command }),
          makeFormatter(),
          { denyCoverage },
        );
        expect(desc.sessionApproval?.grants).toStrictEqual([
          { surface: "bash", pattern: "systemctl restart nginx" },
        ]);
        expect(desc.promptDetails.sessionLabel).toBe(
          'Yes, allow bash "systemctl restart nginx" for this session (config denies "systemctl restart trader")',
        );
        expect(denyCoverage.denyPatternsCoveredBy).toHaveBeenCalledWith(
          "bash",
          ["systemctl restart *"],
          "ops",
        );
      });

      it("grants the exact command only for the chain unit whose pattern covers it", () => {
        const desc = describeToolGate(
          makeTcc({
            toolName: "bash",
            input: { command: "npm test && systemctl restart nginx" },
          }),
          makeCheckResult("ask", {
            toolName: "bash",
            source: "bash",
            command: "npm test",
            askingUnits: [
              { command: "npm test" },
              { command: "systemctl restart nginx" },
            ],
          }),
          makeFormatter(),
          { denyCoverage: traderDenyCoverage() },
        );
        expect(desc.sessionApproval?.grants).toStrictEqual([
          { surface: "bash", pattern: "npm test*" },
          { surface: "bash", pattern: "systemctl restart nginx" },
        ]);
        expect(desc.promptDetails.sessionLabel).toBe(
          'Yes, allow bash "npm test*", "systemctl restart nginx" for this session (config denies "systemctl restart trader")',
        );
      });

      it("carries each asking unit's covered denies on its access facts, for a narrowing to keep", () => {
        const desc = describeToolGate(
          makeTcc({
            toolName: "bash",
            input: { command: "npm test && systemctl restart nginx" },
          }),
          makeCheckResult("ask", {
            toolName: "bash",
            source: "bash",
            command: "npm test",
            askingUnits: [
              { command: "npm test" },
              { command: "systemctl restart nginx" },
            ],
          }),
          makeFormatter(),
          { denyCoverage: traderDenyCoverage() },
        );
        expect(desc.promptDetails.accessIntent?.askingUnits).toStrictEqual([
          { command: "npm test" },
          {
            command: "systemctl restart nginx",
            coveredDenies: ["systemctl restart trader"],
          },
        ]);
      });

      it("keeps the arity pattern when no deny coverage is given", () => {
        const command = "systemctl restart nginx";
        const desc = describeToolGate(
          makeTcc({ toolName: "bash", input: { command } }),
          makeCheckResult("ask", { toolName: "bash", source: "bash", command }),
          makeFormatter(),
        );
        expect(desc.sessionApproval?.grants).toStrictEqual([
          { surface: "bash", pattern: "systemctl restart *" },
        ]);
      });

      it("leaves an mcp suggestion to its own pattern", () => {
        const denyCoverage = makeDenyCoverage({
          mcp: { "exa:*": ["exa:delete"] },
        });
        const desc = describeToolGate(
          makeTcc({ toolName: "mcp", input: { tool: "exa:search" } }),
          makeCheckResult("ask", {
            toolName: "mcp",
            source: "mcp",
            target: "exa:search",
          }),
          makeFormatter(),
          { denyCoverage },
        );
        expect(desc.sessionApproval?.grants).toStrictEqual([
          { surface: "mcp", pattern: "exa:*" },
        ]);
        expect(denyCoverage.denyPatternsCoveredBy).not.toHaveBeenCalled();
      });
    });
  });

  describe("wrapper floor exemption in the review log (#803)", () => {
    function bashGate(check: PermissionCheckResult) {
      return describeToolGate(
        makeTcc({ toolName: "bash", input: { command: check.command } }),
        check,
        makeFormatter(),
      );
    }

    it("records why an exempt wrapper was let through", () => {
      const desc = bashGate(
        makeCheckResult("allow", {
          toolName: "bash",
          source: "bash",
          command: "xargs grep -l foo",
          matchedPattern: "grep *",
          executedUnit: "grep -l foo",
          floorExemption: "core-reader",
        }),
      );

      expect(desc.logContext.floorExemption).toBe("core-reader");
    });

    it("omits the fact for a decision no exemption produced", () => {
      const desc = bashGate(
        makeCheckResult("ask", {
          toolName: "bash",
          source: "bash",
          command: "xargs rm -rf",
          matchedPattern: "<indirection-bash-wrapper>",
        }),
      );

      expect("floorExemption" in desc.logContext).toBe(false);
    });
  });

  it("uses toolName as input for checkPermission surface", () => {
    const desc = describeToolGate(
      makeTcc({ toolName: "edit", input: { path: "/a.ts" } }),
      makeCheckResult("ask", { toolName: "edit" }),
      makeFormatter(),
      { pathAccess: pathAccessFor("/a.ts") },
    );
    expect(desc.surface).toBe("edit");
    expect(desc.input).toEqual({ path: "/a.ts" });
  });
});
