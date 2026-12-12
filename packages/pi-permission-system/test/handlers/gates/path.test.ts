import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock node:fs so realpathSync (used by canonicalizePath) is controllable.
// Default implementation is identity — lexical tests are unaffected.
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

import { AccessPath } from "#src/access-intent/access-path";
import type { GateDescriptor } from "#src/handlers/gates/descriptor";
import { isGateDescriptor } from "#src/handlers/gates/descriptor";
import { describePathGate } from "#src/handlers/gates/path";
import { PathSessionSuggester } from "#src/handlers/gates/path-session-suggester";
import type { ToolCallContext } from "#src/handlers/gates/types";
import {
  pathFlavorForPlatform,
  posixPathFlavor,
  win32PathFlavor,
} from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";

import {
  makeGateCheckResult as makeCheckResult,
  makeDenyCoverage,
  makeResolver,
} from "#test/helpers/gate-fixtures";

// ── helpers ────────────────────────────────────────────────────────────────

// path.test.ts uses read-tool defaults; the shared makeTcc uses bash defaults.
function makeTcc(overrides: Partial<ToolCallContext> = {}): ToolCallContext {
  return {
    toolName: "read",
    agentName: null,
    input: { path: ".env" },
    toolCallId: "tc-1",
    cwd: "/test/project",
    ...overrides,
  };
}

// The gate reads the path normalizer (platform + cwd baked in) from the
// session; here it is bound to the makeTcc default cwd.
const normalizer = new PathNormalizer(
  pathFlavorForPlatform(process.platform),
  "/test/project",
);

// ── tests ──────────────────────────────────────────────────────────────────

