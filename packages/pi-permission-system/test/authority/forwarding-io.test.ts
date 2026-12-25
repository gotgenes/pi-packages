import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cleanupPermissionForwardingLocationIfEmpty,
  ensureDirectoryExists,
  formatUnknownErrorMessage,
  isErrnoCode,
  logPermissionForwardingError,
  logPermissionForwardingWarning,
  readForwardedPermissionRequest,
  readForwardedPermissionResponse,
  tryRemoveDirectoryIfEmpty,
  writeJsonFileAtomic,
} from "#src/authority/forwarding-io";
import {
  createPermissionForwardingLocation,
  type ForwardedAccessIntent,
  type ForwardedPermissionRequest,
} from "#src/authority/permission-forwarding";
import type { DebugReviewLogger } from "#src/logging/session-logger";
import type { ExecutedBashCommand } from "#src/types";
import { makePromptPayload } from "#test/helpers/prompt-details-fixtures";

// ── helpers ────────────────────────────────────────────────────────────────

function makeLogger(): DebugReviewLogger {
  return {
    review: vi.fn(),
    debug: vi.fn(),
  };
}

// ── formatUnknownErrorMessage ──────────────────────────────────────────────

describe("formatUnknownErrorMessage", () => {
  it("returns the error message for Error instances", () => {
    expect(formatUnknownErrorMessage(new Error("oops"))).toBe("oops");
  });

  it("converts non-Error values to string", () => {
    expect(formatUnknownErrorMessage("raw string")).toBe("raw string");
    expect(formatUnknownErrorMessage(42)).toBe("42");
  });

  it("falls back to String(error) for Error with empty message", () => {
    // error.message is falsy (""), so the function falls through to String(error)
    const e = new Error("");
    expect(formatUnknownErrorMessage(e)).toBe("Error");
  });
});

// ── isErrnoCode ────────────────────────────────────────────────────────────

describe("isErrnoCode", () => {
  it("returns true when code matches", () => {
    expect(isErrnoCode({ code: "ENOENT" }, "ENOENT")).toBe(true);
  });

  it("returns false when code does not match", () => {
    expect(isErrnoCode({ code: "EACCES" }, "ENOENT")).toBe(false);
  });

  it("returns false for null", () => {
    expect(isErrnoCode(null, "ENOENT")).toBe(false);
  });

  it("returns false when no code property", () => {
    expect(isErrnoCode({}, "ENOENT")).toBe(false);
  });
});

// ── logPermissionForwardingWarning ─────────────────────────────────────────

describe("logPermissionForwardingWarning", () => {
  it("calls logger.review with the warning event", () => {
    const logger = makeLogger();
    logPermissionForwardingWarning(logger, "something went wrong");
    expect(logger.review).toHaveBeenCalledWith(
      "permission_forwarding.warning",
      { message: "something went wrong" },
    );
  });

  it("calls logger.debug with the warning event", () => {
    const logger = makeLogger();
    logPermissionForwardingWarning(logger, "something went wrong");
    expect(logger.debug).toHaveBeenCalledWith("permission_forwarding.warning", {
      message: "something went wrong",
    });
  });

  it("includes formatted error when an error is provided", () => {
    const logger = makeLogger();
    logPermissionForwardingWarning(logger, "bad thing", new Error("fs fail"));
    expect(logger.review).toHaveBeenCalledWith(
      "permission_forwarding.warning",
      { message: "bad thing", error: "fs fail" },
    );
  });

  it("does not throw when logger is null", () => {
    expect(() => logPermissionForwardingWarning(null, "ignored")).not.toThrow();
  });

  it("does not call anything when logger is null", () => {
    // Verify the null-logger path is a true no-op — cannot easily spy on null,
    // but we can verify the call succeeds silently.
    expect(() =>
      logPermissionForwardingWarning(null, "msg", new Error("err")),
    ).not.toThrow();
  });
});

// ── logPermissionForwardingError ───────────────────────────────────────────

describe("logPermissionForwardingError", () => {
  it("calls logger.review with the error event", () => {
    const logger = makeLogger();
    logPermissionForwardingError(logger, "critical failure");
    expect(logger.review).toHaveBeenCalledWith("permission_forwarding.error", {
      message: "critical failure",
    });
  });

  it("calls logger.debug with the error event", () => {
    const logger = makeLogger();
    logPermissionForwardingError(logger, "critical failure");
    expect(logger.debug).toHaveBeenCalledWith("permission_forwarding.error", {
      message: "critical failure",
    });
  });

  it("includes formatted error when an error is provided", () => {
    const logger = makeLogger();
    logPermissionForwardingError(logger, "io error", new Error("ENOENT"));
    expect(logger.review).toHaveBeenCalledWith("permission_forwarding.error", {
      message: "io error",
      error: "ENOENT",
    });
  });

  it("does not throw when logger is null", () => {
    expect(() => logPermissionForwardingError(null, "ignored")).not.toThrow();
  });
});

// ── file permissions ───────────────────────────────────────────────────────

