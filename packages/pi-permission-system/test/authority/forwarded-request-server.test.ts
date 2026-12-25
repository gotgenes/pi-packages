import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  test,
  vi,
} from "vitest";
import type { Authorizer } from "#src/authority/authorizer";
import { AuthorizerRegistry } from "#src/authority/authorizer-registry";
import { AuthorizerSelection } from "#src/authority/authorizer-selection";
import { AutoApproval } from "#src/authority/auto-approval";
import { encloseInDelegationEnvelope } from "#src/authority/delegation-envelope";
import {
  ForwardedRequestServer,
  type ForwardedRequestServerDeps,
} from "#src/authority/forwarded-request-server";
import type { ForwarderContext } from "#src/authority/forwarder-context";
import type { PermissionPromptDecision } from "#src/authority/permission-dialog";
import type {
  ForwardedPermissionRequest,
  ForwardedPermissionResponse,
} from "#src/authority/permission-forwarding";
import {
  PermissionPrompter,
  type PromptPermissionDetails,
} from "#src/authority/permission-prompter";
import type { PermissionQuery } from "#src/service";
import type { PermissionDecisionEvent } from "#src/service/permission-events";
import { SessionRules } from "#src/session/session-rules";
import type { PermissionCheckResult } from "#src/types";
import {
  makeAuthorizerSelectionDeps,
  registerLink,
} from "#test/helpers/authorizer-fixtures";
import { makeAuthorizerLog } from "#test/helpers/authorizer-log-fixtures";
import {
  DECIDED_BY_AUTHORIZER,
  DECIDED_BY_HUMAN,
} from "#test/helpers/decision-fixtures";
import {
  createForwardingTempDir,
  type ForwardingTempDir,
  makeForwardedAccessIntent,
  makeForwarderContext,
  makeServerDeps,
  makeSubagentRegistry,
} from "#test/helpers/forwarding-fixtures";
import { makeCheckResult } from "#test/helpers/handler-fixtures";
import { makePromptPayload } from "#test/helpers/prompt-details-fixtures";

let temp: ForwardingTempDir | undefined;

afterEach(() => {
  temp?.cleanup();
  temp = undefined;
  vi.unstubAllEnvs();
});

/** The response written for the request file `requests/<fileStem>.json`. */
function readResponse(
  dir: ForwardingTempDir,
  fileStem: string,
): ForwardedPermissionResponse {
  const raw = readFileSync(
    join(dir.location.responsesDir, `${fileStem}.json`),
    "utf-8",
  );
  return JSON.parse(raw) as ForwardedPermissionResponse;
}

/**
 * An approving `AskEscalator` that records the details it was handed.
 *
 * The reconstructed `PromptPermissionDetails` is itself the subject of the
 * access-facts and bounded-delegation cases below: they assert its exact shape,
 * and hand it to the real delegation envelope — a collaborator the server never
 * touches, but one that reads the details the server builds.
 */
function makeCapturingEscalator() {
  const escalated: PromptPermissionDetails[] = [];
  return {
    escalate: vi.fn((details: PromptPermissionDetails) => {
      escalated.push(details);
      return Promise.resolve<PermissionPromptDecision>({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      });
    }),
    /** The details of the most recent escalation. */
    lastDetails(): PromptPermissionDetails {
      const details = escalated.at(-1);
      if (!details) {
        throw new Error("no ask was escalated");
      }
      return details;
    },
  };
}

/** Drive one forwarded ask to escalation and return the details the server built. */
async function escalateForwardedAsk(
  request: Partial<ForwardedPermissionRequest>,
): Promise<PromptPermissionDetails> {
  temp = createForwardingTempDir("parent-session");
  temp.writeRequest(request);
  const escalator = makeCapturingEscalator();
  const server = new ForwardedRequestServer(
    makeServerDeps({
      forwardingDir: temp.forwardingDir,
      policy: { resolve: vi.fn(() => makeCheckResult({ state: "ask" })) },
      escalator,
    }),
  );

  await server.processInbox(
    makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
  );

  return escalator.lastDetails();
}

/**
 * Drive one forwarded request to escalation under a policy answering `served`,
 * and return the details of its `forwarded_permission.prompted` entry.
 *
 * The entry also carries the request's log context (paths, session ids), so
 * the tests below match the fields they pin and assert `floor`'s absence
 * separately.
 */
async function promptedEntryFor(
  request: Partial<ForwardedPermissionRequest>,
  served: PermissionCheckResult,
): Promise<unknown> {
  temp = createForwardingTempDir("parent-session");
  temp.writeRequest(request);
  const logger = { review: vi.fn(), debug: vi.fn() };
  const server = new ForwardedRequestServer(
    makeServerDeps({
      forwardingDir: temp.forwardingDir,
      logger,
      policy: { resolve: vi.fn(() => served) },
    }),
  );

  await server.processInbox(
    makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
  );

  return logger.review.mock.calls.find(
    ([event]) => event === "forwarded_permission.prompted",
  )?.[1];
}

describe("processInbox — the floor on the prompted entry", () => {
  const WRAPPER = "<indirection-bash-wrapper>";
  const flooredCheck = makeCheckResult({
    state: "ask",
    source: "bash",
    matchedPattern: WRAPPER,
    floor: WRAPPER,
  });
  const ownRuleCheck = makeCheckResult({
    state: "ask",
    source: "bash",
    matchedPattern: "*",
  });

  test("names the floor that clamped this node's allow", async () => {
    const entry = await promptedEntryFor(
      {
        id: "req-floored",
        source: "tool_call",
        surface: "bash",
        value: "sudo rm x",
        accessIntent: makeForwardedAccessIntent({
          matchValues: ["sudo rm x"],
          floor: WRAPPER,
        }),
      },
      flooredCheck,
    );

    expect(entry).toMatchObject({ requestId: "req-floored", floor: WRAPPER });
  });

  test("names the floor a unit carried when the child raised none", async () => {
    const entry = await promptedEntryFor(
      {
        id: "req-unit-floor",
        source: "tool_call",
        surface: "bash",
        value: "sudo rm x",
        accessIntent: makeForwardedAccessIntent({
          matchValues: ["sudo rm x"],
          askingUnits: [
            { command: "sudo rm x", matchedPattern: "*", floor: WRAPPER },
          ],
        }),
      },
      flooredCheck,
    );

    expect(entry).toMatchObject({
      requestId: "req-unit-floor",
      floor: WRAPPER,
    });
  });

  test("names what the child protected", async () => {
    const entry = await promptedEntryFor(
      {
        id: "req-protected",
        source: "tool_call",
        surface: "bash",
        value: "pi --auto-approve",
        accessIntent: makeForwardedAccessIntent({
          matchValues: ["pi --auto-approve"],
          selfProtection: "relaxed-launch",
        }),
      },
      makeCheckResult({
        state: "ask",
        source: "bash",
        matchedPattern: "<relaxed-pi-launch>",
      }),
    );

    expect(entry).toMatchObject({
      requestId: "req-protected",
      selfProtection: "relaxed-launch",
    });
  });

  test("names no floor when this node asked by its own rule", async () => {
    const entry = await promptedEntryFor(
      {
        id: "req-own-rule",
        source: "tool_call",
        surface: "bash",
        value: "sudo rm x",
        accessIntent: makeForwardedAccessIntent({
          matchValues: ["sudo rm x"],
          floor: WRAPPER,
        }),
      },
      ownRuleCheck,
    );

    expect(entry).toMatchObject({ requestId: "req-own-rule" });
    expect(entry).not.toHaveProperty("floor");
    expect(entry).not.toHaveProperty("selfProtection");
  });

  test("names no floor when the request carries no access intent", async () => {
    const entry = await promptedEntryFor(
      { id: "req-legacy-floor", source: "tool_call", surface: "bash" },
      flooredCheck,
    );

    expect(entry).toMatchObject({ requestId: "req-legacy-floor" });
    expect(entry).not.toHaveProperty("floor");
  });
});