describe("describePathGate", () => {
  beforeEach(() => {
    realpathSync.mockReset();
    realpathSync.mockImplementation((p: string) => p);
  });

  it("returns null for non-path-bearing tools", () => {
    const resolver = makeResolver();
    const result = describePathGate(
      makeTcc({ toolName: "bash", input: { command: "ls" } }),
      resolver,
      normalizer,
    );
    expect(result).toBeNull();
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it("returns null when tool has no extractable path", () => {
    const resolver = makeResolver();
    const result = describePathGate(
      makeTcc({ toolName: "read", input: {} }),
      resolver,
      normalizer,
    );
    expect(result).toBeNull();
  });

  it("returns null when path check result is allow", () => {
    const resolver = makeResolver(makeCheckResult({ state: "allow" }));
    const result = describePathGate(makeTcc(), resolver, normalizer);
    expect(result).toBeNull();
  });

  it("returns null when matchedPattern is undefined (universal default)", () => {
    const resolver = makeResolver(
      makeCheckResult({
        state: "ask",
        matchedPattern: undefined,
        source: "special",
        origin: { layer: "default" },
      }),
    );
    const result = describePathGate(makeTcc(), resolver, normalizer);
    expect(result).toBeNull();
  });

  it("returns GateDescriptor when matchedPattern is defined (explicit path rule)", () => {
    const resolver = makeResolver(
      makeCheckResult({
        state: "ask",
        matchedPattern: "*.env",
        source: "special",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      }),
    );
    const result = describePathGate(makeTcc(), resolver, normalizer);
    expect(result).not.toBeNull();
    expect(isGateDescriptor(result)).toBe(true);
  });

  it("returns GateDescriptor when path check result is deny", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "deny", matchedPattern: "*.env" }),
    );
    const result = describePathGate(makeTcc(), resolver, normalizer);
    expect(result).not.toBeNull();
    expect(isGateDescriptor(result)).toBe(true);
    const desc = result as GateDescriptor;
    expect(desc.surface).toBe("path_read");
    expect(desc.preCheck?.state).toBe("deny");
  });

  it("returns GateDescriptor when path check result is ask", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "ask", matchedPattern: "*.env" }),
    );
    const result = describePathGate(makeTcc(), resolver, normalizer);
    expect(result).not.toBeNull();
    expect(isGateDescriptor(result)).toBe(true);
    const desc = result as GateDescriptor;
    expect(desc.surface).toBe("path_read");
    expect(desc.preCheck?.state).toBe("ask");
  });

  it("descriptor has correct session approval surface and pattern", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "ask", matchedPattern: "*" }),
    );
    const result = describePathGate(
      makeTcc({ input: { path: "/test/project/src/.env" } }),
      resolver,
      normalizer,
    ) as GateDescriptor;
    expect(result.sessionApproval).toBeDefined();
    expect(result.sessionApproval?.grants[0]?.surface).toBe("path_read");
    expect(result.sessionApproval?.grants).toHaveLength(1);
  });

  it("binds a current-directory file's session approval to the cwd subtree", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "ask", matchedPattern: "*" }),
    );
    const result = describePathGate(
      makeTcc({ input: { path: "index.html" }, cwd: "/test/project" }),
      resolver,
      normalizer,
    ) as GateDescriptor;
    expect(result.sessionApproval?.grants[0]?.surface).toBe("path_read");
    expect(
      result.sessionApproval?.grants.map((grant) => grant.pattern),
    ).toEqual(["/test/project/*"]);
  });

  it("descriptor denialContext references the file path and tool name", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "deny", matchedPattern: "*.env" }),
    );
    const result = describePathGate(
      makeTcc(),
      resolver,
      normalizer,
    ) as GateDescriptor;
    expect(result.payload.kind).toBe("path");
    expect(result.payload.request.toolName).toBe("read");
    expect(result.payload.request.value).toBe(".env");
    expect(result.payload.request.requester.agentName).toBeNull();
  });

  it("carries the child-fixed access facts on promptDetails (path surface)", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "ask", matchedPattern: "*.env" }),
    );
    const result = describePathGate(
      makeTcc(),
      resolver,
      normalizer,
    ) as GateDescriptor;
    const accessPath = AccessPath.forPath(".env", {
      cwd: "/test/project",
      flavor: posixPathFlavor,
    });
    expect(result.promptDetails.accessIntent).toEqual({
      surface: "path_read",
      matchValues: accessPath.matchValues(),
      boundaryValue: accessPath.boundaryValue(),
    });
  });

  it("logContext carries the request facts and no prompt wording", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "ask", matchedPattern: "*.env" }),
    );
    const result = describePathGate(
      makeTcc({ agentName: "agent-1", toolCallId: "tc-5" }),
      resolver,
      normalizer,
    ) as GateDescriptor;
    // Full-shape rather than a subset: the request facts and the request id are
    // stamped by the runner, so these five fields are the whole of the gate's
    // own contribution.
    expect(result.logContext).toEqual({
      source: "tool_call",
      toolCallId: "tc-5",
      toolName: "read",
      agentName: "agent-1",
      path: ".env",
    });
  });

  it("emits a path payload naming the matched rule", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "ask", matchedPattern: "*.env" }),
    );
    const result = describePathGate(
      makeTcc(),
      resolver,
      normalizer,
    ) as GateDescriptor;

    expect(result.payload.kind).toBe("path");
    expect(result.payload.request.value).toBe(".env");
    expect(result.payload.request.matchedPattern).toBe("*.env");
    // A tool's direction is its identity, which the tool fact already states.
    expect(result.payload.request.decidingPath).toBeNull();
  });

  it("descriptor decision uses surface 'path' and the file path as value", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "deny", matchedPattern: "*.env" }),
    );
    const result = describePathGate(
      makeTcc(),
      resolver,
      normalizer,
    ) as GateDescriptor;
    expect(result.decision.surface).toBe("path_read");
    expect(result.decision.value).toBe(".env");
  });

  it("resolves the path surface with an access-path intent and agent name", () => {
    const resolver = makeResolver(makeCheckResult({ state: "allow" }));
    describePathGate(makeTcc({ agentName: "my-agent" }), resolver, normalizer);
    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "access-path",
      surface: "path_read",
      path: AccessPath.forPath(".env", {
        cwd: "/test/project",
        flavor: posixPathFlavor,
      }),
      agentName: "my-agent",
    });
  });

  it("emits an access-path whose matchValues include the symlink-resolved form (#486)", () => {
    // /test/project/.env is a symlink to /vault/secret.env.
    realpathSync.mockImplementation((p: string) =>
      p === "/test/project/.env" ? "/vault/secret.env" : p,
    );
    const resolver = makeResolver(makeCheckResult({ state: "allow" }));
    describePathGate(makeTcc(), resolver, normalizer);

    const intent = resolver.resolve.mock.lastCall?.[0];
    expect(intent?.kind).toBe("access-path");
    expect(intent?.kind === "access-path" && intent.path.matchValues()).toEqual(
      ["/test/project/.env", ".env", "/vault/secret.env"],
    );
  });
});