describe("forwarding artifact permissions", () => {
  let root: string;

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("writes a forwarded request owner-only", () => {
    root = mkdtempSync(join(tmpdir(), "io-modes-"));
    const filePath = join(root, "req.json");

    writeJsonFileAtomic(null, filePath, { id: "req-1" });

    expect(statSync(filePath).mode & 0o777).toBe(0o600);
  });

  it("creates a forwarding directory owner-only", () => {
    root = mkdtempSync(join(tmpdir(), "io-modes-"));
    const dirPath = join(root, "sessions", "parent", "requests");

    expect(ensureDirectoryExists(null, dirPath, "requests")).toBe(true);

    expect(statSync(dirPath).mode & 0o777).toBe(0o700);
  });
});

// ── readForwardedPermissionRequest ─────────────────────────────────────────

describe("readForwardedPermissionRequest", () => {
  let root: string | undefined;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  function baseRequest(): ForwardedPermissionRequest {
    return {
      id: "req-1",
      createdAt: 1000,
      requesterSessionId: "child-session",
      targetSessionId: "parent-session",
      requesterAgentName: "researcher",
    };
  }

  /** Write `raw` as a request file and read it back through the reader. */
  function writeAndRead(
    raw: unknown,
    logger: DebugReviewLogger | null = null,
  ): ForwardedPermissionRequest | null {
    root = mkdtempSync(join(tmpdir(), "io-read-"));
    const filePath = join(root, "req.json");
    writeJsonFileAtomic(null, filePath, raw);
    return readForwardedPermissionRequest(logger, filePath);
  }

  describe("accessIntent field", () => {
    it("round-trips a well-formed access intent (path surface)", () => {
      const accessIntent: ForwardedAccessIntent = {
        surface: "path",
        matchValues: ["/worktree/issue-42/src/foo.ts", "src/foo.ts"],
        boundaryValue: "/worktree/issue-42/src/foo.ts",
        requesterCwd: "/worktree/issue-42",
        principal: { sessionId: "child-session", agentName: "researcher" },
      };
      const parsed = writeAndRead({ ...baseRequest(), accessIntent });
      expect(parsed?.accessIntent).toEqual(accessIntent);
    });

    it("round-trips a non-path access intent (skill surface, null boundary)", () => {
      const accessIntent: ForwardedAccessIntent = {
        surface: "skill",
        matchValues: ["deep-research"],
        boundaryValue: null,
        requesterCwd: "/repo",
        principal: { sessionId: "child-session", agentName: "unknown" },
      };
      const parsed = writeAndRead({ ...baseRequest(), accessIntent });
      expect(parsed?.accessIntent).toEqual(accessIntent);
    });

    it("carries only strings on matchValues (the ADR-0002 wire boundary)", () => {
      const accessIntent: ForwardedAccessIntent = {
        surface: "external_directory",
        matchValues: ["/etc/hosts", "/private/etc/hosts"],
        boundaryValue: "/private/etc/hosts",
        requesterCwd: "/repo",
        principal: { sessionId: "child-session", agentName: "researcher" },
      };
      const parsed = writeAndRead({ ...baseRequest(), accessIntent });
      expect(
        parsed?.accessIntent?.matchValues.every((v) => typeof v === "string"),
      ).toBe(true);
      expect(
        parsed?.accessIntent?.boundaryValue === null ||
          typeof parsed?.accessIntent?.boundaryValue === "string",
      ).toBe(true);
    });

    it("reads a request with no access intent as undefined (version skew)", () => {
      const parsed = writeAndRead({ ...baseRequest(), surface: "read" });
      expect(parsed?.accessIntent).toBeUndefined();
      expect(parsed).not.toHaveProperty("accessIntentUnparseable");
      // Display/routing fields still reconstruct.
      expect(parsed?.surface).toBe("read");
      expect(parsed?.requesterAgentName).toBe("researcher");
    });

    it("drops a malformed access intent to undefined (non-string match value)", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        accessIntent: {
          surface: "path",
          matchValues: ["/ok", 42],
          boundaryValue: null,
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "researcher" },
        },
      });
      expect(parsed?.accessIntent).toBeUndefined();
    });

    it("round-trips the floor that raised a bash ask", () => {
      const accessIntent: ForwardedAccessIntent = {
        surface: "bash",
        matchValues: ["sudo rm x"],
        boundaryValue: null,
        floor: "<indirection-bash-wrapper>",
        requesterCwd: "/repo",
        principal: { sessionId: "child-session", agentName: "reviewer" },
      };
      const parsed = writeAndRead({ ...baseRequest(), accessIntent });
      expect(parsed?.accessIntent).toEqual(accessIntent);
    });

    it("drops an access intent whose floor is not a string, so the ask escalates", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        accessIntent: {
          surface: "bash",
          matchValues: ["sudo rm x"],
          boundaryValue: null,
          floor: 42,
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "reviewer" },
        },
      });
      expect(parsed?.accessIntent).toBeUndefined();
    });

    describe("selfProtection", () => {
      function protectedIntent(
        selfProtection: unknown,
      ): Record<string, unknown> {
        return {
          surface: "path_write",
          matchValues: ["/repo/.pi/agents/a.md"],
          boundaryValue: "/repo/.pi/agents/a.md",
          selfProtection,
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "reviewer" },
        };
      }

      it("round-trips what the child's gate protected", () => {
        const parsed = writeAndRead({
          ...baseRequest(),
          accessIntent: protectedIntent("policy-file"),
        });
        expect(parsed?.accessIntent).toStrictEqual(
          protectedIntent("policy-file"),
        );
        expect(parsed).not.toHaveProperty("accessIntentUnparseable");
      });

      it.each([
        ["an unknown protection", "bogus"],
        ["a future protection kind", "kind-from-the-future"],
        ["a boolean", true],
      ])(
        "drops the whole intent and marks it unparseable for %s",
        (_, selfProtection) => {
          const parsed = writeAndRead({
            ...baseRequest(),
            accessIntent: protectedIntent(selfProtection),
          });
          expect(parsed?.accessIntent).toBeUndefined();
          expect(parsed?.accessIntentUnparseable).toBe(true);
        },
      );

      it("ignores a forged accessIntentUnparseable: false on the wire", () => {
        const parsed = writeAndRead({
          ...baseRequest(),
          accessIntent: protectedIntent("kind-from-the-future"),
          accessIntentUnparseable: false,
        });
        expect(parsed?.accessIntent).toBeUndefined();
        expect(parsed?.accessIntentUnparseable).toBe(true);
      });
    });

    describe("askingUnits", () => {
      function bashIntent(askingUnits: unknown): Record<string, unknown> {
        return {
          surface: "bash",
          matchValues: ["ls"],
          boundaryValue: null,
          askingUnits,
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "reviewer" },
        };
      }

      it("round-trips every unit the child left asking, with each one's rule, floor, spellings, and covered denies", () => {
        const accessIntent: ForwardedAccessIntent = {
          surface: "bash",
          matchValues: ["ls"],
          boundaryValue: null,
          askingUnits: [
            { command: "ls", matchedPattern: "*" },
            {
              command: "systemctl restart nginx",
              matchedPattern: "*",
              coveredDenies: ["systemctl restart trader"],
            },
            {
              command: "sudo ~/y",
              spellings: ["sudo /h/y"],
              matchedPattern: "<indirection-bash-wrapper>",
              floor: "<indirection-bash-wrapper>",
            },
          ],
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "reviewer" },
        };
        const parsed = writeAndRead({ ...baseRequest(), accessIntent });
        expect(parsed?.accessIntent).toStrictEqual(accessIntent);
      });

      it("round-trips the commands a wrapper unit runs, nested as deep as the child enumerates them", () => {
        const accessIntent: ForwardedAccessIntent = {
          surface: "bash",
          matchValues: ["sudo ~/y"],
          boundaryValue: null,
          askingUnits: [
            {
              command: "sudo ~/y",
              matchedPattern: "*",
              executedCommands: [
                { command: "~/y", spellings: ["/h/y"] },
                ...executedChain(4),
              ],
            },
          ],
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "reviewer" },
        };
        const parsed = writeAndRead({ ...baseRequest(), accessIntent });
        expect(parsed?.accessIntent).toStrictEqual(accessIntent);
      });

      it.each([
        ["not an array", "ls"],
        ["an empty list", []],
        ["a unit whose command is not a string", [{ command: 42 }]],
        ["a unit whose floor is not a string", [{ command: "ls", floor: 42 }]],
        [
          "a unit whose matched rule is not a string",
          [{ command: "ls", matchedPattern: 42 }],
        ],
        ["a unit that is not an object", [null]],
        [
          "a unit whose spellings are not an array",
          [{ command: "ls", spellings: "x" }],
        ],
        [
          "a unit whose spellings are empty",
          [{ command: "ls", spellings: [] }],
        ],
        [
          "a unit with a spelling that is not a string",
          [{ command: "ls", spellings: [42] }],
        ],
        [
          "a unit whose covered denies are not an array",
          [{ command: "ls", coveredDenies: "x" }],
        ],
        [
          "a unit whose covered denies are empty",
          [{ command: "ls", coveredDenies: [] }],
        ],
        [
          "a unit with a covered deny that is not a string",
          [{ command: "ls", coveredDenies: [42] }],
        ],
        [
          "a unit whose executed commands are not an array",
          [{ command: "sudo rm x", executedCommands: "rm x" }],
        ],
        [
          "a unit whose executed commands are empty",
          [{ command: "sudo rm x", executedCommands: [] }],
        ],
        [
          "an executed command whose command is not a string",
          [{ command: "sudo rm x", executedCommands: [{ command: 42 }] }],
        ],
        [
          "an executed command whose spellings are empty",
          [
            {
              command: "sudo rm x",
              executedCommands: [{ command: "rm x", spellings: [] }],
            },
          ],
        ],
        [
          "an executed command whose own executed commands are empty",
          [
            {
              command: "bash -c 'sudo rm x'",
              executedCommands: [
                { command: "sudo rm x", executedCommands: [] },
              ],
            },
          ],
        ],
        [
          "executed commands nested deeper than the child enumerates",
          [{ command: "sudo rm x", executedCommands: executedChain(5) }],
        ],
      ])("drops the access intent for %s, so the ask escalates", (_, units) => {
        const parsed = writeAndRead({
          ...baseRequest(),
          accessIntent: bashIntent(units),
        });
        expect(parsed?.accessIntent).toBeUndefined();
      });
    });

    describe("delegationLicense", () => {
      function externalIntent(
        license: unknown,
      ): Record<string, unknown> & { delegationLicense?: unknown } {
        return {
          surface: "external_directory",
          matchValues: ["/Sheet1/B1"],
          boundaryValue: "/Sheet1/B1",
          delegationLicense: license,
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "reviewer" },
        };
      }

      it("round-trips the nothing-on-disk license the child's gate granted", () => {
        const accessIntent: ForwardedAccessIntent = {
          surface: "external_directory",
          matchValues: ["/Sheet1/B1"],
          boundaryValue: "/Sheet1/B1",
          delegationLicense: "nothing-on-disk",
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "reviewer" },
        };
        const parsed = writeAndRead({ ...baseRequest(), accessIntent });
        expect(parsed?.accessIntent).toStrictEqual(accessIntent);
      });

      it.each([
        ["an unknown license", "anything-else"],
        ["a boolean", true],
      ])(
        "drops %s but keeps the intent, since absence is the restrictive reading",
        (_, license) => {
          const raw = externalIntent(license);
          const parsed = writeAndRead({ ...baseRequest(), accessIntent: raw });
          const { delegationLicense: _dropped, ...rest } = raw;
          expect(parsed?.accessIntent).toStrictEqual(rest);
        },
      );
    });

    it("drops a malformed access intent to undefined (missing principal)", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        accessIntent: {
          surface: "path",
          matchValues: ["/ok"],
          boundaryValue: null,
          requesterCwd: "/repo",
        },
      });
      expect(parsed?.accessIntent).toBeUndefined();
    });

    it("drops an access intent with no boundary value, which only a non-path surface sets to null", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        accessIntent: {
          surface: "path",
          matchValues: ["/ok"],
          requesterCwd: "/repo",
          principal: { sessionId: "child-session", agentName: "researcher" },
        },
      });
      expect(parsed?.accessIntent).toBeUndefined();
    });

    it("carries no key the reader does not know, on the intent, its principal, or a unit", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        accessIntent: {
          surface: "bash",
          matchValues: ["ls"],
          boundaryValue: null,
          askingUnits: [{ command: "ls", note: "unit extra" }],
          requesterCwd: "/repo",
          principal: {
            sessionId: "child-session",
            agentName: "researcher",
            role: "principal extra",
          },
          note: "intent extra",
        },
      });
      expect(parsed?.accessIntent).toStrictEqual({
        surface: "bash",
        matchValues: ["ls"],
        boundaryValue: null,
        askingUnits: [{ command: "ls" }],
        requesterCwd: "/repo",
        principal: { sessionId: "child-session", agentName: "researcher" },
      });
    });
  });

  describe("sessionApproval field", () => {
    function readSessionApproval(sessionApproval: unknown) {
      return writeAndRead({ ...baseRequest(), sessionApproval })
        ?.sessionApproval;
    }

    it("round-trips a single grant", () => {
      expect(
        readSessionApproval({
          grants: [{ surface: "bash", pattern: "git *" }],
        }),
      ).toEqual({ grants: [{ surface: "bash", pattern: "git *" }] });
    });

    it("round-trips several grants naming different surfaces", () => {
      const grants = [
        { surface: "external_directory_read", pattern: "/outside/*" },
        { surface: "external_directory_write", pattern: "/elsewhere/*" },
      ];
      expect(readSessionApproval({ grants })).toEqual({ grants });
    });

    it("ignores unknown sibling keys on a grant", () => {
      expect(
        readSessionApproval({
          grants: [{ surface: "bash", pattern: "git *", effect: "read" }],
        }),
      ).toEqual({ grants: [{ surface: "bash", pattern: "git *" }] });
    });

    it("reads a request with no session approval as undefined (version skew)", () => {
      const parsed = writeAndRead(baseRequest());
      expect(parsed?.sessionApproval).toBeUndefined();
      // The rest of the request still reconstructs.
      expect(parsed?.requesterAgentName).toBe("researcher");
    });

    it("rejects the pre-#810 shape rather than normalizing it", () => {
      expect(
        readSessionApproval({ surface: "bash", patterns: ["git *"] }),
      ).toBeUndefined();
    });

    it.each([
      ["a non-object", "bash"],
      ["null", null],
      ["an object with no grants", {}],
      ["an empty grant list", { grants: [] }],
      ["a non-array grants", { grants: "bash" }],
      ["a null grant", { grants: [null] }],
      ["an empty surface", { grants: [{ surface: "", pattern: "git *" }] }],
      ["a missing pattern", { grants: [{ surface: "bash" }] }],
      ["a missing surface", { grants: [{ pattern: "git *" }] }],
      ["a non-string pattern", { grants: [{ surface: "bash", pattern: 42 }] }],
      [
        "one bad grant among good ones",
        {
          grants: [
            { surface: "bash", pattern: "git *" },
            { surface: "bash", pattern: 42 },
          ],
        },
      ],
    ])(
      "drops a malformed session approval to undefined (%s)",
      (_label, raw) => {
        expect(readSessionApproval(raw)).toBeUndefined();
      },
    );
  });

  describe("payload field", () => {
    it("round-trips the child's complete prompt payload", () => {
      const payload = makePromptPayload({
        kind: "bash",
        request: {
          requester: {
            agentName: "Explore",
            forwarded: false,
            sessionId: null,
          },
          surface: "bash",
          toolName: "bash",
          invokedToolName: null,
          value: "git push",
          matchedPattern: "git *",
          commandContext: null,
          matchedSpelling: null,
          executedUnit: null,
          decidingPath: {
            path: "/outside/x",
            effect: "unproven",
            effectSource: "unproven",
          },
        },
        evidence: [{ label: "command", text: "git push", detail: null }],
      });
      const parsed = writeAndRead({ ...baseRequest(), payload });
      expect(parsed?.payload).toEqual(payload);
    });

    it.each([
      "declared-global",
      "declared-global-local",
      "declared-project",
      "declared-project-local",
    ] as const)(
      "reads a deciding path whose effect a %s declaration established",
      (effectSource) => {
        const payload = makePromptPayload();
        const decidingPath = { path: "/x", effect: "read", effectSource };
        const parsed = writeAndRead({
          ...baseRequest(),
          payload: {
            ...payload,
            request: { ...payload.request, decidingPath },
          },
        });
        expect(parsed?.payload?.request.decidingPath).toEqual(decidingPath);
      },
    );

    it("reads request facts without a deciding path as having none (version skew)", () => {
      const payload = makePromptPayload();
      const { decidingPath: _absent, ...olderRequest } = payload.request;
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: { ...payload, request: olderRequest },
      });
      expect(parsed?.payload).toBeDefined();
      expect(parsed?.payload?.request.decidingPath).toBeNull();
    });

    it.each([
      [
        "an unknown effect source",
        { path: "/x", effect: "read", effectSource: "guessed" },
      ],
      [
        "an unknown effect",
        { path: "/x", effect: "delete", effectSource: "core" },
      ],
      ["a non-string path", { path: 42, effect: "read", effectSource: "core" }],
      ["a non-object", "/x"],
    ])("drops a payload whose deciding path has %s", (_label, decidingPath) => {
      const payload = makePromptPayload();
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: { ...payload, request: { ...payload.request, decidingPath } },
      });
      expect(parsed?.payload).toBeUndefined();
    });

    it("reads request facts without a matched spelling as having none (version skew)", () => {
      const payload = makePromptPayload();
      const { matchedSpelling: _absent, ...olderRequest } = payload.request;
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: { ...payload, request: olderRequest },
      });
      expect(parsed?.payload?.request.matchedSpelling).toBeNull();
    });

    it("round-trips a bash chain's other asking units", () => {
      const payload = makePromptPayload();
      const chain = {
        ...payload,
        request: { ...payload.request, otherAskingUnits: ["npm test"] },
      };
      const parsed = writeAndRead({ ...baseRequest(), payload: chain });
      expect(parsed?.payload?.request.otherAskingUnits).toEqual(["npm test"]);
    });

    it("reads request facts without other asking units as having none (version skew)", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: makePromptPayload(),
      });
      expect(parsed?.payload).toBeDefined();
      expect(parsed?.payload?.request).not.toHaveProperty("otherAskingUnits");
    });

    it.each([
      ["a non-array", "npm test"],
      ["a non-string entry", ["npm test", 42]],
      ["a null", null],
    ])(
      "drops a payload whose other asking units are %s",
      (_label, otherAskingUnits) => {
        const payload = makePromptPayload();
        const parsed = writeAndRead({
          ...baseRequest(),
          payload: {
            ...payload,
            request: { ...payload.request, otherAskingUnits },
          },
        });
        expect(parsed?.payload).toBeUndefined();
      },
    );

    it("reads a request with no payload as undefined (version skew)", () => {
      const parsed = writeAndRead(baseRequest());
      expect(parsed?.payload).toBeUndefined();
      expect(parsed?.requesterAgentName).toBe("researcher");
    });

    it("drops a payload with an unrecognized kind", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: { ...makePromptPayload(), kind: "telepathy" },
      });
      expect(parsed?.payload).toBeUndefined();
    });

    it("drops a payload whose request facts are malformed", () => {
      const payload = makePromptPayload();
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: { ...payload, request: { ...payload.request, value: 42 } },
      });
      expect(parsed?.payload).toBeUndefined();
    });

    it("drops a payload whose requester is malformed", () => {
      const payload = makePromptPayload();
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: {
          ...payload,
          request: { ...payload.request, requester: { forwarded: true } },
        },
      });
      expect(parsed?.payload).toBeUndefined();
    });

    it("drops a payload whose evidence entries are malformed", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: {
          ...makePromptPayload(),
          evidence: [{ label: "command", text: null, detail: null }],
        },
      });
      expect(parsed?.payload).toBeUndefined();
    });

    it("drops a payload whose annotations are malformed", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        payload: { ...makePromptPayload(), annotations: [{ source: "judge" }] },
      });
      expect(parsed?.payload).toBeUndefined();
    });

    it("accepts a legacy message-only request and reconstructs no message", () => {
      // An older child writes `message` and no `payload`. The required-core gate
      // no longer demands the field, so the request is served (from its display
      // fields) rather than rejected outright — and the sentence is not salvaged.
      const parsed = writeAndRead({
        ...baseRequest(),
        message: "Allow this path access?",
        surface: "read",
        value: "/tmp/x",
      });
      expect(parsed).not.toHaveProperty("message");
      expect(parsed?.surface).toBe("read");
      expect(parsed?.value).toBe("/tmp/x");
      expect(parsed?.payload).toBeUndefined();
    });
  });

  describe("display fields", () => {
    it("round-trips a recognized source and display strings", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        source: "skill_read",
        surface: "read",
        value: "/tmp/x",
      });
      expect(parsed?.source).toBe("skill_read");
      expect(parsed?.surface).toBe("read");
      expect(parsed?.value).toBe("/tmp/x");
    });

    it("reads an unrecognized source as absent", () => {
      const parsed = writeAndRead({ ...baseRequest(), source: "telepathy" });
      expect(parsed?.source).toBeUndefined();
      expect(parsed?.requesterAgentName).toBe("researcher");
    });

    it("keeps a null display surface and value", () => {
      const parsed = writeAndRead({
        ...baseRequest(),
        surface: null,
        value: null,
      });
      expect(parsed?.surface).toBeNull();
      expect(parsed?.value).toBeNull();
    });

    it("reads a non-string display surface and value as absent", () => {
      const parsed = writeAndRead({ ...baseRequest(), surface: 42, value: {} });
      expect(parsed?.surface).toBeUndefined();
      expect(parsed?.value).toBeUndefined();
      expect(parsed?.requesterAgentName).toBe("researcher");
    });
  });

  describe("required fields", () => {
    // The detail gains the parse failure's own description; the message is
    // what this asserts, so the detail is matched loosely.
    function expectFormatWarning(logger: DebugReviewLogger): void {
      expect(logger.review).toHaveBeenCalledWith(
        "permission_forwarding.warning",
        expect.objectContaining({
          message: expect.stringContaining(
            "Ignoring invalid forwarded permission request format in ",
          ),
        }),
      );
    }

    it.each([
      ["id", 42],
      ["createdAt", "1000"],
      ["requesterSessionId", null],
      ["targetSessionId", undefined],
      ["requesterAgentName", 7],
    ])(
      "rejects a request whose %s is malformed, and logs it",
      (field, value) => {
        const logger = makeLogger();
        const parsed = writeAndRead(
          { ...baseRequest(), [field]: value },
          logger,
        );
        expect(parsed).toBeNull();
        expectFormatWarning(logger);
      },
    );

    it.each([
      ["JSON null", null],
      ["a top-level array", [baseRequest()]],
      ["a string", "req-1"],
    ])("rejects %s, and logs it", (_label, raw) => {
      const logger = makeLogger();
      expect(writeAndRead(raw, logger)).toBeNull();
      expectFormatWarning(logger);
    });

    it("rejects a file that is not JSON, and logs the read failure", () => {
      root = mkdtempSync(join(tmpdir(), "io-read-"));
      const filePath = join(root, "req.json");
      writeFileSync(filePath, "{ not json", "utf-8");
      const logger = makeLogger();

      expect(readForwardedPermissionRequest(logger, filePath)).toBeNull();
      expect(logger.review).toHaveBeenCalledWith(
        "permission_forwarding.warning",
        expect.objectContaining({
          message: `Failed to read forwarded permission request '${filePath}'`,
        }),
      );
    });

    it("rejects a request whose id could name a path, and says the id is why", () => {
      const logger = makeLogger();
      const parsed = writeAndRead(
        { ...baseRequest(), id: "../escape-test" },
        logger,
      );
      expect(parsed).toBeNull();
      expect(logger.review).toHaveBeenCalledWith(
        "permission_forwarding.warning",
        expect.objectContaining({
          error: expect.stringContaining("at id"),
        }),
      );
    });

    it("accepts a request carrying only the required fields", () => {
      const logger = makeLogger();
      const parsed = writeAndRead(baseRequest(), logger);
      expect(parsed).toEqual(baseRequest());
      expect(logger.review).not.toHaveBeenCalled();
    });
  });
});