describe("processInbox — recorded-authority resolution", () => {
  test("auto-approves and writes an approved response when the serving policy allows", async () => {
    temp = createForwardingTempDir("parent-session");
    const accessIntent = makeForwardedAccessIntent({
      matchValues: ["git status"],
    });
    temp.writeRequest({
      id: "req-allow",
      source: "tool_call",
      surface: "bash",
      value: "git status",
      accessIntent,
    });

    const resolve = vi.fn(() =>
      makeCheckResult({
        state: "allow",
        matchedPattern: "git *",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      }),
    );
    const escalate = vi.fn();
    const logger = { review: vi.fn(), debug: vi.fn() };

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        logger,
        policy: { resolve },
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(resolve).toHaveBeenCalledWith(accessIntent, "req-allow");
    expect(escalate).not.toHaveBeenCalled();
    // The serving node's own rule decided, and the response names it: the
    // child's log entry would otherwise say only that the parent approved.
    expect(readResponse(temp, "req-allow")).toMatchObject({
      approved: true,
      state: "approved",
      decidedBy: {
        kind: "rule",
        surface: "bash",
        pattern: "git *",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      },
    });
    expect(logger.review).toHaveBeenCalledWith(
      "forwarded_permission.auto_approved",
      expect.objectContaining({
        requestId: "req-allow",
        decidedBy: expect.objectContaining({ kind: "rule" }),
      }),
    );
  });

  test("auto-denies and writes a denied response when the serving policy denies", async () => {
    temp = createForwardingTempDir("parent-session");
    const accessIntent = makeForwardedAccessIntent({
      matchValues: ["rm -rf /"],
    });
    temp.writeRequest({
      id: "req-deny",
      source: "tool_call",
      surface: "bash",
      value: "rm -rf /",
      accessIntent,
    });

    const resolve = vi.fn(() =>
      makeCheckResult({
        state: "deny",
        matchedPattern: "rm *",
        origin: { layer: "config", scope: "project", file: "/project.json" },
      }),
    );
    const escalate = vi.fn();
    const logger = { review: vi.fn(), debug: vi.fn() };

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        logger,
        policy: { resolve },
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(resolve).toHaveBeenCalledWith(accessIntent, "req-deny");
    expect(escalate).not.toHaveBeenCalled();
    const response = readResponse(temp, "req-deny");
    expect(response).toMatchObject({
      approved: false,
      state: "denied",
      decidedBy: {
        kind: "rule",
        surface: "bash",
        pattern: "rm *",
        origin: { layer: "config", scope: "project", file: "/project.json" },
      },
    });
    // A rule with no reason carries none; `toMatchObject` cannot assert a
    // key's absence, so the state above is not enough on its own.
    expect(response).not.toHaveProperty("denialReason");
    expect(logger.review).toHaveBeenCalledWith(
      "forwarded_permission.auto_denied",
      expect.objectContaining({
        requestId: "req-deny",
        decidedBy: expect.objectContaining({ kind: "rule" }),
      }),
    );
  });

  test("carries the denying rule's own reason onto the response", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-deny-reason",
      source: "tool_call",
      surface: "bash",
      value: "git push --force",
      accessIntent: makeForwardedAccessIntent({
        matchValues: ["git push --force"],
      }),
    });

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: {
          resolve: vi.fn(() =>
            makeCheckResult({
              state: "deny",
              matchedPattern: "git push --force*",
              origin: {
                layer: "config",
                scope: "project",
                file: "/project.json",
              },
              reason: "force pushes are blocked",
            }),
          ),
        },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    // The requesting session relays this to its own agent, so the operator's
    // explanation reaches the caller instead of stopping at the serving node.
    expect(readResponse(temp, "req-deny-reason")).toMatchObject({
      approved: false,
      state: "denied_with_reason",
      denialReason: "force pushes are blocked",
      decidedBy: { kind: "rule", pattern: "git push --force*" },
    });
  });

  test("relays the escalated decision's own decider onto the response", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({ id: "req-human", accessIntent: undefined });

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        escalator: {
          escalate: vi.fn().mockResolvedValue({
            approved: true,
            state: "approved",
            decidedBy: { kind: "user", via: "dialog" },
          }),
        },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    // This is the reported case: the child could not tell a human approval at
    // the parent from the parent's policy auto-approving on its behalf.
    expect(readResponse(temp, "req-human")).toMatchObject({
      decidedBy: { kind: "user", via: "dialog" },
    });
  });

  test("attributes a failed escalation to the error, not to a denial anyone made", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({ id: "req-boom", accessIntent: undefined });

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        escalator: {
          escalate: vi.fn().mockRejectedValue(new Error("prompt exploded")),
        },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(readResponse(temp, "req-boom")).toMatchObject({
      approved: false,
      state: "denied",
      decidedBy: { kind: "gate_error", reason: "prompt exploded" },
    });
  });

  test("escalates an ask through the AskEscalator with the forwarded provenance details", async () => {
    temp = createForwardingTempDir("parent-session");
    const accessIntent = makeForwardedAccessIntent({
      matchValues: ["git push"],
    });
    temp.writeRequest({
      id: "req-ask",
      source: "tool_call",
      surface: "bash",
      value: "git push",
      accessIntent,
      payload: makePromptPayload({
        kind: "bash",
        request: {
          ...makePromptPayload().request,
          surface: "bash",
          toolName: "bash",
          value: "git push",
        },
      }),
    });

    const resolve = vi.fn(() => makeCheckResult({ state: "ask" }));
    const escalate = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    });

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve },
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(resolve).toHaveBeenCalledWith(accessIntent, "req-ask");
    expect(escalate).toHaveBeenCalledWith({
      requestId: "req-ask",
      source: "tool_call",
      agentName: "Explore",
      surface: "bash",
      value: "git push",
      forwarding: {
        requesterAgentName: "Explore",
        requesterSessionId: "child-session",
      },
      accessIntent: {
        surface: "bash",
        matchValues: ["git push"],
        boundaryValue: null,
      },
      payload: {
        kind: "bash",
        request: {
          requester: {
            agentName: "Explore",
            forwarded: true,
            sessionId: "child-session",
          },
          surface: "bash",
          toolName: "bash",
          invokedToolName: null,
          value: "git push",
          matchedPattern: null,
          commandContext: null,
          matchedSpelling: null,
          executedUnit: null,
          decidingPath: null,
        },
        evidence: [],
        annotations: [],
      },
    });
    expect(readResponse(temp, "req-ask")).toMatchObject({
      approved: true,
      state: "approved",
    });
  });

  test("keeps requester cwd and principal out of the escalated payload (#635)", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-ask",
      surface: "bash",
      value: "git push",
      accessIntent: makeForwardedAccessIntent({
        requesterCwd: "/child/cwd",
        principal: { sessionId: "child-session", agentName: "Explore" },
      }),
    });

    const escalate = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    });
    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve: () => makeCheckResult({ state: "ask" }) },
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    // The payload is a disclosure boundary too: requester identity reaches an
    // Authorizer through `details.forwarding`, never smuggled in as evidence.
    const serialized = JSON.stringify(escalate.mock.calls[0][0].payload);
    expect(serialized).not.toContain("/child/cwd");
    expect(serialized).not.toContain("principal");
  });

  test("floors a request with no fields at all (fully legacy) to escalation without consulting the policy", async () => {
    temp = createForwardingTempDir("parent-session");
    // Legacy / version-skew request: no source/surface/value/accessIntent.
    temp.writeRequest({ id: "req-legacy" });

    const resolve = vi.fn(() => makeCheckResult({ state: "allow" }));
    const escalate = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    });

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve },
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(resolve).not.toHaveBeenCalled();
    expect(escalate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "req-legacy",
        source: "tool_call",
        surface: null,
        value: null,
      }),
    );
  });

  test("floors a version-skew request with display fields but no accessIntent to escalation without consulting the policy", async () => {
    temp = createForwardingTempDir("parent-session");
    // An older child populated the display fields but never computed the
    // structured intent (ADR 0008 §4: accessIntent is the sole resolution
    // path — a request missing it floors to `ask`, never a silent grant).
    temp.writeRequest({
      id: "req-skew",
      source: "tool_call",
      surface: "bash",
      value: "git push",
    });

    const resolve = vi.fn(() => makeCheckResult({ state: "allow" }));
    const escalate = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    });

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve },
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(resolve).not.toHaveBeenCalled();
    expect(escalate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "req-skew",
        surface: "bash",
        value: "git push",
      }),
    );
  });

  test("denies when the escalator rejects", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-throw",
      surface: "bash",
      value: "git push",
      accessIntent: makeForwardedAccessIntent({ matchValues: ["git push"] }),
    });

    const resolve = vi.fn(() => makeCheckResult({ state: "ask" }));
    const escalate = vi.fn().mockRejectedValue(new Error("ui gone"));
    const logger = { review: vi.fn(), debug: vi.fn() };

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        logger,
        policy: { resolve },
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(readResponse(temp, "req-throw")).toMatchObject({
      approved: false,
      state: "denied",
    });
    expect(logger.review).toHaveBeenCalledWith(
      "permission_forwarding.error",
      expect.objectContaining({
        message: expect.stringContaining("escalate"),
      }),
    );
  });
});