describe("describePathGate — a session grant that would cover a config deny", () => {
  const ask = makeResolver(
    makeCheckResult({ state: "ask", matchedPattern: "/test/project/*" }),
  );
  const tcc = makeTcc({ input: { path: "/test/project/src/a.ts" } });

  it("grants the exact path and carries the deny for the label", () => {
    const suggester = new PathSessionSuggester(
      normalizer,
      makeDenyCoverage({
        path_read: {
          "/test/project/src/*": ["/test/project/src/secrets/*"],
        },
      }),
    );

    const desc = describePathGate(tcc, ask, normalizer, {
      suggester,
    }) as GateDescriptor;

    expect(desc.sessionApproval?.grants).toStrictEqual([
      { surface: "path_read", pattern: "/test/project/src/a.ts" },
    ]);
    expect(desc.promptDetails.coveredDenies).toStrictEqual({
      proven: ["/test/project/src/secrets/*"],
      family: [],
    });
  });

  it("carries no covered denies when the directory grant covers none", () => {
    const desc = describePathGate(tcc, ask, normalizer) as GateDescriptor;

    expect(desc.sessionApproval?.grants).toStrictEqual([
      { surface: "path_read", pattern: "/test/project/src/*" },
    ]);
    expect(desc.promptDetails).not.toHaveProperty("coveredDenies");
  });
});

// Home-relative path characterization (#350) ──────────────────────────────
//
// The gate passes the raw path to the resolver; home expansion is handled
// downstream by normalizeInput. These tests lock in that the gate works
// correctly when the tool input contains a ~/... or $HOME/... path.

describe("describePathGate — home-relative paths", () => {
  it("passes raw ~/... path to resolver and builds descriptor on deny", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "deny", matchedPattern: "~/.ssh/*" }),
    );
    const result = describePathGate(
      makeTcc({ input: { path: "~/.ssh/config" } }),
      resolver,
      normalizer,
    ) as GateDescriptor;

    expect(isGateDescriptor(result)).toBe(true);
    expect(result.preCheck?.state).toBe("deny");
    // Raw path preserved on the payload for display.
    expect(result.payload.kind).toBe("path");
    expect(result.payload.request.toolName).toBe("read");
    expect(result.payload.request.value).toBe("~/.ssh/config");
    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "access-path",
      surface: "path_read",
      path: AccessPath.forPath("~/.ssh/config", {
        cwd: "/test/project",
        flavor: posixPathFlavor,
      }),
      agentName: undefined,
    });
  });

  it("passes raw $HOME/... path to resolver and builds descriptor on deny", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "deny", matchedPattern: "$HOME/.ssh/*" }),
    );
    const result = describePathGate(
      makeTcc({ input: { path: "$HOME/.ssh/config" } }),
      resolver,
      normalizer,
    ) as GateDescriptor;

    expect(isGateDescriptor(result)).toBe(true);
    expect(result.preCheck?.state).toBe("deny");
    expect(result.payload.kind).toBe("path");
    expect(result.payload.request.value).toBe("$HOME/.ssh/config");
  });

  it("returns null when home-relative path resolves to allow", () => {
    const resolver = makeResolver(makeCheckResult({ state: "allow" }));
    const result = describePathGate(
      makeTcc({ input: { path: "~/.ssh/config" } }),
      resolver,
      normalizer,
    );
    expect(result).toBeNull();
  });
});

// Extension and MCP tools are now path-gated (#352) ──────────────────────────