describe("readForwardedPermissionResponse — decidedBy field", () => {
  let root: string;

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function writeAndRead(raw: unknown) {
    root = mkdtempSync(join(tmpdir(), "io-decided-by-"));
    const filePath = join(root, "res.json");
    writeJsonFileAtomic(null, filePath, raw);
    return readForwardedPermissionResponse(null, filePath);
  }

  function baseResponse() {
    return {
      approved: true,
      state: "approved",
      responderSessionId: "parent-session",
      respondedAt: 1000,
    };
  }

  it("round-trips the responder's decider", () => {
    const decidedBy = { kind: "user", via: "dialog" } as const;

    // The reader rebuilds an allowlist of known fields, so an added one is
    // silently dropped until it is listed — which is invisible to tsc.
    expect(writeAndRead({ ...baseResponse(), decidedBy })?.decidedBy).toEqual(
      decidedBy,
    );
  });

  it("round-trips a nested forwarded decider from a relay hop", () => {
    const decidedBy = {
      kind: "forwarded",
      responderSessionId: "root-session",
      decision: {
        kind: "rule",
        surface: "bash",
        pattern: "*",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      },
    } as const;

    expect(writeAndRead({ ...baseResponse(), decidedBy })?.decidedBy).toEqual(
      decidedBy,
    );
  });

  it("drops a malformed decider without rejecting the response", () => {
    const parsed = writeAndRead({
      ...baseResponse(),
      decidedBy: { kind: "user", via: "smoke-signal" },
    });

    // The decision itself still has to reach the child; only its unusable
    // provenance is discarded.
    expect(parsed?.approved).toBe(true);
    expect(parsed?.decidedBy).toBeUndefined();
  });

  it("leaves decidedBy absent for an older responder", () => {
    expect(writeAndRead(baseResponse())?.decidedBy).toBeUndefined();
  });
});