describe("processInbox — child-fixed access facts on the escalated ask", () => {
  test("carries the request's access facts onto the escalated ask details", async () => {
    const details = await escalateForwardedAsk({
      id: "req-path-facts",
      source: "tool_call",
      // The display projection is the child's *tool* name, which is what the UI
      // shows — never the gate surface the rule fired on.
      surface: "write",
      value: "/worktree/issue-42/src/foo.ts",
      accessIntent: makeForwardedAccessIntent({
        surface: "path",
        matchValues: [
          "/worktree/issue-42/src/foo.ts",
          "src/foo.ts",
          "/canonical/src/foo.ts",
        ],
        boundaryValue: "/canonical/src/foo.ts",
      }),
    });

    // Exactly the three fact fields: `requesterCwd` and `principal` stay on the
    // wire object and never reach an Authorizer. A link that needs requester
    // identity reads `details.forwarding`.
    expect(details.accessIntent).toEqual({
      surface: "path",
      matchValues: [
        "/worktree/issue-42/src/foo.ts",
        "src/foo.ts",
        "/canonical/src/foo.ts",
      ],
      boundaryValue: "/canonical/src/foo.ts",
    });
  });

  test("carries the floor that raised a bash ask onto the escalated ask details", async () => {
    const details = await escalateForwardedAsk({
      id: "req-floor-facts",
      source: "tool_call",
      surface: "bash",
      value: "sudo rm x",
      accessIntent: makeForwardedAccessIntent({
        matchValues: ["sudo rm x"],
        floor: "<indirection-bash-wrapper>",
      }),
    });

    expect(details.accessIntent).toEqual({
      surface: "bash",
      matchValues: ["sudo rm x"],
      boundaryValue: null,
      floor: "<indirection-bash-wrapper>",
    });
  });

  test("carries a bash chain's asking units onto the escalated ask details", async () => {
    const details = await escalateForwardedAsk({
      id: "req-units-facts",
      source: "tool_call",
      surface: "bash",
      value: "ls && sudo ~/y",
      accessIntent: makeForwardedAccessIntent({
        matchValues: ["ls"],
        askingUnits: [
          { command: "ls" },
          {
            command: "sudo ~/y",
            spellings: ["sudo /h/y"],
            floor: "<indirection-bash-wrapper>",
            executedCommands: [
              {
                command: "bash -c 'rm x'",
                executedCommands: [{ command: "rm x" }],
              },
            ],
          },
        ],
      }),
    });

    expect(details.accessIntent).toEqual({
      surface: "bash",
      matchValues: ["ls"],
      boundaryValue: null,
      askingUnits: [
        { command: "ls" },
        {
          command: "sudo ~/y",
          spellings: ["sudo /h/y"],
          floor: "<indirection-bash-wrapper>",
          executedCommands: [
            {
              command: "bash -c 'rm x'",
              executedCommands: [{ command: "rm x" }],
            },
          ],
        },
      ],
    });
  });

  test("carries the child's nothing-on-disk license onto the escalated ask details", async () => {
    const details = await escalateForwardedAsk({
      id: "req-license-facts",
      source: "tool_call",
      surface: "bash",
      value: "officecli set data.xlsx /Sheet1/B1",
      accessIntent: makeForwardedAccessIntent({
        surface: "external_directory",
        matchValues: ["/Sheet1/B1"],
        boundaryValue: "/Sheet1/B1",
        delegationLicense: "nothing-on-disk",
      }),
    });

    // Projected from the child's fact, never re-probed on this node (ADR 0008).
    expect(details.accessIntent).toStrictEqual({
      surface: "external_directory",
      matchValues: ["/Sheet1/B1"],
      boundaryValue: "/Sheet1/B1",
      delegationLicense: "nothing-on-disk",
    });
  });

  test("carries what the child's gate protected onto the escalated ask details", async () => {
    const details = await escalateForwardedAsk({
      id: "req-protected-facts",
      source: "tool_call",
      surface: "edit",
      value: "/repo/.pi/agents/a.md",
      accessIntent: makeForwardedAccessIntent({
        surface: "path",
        matchValues: ["/repo/.pi/agents/a.md"],
        boundaryValue: "/repo/.pi/agents/a.md",
        selfProtection: "policy-file",
      }),
    });

    // The serving node's links and auto-approve read it here to refuse.
    expect(details.accessIntent).toStrictEqual({
      surface: "path",
      matchValues: ["/repo/.pi/agents/a.md"],
      boundaryValue: "/repo/.pi/agents/a.md",
      selfProtection: "policy-file",
    });
  });

  test("omits accessIntent entirely for a version-skew request that carried none", async () => {
    const details = await escalateForwardedAsk({
      id: "req-skew-facts",
      source: "tool_call",
      surface: "bash",
      value: "git push",
    });

    // Absence, not an explicit `undefined`: the delegation envelope's
    // `accessIntent?.surface ?? surface` fallback reads the display surface only
    // when the key is genuinely absent.
    expect(details).not.toHaveProperty("accessIntent");
    expect(details).not.toHaveProperty("accessIntentUnparseable");
  });

  test("refuses auto-approve when a forwarded request carries an unrecognized selfProtection", async () => {
    temp = createForwardingTempDir("parent-session");
    const logger = { review: vi.fn(), debug: vi.fn() };
    const autoApproval = new AutoApproval();
    autoApproval.enable({ kind: "forwarded" }, "flag");

    const selection = new AuthorizerSelection(
      makeAuthorizerSelectionDeps({
        prompter: new PermissionPrompter({ logger }),
        logger,
        autoApproval,
      }),
    );
    selection.activate({
      hasUI: false,
      cwd: "/repo",
      sessionManager: { getSessionId: () => "parent-session" },
    } as unknown as ExtensionContext);

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        logger,
        escalator: selection,
      }),
    );

    writeFileSync(
      join(temp.location.requestsDir, "req-unknown-protection.json"),
      JSON.stringify({
        id: "req-unknown-protection",
        createdAt: 1000,
        requesterSessionId: "child-session",
        targetSessionId: "parent-session",
        requesterAgentName: "researcher",
        source: "tool_call",
        surface: "bash",
        value: "pi --future-flag",
        accessIntent: {
          ...makeForwardedAccessIntent({
            surface: "bash",
            matchValues: ["pi --future-flag"],
            boundaryValue: null,
          }),
          selfProtection: "kind-from-the-future",
        },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: false, sessionId: "parent-session" }),
    );

    const response = readResponse(temp, "req-unknown-protection");
    expect(response.approved).toBe(false);
    expect(response.state).toBe("denied");
    expect(response.decidedBy).toMatchObject({ kind: "unavailable" });
    expect(logger.review).toHaveBeenCalledWith(
      "auto_approve_refused",
      expect.objectContaining({
        requestId: "req-unknown-protection",
        reason: "unparseable_access_intent",
      }),
    );
  });
});