describe("describePathGate — extension and MCP tools (#352)", () => {
  function extractorLookup(toolName: string, key: string) {
    return {
      resolve: (name: string) =>
        name === toolName
          ? {
              extractor: (input: Record<string, unknown>) =>
                typeof input[key] === "string" ? input[key] : undefined,
              origin: "local" as const,
            }
          : undefined,
    };
  }

  it("gates an extension tool that exposes input.path", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "deny", matchedPattern: "*.env" }),
    );
    const result = describePathGate(
      makeTcc({ toolName: "my-ext", input: { path: ".env" } }),
      resolver,
      normalizer,
    );
    expect(isGateDescriptor(result)).toBe(true);
    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "access-path",
      surface: "path",
      path: AccessPath.forPath(".env", {
        cwd: "/test/project",
        flavor: posixPathFlavor,
      }),
      agentName: undefined,
    });
  });

  it("gates an MCP tool via arguments.path", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "deny", matchedPattern: "*.env" }),
    );
    const result = describePathGate(
      makeTcc({ toolName: "mcp", input: { arguments: { path: ".env" } } }),
      resolver,
      normalizer,
    );
    expect(isGateDescriptor(result)).toBe(true);
    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "access-path",
      surface: "path",
      path: AccessPath.forPath(".env", {
        cwd: "/test/project",
        flavor: posixPathFlavor,
      }),
      agentName: undefined,
    });
  });

  it("uses a registered extractor's path for a custom-shaped tool", () => {
    const resolver = makeResolver(
      makeCheckResult({ state: "deny", matchedPattern: "*" }),
    );
    describePathGate(
      makeTcc({ toolName: "ffgrep", input: { target: "/etc/passwd" } }),
      resolver,
      normalizer,
      { extractors: extractorLookup("ffgrep", "target") },
    );
    expect(resolver.resolve).toHaveBeenCalledWith({
      kind: "access-path",
      surface: "path",
      path: AccessPath.forPath("/etc/passwd", {
        cwd: "/test/project",
        flavor: posixPathFlavor,
      }),
      agentName: undefined,
    });
  });

  it("returns null for an extension tool without a path", () => {
    const resolver = makeResolver();
    const result = describePathGate(
      makeTcc({ toolName: "my-ext", input: { other: true } }),
      resolver,
      normalizer,
    );
    expect(result).toBeNull();
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  describe("tool-identity direction routing", () => {
    /** The gate names the narrowest `path`-family surface the tool proves. */
    function surfacesFor(toolName: string) {
      const resolver = makeResolver(
        makeCheckResult({ state: "ask", matchedPattern: "*.env" }),
      );
      const descriptor = describePathGate(
        makeTcc({ toolName, input: { path: ".env" } }),
        resolver,
        normalizer,
      ) as GateDescriptor;
      return {
        intent: vi.mocked(resolver.resolve).mock.calls[0][0].surface,
        descriptor: descriptor.surface,
        approval: descriptor.sessionApproval?.grants[0]?.surface,
        facts: descriptor.promptDetails.accessIntent?.surface,
        decision: descriptor.decision.surface,
        payload: descriptor.payload.request.surface,
      };
    }

    it.each(["read", "grep", "find", "ls"])(
      "names path_read for %s, whose read is proven by its identity",
      (toolName) => {
        expect(surfacesFor(toolName)).toEqual({
          intent: "path_read",
          descriptor: "path_read",
          approval: "path_read",
          facts: "path_read",
          decision: "path_read",
          payload: "path_read",
        });
      },
    );

    it("names path_write for write", () => {
      expect(surfacesFor("write")).toEqual({
        intent: "path_write",
        descriptor: "path_write",
        approval: "path_write",
        facts: "path_write",
        decision: "path_write",
        payload: "path_write",
      });
    });

    it("names the bare family for edit, which reads and writes", () => {
      expect(surfacesFor("edit")).toEqual({
        intent: "path",
        descriptor: "path",
        approval: "path",
        facts: "path",
        decision: "path",
        payload: "path",
      });
    });

    it("keeps the payload kind 'path' so renderer dispatch is untouched", () => {
      const result = describePathGate(
        makeTcc({ toolName: "read" }),
        makeResolver(
          makeCheckResult({ state: "ask", matchedPattern: "*.env" }),
        ),
        normalizer,
      ) as GateDescriptor;
      expect(result.payload.kind).toBe("path");
    });
  });

  it("derives the session approval through the injected flavor, not the host", () => {
    // A native Windows path carries backslash separators the *host* POSIX
    // `node:path` cannot see, so an ambient derivation collapses it to `./*`
    // and the recorded grant matches nothing (#655).
    const result = describePathGate(
      makeTcc({
        input: { path: "src\\foo.ts" },
        cwd: "C:\\Projects\\App",
      }),
      makeResolver(makeCheckResult({ state: "ask", matchedPattern: "*.ts" })),
      new PathNormalizer(win32PathFlavor, "C:\\Projects\\App"),
    );
    expect(isGateDescriptor(result)).toBe(true);
    expect(
      (result as GateDescriptor).sessionApproval?.grants.map(
        (grant) => grant.pattern,
      ),
    ).toEqual(["c:\\projects\\app\\src\\*"]);
  });
});