describe("readForwardedPermissionResponse — sessionGrantWidth field", () => {
  let root: string;

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function writeAndRead(raw: unknown) {
    root = mkdtempSync(join(tmpdir(), "io-grant-width-"));
    const filePath = join(root, "res.json");
    writeJsonFileAtomic(null, filePath, raw);
    return readForwardedPermissionResponse(null, filePath);
  }

  function baseResponse() {
    return {
      approved: true,
      state: "approved_for_session",
      responderSessionId: "parent-session",
      respondedAt: 1000,
    };
  }

  it("round-trips the width the responder's human chose", () => {
    expect(
      writeAndRead({ ...baseResponse(), sessionGrantWidth: "family" })
        ?.sessionGrantWidth,
    ).toBe("family");
  });

  it("round-trips the proven width", () => {
    expect(
      writeAndRead({ ...baseResponse(), sessionGrantWidth: "proven" })
        ?.sessionGrantWidth,
    ).toBe("proven");
  });

  it("drops an unrecognized width without rejecting the response", () => {
    const parsed = writeAndRead({
      ...baseResponse(),
      sessionGrantWidth: "everything",
    });

    // Least privilege in the skew direction: the grant still reaches the
    // child, recorded at the width the gate proved.
    expect(parsed?.approved).toBe(true);
    expect(parsed?.state).toBe("approved_for_session");
    expect(parsed?.sessionGrantWidth).toBeUndefined();
  });

  it("leaves the width absent for an older responder", () => {
    expect(writeAndRead(baseResponse())?.sessionGrantWidth).toBeUndefined();
  });
});