describe("processInbox — the child's payload on the escalated ask", () => {
  test("escalates the child's own payload with the requester re-stamped as forwarded", async () => {
    const childPayload = makePromptPayload({
      kind: "bash",
      request: {
        requester: { agentName: "Explore", forwarded: false, sessionId: null },
        surface: "bash",
        toolName: "bash",
        invokedToolName: null,
        value: "git push",
        matchedPattern: "git *",
        commandContext: null,
        matchedSpelling: null,
        executedUnit: null,
        decidingPath: null,
      },
      evidence: [
        { label: "full command", text: "git push --force", detail: null },
      ],
    });

    const details = await escalateForwardedAsk({
      id: "req-child-payload",
      requesterAgentName: "Explore",
      requesterSessionId: "child-session",
      source: "tool_call",
      surface: "bash",
      value: "git push",
      payload: childPayload,
    });

    // The child's kind and facts pass through untouched — a forwarded bash ask
    // renders `command : …` exactly as a local one does. Only the requester is
    // re-stamped: the serving node is the only party that knows the ask arrived
    // over the wire, and the request's own provenance is authoritative (#292).
    expect(details.payload).toEqual({
      ...childPayload,
      request: {
        ...childPayload.request,
        requester: {
          agentName: "Explore",
          forwarded: true,
          sessionId: "child-session",
        },
      },
    });
  });

  test("escalates a degraded forwarded payload for a request carrying none", async () => {
    const details = await escalateForwardedAsk({
      id: "req-skew-payload",
      requesterAgentName: "scout",
      requesterSessionId: "child-session",
      source: "tool_call",
      surface: "read",
      value: "/tmp/x",
      // `JSON.stringify` drops the key, so the written request genuinely
      // carries no payload — an older child's request.
      payload: undefined,
    });

    // `kind: "forwarded"` now means exactly one thing: this ask arrived without
    // a payload, so it is rendered from the display fields it does carry.
    expect(details.payload).toEqual({
      kind: "forwarded",
      request: {
        requester: {
          agentName: "scout",
          forwarded: true,
          sessionId: "child-session",
        },
        surface: "read",
        toolName: null,
        invokedToolName: null,
        value: "/tmp/x",
        matchedPattern: null,
        commandContext: null,
        matchedSpelling: null,
        executedUnit: null,
        decidingPath: null,
      },
      evidence: [],
      annotations: [],
    });
  });
});

describe("processInbox — bounded delegation over forwarded asks", () => {
  const query: PermissionQuery = {
    checkPermission: vi.fn(),
    getToolPermission: vi.fn(),
  };
  const log = makeAuthorizerLog();
  const allowingLink: Authorizer["authorize"] = () =>
    Promise.resolve({ kind: "allow" });

  test("caps a link's allow on a forwarded path ask to defer", async () => {
    const details = await escalateForwardedAsk({
      id: "req-envelope-path",
      source: "tool_call",
      surface: "write",
      value: "/worktree/issue-42/.ssh/config",
      accessIntent: makeForwardedAccessIntent({
        surface: "path",
        matchValues: ["/worktree/issue-42/.ssh/config"],
        boundaryValue: "/worktree/issue-42/.ssh/config",
      }),
    });

    const enclosed = encloseInDelegationEnvelope("judge", allowingLink);

    // The gate surface, not the displayed tool name, decides exclusion — so a
    // forwarded path ask is capped exactly like the same ask made locally.
    expect(await enclosed(details, query, log)).toEqual({ kind: "defer" });
  });

  test("passes a link's allow on a forwarded bash ask through", async () => {
    const details = await escalateForwardedAsk({
      id: "req-envelope-bash",
      source: "tool_call",
      surface: "bash",
      value: "npm test",
      accessIntent: makeForwardedAccessIntent({ matchValues: ["npm test"] }),
    });

    const enclosed = encloseInDelegationEnvelope("judge", allowingLink);

    expect(await enclosed(details, query, log)).toEqual({ kind: "allow" });
  });

  test("passes a link's allow on a forwarded external_directory ask the child licensed", async () => {
    const details = await escalateForwardedAsk({
      id: "req-envelope-licensed",
      source: "tool_call",
      surface: "bash",
      value: "officecli set data.xlsx /Sheet1/B1",
      accessIntent: makeForwardedAccessIntent({
        surface: "external_directory",
        matchValues: ["/Sheet1/B1"],
        boundaryValue: "/Sheet1/B1",
        delegationLicense: "nothing-on-disk",
      }),
    });

    const enclosed = encloseInDelegationEnvelope("judge", allowingLink);

    // The license crossed the wire, so the serving node honors the allow
    // exactly as it would for the same ask made locally.
    expect(await enclosed(details, query, log)).toEqual({ kind: "allow" });
  });
});