describe("readForwardedPermissionResponse — narrowedGrants field", () => {
  let root: string;

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function writeAndRead(raw: unknown) {
    root = mkdtempSync(join(tmpdir(), "io-narrowed-grants-"));
    const filePath = join(root, "res.json");
    writeJsonFileAtomic(null, filePath, raw);
    return readForwardedPermissionResponse(null, filePath);
  }

  function baseResponse() {
    return {
      approved: true,
      state: "approved_for_session",
      responderSessionId: "parent-session",
      respondedAt: 1000,
    };
  }

  it("round-trips the grants a narrowed answer covers", () => {
    const narrowedGrants = [{ surface: "bash", pattern: "git commit *" }];
    expect(
      writeAndRead({ ...baseResponse(), narrowedGrants })?.narrowedGrants,
    ).toStrictEqual(narrowedGrants);
  });

  it("round-trips an empty list, which grants nothing", () => {
    expect(
      writeAndRead({ ...baseResponse(), narrowedGrants: [] })?.narrowedGrants,
    ).toStrictEqual([]);
  });

  it.each([
    ["not an array", "git commit *"],
    ["a grant that is not an object", [null]],
    ["a grant with no surface", [{ pattern: "git commit *" }]],
    [
      "a grant whose pattern is not a string",
      [{ surface: "bash", pattern: 1 }],
    ],
  ])("reads a malformed list (%s) as granting nothing", (_, narrowedGrants) => {
    const parsed = writeAndRead({ ...baseResponse(), narrowedGrants });

    // Dropping the list would fall back to the gate's own, wider suggestion,
    // so a list that cannot be read grants nothing instead.
    expect(parsed?.approved).toBe(true);
    expect(parsed?.narrowedGrants).toStrictEqual([]);
  });

  it("leaves the field absent for a responder that narrowed nothing", () => {
    expect(writeAndRead(baseResponse())).not.toHaveProperty("narrowedGrants");
  });
});