describe("processInbox — the serving node's chain adjudicates a forwarded ask", () => {
  /** A serving node with UI: its terminal is the human prompt. */
  function makeServingCtx(): ExtensionContext {
    return {
      hasUI: true,
      mode: "tui",
      ui: { select: vi.fn(), input: vi.fn(), custom: vi.fn() },
    } as unknown as ExtensionContext;
  }

  test("a link registered on the serving node decides the forwarded ask before its terminal", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-chain",
      source: "tool_call",
      surface: "bash",
      value: "rm -rf /tmp/scratch",
      accessIntent: makeForwardedAccessIntent({
        matchValues: ["rm -rf /tmp/scratch"],
      }),
    });

    const registry = new AuthorizerRegistry();
    registerLink(registry, "model-judge", {
      kind: "deny",
      reason: "destructive",
    });
    const requestPermissionDecision = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    });
    const logger = makeAuthorizerLog();
    // The real chain owner, wired exactly as index.ts wires it: the same
    // AuthorizerSelection is both the gate's AskEscalator and the forwarded
    // request server's, so a child's ask is judged by the serving node's chain.
    const selection = new AuthorizerSelection(
      makeAuthorizerSelectionDeps({
        prompter: new PermissionPrompter({ logger }),
        authorizerRegistry: registry,
        getAuthorizerChain: () => ["model-judge"],
        requestPermissionDecision,
        logger,
      }),
    );
    selection.activate(makeServingCtx());

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        logger,
        policy: { resolve: vi.fn(() => makeCheckResult({ state: "ask" })) },
        escalator: selection,
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    // The link's deny is what the child receives, and the human terminal was
    // never reached — the chain adjudicated the forwarded ask. The child can
    // now see that from its own record: the link is named on the wire.
    expect(readResponse(temp, "req-chain")).toEqual({
      approved: false,
      state: "denied_with_reason",
      denialReason: "destructive",
      responderSessionId: "parent-session",
      respondedAt: expect.any(Number),
      decidedBy: {
        kind: "authorizer",
        name: "model-judge",
        verdict: "deny",
        reason: "destructive",
      },
    });
    expect(requestPermissionDecision).not.toHaveBeenCalled();
  });

  test("a link that allows part of a forwarded chain narrows the serving dialog and its whole-session grant", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-partial",
      source: "tool_call",
      surface: "bash",
      value: 'F="a b"',
      accessIntent: makeForwardedAccessIntent({
        matchValues: ['F="a b"'],
        askingUnits: [
          { command: 'F="a b"', matchedPattern: "*" },
          { command: "git commit -m x", matchedPattern: "*" },
        ],
      }),
      sessionApproval: {
        grants: [
          { surface: "bash", pattern: 'F="a *' },
          { surface: "bash", pattern: "git commit *" },
        ],
      },
    });

    const registry = new AuthorizerRegistry();
    registerLink(registry, "assignments", {
      kind: "allow_units",
      units: ['F="a b"'],
    });
    const requestPermissionDecision = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved_for_serving_session",
      decidedBy: DECIDED_BY_HUMAN,
    });
    const logger = makeAuthorizerLog();
    const selection = new AuthorizerSelection(
      makeAuthorizerSelectionDeps({
        prompter: new PermissionPrompter({ logger }),
        authorizerRegistry: registry,
        getAuthorizerChain: () => ["assignments"],
        requestPermissionDecision,
        logger,
      }),
    );
    selection.activate({
      ...makeServingCtx(),
      cwd: "/serving",
      sessionManager: { getSessionName: () => undefined },
    } as unknown as ExtensionContext);
    const recorder = new SessionRules();

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        logger,
        policy: { resolve: vi.fn(() => makeCheckResult({ state: "ask" })) },
        escalator: selection,
        recorder,
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    // The serving human is shown only what is still undecided, and the
    // whole-session grant records only that.
    expect(requestPermissionDecision).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.objectContaining({
        request: expect.objectContaining({ value: "git commit -m x" }),
      }),
      expect.anything(),
    );
    expect(
      recorder.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
    ).toEqual([["bash", "git commit *"]]);
  });

  test("a forwarded chain narrowed by a link keeps the child's exact grant for a unit whose pattern covers a deny", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-partial-deny",
      source: "tool_call",
      surface: "bash",
      value: 'F="a b"',
      accessIntent: makeForwardedAccessIntent({
        matchValues: ['F="a b"'],
        askingUnits: [
          { command: 'F="a b"', matchedPattern: "*" },
          {
            command: "systemctl restart nginx",
            matchedPattern: "*",
            coveredDenies: ["systemctl restart trader"],
          },
        ],
      }),
      sessionApproval: {
        grants: [
          { surface: "bash", pattern: 'F="a *' },
          { surface: "bash", pattern: "systemctl restart nginx" },
        ],
      },
    });

    const registry = new AuthorizerRegistry();
    registerLink(registry, "assignments", {
      kind: "allow_units",
      units: ['F="a b"'],
    });
    const logger = makeAuthorizerLog();
    const selection = new AuthorizerSelection(
      makeAuthorizerSelectionDeps({
        prompter: new PermissionPrompter({ logger }),
        authorizerRegistry: registry,
        getAuthorizerChain: () => ["assignments"],
        requestPermissionDecision: vi.fn().mockResolvedValue({
          approved: true,
          state: "approved_for_serving_session",
          decidedBy: DECIDED_BY_HUMAN,
        }),
        logger,
      }),
    );
    selection.activate({
      ...makeServingCtx(),
      cwd: "/serving",
      sessionManager: { getSessionName: () => undefined },
    } as unknown as ExtensionContext);
    const recorder = new SessionRules();

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        logger,
        policy: { resolve: vi.fn(() => makeCheckResult({ state: "ask" })) },
        escalator: selection,
        recorder,
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(
      recorder.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
    ).toEqual([["bash", "systemctl restart nginx"]]);
  });
});

describe("processInbox — grant-scope selection", () => {
  test("records a whole-session grant into the serving recorder and translates the response to a plain approve", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-whole",
      source: "tool_call",
      surface: "bash",
      value: "git push",
      accessIntent: makeForwardedAccessIntent({ matchValues: ["git push"] }),
      sessionApproval: { grants: [{ surface: "bash", pattern: "git *" }] },
    });

    const resolve = vi.fn(() => makeCheckResult({ state: "ask" }));
    const escalate = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved_for_serving_session",
      decidedBy: { kind: "user", via: "dialog" },
    });
    const recordSessionApproval = vi.fn();

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve },
        escalator: { escalate },
        recorder: { recordSessionApproval },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(recordSessionApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        grants: [{ surface: "bash", pattern: "git *" }],
      }),
      "serving",
    );
    // Translated: the child receives a plain approve and records nothing.
    // The translation rewrites the scope, never the decider.
    expect(readResponse(temp, "req-whole")).toMatchObject({
      approved: true,
      state: "approved",
      decidedBy: { kind: "user", via: "dialog" },
    });
  });

  test("records every grant, each on the surface the child proved for it", async () => {
    temp = createForwardingTempDir("parent-session");
    const grants = [
      { surface: "external_directory_read", pattern: "/outside/*" },
      { surface: "external_directory_write", pattern: "/elsewhere/*" },
    ];
    temp.writeRequest({
      id: "req-mixed",
      source: "tool_call",
      surface: "external_directory",
      value: "cat /outside/a.ts > /elsewhere/b.ts",
      accessIntent: makeForwardedAccessIntent({
        matchValues: ["/outside/a.ts"],
      }),
      sessionApproval: { grants },
    });

    const recorder = new SessionRules();
    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve: vi.fn(() => makeCheckResult({ state: "ask" })) },
        escalator: {
          escalate: vi.fn().mockResolvedValue({
            approved: true,
            state: "approved_for_serving_session",
            decidedBy: { kind: "user", via: "dialog" },
          }),
        },
        recorder,
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(
      recorder.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
    ).toEqual([
      ["external_directory_read", "/outside/*"],
      ["external_directory_write", "/elsewhere/*"],
    ]);
  });

  test("records a whole-session grant at the width the human chose", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-wide",
      source: "tool_call",
      surface: "external_directory",
      value: "echo hi > /outside/out.txt",
      accessIntent: makeForwardedAccessIntent({
        matchValues: ["/outside/out.txt"],
      }),
      sessionApproval: {
        grants: [
          { surface: "external_directory_write", pattern: "/outside/*" },
        ],
      },
    });

    const recorder = new SessionRules();
    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve: vi.fn(() => makeCheckResult({ state: "ask" })) },
        escalator: {
          escalate: vi.fn().mockResolvedValue({
            approved: true,
            state: "approved_for_serving_session",
            sessionGrantWidth: "family",
            decidedBy: { kind: "user", via: "dialog" },
          }),
        },
        recorder,
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    // The family surface sugar-expands onto both members, so the serving
    // node's later read of the same directory resolves without a prompt.
    expect(
      recorder.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
    ).toEqual([
      ["external_directory_read", "/outside/*"],
      ["external_directory_write", "/outside/*"],
    ]);
  });

  test("carries the chosen width back to the child on the response", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-width-wire",
      source: "tool_call",
      surface: "external_directory",
      value: "echo hi > /outside/out.txt",
      accessIntent: makeForwardedAccessIntent({
        matchValues: ["/outside/out.txt"],
      }),
      sessionApproval: {
        grants: [
          { surface: "external_directory_write", pattern: "/outside/*" },
        ],
      },
    });

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve: vi.fn(() => makeCheckResult({ state: "ask" })) },
        escalator: {
          escalate: vi.fn().mockResolvedValue({
            approved: true,
            state: "approved_for_session",
            sessionGrantWidth: "family",
            decidedBy: { kind: "user", via: "dialog" },
          }),
        },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    // A subagent-scoped grant is recorded by the child, so the width has to
    // reach it or the child records the narrow grant the parent overrode.
    expect(readResponse(temp, "req-width-wire")).toMatchObject({
      approved: true,
      state: "approved_for_session",
      sessionGrantWidth: "family",
    });
  });

  test("offers the request's sessionApproval to the escalated dialog details", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-scope-details",
      source: "tool_call",
      surface: "bash",
      value: "git push",
      accessIntent: makeForwardedAccessIntent({ matchValues: ["git push"] }),
      sessionApproval: { grants: [{ surface: "bash", pattern: "git *" }] },
    });

    const resolve = vi.fn(() => makeCheckResult({ state: "ask" }));
    const escalate = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved",
      decidedBy: DECIDED_BY_HUMAN,
    });

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve },
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(escalate).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionApproval: { grants: [{ surface: "bash", pattern: "git *" }] },
      }),
    );
  });

  test("passes a subagent-only grant through untouched without recording on the serving node", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-subagent",
      source: "tool_call",
      surface: "bash",
      value: "git push",
      accessIntent: makeForwardedAccessIntent({ matchValues: ["git push"] }),
      sessionApproval: { grants: [{ surface: "bash", pattern: "git *" }] },
    });

    const resolve = vi.fn(() => makeCheckResult({ state: "ask" }));
    const escalate = vi.fn().mockResolvedValue({
      approved: true,
      state: "approved_for_session",
      decidedBy: DECIDED_BY_HUMAN,
    });
    const recordSessionApproval = vi.fn();

    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve },
        escalator: { escalate },
        recorder: { recordSessionApproval },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(recordSessionApproval).not.toHaveBeenCalled();
    // Passed through: the child records its own pattern (today's behavior).
    expect(readResponse(temp, "req-subagent")).toMatchObject({
      approved: true,
      state: "approved_for_session",
    });
  });

  describe("an answer to an ask a link narrowed", () => {
    const childGrants = [
      { surface: "bash", pattern: 'F="a *' },
      { surface: "bash", pattern: "git commit *" },
    ];
    const narrowedGrants = [{ surface: "bash", pattern: "git commit *" }];

    function serverAnswering(
      id: string,
      decision: Partial<PermissionPromptDecision>,
    ) {
      const dir = createForwardingTempDir("parent-session");
      temp = dir;
      dir.writeRequest({
        id,
        source: "tool_call",
        surface: "bash",
        value: 'F="a b"',
        accessIntent: makeForwardedAccessIntent({ matchValues: ['F="a b"'] }),
        sessionApproval: { grants: childGrants },
      });
      const recorder = new SessionRules();
      const logger = { review: vi.fn(), debug: vi.fn() };
      const server = new ForwardedRequestServer(
        makeServerDeps({
          forwardingDir: dir.forwardingDir,
          logger,
          policy: { resolve: vi.fn(() => makeCheckResult({ state: "ask" })) },
          escalator: {
            escalate: vi.fn().mockResolvedValue({
              approved: true,
              decidedBy: DECIDED_BY_HUMAN,
              ...decision,
            }),
          },
          recorder,
        }),
      );
      const sessionPatterns = () =>
        recorder.getRuleset().map(({ surface, pattern }) => [surface, pattern]);
      return { dir, server, logger, sessionPatterns };
    }

    test("records only the narrowed grants for the whole session, and sends none to the child", async () => {
      const { dir, server, sessionPatterns } = serverAnswering("req-narrowed", {
        state: "approved_for_serving_session",
        narrowedGrants,
      });

      await server.processInbox(
        makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
      );

      expect(sessionPatterns()).toEqual([["bash", "git commit *"]]);
      expect(readResponse(dir, "req-narrowed")).not.toHaveProperty(
        "narrowedGrants",
      );
    });

    test("records nothing, and claims nothing, when the narrowed answer covers no grant", async () => {
      const { server, logger, sessionPatterns } = serverAnswering(
        "req-narrowed-empty",
        { state: "approved_for_serving_session", narrowedGrants: [] },
      );

      await server.processInbox(
        makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
      );

      expect(sessionPatterns()).toEqual([]);
      expect(logger.review).not.toHaveBeenCalledWith(
        "forwarded_permission.session_recorded",
        expect.anything(),
      );
    });

    test("carries the narrowed grants to the child for a subagent-scoped grant", async () => {
      const { dir, server, sessionPatterns } = serverAnswering(
        "req-narrowed-child",
        { state: "approved_for_session", narrowedGrants },
      );

      await server.processInbox(
        makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
      );

      expect(sessionPatterns()).toEqual([]);
      expect(readResponse(dir, "req-narrowed-child")).toMatchObject({
        state: "approved_for_session",
        narrowedGrants,
      });
    });
  });
});