// ── tryRemoveDirectoryIfEmpty ──────────────────────────────────────────────

describe("tryRemoveDirectoryIfEmpty", () => {
  let root: string;

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("returns true when the directory does not exist", () => {
    root = mkdtempSync(join(tmpdir(), "io-test-"));
    const absent = join(root, "nonexistent");
    expect(tryRemoveDirectoryIfEmpty(null, absent, "test")).toBe(true);
  });

  it("returns true and removes an empty directory", () => {
    root = mkdtempSync(join(tmpdir(), "io-test-"));
    const dir = join(root, "empty");
    mkdirSync(dir);
    expect(tryRemoveDirectoryIfEmpty(null, dir, "test")).toBe(true);
    expect(existsSync(dir)).toBe(false);
  });

  it("returns false and leaves a non-empty directory in place", () => {
    root = mkdtempSync(join(tmpdir(), "io-test-"));
    const dir = join(root, "nonempty");
    mkdirSync(dir);
    writeFileSync(join(dir, "file.json"), "{}", "utf-8");
    expect(tryRemoveDirectoryIfEmpty(null, dir, "test")).toBe(false);
    expect(existsSync(dir)).toBe(true);
  });
});

// ── cleanupPermissionForwardingLocationIfEmpty ─────────────────────────────

describe("cleanupPermissionForwardingLocationIfEmpty", () => {
  let root: string;

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("preserves responses/ when requests/ is non-empty (the concurrent-request race)", () => {
    root = mkdtempSync(join(tmpdir(), "io-cleanup-"));
    const forwardingDir = join(root, "forwarding");
    const location = createPermissionForwardingLocation(
      forwardingDir,
      "parent-session",
    );
    // Simulate: requests/ has a pending file, responses/ is momentarily empty
    mkdirSync(location.requestsDir, { recursive: true });
    mkdirSync(location.responsesDir, { recursive: true });
    writeFileSync(join(location.requestsDir, "req-b.json"), "{}", "utf-8");
    // responses/ is empty (sibling subagent A already cleaned up its response)

    cleanupPermissionForwardingLocationIfEmpty(null, location);

    // requests/ is non-empty → should NOT be removed
    expect(existsSync(location.requestsDir)).toBe(true);
    // responses/ must survive — removing it causes the ENOENT write loop
    expect(existsSync(location.responsesDir)).toBe(true);
    // sessionRoot must also survive while subdirs are present
    expect(existsSync(location.sessionRootDir)).toBe(true);
  });

  it("removes both subdirs and sessionRoot when both are empty (normal serial cleanup)", () => {
    root = mkdtempSync(join(tmpdir(), "io-cleanup-"));
    const forwardingDir = join(root, "forwarding");
    const location = createPermissionForwardingLocation(
      forwardingDir,
      "parent-session",
    );
    mkdirSync(location.requestsDir, { recursive: true });
    mkdirSync(location.responsesDir, { recursive: true });
    // Both empty — normal end-of-lifecycle state

    cleanupPermissionForwardingLocationIfEmpty(null, location);

    expect(existsSync(location.requestsDir)).toBe(false);
    expect(existsSync(location.responsesDir)).toBe(false);
    expect(existsSync(location.sessionRootDir)).toBe(false);
  });

  it("leaves responses/ in place when it is non-empty even if requests/ is empty", () => {
    root = mkdtempSync(join(tmpdir(), "io-cleanup-"));
    const forwardingDir = join(root, "forwarding");
    const location = createPermissionForwardingLocation(
      forwardingDir,
      "parent-session",
    );
    mkdirSync(location.requestsDir, { recursive: true });
    mkdirSync(location.responsesDir, { recursive: true });
    writeFileSync(join(location.responsesDir, "resp.json"), "{}", "utf-8");
    // requests/ is empty, responses/ has a stale response

    cleanupPermissionForwardingLocationIfEmpty(null, location);

    // requests/ is empty so it gets removed
    expect(existsSync(location.requestsDir)).toBe(false);
    // responses/ is non-empty → survives
    expect(existsSync(location.responsesDir)).toBe(true);
    // sessionRoot survives because responses/ is still present
    expect(existsSync(location.sessionRootDir)).toBe(true);
  });
});

/**
 * A chain of executed commands `levels` lists deep: `sudo` running `sudo`
 * running … `rm x`, one command per level.
 */
function executedChain(levels: number): ExecutedBashCommand[] {
  const command = `${"sudo ".repeat(levels - 1)}rm x`;
  return levels === 1
    ? [{ command }]
    : [{ command, executedCommands: executedChain(levels - 1) }];
}