describe("processInbox — one-hop canary", () => {
  test("warns when the requester is a registered subagent whose parent is not this serving session", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({ id: "req-hop", surface: "bash", value: "git push" });

    const logger = { review: vi.fn(), debug: vi.fn() };
    const registry = makeSubagentRegistry("child-session", {
      parentSessionId: "some-other-session",
    });

    const server = new ForwardedRequestServer(
      makeServerDeps({ forwardingDir: temp.forwardingDir, logger, registry }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(logger.review).toHaveBeenCalledWith(
      "permission_forwarding.warning",
      expect.objectContaining({
        message: expect.stringContaining("one-hop"),
      }),
    );
  });

  test("stays silent for an unregistered (external file-based) requester", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({ id: "req-ext", surface: "bash", value: "git push" });

    const logger = { review: vi.fn(), debug: vi.fn() };
    const registry = makeSubagentRegistry("child-session"); // no entry

    const server = new ForwardedRequestServer(
      makeServerDeps({ forwardingDir: temp.forwardingDir, logger, registry }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(logger.review).not.toHaveBeenCalledWith(
      "permission_forwarding.warning",
      expect.anything(),
    );
  });

  test("stays silent for a registered one-hop child whose parent is this serving session", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({ id: "req-ok", surface: "bash", value: "git push" });

    const logger = { review: vi.fn(), debug: vi.fn() };
    const registry = makeSubagentRegistry("child-session", {
      parentSessionId: "parent-session",
    });

    const server = new ForwardedRequestServer(
      makeServerDeps({ forwardingDir: temp.forwardingDir, logger, registry }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(logger.review).not.toHaveBeenCalledWith(
      "permission_forwarding.warning",
      expect.anything(),
    );
  });
});

describe("processInbox — inbox mechanics", () => {
  test("recreates a missing responses/ directory and still writes the response", async () => {
    // Simulate the race: requests/ exists with a pending file, but
    // responses/ was removed by a concurrent cleanup pass (#398).
    temp = createForwardingTempDir("parent-session", {
      createResponsesDir: false,
    });
    temp.writeRequest({
      id: "req-race",
      surface: "bash",
      value: "cat x",
      accessIntent: makeForwardedAccessIntent({ matchValues: ["cat x"] }),
    });

    const logger = { review: vi.fn(), debug: vi.fn() };
    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        logger,
        policy: { resolve: vi.fn(() => makeCheckResult({ state: "allow" })) },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(logger.review).not.toHaveBeenCalledWith(
      "permission_forwarding.error",
      expect.anything(),
    );
    expect(readResponse(temp, "req-race")).toMatchObject({
      approved: true,
      state: "approved",
    });
  });

  test("ignores and deletes a request targeting a different session", async () => {
    temp = createForwardingTempDir("parent-session");
    temp.writeRequest({
      id: "req-mismatch",
      targetSessionId: "other-session",
      surface: "bash",
      value: "git push",
      accessIntent: makeForwardedAccessIntent({ matchValues: ["git push"] }),
    });

    const resolve = vi.fn(() => makeCheckResult({ state: "allow" }));
    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        policy: { resolve },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(resolve).not.toHaveBeenCalled();
  });

  test("drops, unanswered, a request whose id would name a file outside responses/", async () => {
    temp = createForwardingTempDir("parent-session");
    // Written by hand: the fixture's writeRequest names the file after the id,
    // which would itself land outside requests/.
    const plantedPath = join(temp.location.requestsDir, "planted.json");
    writeFileSync(
      plantedPath,
      JSON.stringify({
        id: "../escape-test",
        createdAt: Date.now(),
        requesterSessionId: "child-session",
        targetSessionId: "parent-session",
        requesterAgentName: "Explore",
      }),
      "utf-8",
    );

    const escalate = vi.fn(() =>
      Promise.resolve<PermissionPromptDecision>({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    );
    const server = new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: temp.forwardingDir,
        escalator: { escalate },
      }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(escalate).not.toHaveBeenCalled();
    expect(existsSync(plantedPath)).toBe(false);
    expect(
      existsSync(join(temp.location.sessionRootDir, "escape-test.json")),
    ).toBe(false);
    expect(
      existsSync(temp.location.responsesDir)
        ? readdirSync(temp.location.responsesDir)
        : [],
    ).toEqual([]);
  });

  test("answers a request in the file it arrived in, not the one its id names", async () => {
    temp = createForwardingTempDir("parent-session");
    writeFileSync(
      join(temp.location.requestsDir, "req-b.json"),
      JSON.stringify({
        id: "req-a",
        createdAt: Date.now(),
        requesterSessionId: "child-session",
        targetSessionId: "parent-session",
        requesterAgentName: "Explore",
      }),
      "utf-8",
    );

    const server = new ForwardedRequestServer(
      makeServerDeps({ forwardingDir: temp.forwardingDir }),
    );

    await server.processInbox(
      makeForwarderContext({ hasUI: true, sessionId: "parent-session" }),
    );

    expect(readdirSync(temp.location.responsesDir)).toEqual(["req-b.json"]);
    expect(readResponse(temp, "req-b")).toMatchObject({
      approved: true,
      state: "approved",
    });
  });
});

describe("processInbox — terminal decision broadcast", () => {
  let dir: ForwardingTempDir;
  let emitDecision: Mock<(event: PermissionDecisionEvent) => void>;

  beforeEach(() => {
    dir = createForwardingTempDir("parent-session");
    // The module-level handle is what the shared `afterEach` cleans up.
    temp = dir;
    emitDecision = vi.fn<(event: PermissionDecisionEvent) => void>();
  });

  /** The serving session's server, with this describe's decision capture wired in. */
  function makeServer(
    overrides: Partial<ForwardedRequestServerDeps> = {},
  ): ForwardedRequestServer {
    return new ForwardedRequestServer(
      makeServerDeps({
        forwardingDir: dir.forwardingDir,
        broadcaster: { emitDecision },
        ...overrides,
      }),
    );
  }

  /** An escalator answering with one fixed decision. */
  function escalatorAnswering(decision: PermissionPromptDecision) {
    return { escalate: vi.fn().mockResolvedValue(decision) };
  }

  /** The decisions broadcast on the serving session's bus. */
  function broadcastDecisions(): PermissionDecisionEvent[] {
    return emitDecision.mock.calls.map(([event]) => event);
  }

  /** The serving context every case below drains its inbox under. */
  function servingContext(): ForwarderContext {
    return makeForwarderContext({ hasUI: true, sessionId: "parent-session" });
  }

  test("broadcasts an approval carrying the ask's id, projection, and provenance", async () => {
    dir.writeRequest({
      id: "req-ask",
      source: "tool_call",
      surface: "bash",
      value: "git push",
    });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });

    await server.processInbox(servingContext());

    // Asserted whole: the bus is the narrowest renderer, so a field added here
    // later — `decidedBy` above all (#726) — must be a deliberate contract
    // change rather than something that leaks in with a spread.
    expect(broadcastDecisions()).toEqual([
      {
        requestId: "req-ask",
        surface: "bash",
        value: "git push",
        agentName: "Explore",
        result: "allow",
        resolution: "user_approved",
        origin: null,
        matchedPattern: null,
        setter: null,
        ruleFloor: null,
        forwarding: {
          requesterAgentName: "Explore",
          requesterSessionId: "child-session",
        },
      },
    ]);
  });

  test("broadcasts the setter of the auto-approve that answered a forwarded ask", async () => {
    dir.writeRequest({ id: "req-auto", surface: "bash", value: "npm test" });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: true,
        state: "approved",
        decidedBy: {
          kind: "auto_approve",
          setter: "command",
          scope: "forwarded",
        },
      }),
    });

    await server.processInbox(servingContext());

    expect(broadcastDecisions()).toMatchObject([
      { requestId: "req-auto", resolution: "auto_approved", setter: "command" },
    ]);
  });

  test("broadcasts a denial as user_denied", async () => {
    dir.writeRequest({ id: "req-deny", surface: "bash", value: "rm -rf /" });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: false,
        state: "denied",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });

    await server.processInbox(servingContext());

    expect(broadcastDecisions()).toMatchObject([
      { requestId: "req-deny", result: "deny", resolution: "user_denied" },
    ]);
  });

  test("relays a prompt nobody answered as unanswered, and broadcasts prompt_unanswered", async () => {
    dir.writeRequest({ id: "req-unanswered", surface: "bash", value: "pwd" });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: false,
        state: "denied",
        confirmationUnavailable: true,
        decidedBy: { kind: "unanswered", timeoutMs: 60_000 },
      }),
    });

    await server.processInbox(servingContext());

    // The child renders "nobody answered" from this decider, so it must cross
    // the wire intact rather than collapse into a user denial.
    expect(readResponse(dir, "req-unanswered")).toMatchObject({
      approved: false,
      state: "denied",
      decidedBy: { kind: "unanswered", timeoutMs: 60_000 },
    });
    expect(broadcastDecisions()).toMatchObject([
      {
        requestId: "req-unanswered",
        result: "deny",
        resolution: "prompt_unanswered",
      },
    ]);
  });

  test("broadcasts the human's grant scope, not the scope written to the wire", async () => {
    dir.writeRequest({
      id: "req-serving-grant",
      surface: "bash",
      value: "git push",
      sessionApproval: { grants: [{ surface: "bash", pattern: "git *" }] },
    });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: true,
        state: "approved_for_serving_session",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });

    await server.processInbox(servingContext());

    // The grant-scope translation rewrites the response to a plain `approved`
    // so the child records nothing; the broadcast still reports what the human
    // actually chose.
    expect(broadcastDecisions()).toMatchObject([
      { result: "allow", resolution: "user_approved_for_session" },
    ]);
    expect(readResponse(dir, "req-serving-grant")).toMatchObject({
      state: "approved",
    });
  });

  test("broadcasts a subagent-scoped grant as user_approved_for_session", async () => {
    dir.writeRequest({
      id: "req-child-grant",
      surface: "bash",
      value: "git push",
    });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: true,
        state: "approved_for_session",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });

    await server.processInbox(servingContext());

    expect(broadcastDecisions()).toMatchObject([
      { result: "allow", resolution: "user_approved_for_session" },
    ]);
  });

  test("broadcasts a chain link's denial as authorizer_denied", async () => {
    dir.writeRequest({
      id: "req-link-denied",
      surface: "bash",
      value: "git push",
    });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: false,
        state: "denied_with_reason",
        denialReason: "reads outside the project",
        decidedBy: DECIDED_BY_AUTHORIZER,
      }),
    });

    await server.processInbox(servingContext());

    expect(broadcastDecisions()).toMatchObject([
      { result: "deny", resolution: "authorizer_denied" },
    ]);
  });

  test("broadcasts an unreachable authority as confirmation_unavailable", async () => {
    dir.writeRequest({
      id: "req-unavailable",
      surface: "bash",
      value: "git push",
    });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: false,
        state: "denied",
        confirmationUnavailable: true,
        denialReason: "no serving session",
        decidedBy: { kind: "unavailable", reason: "no serving session" },
      }),
    });

    await server.processInbox(servingContext());

    expect(broadcastDecisions()).toMatchObject([
      { result: "deny", resolution: "confirmation_unavailable" },
    ]);
  });

  test("broadcasts a failed escalation as gate_error", async () => {
    dir.writeRequest({ id: "req-broken", surface: "bash", value: "git push" });
    const server = makeServer({
      escalator: {
        escalate: vi.fn().mockRejectedValue(new Error("dialog exploded")),
      },
    });

    await server.processInbox(servingContext());

    // The prompt broadcast is already out by the time the dialog can fail, so
    // this is the terminal event a consumer waiting on that prompt needs.
    expect(broadcastDecisions()).toMatchObject([
      { requestId: "req-broken", result: "deny", resolution: "gate_error" },
    ]);
  });

  test("broadcasts nothing when recorded authority resolves the request", async () => {
    dir.writeRequest({
      id: "req-silent",
      surface: "bash",
      value: "git status",
      accessIntent: makeForwardedAccessIntent({ matchValues: ["git status"] }),
    });
    const server = makeServer({
      policy: { resolve: vi.fn(() => makeCheckResult({ state: "allow" })) },
    });

    await server.processInbox(servingContext());

    expect(broadcastDecisions()).toEqual([]);
  });

  test("falls back to the payload's facts when the request carries no projection", async () => {
    dir.writeRequest({ id: "req-skew" });
    const server = makeServer({
      escalator: escalatorAnswering({
        approved: true,
        state: "approved",
        decidedBy: DECIDED_BY_HUMAN,
      }),
    });

    await server.processInbox(servingContext());

    // A version-skewed child sends no display projection; the payload's own
    // request facts are non-nullable, so they answer instead of a sentinel.
    expect(broadcastDecisions()).toMatchObject([
      { surface: "read", value: "read" },
    ]);
  });
});
