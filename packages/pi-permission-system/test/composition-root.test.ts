/**
 * Composition-root tests for `piPermissionSystemExtension(pi)`.
 *
 * These run the real factory via the `makeFakePi()` harness and assert the
 * wiring contracts that unit tests cannot see: handler-registration
 * completeness, shared-instance contracts across factory invocations, teardown,
 * service↔gate registry sharing, and `ready`-after-publish ordering.
 *
 * Every test runs the factory, which mutates three process-global
 * `Symbol.for()` slots and reads `PI_CODING_AGENT_DIR` and
 * `PI_CODING_AGENT_SESSION_DIR`. The shared
 * `beforeEach`/`afterEach` isolate the agent dir to a tmpdir and clear every
 * global slot so factory runs do not leak across tests.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import {
  createEventBus,
  formatSkillsForPrompt,
  loadSkills,
} from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unregisteredLinkMessage } from "#src/authority/authorizer-chain-audit";
import { childNodeAbsentMessage } from "#src/authority/child-node-audit";
import { servingHeartbeatPath } from "#src/authority/forwarding-liveness";
import {
  createPermissionForwardingLocation,
  type ForwardedPermissionRequest,
  SUBAGENT_ENV_HINT_KEYS,
} from "#src/authority/permission-forwarding";
import { getServingSessionRegistry } from "#src/authority/serving-registry";
import {
  SUBAGENT_CHILD_BOUND,
  SUBAGENT_CHILD_SESSION_CREATED,
} from "#src/authority/subagent-lifecycle-events";
import { getSubagentSessionRegistry } from "#src/authority/subagent-registry";
import {
  getGlobalConfigDir,
  getGlobalConfigPath,
  getGlobalLogsDir,
  REVIEW_LOG_FILENAME,
} from "#src/config/config-paths";
import { DEFAULT_EXTENSION_CONFIG } from "#src/config/extension-config";
import { SESSION_ENDED_REASON } from "#src/handlers/lifecycle";
import { getPermissionsService } from "#src/service";
import {
  PERMISSIONS_DECISION_CHANNEL,
  PERMISSIONS_READY_CHANNEL,
  type PermissionsReadyEvent,
} from "#src/service/permission-events";
import { publishServingHeartbeat } from "#test/helpers/forwarding-fixtures";
import { makePromptOptions } from "#test/helpers/handler-fixtures";
import { bootExtension, makeFakePi } from "#test/helpers/make-fake-pi";
import { advanceStamp } from "#test/helpers/tmp-fixture";

const SUBAGENT_REGISTRY_KEY = Symbol.for(
  "@gotgenes/pi-permission-system:subagent-registry",
);
const SERVING_REGISTRY_KEY = Symbol.for(
  "@gotgenes/pi-permission-system:serving-registry",
);
const SESSION_SERVICES_KEY = Symbol.for(
  "@gotgenes/pi-permission-system:session-services",
);
const UNRESTRICTED_REGISTRY_KEY = Symbol.for(
  "@gotgenes/pi-permission-system:unrestricted-registry",
);

/** The six events the factory must register a handler for. */
const EXPECTED_HANDLERS = [
  "before_agent_start",
  "input",
  "resources_discover",
  "session_shutdown",
  "session_start",
  "tool_call",
];

let agentDir: string;

beforeEach(() => {
  // The factory's detection and forwarding paths read ambient `process.env`, so
  // a host session exporting a subagent marker must not change the answers.
  for (const key of SUBAGENT_ENV_HINT_KEYS) {
    vi.stubEnv(key, undefined);
  }
  agentDir = mkdtempSync(join(tmpdir(), "pi-perm-comp-root-"));
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  // A host that relocated its session store would move the forwarding tree out
  // of this tmpdir; the test that wants that sets it itself.
  vi.stubEnv("PI_CODING_AGENT_SESSION_DIR", undefined);
});

afterEach(() => {
  // Drop every process-global slot so factory runs do not leak across tests.
  const store = globalThis as Record<symbol, unknown>;
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Symbol-keyed global property
  delete store[SUBAGENT_REGISTRY_KEY];
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Symbol-keyed global property
  delete store[SERVING_REGISTRY_KEY];
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Symbol-keyed global property
  delete store[SESSION_SERVICES_KEY];
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Symbol-keyed global property
  delete store[UNRESTRICTED_REGISTRY_KEY];
  vi.unstubAllEnvs();
  rmSync(agentDir, { recursive: true, force: true });
});

// ── Shared helpers ──────────────────────────────────────────────────────────

/** Write the global config file under the stubbed agent dir. */
function writeGlobalConfig(config: Record<string, unknown>): void {
  const globalConfigPath = getGlobalConfigPath(agentDir);
  mkdirSync(dirname(globalConfigPath), { recursive: true });
  writeFileSync(
    globalConfigPath,
    `${JSON.stringify({ ...DEFAULT_EXTENSION_CONFIG, ...config }, null, 2)}\n`,
    "utf8",
  );
}

/** Write a project config file under `<cwd>/.pi/extensions/pi-permission-system`. */
function writeProjectConfig(
  cwd: string,
  config: Record<string, unknown>,
): void {
  const dir = join(cwd, ".pi", "extensions", "pi-permission-system");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "config.json"),
    `${JSON.stringify(config, null, 2)}\n`,
    "utf8",
  );
}

/** A `ui.select` implementation for a test ctx. */
type CtxSelect = (
  title: string,
  options: string[],
) => Promise<string | undefined>;

/** A `ui.notify` implementation for a test ctx. */
type CtxNotify = (message: string, kind?: string) => void;

/**
 * Build a test `ctx` with the scaffolding every composition-root ctx shares —
 * `cwd`, a trusted project, a minimal `sessionManager`, and a `ui` whose
 * `setStatus`/`input` are inert. Callers vary `hasUI`, the `select` behavior
 * that drives (or declines) a prompt, and the `notify` sink that receives the
 * extension's warnings.
 */
function makeBaseCtx(
  cwd: string,
  sessionId: string,
  options: {
    hasUI?: boolean;
    select?: CtxSelect;
    notify?: CtxNotify;
    isProjectTrusted?: boolean;
    sessionName?: string;
    custom?: unknown;
  } = {},
): unknown {
  const trusted = options.isProjectTrusted ?? true;
  return {
    cwd,
    hasUI: options.hasUI ?? true,
    isProjectTrusted: (): boolean => trusted,
    sessionManager: {
      getEntries: (): unknown[] => [],
      getSessionId: (): string => sessionId,
      getSessionDir: (): string => cwd,
      getSessionName: (): string | undefined => options.sessionName,
    },
    ui: {
      notify: options.notify ?? ((): void => {}),
      setStatus: (): void => {},
      select:
        options.select ?? (async (): Promise<string | undefined> => undefined),
      input: async (): Promise<string | undefined> => undefined,
      ...(options.custom === undefined ? {} : { custom: options.custom }),
    },
  };
}

/** Build a minimal subagent `ctx` (no UI) for driving tool-call gates. */
function makeChildCtx(cwd: string, sessionId: string): unknown {
  return makeBaseCtx(cwd, sessionId, { hasUI: false });
}

/**
 * Build a UI-present `ctx` that records the titles passed to `ui.select`, and
 * approves every prompt. The ask-prompt message (which embeds the tool-input
 * preview) is the first line of the select title.
 */
function makeUiCtx(cwd: string, capturedTitles: string[]): { ctx: unknown } {
  const ctx = makeBaseCtx(cwd, "ui-session", {
    select: async (title: string): Promise<string | undefined> => {
      capturedTitles.push(title);
      return "Yes";
    },
  });
  return { ctx };
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Read the review-log entries written under the stubbed agent dir. */
function readReviewLog(): { event: string }[] {
  const path = join(getGlobalLogsDir(agentDir), REVIEW_LOG_FILENAME);
  if (!existsSync(path)) {
    return [];
  }
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as { event: string });
}

/** Drive the registered `session_start` handler with a ctx. */
function fireSessionStart(
  pi: ReturnType<typeof makeFakePi>,
  ctx: unknown,
): Promise<unknown> {
  return pi.fire("session_start", { reason: "start" }, ctx);
}

/** Run the handler of the slash command registered as `commandName`. */
async function runCommand(
  pi: ReturnType<typeof makeFakePi>,
  ctx: unknown,
  commandName: string,
  args: string,
): Promise<void> {
  const command = pi.commands.get(commandName) as {
    handler: (args: string, ctx: unknown) => Promise<void>;
  };
  await command.handler(args, ctx);
}

/**
 * Simulate the parent UI session responding to a forwarded permission request.
 *
 * Polls the parent's requests directory for the child's request file, then
 * writes an approval response so the child's forwarding poll resolves quickly
 * instead of waiting out the 10-minute timeout.
 */
async function approveForwardedRequest(
  forwardingDir: string,
  parentSessionId: string,
): Promise<ForwardedPermissionRequest> {
  const location = createPermissionForwardingLocation(
    forwardingDir,
    parentSessionId,
  );
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    let files: string[] = [];
    try {
      files = readdirSync(location.requestsDir).filter((f) =>
        f.endsWith(".json"),
      );
    } catch {
      files = [];
    }
    const requestFile = files[0];
    if (requestFile) {
      const request = JSON.parse(
        readFileSync(join(location.requestsDir, requestFile), "utf8"),
      ) as ForwardedPermissionRequest;
      mkdirSync(location.responsesDir, { recursive: true });
      writeFileSync(
        join(location.responsesDir, `${request.id}.json`),
        JSON.stringify({
          approved: true,
          state: "approved",
          responderSessionId: parentSessionId,
          respondedAt: Date.now(),
        }),
        "utf8",
      );
      return request;
    }
    await sleep(5);
  }
  throw new Error("Timed out waiting for the forwarded permission request");
}

describe("event-handler registration completeness", () => {
  it("registers a handler for every required event exactly once", () => {
    const pi = makeFakePi();
    bootExtension(pi);

    expect([...pi.handlers.keys()].sort()).toEqual(EXPECTED_HANDLERS);
  });
});

describe("subagent registry sharing across factory instances", () => {
  // The #296 regression class: two factory invocations on *different* event
  // buses must still resolve the same process-global SubagentSessionRegistry,
  // so a child registered via the parent's bus detects itself as a subagent and
  // forwards (rather than blocking) an external-directory `ask`.
  it("lets a child instance forward an ask it received via the parent's bus", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", external_directory: "ask" },
    });

    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const externalDir = mkdtempSync(join(tmpdir(), "pi-perm-external-"));
    const forwardingDir = join(agentDir, "sessions", "permission-forwarding");
    const parentSessionId = "parent-session-1";
    const childSessionId = "child-session-1";

    // Two factory instances, each wired to its own event bus (as in production:
    // every session's ResourceLoader creates a separate bus).
    const parentBus = createEventBus();
    const childBus = createEventBus();
    bootExtension(makeFakePi({ events: parentBus }));
    const childPi = makeFakePi({
      events: childBus,
      toolNames: ["read"],
    });
    bootExtension(childPi);

    // The child session is announced on the *parent's* bus only; the parent's
    // lifecycle subscription writes it into the shared global registry.
    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: childSessionId,
      parentSessionId,
    });

    // This test answers the forwarded request by hand instead of running the
    // parent's poll timer, so state what that timer would have published:
    // the parent is draining its inbox. Without it the child correctly
    // abandons the request as unserved (#719).
    getServingSessionRegistry().markServing(parentSessionId);

    // The child fires an external-directory read with no UI. With the shared
    // registry it detects itself as a subagent and forwards; the simulated
    // parent approves.
    const firePromise = childPi.fire(
      "tool_call",
      {
        toolName: "read",
        toolCallId: "child-external-read",
        input: { path: join(externalDir, "secret.txt") },
      },
      makeChildCtx(childCwd, childSessionId),
    );

    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.targetSessionId).toBe(parentSessionId);
    expect(request.requesterSessionId).toBe(childSessionId);
    // The child persists the original display fields so the parent emits a
    // non-degraded `permissions:ui_prompt` event (forwarded non-degradation).
    expect(request.source).toBe("tool_call");
    expect(request.surface).toBe("read");
    expect(request.value).toBe(join(externalDir, "secret.txt"));

    const result = (await firePromise) as { block?: true };
    expect(result.block).toBeUndefined();

    rmSync(childCwd, { recursive: true, force: true });
    rmSync(externalDir, { recursive: true, force: true });
  });

  it("forwards the floor that raised a child's bash ask", async () => {
    writeGlobalConfig({ permission: { "*": "allow" } });

    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const forwardingDir = join(agentDir, "sessions", "permission-forwarding");
    const parentSessionId = "parent-session-floor";
    const childSessionId = "child-session-floor";

    const parentBus = createEventBus();
    const childBus = createEventBus();
    bootExtension(makeFakePi({ events: parentBus }));
    const childPi = makeFakePi({ events: childBus, toolNames: ["bash"] });
    bootExtension(childPi);
    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: childSessionId,
      parentSessionId,
    });
    getServingSessionRegistry().markServing(parentSessionId);

    // Under a `*` allow the wrapper floor alone raises this ask; the parent
    // cannot recompute it, so it has to ride the request.
    const firePromise = childPi.fire(
      "tool_call",
      {
        toolName: "bash",
        toolCallId: "child-floored-bash",
        input: { command: "sudo rm x" },
      },
      makeChildCtx(childCwd, childSessionId),
    );

    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.accessIntent?.surface).toBe("bash");
    expect(request.accessIntent?.matchValues).toEqual(["sudo rm x"]);
    expect(request.accessIntent?.floor).toBe("<indirection-bash-wrapper>");
    // Only the child's parse knows what the wrapper runs, so a parent deny on
    // it needs the command on the request.
    expect(request.accessIntent?.askingUnits).toStrictEqual([
      {
        command: "sudo rm x",
        matchedPattern: "<indirection-bash-wrapper>",
        floor: "<indirection-bash-wrapper>",
        executedCommands: [{ command: "rm x" }],
      },
    ]);

    await firePromise;
    rmSync(childCwd, { recursive: true, force: true });
  });

  it("forwards every unit a child's bash chain left asking", async () => {
    writeGlobalConfig({ permission: { "*": "allow", bash: { "*": "ask" } } });

    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const forwardingDir = join(agentDir, "sessions", "permission-forwarding");
    const parentSessionId = "parent-session-units";
    const childSessionId = "child-session-units";

    const parentBus = createEventBus();
    const childBus = createEventBus();
    bootExtension(makeFakePi({ events: parentBus }));
    const childPi = makeFakePi({ events: childBus, toolNames: ["bash"] });
    bootExtension(childPi);
    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: childSessionId,
      parentSessionId,
    });
    getServingSessionRegistry().markServing(parentSessionId);

    // The parent's answer approves the whole line, so it has to see every
    // command the child left asking, not only the winner.
    const firePromise = childPi.fire(
      "tool_call",
      {
        toolName: "bash",
        toolCallId: "child-chain-bash",
        input: { command: "ls && rm -rf /tmp/x" },
      },
      makeChildCtx(childCwd, childSessionId),
    );

    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.accessIntent?.matchValues).toEqual(["ls"]);
    expect(request.accessIntent?.askingUnits).toStrictEqual([
      { command: "ls", matchedPattern: "*" },
      { command: "rm -rf /tmp/x", matchedPattern: "*" },
    ]);

    await firePromise;
    rmSync(childCwd, { recursive: true, force: true });
  });

  it("forwards each asking unit with the config denies its session pattern would cover in the child", async () => {
    writeGlobalConfig({
      permission: {
        "*": "allow",
        bash: { "*": "ask", "systemctl restart trader": "deny" },
      },
    });

    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const forwardingDir = join(agentDir, "sessions", "permission-forwarding");
    const parentSessionId = "parent-session-denies";
    const childSessionId = "child-session-denies";

    const parentBus = createEventBus();
    const childBus = createEventBus();
    bootExtension(makeFakePi({ events: parentBus }));
    const childPi = makeFakePi({ events: childBus, toolNames: ["bash"] });
    bootExtension(childPi);
    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: childSessionId,
      parentSessionId,
    });
    getServingSessionRegistry().markServing(parentSessionId);

    // A link narrowing the ask on the parent keeps the child's exact grant for
    // the unit only if the child says which denies its pattern avoided.
    const firePromise = childPi.fire(
      "tool_call",
      {
        toolName: "bash",
        toolCallId: "child-deny-bash",
        input: { command: "ls && systemctl restart nginx" },
      },
      makeChildCtx(childCwd, childSessionId),
    );

    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.accessIntent?.askingUnits).toStrictEqual([
      { command: "ls", matchedPattern: "*" },
      {
        command: "systemctl restart nginx",
        matchedPattern: "*",
        coveredDenies: ["systemctl restart trader"],
      },
    ]);

    await firePromise;
    rmSync(childCwd, { recursive: true, force: true });
  });

  it("forwards each asking unit with the spellings the child matched it in", async () => {
    writeGlobalConfig({ permission: { "*": "allow", bash: { "*": "ask" } } });

    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const forwardingDir = join(agentDir, "sessions", "permission-forwarding");
    const parentSessionId = "parent-session-spellings";
    const childSessionId = "child-session-spellings";

    const parentBus = createEventBus();
    const childBus = createEventBus();
    bootExtension(makeFakePi({ events: parentBus }));
    const childPi = makeFakePi({ events: childBus, toolNames: ["bash"] });
    bootExtension(childPi);
    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: childSessionId,
      parentSessionId,
    });
    getServingSessionRegistry().markServing(parentSessionId);

    // Only the child's parse knows `~` still names the home directory, so the
    // parent has to be handed the spelling rather than recompute it.
    const firePromise = childPi.fire(
      "tool_call",
      {
        toolName: "bash",
        toolCallId: "child-spelled-bash",
        input: { command: "~/bin/tool" },
      },
      makeChildCtx(childCwd, childSessionId),
    );

    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.accessIntent?.askingUnits).toStrictEqual([
      {
        command: "~/bin/tool",
        spellings: [`${homedir()}/bin/tool`],
        matchedPattern: "*",
      },
    ]);

    await firePromise;
    rmSync(childCwd, { recursive: true, force: true });
  });

  // The #719 failure mode: the child forwards correctly, but nothing drains
  // the parent's inbox. Before the serving registry it waited out the full
  // ten-minute timeout and reported the block as a user denial.
  it("blocks promptly when no session is draining the parent's inbox", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", external_directory: "ask" },
    });

    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const externalDir = mkdtempSync(join(tmpdir(), "pi-perm-external-"));
    const parentSessionId = "parent-session-2";
    const childSessionId = "child-session-2";

    const parentBus = createEventBus();
    bootExtension(makeFakePi({ events: parentBus }));
    const childPi = makeFakePi({
      events: createEventBus(),
      toolNames: ["read"],
    });
    bootExtension(childPi);

    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: childSessionId,
      parentSessionId,
    });
    // Deliberately no markServing: nobody is polling the parent's inbox.

    const result = (await childPi.fire(
      "tool_call",
      {
        toolName: "read",
        toolCallId: "child-external-read",
        input: { path: join(externalDir, "secret.txt") },
      },
      makeChildCtx(childCwd, childSessionId),
    )) as { block?: true; reason?: string };

    expect(result.block).toBe(true);
    expect(result.reason).toContain("no interactive UI is available");
    expect(result.reason).toContain(
      `Session '${parentSessionId}' is not serving forwarded permission requests.`,
    );
    expect(result.reason).not.toContain("User denied");

    rmSync(childCwd, { recursive: true, force: true });
    rmSync(externalDir, { recursive: true, force: true });
  });
});

describe("unguarded in-process child detection", () => {
  // A child that loads no instance of this extension gates nothing, and the
  // parent's own gating is unaffected — so without this alarm the operator
  // watches the permission system work and never learns the child is
  // unguarded (#792). The parent reads the same process-global service map the
  // child's node would have published into, which is why this needs the real
  // factory on two buses rather than a stubbed lookup.
  let parentCwd: string;

  beforeEach(() => {
    parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-cwd-"));
  });

  afterEach(() => {
    rmSync(parentCwd, { recursive: true, force: true });
  });

  it("records and warns when a bound child published no service", async () => {
    const notified: string[] = [];
    const parentBus = createEventBus();
    const parentPi = makeFakePi({ events: parentBus });
    bootExtension(parentPi);
    await fireSessionStart(
      parentPi,
      makeBaseCtx(parentCwd, "parent-session-unguarded", {
        notify: (message: string) => notified.push(message),
      }),
    );

    // No child factory runs, so nothing publishes under the child's key.
    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: "child-unguarded-1",
      parentSessionId: "parent-session-unguarded",
    });
    parentBus.emit(SUBAGENT_CHILD_BOUND, {
      sessionId: "child-unguarded-1",
      parentSessionId: "parent-session-unguarded",
    });

    expect(getPermissionsService("child-unguarded-1")).toBeUndefined();
    expect(
      readReviewLog().filter((entry) => entry.event === "child_node_absent"),
    ).toHaveLength(1);
    expect(notified).toEqual([childNodeAbsentMessage("child-unguarded-1")]);
  });

  it("records every affected child but warns only once", async () => {
    const notified: string[] = [];
    const parentBus = createEventBus();
    const parentPi = makeFakePi({ events: parentBus });
    bootExtension(parentPi);
    await fireSessionStart(
      parentPi,
      makeBaseCtx(parentCwd, "parent-session-unguarded", {
        notify: (message: string) => notified.push(message),
      }),
    );

    for (const sessionId of ["child-a", "child-b", "child-c"]) {
      parentBus.emit(SUBAGENT_CHILD_BOUND, {
        sessionId,
        parentSessionId: "parent-session-unguarded",
      });
    }

    expect(
      readReviewLog()
        .filter((entry) => entry.event === "child_node_absent")
        .map((entry) => (entry as { childSessionId?: string }).childSessionId),
    ).toEqual(["child-a", "child-b", "child-c"]);
    expect(notified).toEqual([childNodeAbsentMessage("child-a")]);
  });

  it("stays silent for a child whose own node published a service", async () => {
    const notified: string[] = [];
    const parentBus = createEventBus();
    const parentPi = makeFakePi({ events: parentBus });
    bootExtension(parentPi);
    await fireSessionStart(
      parentPi,
      makeBaseCtx(parentCwd, "parent-session-guarded", {
        notify: (message: string) => notified.push(message),
      }),
    );

    // A real child node on its own bus, publishing under its own session id —
    // the healthy case the alarm must not fire for.
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const childPi = makeFakePi({ events: createEventBus() });
    bootExtension(childPi);
    await fireSessionStart(childPi, makeChildCtx(childCwd, "child-guarded-1"));

    parentBus.emit(SUBAGENT_CHILD_BOUND, {
      sessionId: "child-guarded-1",
      parentSessionId: "parent-session-guarded",
    });

    expect(getPermissionsService("child-guarded-1")).toBeDefined();
    expect(
      readReviewLog().filter((entry) => entry.event === "child_node_absent"),
    ).toHaveLength(0);
    expect(notified).toEqual([]);

    rmSync(childCwd, { recursive: true, force: true });
  });
});

describe("interactive serving eligibility", () => {
  // A spawner may export the parent-session marker from its own root process so
  // the children it later launches inherit it — `nicobailon/pi-subagents` sets
  // it to the root's own session id at `session_start`. A node with a UI has a
  // human who can answer, so it serves its inbox whatever the marker names
  // (#907).
  async function startRootThenSetMarker(
    markerValue: string,
  ): Promise<{ cwd: string; pi: ReturnType<typeof makeFakePi> }> {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-root-serving-cwd-"));
    const pi = makeFakePi();
    const ctx = makeBaseCtx(cwd, "ui-root-session");
    bootExtension(pi);

    await fireSessionStart(pi, ctx);
    expect(getServingSessionRegistry().servingIds()).toEqual([
      "ui-root-session",
    ]);

    vi.stubEnv("PI_SUBAGENT_PARENT_SESSION", markerValue);
    await pi.fire(
      "before_agent_start",
      {
        systemPrompt: "",
        systemPromptOptions: makePromptOptions({ cwd: "/test" }),
      },
      ctx,
    );

    return { cwd, pi };
  }

  it("keeps serving when the root inherits its own session id as the marker", async () => {
    const { cwd, pi } = await startRootThenSetMarker("ui-root-session");

    expect(getServingSessionRegistry().servingIds()).toEqual([
      "ui-root-session",
    ]);

    await pi.fire("session_shutdown");
    rmSync(cwd, { recursive: true, force: true });
  });

  it("keeps serving when the marker names a different session", async () => {
    // Not merely the self-naming case: the marker is stale after any mid-session
    // id change, since the spawner refreshes it only at `session_start`. A UI
    // host serves regardless of what the marker names.
    const { cwd, pi } = await startRootThenSetMarker("some-other-session");

    expect(getServingSessionRegistry().servingIds()).toEqual([
      "ui-root-session",
    ]);

    await pi.fire("session_shutdown");
    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("out-of-process forwarding liveness", () => {
  // A child spawned as its own `pi` process resolves its parent from the
  // environment and shares no `globalThis` with it, so the serving registry the
  // tests above rely on is invisible to it. The filesystem heartbeat is the
  // only signal it has (#721, #735 scenario 1).
  const externalAsk = {
    permission: { "*": "allow", external_directory: "ask" },
  };

  function fireChildRead(childCwd: string, externalDir: string) {
    const childPi = makeFakePi({
      events: createEventBus(),
      toolNames: ["read"],
    });
    bootExtension(childPi);
    return childPi.fire(
      "tool_call",
      {
        toolName: "read",
        toolCallId: "child-external-read",
        input: { path: join(externalDir, "secret.txt") },
      },
      makeChildCtx(childCwd, "child-session-oop"),
    );
  }

  it("blocks promptly when the out-of-process parent published no heartbeat", async () => {
    writeGlobalConfig(externalAsk);
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const externalDir = mkdtempSync(join(tmpdir(), "pi-perm-external-"));
    const parentSessionId = "parent-session-oop-gone";
    // The env-var path a process-based subagent extension uses: the hint makes
    // the child detect itself, and the parent id names a session that exited.
    vi.stubEnv("PI_SUBAGENT_CHILD", "1");
    vi.stubEnv("PI_SUBAGENT_PARENT_SESSION", parentSessionId);

    const result = (await fireChildRead(childCwd, externalDir)) as {
      block?: true;
      reason?: string;
    };

    expect(result.block).toBe(true);
    expect(result.reason).toContain(
      `Session '${parentSessionId}' is not serving forwarded permission requests.`,
    );
    expect(result.reason).not.toContain("User denied");

    rmSync(childCwd, { recursive: true, force: true });
    rmSync(externalDir, { recursive: true, force: true });
  });

  it("waits for an out-of-process parent whose heartbeat is fresh", async () => {
    writeGlobalConfig(externalAsk);
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const externalDir = mkdtempSync(join(tmpdir(), "pi-perm-external-"));
    const forwardingDir = join(agentDir, "sessions", "permission-forwarding");
    const parentSessionId = "parent-session-oop-live";
    vi.stubEnv("PI_SUBAGENT_CHILD", "1");
    vi.stubEnv("PI_SUBAGENT_PARENT_SESSION", parentSessionId);
    // What the parent's poll timer would have published; this test answers the
    // request by hand instead of running that timer.
    publishServingHeartbeat(forwardingDir, parentSessionId);

    const firePromise = fireChildRead(childCwd, externalDir);
    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.targetSessionId).toBe(parentSessionId);

    const result = (await firePromise) as { block?: true };
    expect(result.block).toBeUndefined();

    rmSync(childCwd, { recursive: true, force: true });
    rmSync(externalDir, { recursive: true, force: true });
  });

  it("rendezvouses under a relocated PI_CODING_AGENT_SESSION_DIR", async () => {
    writeGlobalConfig(externalAsk);
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const externalDir = mkdtempSync(join(tmpdir(), "pi-perm-external-"));
    const sessionDir = mkdtempSync(join(tmpdir(), "pi-perm-session-dir-"));
    const forwardingDir = join(sessionDir, "permission-forwarding");
    const parentSessionId = "parent-session-oop-relocated";
    vi.stubEnv("PI_CODING_AGENT_SESSION_DIR", sessionDir);
    vi.stubEnv("PI_SUBAGENT_CHILD", "1");
    vi.stubEnv("PI_SUBAGENT_PARENT_SESSION", parentSessionId);
    publishServingHeartbeat(forwardingDir, parentSessionId);

    const firePromise = fireChildRead(childCwd, externalDir);
    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.targetSessionId).toBe(parentSessionId);

    const result = (await firePromise) as { block?: true };
    expect(result.block).toBeUndefined();
    expect(existsSync(join(agentDir, "sessions"))).toBe(false);

    rmSync(childCwd, { recursive: true, force: true });
    rmSync(externalDir, { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  });

  it("serves a child from a parent whose session store is relocated", async () => {
    writeGlobalConfig(externalAsk);
    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-cwd-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const externalDir = mkdtempSync(join(tmpdir(), "pi-perm-external-"));
    const sessionDir = mkdtempSync(join(tmpdir(), "pi-perm-session-dir-"));
    const parentSessionId = "parent-session-oop-relocated-serving";
    vi.stubEnv("PI_CODING_AGENT_SESSION_DIR", sessionDir);

    // The parent's own timer publishes the heartbeat and drains the inbox;
    // nothing here stands in for either.
    const parentTitles: string[] = [];
    const parentPi = makeFakePi({ events: createEventBus() });
    bootExtension(parentPi);
    await fireSessionStart(
      parentPi,
      makeBaseCtx(parentCwd, parentSessionId, {
        select: async (title: string): Promise<string | undefined> => {
          parentTitles.push(title);
          return "Yes";
        },
      }),
    );
    expect(
      existsSync(
        servingHeartbeatPath(
          join(sessionDir, "permission-forwarding"),
          parentSessionId,
        ),
      ),
    ).toBe(true);

    vi.stubEnv("PI_SUBAGENT_CHILD", "1");
    vi.stubEnv("PI_SUBAGENT_PARENT_SESSION", parentSessionId);
    const result = (await fireChildRead(childCwd, externalDir)) as {
      block?: true;
    };
    await parentPi.fire("session_shutdown");

    expect(result.block).toBeUndefined();
    expect(parentTitles).toHaveLength(1);
    expect(existsSync(join(agentDir, "sessions"))).toBe(false);

    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
    rmSync(externalDir, { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  });

  it("forwards for a child that sets only the adapter convention's parent-session variable", async () => {
    writeGlobalConfig(externalAsk);
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const externalDir = mkdtempSync(join(tmpdir(), "pi-perm-external-"));
    const forwardingDir = join(agentDir, "sessions", "permission-forwarding");
    const parentSessionId = "parent-session-oop-convention";
    // The entire out-of-process obligation of the subagent adapter convention
    // (ADR 0012 decision 5) — no per-extension hint variable beside it.
    vi.stubEnv("PI_SUBAGENT_PARENT_SESSION", parentSessionId);
    publishServingHeartbeat(forwardingDir, parentSessionId);

    const firePromise = fireChildRead(childCwd, externalDir);
    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.targetSessionId).toBe(parentSessionId);

    const result = (await firePromise) as { block?: true };
    expect(result.block).toBeUndefined();

    rmSync(childCwd, { recursive: true, force: true });
    rmSync(externalDir, { recursive: true, force: true });
  });

  // A subprocess child kept visible for observability — a Pi Herdsman managed
  // agent in its own Herdr pane — has a UI of its own and still names the lead
  // session as its forwarding target (#909).
  it("forwards from a child that has its own UI while the named parent serves", async () => {
    writeGlobalConfig(externalAsk);
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-cwd-"));
    const externalDir = mkdtempSync(join(tmpdir(), "pi-perm-external-"));
    const forwardingDir = join(agentDir, "sessions", "permission-forwarding");
    const parentSessionId = "parent-session-ui-child";
    vi.stubEnv("PI_SUBAGENT_PARENT_SESSION", parentSessionId);
    publishServingHeartbeat(forwardingDir, parentSessionId);

    const capturedTitles: string[] = [];
    const childPi = makeFakePi({
      events: createEventBus(),
      toolNames: ["read"],
    });
    bootExtension(childPi);
    const firePromise = childPi.fire(
      "tool_call",
      {
        toolName: "read",
        toolCallId: "ui-child-external-read",
        input: { path: join(externalDir, "secret.txt") },
      },
      makeBaseCtx(childCwd, "child-session-ui", {
        select: async (title: string): Promise<string | undefined> => {
          capturedTitles.push(title);
          return "Yes";
        },
      }),
    );

    const request = await approveForwardedRequest(
      forwardingDir,
      parentSessionId,
    );
    expect(request.requesterSessionId).toBe("child-session-ui");

    const result = (await firePromise) as { block?: true };
    expect(result.block).toBeUndefined();
    // The pane's own dialog never opened: the parent answered.
    expect(capturedTitles).toEqual([]);

    rmSync(childCwd, { recursive: true, force: true });
    rmSync(externalDir, { recursive: true, force: true });
  });
});

describe("shutdown teardown chain", () => {
  it("unpublishes the service and unsubscribes the lifecycle on shutdown", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-teardown-cwd-"));
    const pi = makeFakePi();
    bootExtension(pi);

    // The service is published at session_start, not at factory init.
    await fireSessionStart(pi, makeChildCtx(cwd, "top-session"));
    expect(getPermissionsService("top-session")).toBeDefined();

    await pi.fire("session_shutdown");

    // Keyed entry cleared.
    expect(getPermissionsService("top-session")).toBeUndefined();

    // Lifecycle unsubscribed: a post-shutdown session-created must not register.
    pi.events.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: "late-child",
      parentSessionId: "p-late",
    });
    expect(getSubagentSessionRegistry().has("late-child")).toBe(false);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("answers an unanswered ask when the session ends", async () => {
    writeGlobalConfig({ permission: { "*": "allow", demo: "ask" } });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-release-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);

    // A human who never answers: the dialog stays open until the session ends.
    const ctx = makeBaseCtx(cwd, "ui-session", {
      select: () => new Promise<string | undefined>(() => undefined),
    });
    await fireSessionStart(pi, ctx);

    const gated = pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-unanswered", input: {} },
      ctx,
    ) as Promise<{ block?: true; reason?: string }>;
    await sleep(10);

    await pi.fire("session_shutdown");

    const result = await gated;
    expect(result.block).toBe(true);
    expect(result.reason).toContain(SESSION_ENDED_REASON);
    // A user who was never asked denied nothing (#719): the refusal must not
    // render through `renderUserDenial`.
    expect(result.reason).not.toContain("The user denied");

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("service and gate share one formatter registry", () => {
  // A formatter registered through the published service must be consulted by
  // the live gate handler — proving both reference the same
  // ToolInputFormatterRegistry instance the factory created once.
  it("surfaces a service-registered formatter in the gate's ask prompt", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", demo: "ask" },
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-ui-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);

    const capturedTitles: string[] = [];
    const { ctx } = makeUiCtx(cwd, capturedTitles);
    // The service is published at session_start; publish before resolving it.
    await fireSessionStart(pi, ctx);

    const previewMarker = "PREVIEW::shared-registry-proof";
    getPermissionsService("ui-session")!.registerToolInputFormatter(
      "demo",
      () => previewMarker,
    );
    const result = (await pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-ask", input: { foo: "bar" } },
      ctx,
    )) as { block?: true };

    // The gate prompted (not blocked) and the prompt embedded the formatter's
    // preview — so the gate consulted the same registry the service wrote to.
    expect(result.block).toBeUndefined();
    expect(capturedTitles.some((t) => t.includes(previewMarker))).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("service and gate share one access extractor registry", () => {
  // An extractor registered through the published service must be consulted by
  // the live gate handler — proving both reference the same
  // ToolAccessExtractorRegistry instance the factory created once (#352).
  it("path-gates a custom-shaped tool via a service-registered extractor", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", path: { "*.env": "deny" } },
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-ext-cwd-"));
    const pi = makeFakePi({ toolNames: ["ffgrep"] });
    bootExtension(pi);

    const { ctx } = makeUiCtx(cwd, []);
    await fireSessionStart(pi, ctx);

    // ffgrep carries its path under a non-standard key; without the extractor
    // the default input.path convention would miss it.
    getPermissionsService("ui-session")!.registerToolAccessExtractor(
      "ffgrep",
      (input) => (typeof input.target === "string" ? input.target : undefined),
    );

    const result = (await pi.fire(
      "tool_call",
      { toolName: "ffgrep", toolCallId: "ff-1", input: { target: ".env" } },
      ctx,
    )) as { block?: true };

    // The path deny fired — so the gate extracted ffgrep's path through the
    // same registry the service wrote to.
    expect(result.block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
  });

  // The quiet half of #699: a child runs its own gates, so an extractor a
  // sibling registers in the child has to land in the child's registry. While
  // every node shared the parent's service, that registration went to the
  // parent — where the child's gates never look — and path gating for a
  // custom-path tool silently weakened inside the child, with no error at all.
  it("path-gates a child's own tool call via an extractor registered in that child", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", path: { "*.env": "deny" } },
    });

    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-ext-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-ext-"));
    const parentSessionId = "parent-session-ext";
    const childSessionId = "child-session-ext";

    const parentPi = makeFakePi({
      toolNames: ["ffgrep"],
      events: createEventBus(),
    });
    bootExtension(parentPi);
    const childPi = makeFakePi({
      toolNames: ["ffgrep"],
      events: createEventBus(),
    });
    bootExtension(childPi);

    await fireSessionStart(parentPi, makeBaseCtx(parentCwd, parentSessionId));
    getSubagentSessionRegistry().register(childSessionId, { parentSessionId });
    const childCtx = makeChildCtx(childCwd, childSessionId);
    await fireSessionStart(childPi, childCtx);

    // The child's sibling extension registers into the child's own service.
    getPermissionsService(childSessionId)!.registerToolAccessExtractor(
      "ffgrep",
      (input) => (typeof input.target === "string" ? input.target : undefined),
    );

    const result = (await childPi.fire(
      "tool_call",
      {
        toolName: "ffgrep",
        toolCallId: "ff-child-1",
        input: { target: ".env" },
      },
      childCtx,
    )) as { block?: true };

    expect(result.block).toBe(true);

    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });
});

// The split-provider condition (#793, ADR 0012 decision 6) ─────────────────

describe("split-provider extractor inheritance", () => {
  // Package A registers tool `ffgrep`, whose path lives under a non-standard
  // key; package B registers the extractor for it. Excluding B alone from
  // child sessions leaves the child holding the tool with its path
  // undeclared, and the parent's own gating stays correct — so the weakening
  // is visible nowhere. A fact-shaping lookup crosses the node boundary to
  // close it.
  const parentSessionId = "parent-session-split";
  const childSessionId = "child-session-split";
  let parentCwd: string;
  let childCwd: string;
  let childPi: ReturnType<typeof makeFakePi>;
  let childCtx: unknown;

  beforeEach(async () => {
    writeGlobalConfig({
      permission: { "*": "allow", path: { "*.env": "deny" } },
    });

    parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-split-parent-"));
    childCwd = mkdtempSync(join(tmpdir(), "pi-perm-split-child-"));

    const parentPi = makeFakePi({
      toolNames: ["ffgrep"],
      events: createEventBus(),
    });
    bootExtension(parentPi);
    childPi = makeFakePi({ toolNames: ["ffgrep"], events: createEventBus() });
    bootExtension(childPi);

    await fireSessionStart(parentPi, makeBaseCtx(parentCwd, parentSessionId));
    getSubagentSessionRegistry().register(childSessionId, { parentSessionId });
    childCtx = makeChildCtx(childCwd, childSessionId);
    await fireSessionStart(childPi, childCtx);
  });

  afterEach(() => {
    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });

  /** ffgrep's path lives under `target`, so it is invisible without one. */
  function registerFfgrepExtractorOn(sessionId: string): void {
    getPermissionsService(sessionId)!.registerToolAccessExtractor(
      "ffgrep",
      (input) => (typeof input.target === "string" ? input.target : undefined),
    );
  }

  /** The entries the child's own path gate wrote about `.env`. */
  function pathDenials(): Record<string, unknown>[] {
    return (readReviewLog() as Record<string, unknown>[]).filter(
      (entry) => entry.path === ".env",
    );
  }

  it("gates a child's tool call through an extractor registered only in the parent", async () => {
    registerFfgrepExtractorOn(parentSessionId);

    const result = (await childPi.fire(
      "tool_call",
      {
        toolName: "ffgrep",
        toolCallId: "ff-inherited",
        input: { target: ".env" },
      },
      childCtx,
    )) as { block?: true };

    // Without inheritance the child falls back to the input.path convention,
    // misses ffgrep's path entirely, and the deny never fires.
    expect(result.block).toBe(true);
  });

  it("records that the child's decision used an inherited extractor", async () => {
    registerFfgrepExtractorOn(parentSessionId);

    await childPi.fire(
      "tool_call",
      {
        toolName: "ffgrep",
        toolCallId: "ff-provenance",
        input: { target: ".env" },
      },
      childCtx,
    );

    expect(pathDenials()).not.toHaveLength(0);
    for (const entry of pathDenials()) {
      expect(entry.extractorSource).toBe("inherited");
    }
  });

  it("leaves the provenance field absent when the child resolved it locally", async () => {
    registerFfgrepExtractorOn(childSessionId);

    const result = (await childPi.fire(
      "tool_call",
      {
        toolName: "ffgrep",
        toolCallId: "ff-local",
        input: { target: ".env" },
      },
      childCtx,
    )) as { block?: true };

    expect(result.block).toBe(true);
    expect(pathDenials()).not.toHaveLength(0);
    for (const entry of pathDenials()) {
      expect(entry).not.toHaveProperty("extractorSource");
    }
  });
});

// The boundary the fact-shaping clause must not cross ───────────────────────

describe("fact-shaping inheritance stops at live authority", () => {
  // A link returns a verdict, so live authority converges at the adjudicating
  // node (ADR 0007 §7) and inheriting one would run authority the operator's
  // own exclusion removed. That a configured-but-absent link is skipped here
  // rather than borrowed is deliberate — and since #861 the skip is no longer
  // silent: the operator answering the ask is told once per configured name.
  it("does not resolve an authorizer registered only in the parent", async () => {
    writeGlobalConfig({
      permission: { "*": "ask" },
      authorizerChain: ["parent-only-judge"],
    });

    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-link-parent-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-link-child-"));
    const parentSessionId = "parent-session-link";
    const childSessionId = "child-session-link";

    const parentPi = makeFakePi({
      toolNames: ["demo"],
      events: createEventBus(),
    });
    bootExtension(parentPi);
    const childPi = makeFakePi({
      toolNames: ["demo"],
      events: createEventBus(),
    });
    bootExtension(childPi);

    // The parent is headless so it serves no inbox: a serving parent would make
    // the child relay its ask instead of deciding it (#909), and the question
    // here is what a *locally adjudicating* child does with a link it does not
    // have. It still publishes its service and its registry entry, which is all
    // the ancestor walk under test needs.
    await fireSessionStart(
      parentPi,
      makeBaseCtx(parentCwd, parentSessionId, { hasUI: false }),
    );
    getSubagentSessionRegistry().register(childSessionId, { parentSessionId });

    // The child has UI and no serving parent, so it adjudicates locally and its
    // own chain runs — the one shape in which a missing link changes the verdict.
    const capturedTitles: string[] = [];
    const notified: string[] = [];
    const childCtx = makeBaseCtx(childCwd, childSessionId, {
      select: async (title: string): Promise<string | undefined> => {
        capturedTitles.push(title);
        return "Yes";
      },
      notify: (message: string) => notified.push(message),
    });
    await fireSessionStart(childPi, childCtx);

    const authorize = vi
      .fn()
      .mockResolvedValue({ kind: "deny", reason: "parent judge" });
    getPermissionsService(parentSessionId)!.registerAuthorizer(
      "parent-only-judge",
      authorize,
    );

    const result = (await childPi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "link-1", input: {} },
      childCtx,
    )) as { block?: true };

    // The parent's link never runs in the child: the ask reaches the child's
    // own approving terminal, and the chain records the vacancy.
    expect(authorize).not.toHaveBeenCalled();
    expect(result.block).toBeUndefined();
    expect(capturedTitles).toHaveLength(1);
    expect(readReviewLog().map((entry) => entry.event)).toContain(
      "authorizer_chain_unregistered_link",
    );
    // And the operator answering that prompt is told why no judge answered it:
    // the review log alone left the skip invisible (#861).
    expect(notified).toEqual([unregisteredLinkMessage("parent-only-judge")]);

    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });
});

describe("service and chain share one authorizer registry", () => {
  // A link registered through the published service must be consulted by the
  // live ask gate when the operator names it in authorizerChain — proving both
  // the registerAuthorizer surface and AuthorizerSelection reference the same
  // AuthorizerRegistry instance the factory created once (#599).
  it("consults a service-registered, config-named link at the ask gate", async () => {
    writeGlobalConfig({
      permission: { "*": "ask" },
      authorizerChain: ["typo-judge"],
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-auth-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);

    const capturedTitles: string[] = [];
    const { ctx } = makeUiCtx(cwd, capturedTitles);
    await fireSessionStart(pi, ctx);

    // Registered after session_start via the published service; link resolution
    // is per-ask (ADR 0007 §4), so it is honored on the first ask.
    getPermissionsService("ui-session")!.registerAuthorizer("typo-judge", () =>
      Promise.resolve({ kind: "deny", reason: "typo path" }),
    );

    const result = (await pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "d-1", input: {} },
      ctx,
    )) as { block?: true };

    // The link denied before the (approving) UI terminal was reached — so the
    // gate escalated through the same registry the service wrote to, and the
    // config named it (opt-in activation).
    expect(result.block).toBe(true);
    expect(capturedTitles).toEqual([]);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("ignores a registered link the operator did not name (opt-in)", async () => {
    writeGlobalConfig({ permission: { "*": "ask" } }); // authorizerChain omitted

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-auth-optin-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);

    const capturedTitles: string[] = [];
    const { ctx } = makeUiCtx(cwd, capturedTitles);
    await fireSessionStart(pi, ctx);

    getPermissionsService("ui-session")!.registerAuthorizer("typo-judge", () =>
      Promise.resolve({ kind: "deny", reason: "typo path" }),
    );

    const result = (await pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "d-2", input: {} },
      ctx,
    )) as { block?: true };

    // Registration alone grants no authority: the un-named link is dormant, so
    // the ask reached the approving UI terminal.
    expect(result.block).toBeUndefined();
    expect(capturedTitles).toHaveLength(1);

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("runtime knobs take effect at the next tool call", () => {
  // ADR 0016 K7: a knob edit needs no new prompt. `authorizerChain` is read on
  // every ask, so naming a link mid-turn routes the next tool call through it,
  // and removing it again routes the one after back to the prompt.
  it("follows an authorizerChain edit with no before_agent_start between", async () => {
    writeGlobalConfig({ permission: { "*": "ask" } });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-knob-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);

    const capturedTitles: string[] = [];
    const { ctx } = makeUiCtx(cwd, capturedTitles);
    await fireSessionStart(pi, ctx);
    getPermissionsService("ui-session")!.registerAuthorizer("typo-judge", () =>
      Promise.resolve({ kind: "deny", reason: "typo path" }),
    );
    const fireDemo = (toolCallId: string) =>
      pi.fire(
        "tool_call",
        { toolName: "demo", toolCallId, input: {} },
        ctx,
      ) as Promise<{ block?: true }>;
    const configPath = getGlobalConfigPath(agentDir);

    expect((await fireDemo("k-1")).block).toBeUndefined();
    expect(capturedTitles).toHaveLength(1);

    advanceStamp(
      configPath,
      JSON.stringify({
        ...DEFAULT_EXTENSION_CONFIG,
        permission: { "*": "ask" },
        authorizerChain: ["typo-judge"],
      }),
    );
    expect((await fireDemo("k-2")).block).toBe(true);
    expect(capturedTitles).toHaveLength(1);

    advanceStamp(
      configPath,
      JSON.stringify({
        ...DEFAULT_EXTENSION_CONFIG,
        permission: { "*": "ask" },
      }),
    );
    expect((await fireDemo("k-3")).block).toBeUndefined();
    expect(capturedTitles).toHaveLength(2);

    await pi.fire("session_shutdown");
    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("the bash session suggestion reads the policy's denies", () => {
  // The gate's deny-aware suggestion needs the policy, which only the
  // composition root hands the pipeline; a unit test of the gate passes its own.
  it("offers the exact command and names the deny its arity pattern would cover", async () => {
    writeGlobalConfig({
      permission: {
        bash: { "*": "ask", "systemctl restart trader": "deny" },
      },
    });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-deny-aware-cwd-"));
    const pi = makeFakePi({ toolNames: ["bash"] });
    bootExtension(pi);
    const offered: string[][] = [];
    const ctx = makeBaseCtx(cwd, "ui-session", {
      select: async (_title: string, options: string[]) => {
        offered.push(options);
        return "No";
      },
    });
    await fireSessionStart(pi, ctx);

    await pi.fire(
      "tool_call",
      {
        toolName: "bash",
        toolCallId: "restart-1",
        input: { command: "systemctl restart nginx" },
      },
      ctx,
    );

    expect(offered).toEqual([
      [
        "Yes",
        'Yes, allow bash "systemctl restart nginx" for this session (config denies "systemctl restart trader")',
        "No",
        "No, provide reason",
        "Edit pattern",
        "Save as a rule…",
      ],
    ]);

    await pi.fire("session_shutdown");
    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("a path session suggestion reads the policy's denies", () => {
  // The suggester needs the policy, which only the composition root hands the
  // pipeline; the deny is relative on purpose, so the real normalizer's
  // cwd-relative spelling is what reports it.
  it("grants the exact path and names the relative deny its directory scope would cover", async () => {
    writeGlobalConfig({
      permission: {
        "*": "allow",
        path_write: { "*": "ask", "src/secrets/*": "deny" },
      },
    });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-path-deny-aware-cwd-"));
    const pi = makeFakePi({ toolNames: ["write"] });
    bootExtension(pi);
    const offered: string[][] = [];
    const ctx = makeBaseCtx(cwd, "ui-session", {
      select: async (_title: string, options: string[]) => {
        offered.push(options);
        return "No";
      },
    });
    await fireSessionStart(pi, ctx);
    const file = join(cwd, "src", "a.ts");

    await pi.fire(
      "tool_call",
      {
        toolName: "write",
        toolCallId: "write-1",
        input: { path: file, content: "x" },
      },
      ctx,
    );

    expect(offered).toEqual([
      [
        "Yes",
        `Yes, allow writes to "${file}" for this session (config denies "src/secrets/*")`,
        `Yes, allow reads and writes to "${file}" for this session (config denies "src/secrets/*")`,
        "No",
        "No, provide reason",
        "Edit pattern",
        "Save as a rule…",
      ],
    ]);

    await pi.fire("session_shutdown");
    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("the nothing-on-disk license reaches the delegation envelope", () => {
  // End to end through the bash gate, the escalation, the chain, and the
  // envelope: an allowing link is honored on a bash external_directory ask only
  // when every flagged path names nothing on disk (ADR 0007, amendment 8).
  async function askThroughAllowingLink(
    command: string,
  ): Promise<{ block?: true; titles: string[]; cwd: string }> {
    writeGlobalConfig({
      permission: { "*": "allow", external_directory: { "*": "ask" } },
      authorizerChain: ["allowing-judge"],
    });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-license-cwd-"));
    const pi = makeFakePi({ toolNames: ["bash"] });
    bootExtension(pi);
    const titles: string[] = [];
    const { ctx } = makeUiCtx(cwd, titles);
    await fireSessionStart(pi, ctx);
    getPermissionsService("ui-session")!.registerAuthorizer(
      "allowing-judge",
      () => Promise.resolve({ kind: "allow" }),
    );
    const result = (await pi.fire(
      "tool_call",
      { toolName: "bash", toolCallId: "b-1", input: { command } },
      ctx,
    )) as { block?: true };
    return { block: result.block, titles, cwd };
  }

  it("lets the link's allow stand when the operand names nothing on disk", async () => {
    const { block, titles, cwd } = await askThroughAllowingLink(
      "officecli set data.xlsx /pi-permission-882-absent/Sheet1/B1",
    );

    expect(block).toBeUndefined();
    expect(titles).toEqual([]);
    const entries = readReviewLog() as Record<string, unknown>[];
    const licensed = entries.filter(
      (entry) => entry.event === "authorizer_allow_licensed",
    );
    expect(licensed).toHaveLength(1);
    expect(licensed[0]).toMatchObject({
      link: "allowing-judge",
      license: "nothing-on-disk",
    });
    const approved = entries.find(
      (entry) => entry.event === "permission_request.approved",
    );
    expect(approved?.requestId).toBe(licensed[0].requestId);
    expect(approved?.decidedBy).toMatchObject({
      kind: "authorizer",
      name: "allowing-judge",
    });

    rmSync(cwd, { recursive: true, force: true });
  });

  it("still prompts when the operand sits under an existing directory", async () => {
    const { block, titles, cwd } = await askThroughAllowingLink(
      `cat ${join(tmpdir(), "pi-permission-882-absent", "x")}`,
    );

    // The envelope capped the link's allow, so the ask reached the human.
    expect(block).toBeUndefined();
    expect(titles).toHaveLength(1);
    expect(
      readReviewLog().filter(
        (entry) => entry.event === "authorizer_allow_licensed",
      ),
    ).toEqual([]);

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("ready emitted after service publication", () => {
  // Ordering contracts exist only at the composition root: a consumer reacting
  // to permissions:ready must be able to resolve the service immediately. The
  // service is published and ready fires at session_start (not factory init).
  it("publishes the service before emitting permissions:ready", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-ready-cwd-"));
    const seenKeyed: string[] = [];
    const pi = makeFakePi();
    pi.events.on(PERMISSIONS_READY_CHANNEL, (data) => {
      // The payload's own sessionId must already resolve: it is the key a
      // consumer registers through the moment this handler runs.
      const { sessionId } = data as PermissionsReadyEvent;
      seenKeyed.push(
        sessionId !== null && getPermissionsService(sessionId)
          ? "present"
          : "missing",
      );
    });

    bootExtension(pi);

    // ready is not emitted at load; only after session_start publishes.
    expect(seenKeyed).toEqual([]);

    await fireSessionStart(pi, makeChildCtx(cwd, "top-session"));

    expect(seenKeyed).toEqual(["present"]);

    rmSync(cwd, { recursive: true, force: true });
  });

  // ADR 0012 decision 3, the ready latch: before_agent_start runs after every
  // extension's session_start and before any tool call, so re-emitting there
  // makes the ready event alone a sufficient registration site — a consumer
  // whose own session_start ran after ours no longer needs a second path.
  it("re-emits permissions:ready once at the first before_agent_start", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-latch-cwd-"));
    const payloads: PermissionsReadyEvent[] = [];
    const resolvable: string[] = [];
    const pi = makeFakePi();
    pi.events.on(PERMISSIONS_READY_CHANNEL, (data) => {
      const payload = data as PermissionsReadyEvent;
      payloads.push(payload);
      resolvable.push(
        payload.sessionId !== null && getPermissionsService(payload.sessionId)
          ? "present"
          : "missing",
      );
    });

    bootExtension(pi);
    const ctx = makeBaseCtx(cwd, "latch-session");
    await fireSessionStart(pi, ctx);

    await pi.fire(
      "before_agent_start",
      {
        systemPrompt: "",
        systemPromptOptions: makePromptOptions({ cwd: "/test" }),
      },
      ctx,
    );
    await pi.fire(
      "before_agent_start",
      {
        systemPrompt: "",
        systemPromptOptions: makePromptOptions({ cwd: "/test" }),
      },
      ctx,
    );

    // One emission at session_start, one at the *first* before_agent_start —
    // the second turn adds none.
    expect(payloads).toEqual([
      { sessionId: "latch-session", adjudicatesLocally: true },
      { sessionId: "latch-session", adjudicatesLocally: true },
    ]);
    // The service resolves at both emissions, not only the first.
    expect(resolvable).toEqual(["present", "present"]);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("re-arms the latch for the next session generation", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-latch-reload-"));
    let emissions = 0;
    const pi = makeFakePi();
    pi.events.on(PERMISSIONS_READY_CHANNEL, () => {
      emissions += 1;
    });

    bootExtension(pi);
    const ctx = makeBaseCtx(cwd, "latch-reload-session");
    await fireSessionStart(pi, ctx);
    await pi.fire(
      "before_agent_start",
      {
        systemPrompt: "",
        systemPromptOptions: makePromptOptions({ cwd: "/test" }),
      },
      ctx,
    );
    expect(emissions).toBe(2);

    // A reload runs session_start again: the new generation announces at
    // session_start and once more at its first turn.
    await fireSessionStart(pi, ctx);
    await pi.fire(
      "before_agent_start",
      {
        systemPrompt: "",
        systemPromptOptions: makePromptOptions({ cwd: "/test" }),
      },
      ctx,
    );
    await pi.fire(
      "before_agent_start",
      {
        systemPrompt: "",
        systemPromptOptions: makePromptOptions({ cwd: "/test" }),
      },
      ctx,
    );
    expect(emissions).toBe(4);

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("single source of truth for session state", () => {
  // Regression guard for the split-brain bug: before the fix, the gate path
  // recorded session approvals into a private SessionRules instance that the
  // service never saw. After the fix, both readers use the same SessionRules
  // the gate writes into.
  it("gate session-approval is visible to the service", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", demo: "ask" },
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-sot-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);

    // UI ctx that approves the gate prompt for this session (options[1]).
    // Return the second option label-agnostically — always the "for this
    // session" choice regardless of the exact label text.
    const ctx = makeBaseCtx(cwd, "sot-session", {
      select: async (
        _title: string,
        options: string[],
      ): Promise<string | undefined> => options[1],
    });

    await fireSessionStart(pi, ctx);

    // Drive a tool_call on "demo"; the gate prompts and the mock selects
    // options[1], recording a session-scoped approval.
    await pi.fire(
      "tool_call",
      {
        toolName: "demo",
        toolCallId: "demo-for-session",
        input: { foo: "bar" },
      },
      ctx,
    );

    // Service accessor must see the session approval.
    // Before the fix this was "ask" — the service read an empty SessionRules.
    const serviceResult =
      getPermissionsService("sot-session")!.checkPermission("demo");
    expect(serviceResult.state).toBe("allow");

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("service path queries evaluate the supplied path (#503)", () => {
  // Before #503 the service path query dropped the value (buildInputForSurface
  // returned {} for the `path` surface), so the query collapsed to ["*"] and a
  // path-specific rule never fired. The query now builds an AccessPath, so the
  // supplied path flows through the resolver → manager and matches `path` rules
  // end-to-end.
  it("resolves a path-surface query against a deny rule on the supplied path", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-svc-path-cwd-"));
    const target = join(cwd, "secrets.env");
    writeGlobalConfig({ permission: { path: { [target]: "deny" } } });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    await fireSessionStart(pi, makeChildCtx(cwd, "svc-path-session"));

    const result = getPermissionsService("svc-path-session")!.checkPermission(
      "path",
      target,
    );
    expect(result.state).toBe("deny");

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("project trust gates project-scoped config (#644)", () => {
  it("does not let an untrusted project's `bash: allow` override global `bash: deny`", async () => {
    writeGlobalConfig({ permission: { "*": "ask", bash: "deny" } });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-untrusted-cwd-"));
    writeProjectConfig(cwd, { permission: { bash: "allow" } });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    await fireSessionStart(
      pi,
      makeBaseCtx(cwd, "untrusted-session", { isProjectTrusted: false }),
    );

    // Global `deny` survives: the untrusted project scope was never loaded.
    expect(
      getPermissionsService("untrusted-session")!.checkPermission(
        "bash",
        "echo hi",
      ).state,
    ).toBe("deny");

    rmSync(cwd, { recursive: true, force: true });
  });

  it("lets a trusted project's `bash: allow` override global `bash: deny`", async () => {
    writeGlobalConfig({ permission: { "*": "ask", bash: "deny" } });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-trusted-cwd-"));
    writeProjectConfig(cwd, { permission: { bash: "allow" } });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    await fireSessionStart(
      pi,
      makeBaseCtx(cwd, "trusted-session", { isProjectTrusted: true }),
    );

    // The trusted project override applies (last-match-wins).
    expect(
      getPermissionsService("trusted-session")!.checkPermission(
        "bash",
        "echo hi",
      ).state,
    ).toBe("allow");

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("bash bare-token path gating (#509, #645)", () => {
  // A bash bare-filename argument (`cat id_rsa`) once bypassed the `path`
  // surface entirely: the broad classifier accepted only tokens starting with
  // `.`, containing `/` or `..`, or a Windows drive-letter absolute. #509
  // closed that for a token whose *spelling* matched a specific `path` rule;
  // #645 replaced spelling-matching with an existence probe, so candidacy comes
  // from the filesystem and a symlink is matched by rules naming its target.

  async function fireBashToolCall(
    pi: ReturnType<typeof makeFakePi>,
    ctx: unknown,
    command: string,
  ): Promise<{ block?: true; reason?: string }> {
    return (await pi.fire(
      "tool_call",
      { name: "bash", input: { command }, toolCallId: "tc-1" },
      ctx,
    )) as { block?: true; reason?: string };
  }

  it("denies an existing bare filename matching a specific path deny rule", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-bare-token-cwd-"));
    writeFileSync(join(cwd, "id_rsa"), "key");
    writeGlobalConfig({
      permission: { "*": "allow", path: { id_rsa: "deny" } },
    });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "bare-token-session-deny");
    await fireSessionStart(pi, ctx);

    const result = await fireBashToolCall(pi, ctx, "cat id_rsa");
    expect(result.block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("denies an existing bare filename matching a wildcard path deny rule", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-bare-token-cwd-"));
    writeFileSync(join(cwd, "key.pem"), "key");
    writeGlobalConfig({
      permission: { "*": "allow", path: { "*.pem": "deny" } },
    });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "bare-token-session-wildcard");
    await fireSessionStart(pi, ctx);

    const result = await fireBashToolCall(pi, ctx, "cat key.pem");
    expect(result.block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("denies a bare symlink whose target matches a path deny rule (#645)", async () => {
    // The operator's case: the rule names the target, not the link. Matching a
    // token's spelling could never catch this; canonicalization after the probe
    // does.
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-bare-symlink-cwd-"));
    writeFileSync(join(cwd, ".some.secret"), "s3cret");
    symlinkSync(join(cwd, ".some.secret"), join(cwd, "a_sym"));
    writeGlobalConfig({
      permission: { "*": "allow", path: { "*.some.secret": "deny" } },
    });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "bare-symlink-session-deny");
    await fireSessionStart(pi, ctx);

    const result = await fireBashToolCall(pi, ctx, "cat a_sym");
    expect(result.block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("leaves a bare token that does not match any path rule unaffected", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-bare-token-cwd-"));
    writeGlobalConfig({
      permission: { "*": "allow", path: { id_rsa: "deny" } },
    });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "bare-token-session-unaffected");
    await fireSessionStart(pi, ctx);

    const result = await fireBashToolCall(pi, ctx, "git status");
    expect(result.block).toBeUndefined();

    rmSync(cwd, { recursive: true, force: true });
  });

  it("leaves a bare token naming no file unaffected even under a path deny rule (#645)", async () => {
    // The probe's precision: `id_rsa` matches the rule by spelling, but names
    // nothing here, so it is not an operand and is not gated.
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-bare-absent-cwd-"));
    writeGlobalConfig({
      permission: { "*": "allow", path: { id_rsa: "deny" } },
    });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "bare-token-session-absent");
    await fireSessionStart(pi, ctx);

    const result = await fireBashToolCall(pi, ctx, "cat id_rsa");
    expect(result.block).toBeUndefined();

    rmSync(cwd, { recursive: true, force: true });
  });

  it("leaves an existing bare file unrestricted when no explicit path rule matches (#58)", async () => {
    // The universal-fallback guard is what keeps probe promotion from becoming
    // a prompt firehose: a promoted token matching only the synthesized default
    // is unrestricted, so a real file with no rule naming it stays allowed.
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-bare-norule-cwd-"));
    writeFileSync(join(cwd, "README"), "docs");
    writeGlobalConfig({
      permission: { "*": "allow", path: { id_rsa: "deny" } },
    });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "bare-token-session-norule");
    await fireSessionStart(pi, ctx);

    const result = await fireBashToolCall(pi, ctx, "cat README");
    expect(result.block).toBeUndefined();

    rmSync(cwd, { recursive: true, force: true });
  });

  it("denies a bare symlink escaping the working tree under external_directory deny (#645)", async () => {
    // The issue's headline repro:
    //   printf 'test' > /tmp/…-secret ; ln -s /tmp/…-secret outside-link
    //   cat outside-link            (under a permissive `cat *` bash rule)
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-escape-cwd-"));
    const outside = mkdtempSync(join(tmpdir(), "pi-perm-escape-target-"));
    const secret = join(outside, "pi-permission-test-secret");
    writeFileSync(secret, "test");
    symlinkSync(secret, join(cwd, "outside-link"));
    writeGlobalConfig({
      permission: {
        "*": "allow",
        bash: { "cat *": "allow" },
        external_directory: "deny",
      },
    });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "bare-escape-session-deny");
    await fireSessionStart(pi, ctx);

    const result = await fireBashToolCall(pi, ctx, "cat outside-link");
    expect(result.block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("denies a path embedded in a long option under external_directory deny (#645)", async () => {
    // The issue's second repro: `grep --file=/tmp/…` under an allowing
    // `grep *` bash rule. The flag token never reached the path surfaces.
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-flagpath-cwd-"));
    const outside = mkdtempSync(join(tmpdir(), "pi-perm-flagpath-target-"));
    const patterns = join(outside, "pi-permission-patterns");
    writeFileSync(patterns, "secret\n");
    writeGlobalConfig({
      permission: {
        "*": "allow",
        bash: { "grep *": "allow" },
        external_directory: "deny",
      },
    });

    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "flag-path-session-deny");
    await fireSessionStart(pi, ctx);

    const result = await fireBashToolCall(
      pi,
      ctx,
      `grep --file=${patterns} target`,
    );
    expect(result.block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
});

describe("session-keyed service publication", () => {
  // ADR 0012 decision 2: registrations never cross a node boundary. Each node
  // publishes under its own session id, so a sibling extension loaded into an
  // in-process child registers into the child's own registries — the ones the
  // child's gates and chain read — instead of reaching the parent's service.
  it("gives an in-process child its own service, so a sibling's link registration does not collide", async () => {
    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-keyed-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-keyed-"));
    const parentSessionId = "parent-session-keyed";
    const childSessionId = "child-session-keyed";

    const parentPi = makeFakePi({ events: createEventBus() });
    bootExtension(parentPi);
    const childPi = makeFakePi({ events: createEventBus() });
    bootExtension(childPi);

    await fireSessionStart(parentPi, makeChildCtx(parentCwd, parentSessionId));
    getSubagentSessionRegistry().register(childSessionId, { parentSessionId });
    await fireSessionStart(childPi, makeChildCtx(childCwd, childSessionId));

    const parentService = getPermissionsService(parentSessionId);
    const childService = getPermissionsService(childSessionId);
    expect(parentService).toBeDefined();
    expect(childService).toBeDefined();
    expect(childService).not.toBe(parentService);

    // The reported #699 symptom: the parent owns the link name, and the
    // child's sibling registers the same name into the child's own service.
    parentService!.registerAuthorizer("model-judge", () =>
      Promise.resolve({ kind: "defer" as const }),
    );
    expect(() =>
      childService!.registerAuthorizer("model-judge", () =>
        Promise.resolve({ kind: "defer" as const }),
      ),
    ).not.toThrow();

    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });

  it("announces the node's session id and chain role on permissions:ready", async () => {
    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-ready-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-ready-"));
    const parentSessionId = "parent-session-ready";
    const childSessionId = "child-session-ready";

    const parentReady: unknown[] = [];
    const parentPi = makeFakePi({ events: createEventBus() });
    parentPi.events.on(PERMISSIONS_READY_CHANNEL, (data) => {
      parentReady.push(data);
    });
    bootExtension(parentPi);

    const childReady: unknown[] = [];
    const childPi = makeFakePi({ events: createEventBus() });
    childPi.events.on(PERMISSIONS_READY_CHANNEL, (data) => {
      childReady.push(data);
    });
    bootExtension(childPi);

    // A UI-bearing parent adjudicates locally; a headless registered child
    // relays its asks to the parent, so its chain does not run.
    await fireSessionStart(parentPi, makeBaseCtx(parentCwd, parentSessionId));
    getSubagentSessionRegistry().register(childSessionId, { parentSessionId });
    await fireSessionStart(childPi, makeChildCtx(childCwd, childSessionId));

    expect(parentReady).toEqual([
      { sessionId: parentSessionId, adjudicatesLocally: true },
    ]);
    expect(childReady).toEqual([
      { sessionId: childSessionId, adjudicatesLocally: false },
    ]);

    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });

  // ADR 0012 decision 4: a relaying node has no chain to consult a link with,
  // so the registration is honored and the vacancy recorded — never silent.
  it("records a link registered on a relaying child in the review log", async () => {
    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-vacant-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-vacant-"));
    const parentSessionId = "parent-session-vacant";
    const childSessionId = "child-session-vacant";

    const parentPi = makeFakePi({ events: createEventBus() });
    bootExtension(parentPi);
    const childPi = makeFakePi({ events: createEventBus() });
    bootExtension(childPi);

    await fireSessionStart(parentPi, makeBaseCtx(parentCwd, parentSessionId));
    getSubagentSessionRegistry().register(childSessionId, { parentSessionId });
    await fireSessionStart(childPi, makeChildCtx(childCwd, childSessionId));

    getPermissionsService(parentSessionId)!.registerAuthorizer(
      "model-judge",
      () => Promise.resolve({ kind: "defer" as const }),
    );
    getPermissionsService(childSessionId)!.registerAuthorizer(
      "model-judge",
      () => Promise.resolve({ kind: "defer" as const }),
    );

    const events = readReviewLog().map((entry) => entry.event);
    expect(events).toContain("authorizer_link_vacant");
    expect(
      events.filter((event) => event === "authorizer_link_vacant"),
    ).toHaveLength(1);

    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });

  it("removes only its own keyed entry when a node shuts down", async () => {
    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-teardown-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-teardown-"));
    const parentSessionId = "parent-session-teardown";
    const childSessionId = "child-session-teardown";

    const parentPi = makeFakePi({ events: createEventBus() });
    bootExtension(parentPi);
    const childPi = makeFakePi({ events: createEventBus() });
    bootExtension(childPi);

    await fireSessionStart(parentPi, makeChildCtx(parentCwd, parentSessionId));
    getSubagentSessionRegistry().register(childSessionId, { parentSessionId });
    await fireSessionStart(childPi, makeChildCtx(childCwd, childSessionId));
    const parentService = getPermissionsService(parentSessionId);

    await childPi.fire("session_shutdown");

    expect(getPermissionsService(childSessionId)).toBeUndefined();
    expect(getPermissionsService(parentSessionId)).toBe(parentService);

    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });
});

describe("session approvals do not leak across same-cwd session switches", () => {
  // Pi caches the extension *import* (the jiti module, factory function) for
  // same-cwd `/new` / `/resume` / `/fork` / `/import` switches
  // (earendil-works/pi#5905). The factory is still re-invoked per switch, and
  // `session_shutdown` still fires — so a session-scoped "allow for this
  // session" grant must not survive into the next session.
  //
  // Two factory invocations against the same cwd model the cached-import
  // switch: invocation #1 records an approval and shuts down; invocation #2 is
  // the re-invoked cached factory. The new session must start with an empty
  // SessionRules. Two independent mechanisms keep it empty, and the grant only
  // leaks if *both* break together: `session_shutdown` clears the first
  // instance's rules, and the re-invoked factory builds a fresh SessionRules
  // (no module-scoped state bridges the switch — the per-session reset the
  // fresh-jiti load used to provide is gone once the import is cached).

  /** A UI ctx that approves the gate's "for this session" option (options[1]). */
  function makeSessionApprovingCtx(cwd: string, sessionId: string): unknown {
    return makeBaseCtx(cwd, sessionId, {
      select: async (
        _title: string,
        options: string[],
      ): Promise<string | undefined> => options[1],
    });
  }

  it("starts the next same-cwd session with an empty session ruleset", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", demo: "ask" },
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-switch-cwd-"));

    // ── Session #1: approve `demo` for the session, then shut down ──────────
    const firstPi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(firstPi);

    const firstCtx = makeSessionApprovingCtx(cwd, "switch-session-1");
    await fireSessionStart(firstPi, firstCtx);

    // The gate prompts and the mock selects options[1], recording a
    // session-scoped approval the service can read back.
    await firstPi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-approve", input: { foo: "bar" } },
      firstCtx,
    );
    expect(
      getPermissionsService("switch-session-1")!.checkPermission("demo").state,
    ).toBe("allow");

    // The switch tears down the old session before the new one starts.
    await firstPi.fire("session_shutdown");

    // ── Session #2: the re-invoked cached factory, same cwd ────────────────
    const secondPi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(secondPi);

    await fireSessionStart(secondPi, makeChildCtx(cwd, "switch-session-2"));

    // The previous session's approval must not be visible: `demo` is back to
    // its configured `ask`, not the carried-over `allow`.
    expect(
      getPermissionsService("switch-session-2")!.checkPermission("demo").state,
    ).toBe("ask");

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("a session rule names how it was granted", () => {
  it("records a grant made at this node's own prompt as granted by the prompt", async () => {
    writeGlobalConfig({ permission: { "*": "allow", demo: "ask" } });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-granted-by-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);
    // The dialog's fallback picks "for this session" (options[1]).
    const ctx = makeBaseCtx(cwd, "granted-by-session", {
      select: async (
        _title: string,
        options: string[],
      ): Promise<string | undefined> => options[1],
    });
    await fireSessionStart(pi, ctx);

    await pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-grant", input: { foo: "bar" } },
      ctx,
    );

    expect(
      getPermissionsService("granted-by-session")!.checkPermission("demo")
        .origin,
    ).toEqual({ layer: "session", grantedBy: "prompt" });

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("the package's commands", () => {
  it("registers every command in the /permission-system: namespace, with no bare /permission-system", () => {
    const pi = bootExtension();

    expect([...pi.commands.keys()].toSorted()).toEqual([
      "permission-system:auto-approve",
      "permission-system:rules",
      "permission-system:settings",
      "permission-system:unrestricted",
    ]);
  });
});

describe("the rules view, /permission-system:rules", () => {
  const RULES_COMMAND = "permission-system:rules";

  /**
   * A `ui.custom` that mounts the view and plays it the next run of keys. The
   * mode probe (the one mount without options) closes before it returns and
   * takes no run; a mount with no run left is closed.
   */
  function playingKeys(keyRuns: string[][]) {
    const selectionKeys: Record<string, string> = {
      "tui.select.confirm": "\r",
      "tui.select.cancel": "\u001b",
    };
    return (
      factory: (
        tui: {
          requestRender(): void;
          terminal: { rows: number };
          mode: "regular";
        },
        theme: { fg(color: string, text: string): string },
        keybindings: { matches(data: string, action: string): boolean },
        done: (choice: unknown) => void,
      ) => { handleInput?(data: string): void },
      options?: unknown,
    ): Promise<unknown> =>
      new Promise((resolve) => {
        const view = factory(
          {
            requestRender: (): void => {},
            terminal: { rows: 40 },
            mode: "regular",
          },
          { fg: (_color, text) => text },
          { matches: (data, action) => selectionKeys[action] === data },
          resolve,
        );
        if (options === undefined) return;
        for (const key of keyRuns.shift() ?? ["\u001b"]) {
          view.handleInput?.(key);
        }
      });
  }

  /** Whether a call to the `demo` tool is blocked. */
  async function demoIsBlocked(
    pi: ReturnType<typeof makeFakePi>,
    ctx: unknown,
    toolCallId: string,
  ): Promise<boolean> {
    const outcome = (await pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId, input: { foo: "bar" } },
      ctx,
    )) as { block?: true };
    return outcome.block === true;
  }

  it("registers the command", () => {
    const pi = bootExtension();

    expect(pi.commands.has(RULES_COMMAND)).toBe(true);
  });

  it("lists the rules in effect, without a UI, through notify", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", bash: { "git *": "ask" } },
    });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-rules-cwd-"));
    const pi = bootExtension(makeFakePi({ toolNames: ["bash"] }));
    const notify = vi.fn<CtxNotify>();
    const ctx = makeBaseCtx(cwd, "rules-session", { hasUI: false, notify });
    await fireSessionStart(pi, ctx);

    await runCommand(pi, ctx, RULES_COMMAND, "");

    expect(notify).toHaveBeenCalledWith(
      [
        "Rules in effect, in evaluation order (2 of 2):",
        "1  allow  *  *  default (global)",
        "2  ask  bash  git *  global",
      ].join("\n"),
      "info",
    );

    rmSync(cwd, { recursive: true, force: true });
  });

  it("a session grant changed to deny in the view blocks the next call, and the change is review-logged", async () => {
    writeGlobalConfig({ permission: { "*": "allow", demo: "ask" } });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-rules-edit-cwd-"));
    const pi = bootExtension(makeFakePi({ toolNames: ["demo"] }));
    // The gate's prompt picks "for this session" (options[1]); the view's
    // action select picks "Deny".
    const ctx = makeBaseCtx(cwd, "rules-edit-session", {
      select: async (
        _title: string,
        options: string[],
      ): Promise<string | undefined> =>
        options.includes("Deny") ? "Deny" : options[1],
      custom: playingKeys([["\r"]]),
    });
    await fireSessionStart(pi, ctx);
    expect(await demoIsBlocked(pi, ctx, "demo-grant")).toBe(false);

    await runCommand(pi, ctx, RULES_COMMAND, "session demo");

    expect(await demoIsBlocked(pi, ctx, "demo-after-edit")).toBe(true);
    const changed = (readReviewLog() as Record<string, unknown>[])
      .filter((entry) => entry.event === "session_rule.changed")
      .map(({ surface, pattern, before, after }) => ({
        surface,
        pattern,
        before,
        after,
      }));
    expect(changed).toEqual([
      {
        surface: "demo",
        pattern: "*",
        before: {
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
        after: {
          action: "deny",
          origin: { layer: "session", grantedBy: "command" },
        },
      },
    ]);

    rmSync(cwd, { recursive: true, force: true });
  });

  describe("suspending a config rule", () => {
    /** A session whose human takes the view's first choice for the `demo` rule. */
    async function startSession(
      cwd: string,
      sessionId: string,
      events = createEventBus(),
    ) {
      const pi = bootExtension(makeFakePi({ toolNames: ["demo"], events }));
      const ctx = makeBaseCtx(cwd, sessionId, {
        select: async (
          _title: string,
          options: string[],
        ): Promise<string | undefined> => options[0],
        custom: playingKeys([["\r"], ["\u001b"], ["\r"], ["\u001b"]]),
      });
      await fireSessionStart(pi, ctx);
      return { pi, ctx };
    }

    const chooseDemoRow = (pi: ReturnType<typeof makeFakePi>, ctx: unknown) =>
      runCommand(pi, ctx, RULES_COMMAND, "demo");

    it("lets the next call run, names the rule in its record, and blocks again once restored", async () => {
      writeGlobalConfig({ permission: { "*": "allow", demo: "deny" } });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-rules-suspend-cwd-"));
      const { pi, ctx } = await startSession(cwd, "rules-suspend-session");
      const before = await demoIsBlocked(pi, ctx, "demo-before");

      await chooseDemoRow(pi, ctx);
      const whileSuspended = await demoIsBlocked(pi, ctx, "demo-suspended");
      await chooseDemoRow(pi, ctx);
      const afterRestore = await demoIsBlocked(pi, ctx, "demo-restored");

      expect([before, whileSuspended, afterRestore]).toEqual([
        true,
        false,
        true,
      ]);
      const demoDeny = {
        surface: "demo",
        pattern: "*",
        action: "deny",
        origin: {
          layer: "config",
          scope: "global",
          file: getGlobalConfigPath(agentDir),
        },
      };
      const recorded = (readReviewLog() as Record<string, unknown>[])
        .filter((entry) => String(entry.event).startsWith("config_rule."))
        .map(({ event, toolCallId, suspendedRules }) => ({
          event,
          toolCallId,
          suspendedRules,
        }));
      expect(recorded).toEqual([
        { event: "config_rule.suspended" },
        {
          event: "config_rule.suspensions_checked",
          toolCallId: "demo-suspended",
          suspendedRules: [demoDeny],
        },
        { event: "config_rule.restored" },
      ]);

      rmSync(cwd, { recursive: true, force: true });
    });

    it("lets the remaining rules answer a subagent's forwarded ask, and records it", async () => {
      writeGlobalConfig({ permission: { "*": "allow", demo: "ask" } });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-rules-suspend-cwd-"));
      const parentBus = createEventBus();
      const parent = await startSession(cwd, "suspend-parent", parentBus);
      await chooseDemoRow(parent.pi, parent.ctx);
      const childPi = bootExtension(
        makeFakePi({ events: createEventBus(), toolNames: ["demo"] }),
      );
      parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
        sessionId: "suspend-child",
        parentSessionId: "suspend-parent",
      });

      const blocked = await demoIsBlocked(
        childPi,
        makeChildCtx(cwd, "suspend-child"),
        "child-demo",
      );

      expect(blocked).toBe(false);
      const entries = readReviewLog() as Record<string, unknown>[];
      // The parent's own rules answered: nobody was asked.
      expect(entries.map(({ event }) => event)).toContain(
        "forwarded_permission.auto_approved",
      );
      expect(
        entries
          .filter(({ event }) => event === "config_rule.suspensions_checked")
          .map(({ source, requesterSessionId, suspendedRules }) => ({
            source,
            requesterSessionId,
            suspendedRules,
          })),
      ).toEqual([
        {
          source: "forwarded_request",
          requesterSessionId: "suspend-child",
          suspendedRules: [
            {
              surface: "demo",
              pattern: "*",
              action: "ask",
              origin: {
                layer: "config",
                scope: "global",
                file: getGlobalConfigPath(agentDir),
              },
            },
          ],
        },
      ]);

      await parent.pi.fire("session_shutdown", {}, parent.ctx);
      rmSync(cwd, { recursive: true, force: true });
    });

    it("does not carry over into the next same-cwd session", async () => {
      writeGlobalConfig({ permission: { "*": "allow", demo: "deny" } });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-rules-suspend-cwd-"));
      const first = await startSession(cwd, "rules-suspend-1");
      await chooseDemoRow(first.pi, first.ctx);
      const inFirst = await demoIsBlocked(first.pi, first.ctx, "demo-first");
      await first.pi.fire("session_shutdown", {}, first.ctx);

      // The cached factory runs again for the next session.
      const second = await startSession(cwd, "rules-suspend-2");

      expect([
        inFirst,
        await demoIsBlocked(second.pi, second.ctx, "demo-second"),
      ]).toEqual([false, true]);

      rmSync(cwd, { recursive: true, force: true });
    });
  });
});

describe("tool-surface prose under a custom system prompt", () => {
  // Pi writes no tool list or rules when it builds the prompt from a custom
  // one. A root node leaves it that way; a subagent child, whose prompt is
  // always a custom one, still states its own tools.
  const custom = "You are my personal coding assistant.";

  function customPromptEvent(cwd: string) {
    return {
      systemPrompt: custom,
      systemPromptOptions: makePromptOptions({
        cwd,
        customPrompt: custom,
        toolSnippets: { read: "Read file contents" },
      }),
    };
  }

  it("leaves a root session's custom prompt as Pi built it", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-custom-root-cwd-"));
    const pi = makeFakePi({ toolNames: ["read"] });
    bootExtension(pi);
    const ctx = makeBaseCtx(cwd, "custom-root-session");
    await fireSessionStart(pi, ctx);

    const event = customPromptEvent(cwd);
    const result = await pi.fire("before_agent_start", event, ctx);

    expect(result).toEqual({});
    expect(event.systemPromptOptions.sections).toEqual({});

    await pi.fire("session_shutdown");
    rmSync(cwd, { recursive: true, force: true });
  });

  it("states a registered child's tools under its custom prompt", async () => {
    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-custom-parent-cwd-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-custom-child-cwd-"));
    const parentSessionId = "custom-parent-session";
    const childSessionId = "custom-child-session";

    const parentPi = makeFakePi({
      toolNames: ["read"],
      events: createEventBus(),
    });
    bootExtension(parentPi);
    const childPi = makeFakePi({
      toolNames: ["read"],
      events: createEventBus(),
    });
    bootExtension(childPi);

    await fireSessionStart(parentPi, makeBaseCtx(parentCwd, parentSessionId));
    getSubagentSessionRegistry().register(childSessionId, { parentSessionId });
    const childCtx = makeChildCtx(childCwd, childSessionId);
    await fireSessionStart(childPi, childCtx);

    const event = customPromptEvent(childCwd);
    const result = await childPi.fire("before_agent_start", event, childCtx);

    expect(result).toEqual({});
    expect(event.systemPromptOptions.sections.tools).toBe(
      "- read: Read file contents",
    );

    await childPi.fire("session_shutdown");
    await parentPi.fire("session_shutdown");
    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });
});

describe("forwarded grant-scope selection round-trip", () => {
  // A UI-present serving ctx whose `select` drives the two-step forwarded
  // dialog: the main prompt picks "for this session" (options[1]); the scope
  // prompt (options include a "The whole session …" label) returns the chosen
  // scope. Every `select` options array is recorded so a test can prove the
  // human was (or was not) re-prompted.
  function makeServingCtx(
    cwd: string,
    sessionId: string,
    selectLog: string[][],
    scope: "whole" | "subagent",
  ): unknown {
    return makeBaseCtx(cwd, sessionId, {
      select: async (
        _title: string,
        options: string[],
      ): Promise<string | undefined> => {
        selectLog.push(options);
        const wholeOption = options.find((o) =>
          o.startsWith("The whole session"),
        );
        if (wholeOption) {
          return scope === "whole" ? wholeOption : options[0];
        }
        return options[1];
      },
    });
  }

  it("records a whole-session grant on the serving node so later forwards and the parent's own action resolve without a second prompt", async () => {
    writeGlobalConfig({ permission: { "*": "allow", demo: "ask" } });

    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-"));
    const parentSessionId = "parent-whole-1";
    const childSessionId = "child-whole-1";
    const selectLog: string[][] = [];

    const parentBus = createEventBus();
    const parentPi = makeFakePi({ events: parentBus, toolNames: ["demo"] });
    bootExtension(parentPi);
    const childPi = makeFakePi({
      events: createEventBus(),
      toolNames: ["demo"],
    });
    bootExtension(childPi);

    // The parent starts serving (its poll drains the inbox using the UI ctx).
    const parentCtx = makeServingCtx(
      parentCwd,
      parentSessionId,
      selectLog,
      "whole",
    );
    await fireSessionStart(parentPi, parentCtx);
    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: childSessionId,
      parentSessionId,
    });

    // 1. First child `demo` forwards; the human grants the whole session.
    const firstResult = (await childPi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-1", input: {} },
      makeChildCtx(childCwd, childSessionId),
    )) as { block?: true };
    expect(firstResult.block).toBeUndefined();
    // One serve = main dialog + scope dialog.
    expect(selectLog).toHaveLength(2);

    // 2. A second child `demo` re-forwards and the serving node auto-approves
    // from its recorded whole-session grant — no new human prompt.
    const secondResult = (await childPi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-2", input: {} },
      makeChildCtx(childCwd, childSessionId),
    )) as { block?: true };
    expect(secondResult.block).toBeUndefined();
    expect(selectLog).toHaveLength(2);

    // 3. The parent's own `demo` is session-approved by the same grant.
    const parentResult = (await parentPi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-parent", input: {} },
      parentCtx,
    )) as { block?: true };
    expect(parentResult.block).toBeUndefined();
    expect(selectLog).toHaveLength(2);

    await parentPi.fire("session_shutdown");
    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });

  it("contains a subagent-only grant to the requesting child so the parent's own action still prompts", async () => {
    writeGlobalConfig({ permission: { "*": "allow", demo: "ask" } });

    const parentCwd = mkdtempSync(join(tmpdir(), "pi-perm-parent-"));
    const childCwd = mkdtempSync(join(tmpdir(), "pi-perm-child-"));
    const parentSessionId = "parent-sub-1";
    const childSessionId = "child-sub-1";
    const selectLog: string[][] = [];

    const parentBus = createEventBus();
    const parentPi = makeFakePi({ events: parentBus, toolNames: ["demo"] });
    bootExtension(parentPi);
    const childPi = makeFakePi({
      events: createEventBus(),
      toolNames: ["demo"],
    });
    bootExtension(childPi);

    const parentCtx = makeServingCtx(
      parentCwd,
      parentSessionId,
      selectLog,
      "subagent",
    );
    await fireSessionStart(parentPi, parentCtx);
    parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
      sessionId: childSessionId,
      parentSessionId,
    });

    // 1. First child `demo` forwards; the human grants this subagent only.
    const firstResult = (await childPi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-1", input: {} },
      makeChildCtx(childCwd, childSessionId),
    )) as { block?: true };
    expect(firstResult.block).toBeUndefined();
    expect(selectLog).toHaveLength(2);

    // 2. The child recorded the grant locally: its next `demo` resolves as a
    // session approval with no forward, so the serving node is not consulted.
    const secondResult = (await childPi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-2", input: {} },
      makeChildCtx(childCwd, childSessionId),
    )) as { block?: true };
    expect(secondResult.block).toBeUndefined();
    expect(selectLog).toHaveLength(2);

    // 3. The parent holds no grant, so its own `demo` prompts again.
    const parentResult = (await parentPi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "demo-parent", input: {} },
      parentCtx,
    )) as { block?: true };
    expect(parentResult.block).toBeUndefined();
    expect(selectLog.length).toBeGreaterThan(2);

    await parentPi.fire("session_shutdown");
    rmSync(parentCwd, { recursive: true, force: true });
    rmSync(childCwd, { recursive: true, force: true });
  });
});

describe("auto-approve, set by --auto-approve or /permission-system:auto-approve", () => {
  const AUTO_APPROVE_COMMAND = "permission-system:auto-approve";

  /** Boot a bash-only node, launched with or without `--auto-approve`. */
  async function bootBashNode(
    config: Record<string, unknown>,
    options: { flag?: boolean; prompts?: string[] } = {},
  ): Promise<{ pi: ReturnType<typeof makeFakePi>; ctx: unknown; cwd: string }> {
    writeGlobalConfig(config);
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-auto-approve-cwd-"));
    const pi = bootExtension(
      makeFakePi({
        toolNames: ["bash"],
        flagValues: options.flag === true ? { "auto-approve": true } : {},
      }),
    );
    const { ctx } = makeUiCtx(cwd, options.prompts ?? []);
    await fireSessionStart(pi, ctx);
    return { pi, ctx, cwd };
  }

  async function fireBash(
    pi: ReturnType<typeof makeFakePi>,
    ctx: unknown,
    command: string,
  ): Promise<boolean> {
    const result = (await pi.fire(
      "tool_call",
      { toolName: "bash", toolCallId: "auto-1", input: { command } },
      ctx,
    )) as { block?: true };
    return result.block === true;
  }

  /** Run a bash command once, under the launch flag, and report what happened. */
  async function runUnderFlag(
    config: Record<string, unknown>,
    command: string,
    flag = true,
  ): Promise<{ blocked: boolean; prompts: string[] }> {
    const prompts: string[] = [];
    const { pi, ctx, cwd } = await bootBashNode(config, { flag, prompts });
    const blocked = await fireBash(pi, ctx, command);
    rmSync(cwd, { recursive: true, force: true });
    return { blocked, prompts };
  }

  const askingBash = { permission: { "*": "allow", bash: { "*": "ask" } } };
  const permissiveBash = {
    permission: { "*": "allow", bash: { "*": "allow" } },
  };

  it("registers the launch flag and the session command", () => {
    const pi = bootExtension();

    expect(pi.flags.has("auto-approve")).toBe(true);
    expect(pi.commands.has(AUTO_APPROVE_COMMAND)).toBe(true);
  });

  describe("under the launch flag", () => {
    it("allows an asking command without a prompt, naming the flag as the decider", async () => {
      const outcome = await runUnderFlag(askingBash, "git push");

      expect(outcome).toEqual({ blocked: false, prompts: [] });
      const approved = (readReviewLog() as Record<string, unknown>[]).filter(
        (entry) => entry.event === "permission_request.approved",
      );
      expect(approved).toHaveLength(1);
      expect(approved[0]?.decidedBy).toEqual({
        kind: "auto_approve",
        setter: "flag",
        scope: "own",
      });
    });

    it("still prompts for an asking command without the flag", async () => {
      const outcome = await runUnderFlag(askingBash, "git push", false);

      expect(outcome.prompts).toHaveLength(1);
    });

    it("consults a configured link before allowing", async () => {
      const prompts: string[] = [];
      const { pi, ctx, cwd } = await bootBashNode(
        { ...askingBash, authorizerChain: ["watching-judge"] },
        { flag: true, prompts },
      );
      const link = vi.fn(() => Promise.resolve({ kind: "defer" as const }));
      getPermissionsService("ui-session")!.registerAuthorizer(
        "watching-judge",
        link,
      );

      const blocked = await fireBash(pi, ctx, "git push");

      expect(link).toHaveBeenCalledOnce();
      expect({ blocked, prompts }).toEqual({ blocked: false, prompts: [] });
      rmSync(cwd, { recursive: true, force: true });
    });

    it("lets a configured link's deny stand", async () => {
      const { pi, ctx, cwd } = await bootBashNode(
        { ...askingBash, authorizerChain: ["denying-judge"] },
        { flag: true },
      );
      getPermissionsService("ui-session")!.registerAuthorizer(
        "denying-judge",
        () => Promise.resolve({ kind: "deny", reason: "not this one" }),
      );

      expect(await fireBash(pi, ctx, "git push")).toBe(true);
      rmSync(cwd, { recursive: true, force: true });
    });

    it("blocks a command a rule denies", async () => {
      const outcome = await runUnderFlag(
        { permission: { "*": "allow", bash: { "*": "ask", "rm *": "deny" } } },
        "rm -rf build",
      );

      expect(outcome).toEqual({ blocked: true, prompts: [] });
    });

    // An ask synthesized after resolution has no rule behind it, so it reaches
    // the terminal like any other ask (#712's contract, now at the terminal).
    describe("asks synthesized after resolution", () => {
      // Not a pure reader inside, so the wrapper floor applies (#803).
      const flooredWrapper = "git status | xargs rm -rf";

      it("allows an indirection wrapper", async () => {
        expect(await runUnderFlag(permissiveBash, flooredWrapper)).toEqual({
          blocked: false,
          prompts: [],
        });
      });

      it("still floors an indirection wrapper to a prompt without the flag", async () => {
        const outcome = await runUnderFlag(
          permissiveBash,
          flooredWrapper,
          false,
        );

        expect(outcome.blocked).toBe(false);
        expect(outcome.prompts).toHaveLength(1);
        expect(outcome.prompts[0]).toContain("<indirection-bash-wrapper>");
      });

      it("allows an unparseable command", async () => {
        expect(await runUnderFlag(permissiveBash, "> out.txt")).toEqual({
          blocked: false,
          prompts: [],
        });
      });

      it("blocks a denied wrapper", async () => {
        const outcome = await runUnderFlag(
          {
            permission: {
              "*": "allow",
              bash: { "*": "allow", "xargs*": "deny" },
            },
          },
          "git status | xargs grep foo",
        );

        expect(outcome).toEqual({ blocked: true, prompts: [] });
      });

      it("blocks a denied unparseable command", async () => {
        const outcome = await runUnderFlag(
          { permission: { "*": "allow", bash: { "*": "deny" } } },
          "> out.txt",
        );

        expect(outcome).toEqual({ blocked: true, prompts: [] });
      });
    });
  });

  describe("on a headless parent", () => {
    async function startHeadlessParent(
      flag: boolean,
      bus = createEventBus(),
    ): Promise<{ pi: ReturnType<typeof makeFakePi>; cwd: string }> {
      writeGlobalConfig(askingBash);
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-headless-parent-"));
      const pi = bootExtension(
        makeFakePi({
          events: bus,
          toolNames: ["bash"],
          flagValues: flag ? { "auto-approve": true } : {},
        }),
      );
      await fireSessionStart(
        pi,
        makeBaseCtx(cwd, "headless-parent", { hasUI: false }),
      );
      return { pi, cwd };
    }

    it("does not serve its inbox without the flag", async () => {
      const { pi, cwd } = await startHeadlessParent(false);

      expect(getServingSessionRegistry().servingIds()).toEqual([]);

      await pi.fire("session_shutdown");
      rmSync(cwd, { recursive: true, force: true });
    });

    it("serves a headless child's forwarded ask and approves it under the flag", async () => {
      const parentBus = createEventBus();
      const { pi: parentPi, cwd } = await startHeadlessParent(true, parentBus);
      expect(getServingSessionRegistry().servingIds()).toEqual([
        "headless-parent",
      ]);

      const childPi = bootExtension(
        makeFakePi({ events: createEventBus(), toolNames: ["bash"] }),
      );
      parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
        sessionId: "headless-child",
        parentSessionId: "headless-parent",
      });

      const result = (await childPi.fire(
        "tool_call",
        {
          toolName: "bash",
          toolCallId: "child-push",
          input: { command: "git push" },
        },
        makeChildCtx(cwd, "headless-child"),
      )) as { block?: true };

      expect(result.block).toBeUndefined();
      const served = (readReviewLog() as Record<string, unknown>[]).filter(
        (entry) => entry.event === "forwarded_permission.approved",
      );
      expect(served).toHaveLength(1);
      expect(served[0]?.decidedBy).toEqual({
        kind: "auto_approve",
        setter: "flag",
        scope: "forwarded",
      });

      await parentPi.fire("session_shutdown");
      rmSync(cwd, { recursive: true, force: true });
    });
  });

  describe("a config that still sets the retired yoloMode", () => {
    it("prompts as before and says yoloMode is no longer read", async () => {
      writeGlobalConfig({ ...askingBash, yoloMode: true });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-retired-yolo-"));
      const pi = bootExtension(makeFakePi({ toolNames: ["bash"] }));
      const prompts: string[] = [];
      const notified: string[] = [];
      const ctx = makeBaseCtx(cwd, "ui-session", {
        select: async (title: string): Promise<string | undefined> => {
          prompts.push(title);
          return "Yes";
        },
        notify: (message) => notified.push(message),
      });
      await fireSessionStart(pi, ctx);

      const blocked = await fireBash(pi, ctx, "git push");

      expect({ blocked, prompted: prompts.length }).toEqual({
        blocked: false,
        prompted: 1,
      });
      expect(
        notified.filter((message) =>
          message.includes("'yoloMode', which is no longer read"),
        ),
      ).toHaveLength(1);
      rmSync(cwd, { recursive: true, force: true });
    });
  });

  describe("set by the session command", () => {
    it("allows an asking command after on own, and prompts again after off", async () => {
      const prompts: string[] = [];
      const { pi, ctx, cwd } = await bootBashNode(askingBash, { prompts });

      await runCommand(pi, ctx, AUTO_APPROVE_COMMAND, "on own");
      await fireBash(pi, ctx, "git push");
      expect(prompts).toEqual([]);

      await runCommand(pi, ctx, AUTO_APPROVE_COMMAND, "off");
      await fireBash(pi, ctx, "git push");
      expect(prompts).toHaveLength(1);

      rmSync(cwd, { recursive: true, force: true });
    });

    it("does not carry over into the next same-cwd session", async () => {
      const prompts: string[] = [];
      const first = await bootBashNode(askingBash, { prompts });
      await runCommand(first.pi, first.ctx, AUTO_APPROVE_COMMAND, "on");
      await first.pi.fire("session_shutdown", {}, first.ctx);

      // The cached factory runs again for the next session.
      const second = bootExtension(makeFakePi({ toolNames: ["bash"] }));
      await fireSessionStart(second, first.ctx);
      await fireBash(second, first.ctx, "git push");

      expect(prompts).toHaveLength(1);
      rmSync(first.cwd, { recursive: true, force: true });
    });
  });
});

describe("unrestricted, set by --unrestricted or /permission-system:unrestricted", () => {
  const UNRESTRICTED_COMMAND = "permission-system:unrestricted";
  const TOOLS = ["bash", "read", "write"];
  const policy = {
    permission: {
      "*": "allow",
      bash: { "*": "allow", "git push": "ask", "rm *": "deny" },
      path: { "*secret*": "deny" },
      write: "deny",
    },
  };

  async function bootNode(
    options: {
      flag?: boolean;
      prompts?: string[];
      config?: Record<string, unknown>;
    } = {},
  ): Promise<{ pi: ReturnType<typeof makeFakePi>; ctx: unknown; cwd: string }> {
    writeGlobalConfig(options.config ?? policy);
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-unrestricted-cwd-"));
    const pi = bootExtension(
      makeFakePi({
        toolNames: TOOLS,
        flagValues: options.flag === true ? { unrestricted: true } : {},
      }),
    );
    const { ctx } = makeUiCtx(cwd, options.prompts ?? []);
    await fireSessionStart(pi, ctx);
    return { pi, ctx, cwd };
  }

  async function fireTool(
    pi: ReturnType<typeof makeFakePi>,
    ctx: unknown,
    toolName: string,
    input: Record<string, unknown>,
  ): Promise<boolean> {
    const result = (await pi.fire(
      "tool_call",
      { toolName, toolCallId: "unrestricted-1", input },
      ctx,
    )) as { block?: true };
    return result.block === true;
  }

  function fireBash(
    pi: ReturnType<typeof makeFakePi>,
    ctx: unknown,
    command: string,
  ): Promise<boolean> {
    return fireTool(pi, ctx, "bash", { command });
  }

  function unrestrictedEntries(): Record<string, unknown>[] {
    return (readReviewLog() as Record<string, unknown>[]).filter(
      (entry) => entry.event === "permission_request.unrestricted",
    );
  }

  it("registers the launch flag and the session command", () => {
    const pi = bootExtension();

    expect(pi.flags.has("unrestricted")).toBe(true);
    expect(pi.commands.has(UNRESTRICTED_COMMAND)).toBe(true);
  });

  describe("under the launch flag", () => {
    it("runs a command a rule denies, recording the deny it overrode and the flag", async () => {
      const { pi, ctx, cwd } = await bootNode({ flag: true });

      expect(await fireBash(pi, ctx, "rm -rf build")).toBe(false);

      const entries = unrestrictedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        resolution: "unrestricted",
        resolvedAction: "deny",
        matchedPattern: "rm *",
        decidedBy: { kind: "unrestricted", setter: "flag", scope: "own" },
      });
      rmSync(cwd, { recursive: true, force: true });
    });

    it("runs an asking command without a prompt or a link", async () => {
      const prompts: string[] = [];
      const { pi, ctx, cwd } = await bootNode({
        flag: true,
        prompts,
        config: { ...policy, authorizerChain: ["watching-judge"] },
      });
      const link = vi.fn(() => Promise.resolve({ kind: "defer" as const }));
      getPermissionsService("ui-session")!.registerAuthorizer(
        "watching-judge",
        link,
      );

      const blocked = await fireBash(pi, ctx, "git push");

      expect({ blocked, prompts }).toEqual({ blocked: false, prompts: [] });
      expect(link).not.toHaveBeenCalled();
      expect(unrestrictedEntries()[0]?.resolvedAction).toBe("ask");
      rmSync(cwd, { recursive: true, force: true });
    });

    it.each([
      ["an executed-command deny", "sudo rm x"],
      ["the indirection-wrapper floor", "git status | xargs touch x"],
      ["the unparseable-command sentinel", "> out.txt"],
    ])("runs a command held by %s", async (_label, command) => {
      const prompts: string[] = [];
      const { pi, ctx, cwd } = await bootNode({ flag: true, prompts });

      const blocked = await fireBash(pi, ctx, command);

      expect({ blocked, prompts }).toEqual({ blocked: false, prompts: [] });
      expect(unrestrictedEntries().length).toBeGreaterThan(0);
      rmSync(cwd, { recursive: true, force: true });
    });

    it("reads a path a rule denies", async () => {
      const { pi, ctx, cwd } = await bootNode({ flag: true });

      expect(
        await fireTool(pi, ctx, "read", { path: join(cwd, "secret.txt") }),
      ).toBe(false);
      rmSync(cwd, { recursive: true, force: true });
    });

    it("offers a fully denied tool at the next prompt", async () => {
      const { pi, ctx, cwd } = await bootNode({ flag: true });

      await pi.fire(
        "before_agent_start",
        {
          systemPrompt: "",
          systemPromptOptions: makePromptOptions({ cwd }),
        },
        ctx,
      );

      expect(pi.setActiveTools).toHaveBeenLastCalledWith(TOOLS);
      rmSync(cwd, { recursive: true, force: true });
    });

    it("blocks a denied command again after the command turns it off", async () => {
      const { pi, ctx, cwd } = await bootNode({ flag: true });

      await runCommand(pi, ctx, UNRESTRICTED_COMMAND, "off");

      expect(await fireBash(pi, ctx, "rm -rf build")).toBe(true);
      rmSync(cwd, { recursive: true, force: true });
    });
  });

  describe("set by the session command", () => {
    it("runs a denied command after on own, naming the command as setter", async () => {
      const { pi, ctx, cwd } = await bootNode();
      expect(await fireBash(pi, ctx, "rm -rf build")).toBe(true);

      await runCommand(pi, ctx, UNRESTRICTED_COMMAND, "on own");

      expect(await fireBash(pi, ctx, "rm -rf build")).toBe(false);
      expect(unrestrictedEntries()[0]?.decidedBy).toEqual({
        kind: "unrestricted",
        setter: "command",
        scope: "own",
      });
      rmSync(cwd, { recursive: true, force: true });
    });

    it("does not carry over into the next same-cwd session", async () => {
      const first = await bootNode();
      await runCommand(first.pi, first.ctx, UNRESTRICTED_COMMAND, "on own");
      await first.pi.fire("session_shutdown", {}, first.ctx);

      // The cached factory runs again for the next session.
      const second = bootExtension(makeFakePi({ toolNames: TOOLS }));
      await fireSessionStart(second, first.ctx);

      expect(await fireBash(second, first.ctx, "rm -rf build")).toBe(true);
      rmSync(first.cwd, { recursive: true, force: true });
    });
  });

  describe("inherited by in-process subagents", () => {
    /**
     * Boot a parent on its own bus, then a child (and optionally a grandchild)
     * announced on its parent's bus, each on a bus of its own, as in production.
     */
    async function bootFamily(
      parentArgs: string | null,
      options: { flag?: boolean; grandchild?: boolean } = {},
    ): Promise<{
      parent: { pi: ReturnType<typeof makeFakePi>; ctx: unknown };
      leaf: { pi: ReturnType<typeof makeFakePi>; ctx: unknown };
      cwd: string;
    }> {
      writeGlobalConfig(policy);
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-unrestricted-family-"));
      const parentBus = createEventBus();
      const parentPi = bootExtension(
        makeFakePi({
          events: parentBus,
          toolNames: TOOLS,
          flagValues: options.flag === true ? { unrestricted: true } : {},
        }),
      );
      const { ctx: parentCtx } = makeUiCtx(cwd, []);
      await fireSessionStart(parentPi, parentCtx);
      if (parentArgs !== null) {
        await runCommand(parentPi, parentCtx, UNRESTRICTED_COMMAND, parentArgs);
      }

      const childBus = createEventBus();
      const childPi = bootExtension(
        makeFakePi({ events: childBus, toolNames: TOOLS }),
      );
      parentBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
        sessionId: "child-1",
        parentSessionId: "ui-session",
      });
      const childCtx = makeChildCtx(cwd, "child-1");
      await fireSessionStart(childPi, childCtx);
      let leaf = { pi: childPi, ctx: childCtx };

      if (options.grandchild === true) {
        const grandchildPi = bootExtension(
          makeFakePi({ events: createEventBus(), toolNames: TOOLS }),
        );
        childBus.emit(SUBAGENT_CHILD_SESSION_CREATED, {
          sessionId: "grandchild-1",
          parentSessionId: "child-1",
        });
        const grandchildCtx = makeChildCtx(cwd, "grandchild-1");
        await fireSessionStart(grandchildPi, grandchildCtx);
        leaf = { pi: grandchildPi, ctx: grandchildCtx };
      }
      return { parent: { pi: parentPi, ctx: parentCtx }, leaf, cwd };
    }

    it("runs a child's denied command when the parent covers spawned, naming the spawned scope", async () => {
      const { leaf, cwd } = await bootFamily(null, { flag: true });

      expect(await fireBash(leaf.pi, leaf.ctx, "rm -rf build")).toBe(false);
      expect(unrestrictedEntries()[0]?.decidedBy).toEqual({
        kind: "unrestricted",
        setter: "flag",
        scope: "spawned",
      });
      rmSync(cwd, { recursive: true, force: true });
    });

    it("leaves a child restricted when the parent covers only its own calls", async () => {
      const { parent, leaf, cwd } = await bootFamily("on own");

      expect(await fireBash(parent.pi, parent.ctx, "rm -rf build")).toBe(false);
      expect(await fireBash(leaf.pi, leaf.ctx, "rm -rf build")).toBe(true);
      rmSync(cwd, { recursive: true, force: true });
    });

    it("restricts a running child at its next call once the parent turns spawned off", async () => {
      const { parent, leaf, cwd } = await bootFamily("on");
      expect(await fireBash(leaf.pi, leaf.ctx, "rm -rf build")).toBe(false);

      await runCommand(
        parent.pi,
        parent.ctx,
        UNRESTRICTED_COMMAND,
        "off spawned",
      );

      expect(await fireBash(leaf.pi, leaf.ctx, "rm -rf build")).toBe(true);
      rmSync(cwd, { recursive: true, force: true });
    });

    it("covers a grandchild through a child that turned nothing on", async () => {
      const { leaf, cwd } = await bootFamily("on both", { grandchild: true });

      expect(await fireBash(leaf.pi, leaf.ctx, "rm -rf build")).toBe(false);
      rmSync(cwd, { recursive: true, force: true });
    });
  });
});

describe("directional external-directory relief (#806)", () => {
  // The change's user-visible payoff: an `external_directory_read` grant
  // silences a read outside the working tree while a write to the same path
  // still prompts. Drives the real factory end to end.
  async function runPathTool(
    config: Record<string, unknown>,
    toolName: string,
    path: string,
  ): Promise<{ blocked: boolean; prompts: string[] }> {
    writeGlobalConfig(config);
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-directional-cwd-"));
    const pi = makeFakePi({ toolNames: ["read", "write", "edit"] });
    bootExtension(pi);

    const prompts: string[] = [];
    const { ctx } = makeUiCtx(cwd, prompts);
    await fireSessionStart(pi, ctx);

    const result = (await pi.fire(
      "tool_call",
      { toolName, toolCallId: "dir-1", input: { path } },
      ctx,
    )) as { block?: true };

    rmSync(cwd, { recursive: true, force: true });
    return { blocked: result.block === true, prompts };
  }

  const externalRoot = "/tmp/pi-perm-directional-target";
  const externalPath = `${externalRoot}/notes.md`;
  const readRelief = {
    permission: {
      "*": "allow",
      external_directory: { "*": "ask" },
      external_directory_read: { [`${externalRoot}/*`]: "allow" },
    },
  };

  it("silences a read the directional grant covers", async () => {
    const outcome = await runPathTool(readRelief, "read", externalPath);
    expect(outcome).toEqual({ blocked: false, prompts: [] });
  });

  it("still prompts for a write to the same path", async () => {
    const outcome = await runPathTool(readRelief, "write", externalPath);
    expect(outcome.blocked).toBe(false);
    expect(outcome.prompts).toHaveLength(1);
  });

  it("still prompts for an edit, which reads and writes", async () => {
    const outcome = await runPathTool(readRelief, "edit", externalPath);
    expect(outcome.blocked).toBe(false);
    expect(outcome.prompts).toHaveLength(1);
  });

  it("prompts for a read the grant does not cover", async () => {
    const outcome = await runPathTool(
      readRelief,
      "read",
      "/tmp/pi-perm-directional-elsewhere/notes.md",
    );
    expect(outcome.blocked).toBe(false);
    expect(outcome.prompts).toHaveLength(1);
  });

  it("keeps a bare external_directory config prompting every direction", async () => {
    const bare = {
      permission: { "*": "allow", external_directory: { "*": "ask" } },
    };
    for (const toolName of ["read", "write", "edit"]) {
      const outcome = await runPathTool(bare, toolName, externalPath);
      expect(outcome.prompts).toHaveLength(1);
    }
  });
});

describe("configured prompt preferences reach the inline dialog", () => {
  /**
   * A TUI ctx whose `ui.custom` captures the dialog component.
   *
   * The composition root's other UI ctx drives the `select`/`input` fallback,
   * which has no hotkeys at all — only `mode: "tui"` reaches the inline
   * keybind dialog, which is where a configured binding is observable.
   */
  function makeTuiCtx(
    cwd: string,
    sessionName?: string,
  ): {
    ctx: unknown;
    render: () => string[];
    press: (data: string) => void;
    notified: string[];
    terminalWrites: string[];
  } {
    const terminalWrites: string[] = [];
    let component:
      | { render(width: number): string[]; handleInput(data: string): void }
      | undefined;
    const notified: string[] = [];
    const base = makeBaseCtx(cwd, "tui-session", {
      sessionName,
      notify: (message: string): void => {
        notified.push(message);
      },
    }) as {
      ui: Record<string, unknown>;
    };
    const ctx = {
      ...base,
      mode: "tui",
      ui: {
        ...base.ui,
        getToolsExpanded: (): boolean => false,
        setToolsExpanded: (): void => {},
        custom: (
          factory: (
            tui: {
              requestRender: () => void;
              terminal: { write(data: string): void };
            },
            theme: { fg(color: string, text: string): string },
            keybindings: { matches(data: string, action: string): boolean },
            done: (decision: unknown) => void,
          ) => typeof component,
        ): Promise<unknown> =>
          new Promise((resolve) => {
            component = factory(
              {
                requestRender: (): void => {},
                terminal: {
                  write: (data): void => {
                    terminalWrites.push(data);
                  },
                },
              },
              { fg: (_color, text) => text },
              { matches: () => false },
              resolve,
            );
          }),
      },
    };
    return {
      ctx,
      render: () => component?.render(80) ?? [],
      press: (data) => {
        component?.handleInput(data);
      },
      notified,
      terminalWrites,
    };
  }

  /** The hotkey each option row advertises, in rendered order. */
  function optionKeys(lines: string[]): (string | undefined)[] {
    return lines
      .map((line) => /^[ \u25b6] \((\w)\) /.exec(line)?.[1])
      .filter((key) => key !== undefined);
  }

  it("rings the configured channels when a prompt opens, and only then", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", demo: "ask" },
      promptNotifications: ["bell"],
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-notify-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo", "quiet"] });
    bootExtension(pi);

    const { ctx, press, terminalWrites } = makeTuiCtx(cwd);
    await fireSessionStart(pi, ctx);

    // A call the policy allows opens no dialog, so nothing rings.
    await pi.fire(
      "tool_call",
      { toolName: "quiet", toolCallId: "notify-allowed", input: {} },
      ctx,
    );
    expect(terminalWrites).toEqual([]);

    const decision = pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "notify-ask", input: {} },
      ctx,
    ) as Promise<{ block?: true }>;
    await sleep(0);

    expect(terminalWrites).toEqual(["\x07"]);

    press("y");
    press("y");
    expect((await decision).block).toBeUndefined();
    expect(terminalWrites).toEqual(["\x07"]);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("denies a prompt nobody answers within promptTimeoutMs, and tells the agent so", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", demo: "ask" },
      promptTimeoutMs: 20,
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-unanswered-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);

    const { ctx } = makeTuiCtx(cwd);
    await fireSessionStart(pi, ctx);

    const decision = await pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "unanswered-ask", input: {} },
      ctx,
    );

    expect(decision).toEqual({
      block: true,
      reason:
        "[pi-permission-system] Nobody answered the approval prompt for this 'demo' call (rule '*') within 0.02s.",
    });

    rmSync(cwd, { recursive: true, force: true });
  });

  describe("notification text", () => {
    async function openPrompt(sessionName?: string) {
      writeGlobalConfig({
        permission: { "*": "allow", demo: "ask" },
        promptNotifications: ["osc777"],
      });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-notice-cwd-"));
      const pi = makeFakePi({ toolNames: ["demo"] });
      bootExtension(pi);
      const { ctx, press, terminalWrites } = makeTuiCtx(cwd, sessionName);
      await fireSessionStart(pi, ctx);

      const decision = pi.fire(
        "tool_call",
        { toolName: "demo", toolCallId: "notice-ask", input: {} },
        ctx,
      ) as Promise<{ block?: true }>;
      await sleep(0);
      const writes = [...terminalWrites];

      press("y");
      press("y");
      await decision;
      rmSync(cwd, { recursive: true, force: true });
      return { cwd, writes };
    }

    it("names the session and the requested tool", async () => {
      const { writes } = await openPrompt("refactor-auth");

      expect(writes).toEqual([
        "\x1b]777;notify;pi \u2014 refactor-auth;Permission Required: demo\x07",
      ]);
    });

    it("names the working directory for an unnamed session", async () => {
      const { cwd, writes } = await openPrompt();

      expect(writes).toEqual([
        `\x1b]777;notify;pi \u2014 ${basename(cwd)};Permission Required: demo\x07`,
      ]);
    });
  });

  it("renders and honors the characters the config bound", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", demo: "ask" },
      permissionDialogKeys: {
        approve: "1",
        approveSession: "2",
        deny: "4",
        denyWithReason: "5",
      },
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-keys-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);

    const { ctx, render, press } = makeTuiCtx(cwd);
    await fireSessionStart(pi, ctx);

    const decision = pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "keys-ask", input: {} },
      ctx,
    ) as Promise<{ block?: true }>;
    await sleep(0);

    // `e` edits the session pattern and `p` saves it; nothing remapped onto them.
    expect(optionKeys(render())).toEqual(["1", "2", "4", "5", "e", "p"]);

    // The default letter is no longer live; the configured one commits.
    press("n");
    press("n");
    press("4");
    press("4");
    expect((await decision).block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("warns about a refused binding and leaves the policy alone", async () => {
    writeGlobalConfig({
      debugLog: true,
      permission: { "*": "allow", demo: "ask" },
      permissionDialogKeys: { deny: "j" },
    });

    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-keys-bad-cwd-"));
    const pi = makeFakePi({ toolNames: ["demo", "quiet"] });
    bootExtension(pi);

    const { ctx, render, press, notified } = makeTuiCtx(cwd);
    await fireSessionStart(pi, ctx);

    // The operator is told, in the session that has a UI to tell (#933).
    expect(
      notified.filter((message) =>
        message.includes('permissionDialogKeys.deny: "j"'),
      ),
    ).toHaveLength(1);

    // The scope was not rejected: `*: allow` still allows, so a tool the config
    // does not name never prompts at all.
    const allowed = (await pi.fire(
      "tool_call",
      { toolName: "quiet", toolCallId: "keys-allowed", input: {} },
      ctx,
    )) as { block?: true };
    expect(allowed.block).toBeUndefined();

    // And the refused decision kept its default letter.
    const decision = pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "keys-default", input: {} },
      ctx,
    ) as Promise<{ block?: true }>;
    await sleep(0);
    expect(optionKeys(render())).toEqual(["y", "s", "n", "r", "e", "p"]);
    press("n");
    press("n");
    expect((await decision).block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
  });

  // #933: a config issue that exists before the session starts reached the
  // debug log and nothing else, because the factory-time priming refresh
  // recorded the warning as delivered while having no ctx to deliver it.
  describe("a config issue present at session start", () => {
    it("names the commandEffects declarations for core words and wrappers", async () => {
      writeGlobalConfig({
        permission: { "*": "ask", bash: { "*": "ask" } },
        commandEffects: { sed: { effects: "read" }, xargs: { effects: [] } },
      });

      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-shadow-cwd-"));
      const pi = makeFakePi({ toolNames: ["demo"] });
      bootExtension(pi);

      const { ctx, notified } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);

      expect(
        notified.filter((message) =>
          message.includes(
            "commandEffects declares 'sed', a pure-reader core command.",
          ),
        ),
      ).toHaveLength(1);
      expect(
        notified.filter((message) =>
          message.includes("commandEffects declares 'xargs', a wrapper."),
        ),
      ).toHaveLength(1);

      rmSync(cwd, { recursive: true, force: true });
    });

    it("is shown by session_start alone, before the first turn", async () => {
      // The shape `detectPermissiveBashFallback` exists to flag.
      writeGlobalConfig({ permission: { "*": "allow" } });

      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-warn-start-cwd-"));
      const pi = makeFakePi({ toolNames: ["demo"] });
      bootExtension(pi);

      // No before_agent_start: that fires when the operator submits a prompt,
      // so session_start must carry the warning on its own.
      const { ctx, notified } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);

      expect(
        notified.filter((message) =>
          message.includes("bash commands silently inherit 'allow'"),
        ),
      ).toHaveLength(1);

      rmSync(cwd, { recursive: true, force: true });
    });

    it("is shown once, however many turns follow", async () => {
      // The shape `detectPermissiveBashFallback` exists to flag.
      writeGlobalConfig({ permission: { "*": "allow" } });

      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-warn-cwd-"));
      const pi = makeFakePi({ toolNames: ["demo"] });
      bootExtension(pi);

      const { ctx, notified } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);
      await pi.fire(
        "before_agent_start",
        { systemPrompt: "", systemPromptOptions: makePromptOptions({ cwd }) },
        ctx,
      );
      await pi.fire(
        "before_agent_start",
        { systemPrompt: "", systemPromptOptions: makePromptOptions({ cwd }) },
        ctx,
      );

      expect(
        notified.filter((message) =>
          message.includes("bash commands silently inherit 'allow'"),
        ),
      ).toHaveLength(1);

      rmSync(cwd, { recursive: true, force: true });
    });

    it("is shown on the next turn when it appears mid-session", async () => {
      writeGlobalConfig({ permission: { "*": "ask" } });

      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-warn-mid-cwd-"));
      const pi = makeFakePi({ toolNames: ["demo"] });
      bootExtension(pi);

      const { ctx, notified } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);
      expect(notified).toEqual([]);

      // The operator breaks their config while the session is live; it is
      // re-read on every before_agent_start.
      writeGlobalConfig({ permission: { "*": "allow" } });
      await pi.fire(
        "before_agent_start",
        { systemPrompt: "", systemPromptOptions: makePromptOptions({ cwd }) },
        ctx,
      );

      expect(
        notified.filter((message) =>
          message.includes("bash commands silently inherit 'allow'"),
        ),
      ).toHaveLength(1);

      rmSync(cwd, { recursive: true, force: true });
    });
  });

  // #953: the policy side and `ConfigStore` load the same config files, so a
  // schema error was reported by both. Each fact now has one reporter: the
  // store owns the file's own errors, the policy side the clamp it causes.
  describe("a project config file rejected fail-closed", () => {
    const schemaError = "Unrecognized config key 'bogusKey'.";
    const clampNotice = "Invalid project configuration detected";

    function count(notified: string[], fragment: string): number {
      return notified.filter((message) => message.includes(fragment)).length;
    }

    it("is reported once, with its clamp, when present at session start", async () => {
      writeGlobalConfig({ permission: { "*": "ask" } });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-policy-start-cwd-"));
      writeProjectConfig(cwd, { permission: { demo: "allow" }, bogusKey: 1 });
      const pi = makeFakePi({ toolNames: ["demo"] });
      bootExtension(pi);

      const { ctx, notified } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);

      expect(count(notified, schemaError)).toBe(1);
      expect(count(notified, clampNotice)).toBe(1);

      rmSync(cwd, { recursive: true, force: true });
    });

    it("has its clamp explained on the next turn when broken mid-session, and only once", async () => {
      writeGlobalConfig({ permission: { "*": "ask" } });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-policy-mid-cwd-"));
      writeProjectConfig(cwd, { permission: { demo: "allow" } });
      const pi = makeFakePi({ toolNames: ["demo"] });
      bootExtension(pi);

      const { ctx, notified } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);
      expect(notified).toEqual([]);

      // The operator breaks the project file while the session is live; policy
      // is re-read by mtime, so the next turn composes a clamped policy. The
      // rewrite is the same length, so wait out a coarse mtime first.
      await sleep(20);
      writeProjectConfig(cwd, { permission: { demo: "allow" }, bogusKey: 1 });
      for (let turn = 0; turn < 2; turn++) {
        await pi.fire(
          "before_agent_start",
          { systemPrompt: "", systemPromptOptions: makePromptOptions({ cwd }) },
          ctx,
        );
      }

      expect(count(notified, clampNotice)).toBe(1);

      rmSync(cwd, { recursive: true, force: true });
    });
  });

  describe("saving a rule from the prompt", () => {
    const ARROW_DOWN = "\u001b[B";
    const ENTER = "\r";

    /** Ask about `git push origin main` and wait for the dialog to show. */
    async function askToPush(
      pi: ReturnType<typeof makeFakePi>,
      ctx: unknown,
      render: () => string[],
      toolCallId: string,
    ): Promise<{
      decision: Promise<{ block?: true; reason?: string } | undefined>;
    }> {
      const decision = pi.fire(
        "tool_call",
        {
          toolName: "bash",
          toolCallId,
          input: { command: "git push origin main" },
        },
        ctx,
      ) as Promise<{ block?: true; reason?: string } | undefined>;
      await vi.waitFor(() => {
        expect(optionKeys(render())).toContain("p");
      });
      return { decision };
    }

    it("allows the call, writes the rule to the global local file, and lets the next call through unasked", async () => {
      writeGlobalConfig({ permission: { "*": "allow", bash: { "*": "ask" } } });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-save-global-"));
      const pi = makeFakePi({ toolNames: ["bash"] });
      bootExtension(pi);
      const { ctx, render, press, notified } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);
      const decisions: { origin: unknown }[] = [];
      pi.events.on(PERMISSIONS_DECISION_CHANNEL, (event) => {
        decisions.push(event as { origin: unknown });
      });

      const { decision } = await askToPush(pi, ctx, render, "save-global-1");
      press("p");
      expect(render()).toContain("  Allow everywhere");
      press(ARROW_DOWN);
      press(ENTER);
      await vi.waitFor(() => {
        expect(render()).toContain("Scope: everywhere (global)");
      });
      press(ENTER);

      expect((await decision)?.block).toBeUndefined();
      const file = join(getGlobalConfigDir(agentDir), "config.local.json");
      expect(JSON.parse(readFileSync(file, "utf-8"))).toEqual({
        permission: { bash: { "git push *": "allow" } },
      });
      expect(notified).toContain(
        `Saved allow bash "git push *" to ${file}. To share it, move it into ${getGlobalConfigPath(agentDir)}, by hand or by asking the agent.`,
      );

      // The rule decides the next call at once, with no dialog to answer.
      const next = await pi.fire(
        "tool_call",
        {
          toolName: "bash",
          toolCallId: "save-global-2",
          input: { command: "git push origin main" },
        },
        ctx,
      );
      expect((next as { block?: true } | undefined)?.block).toBeUndefined();
      // Decided by the saved rule, not by a session grant the save left behind.
      expect(decisions.at(-1)?.origin).toEqual({
        layer: "config",
        scope: "global-local",
        file,
      });

      rmSync(cwd, { recursive: true, force: true });
    });

    it("saves a rule through the select fallback too", async () => {
      writeGlobalConfig({ permission: { "*": "allow", bash: { "*": "ask" } } });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-save-select-"));
      const pi = makeFakePi({ toolNames: ["bash"] });
      bootExtension(pi);
      const asked: string[][] = [];
      const ctx = makeBaseCtx(cwd, "select-session", {
        select: async (_title: string, options: string[]) => {
          asked.push(options);
          return Promise.resolve(
            options.find(
              (option) =>
                option === "Save as a rule…" ||
                option === "Allow everywhere" ||
                option.startsWith("Save to "),
            ),
          );
        },
      });
      await fireSessionStart(pi, ctx);

      const decision = (await pi.fire(
        "tool_call",
        {
          toolName: "bash",
          toolCallId: "save-select-1",
          input: { command: "git push origin main" },
        },
        ctx,
      )) as { block?: true } | undefined;

      expect(decision?.block).toBeUndefined();
      expect(asked).toHaveLength(3);
      const file = join(getGlobalConfigDir(agentDir), "config.local.json");
      expect(JSON.parse(readFileSync(file, "utf-8"))).toEqual({
        permission: { bash: { "git push *": "allow" } },
      });

      await pi.fire(
        "tool_call",
        {
          toolName: "bash",
          toolCallId: "save-select-2",
          input: { command: "git push origin main" },
        },
        ctx,
      );
      expect(asked).toHaveLength(3);

      rmSync(cwd, { recursive: true, force: true });
    });

    it("saves a project rule without a summary when the config turns it off", async () => {
      writeGlobalConfig({
        permission: { "*": "allow", bash: { "*": "ask" } },
        projectSaveSummary: false,
      });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-save-nosummary-"));
      const pi = makeFakePi({ toolNames: ["bash"] });
      bootExtension(pi);
      const { ctx, render, press } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);

      const { decision } = await askToPush(pi, ctx, render, "save-nosummary-1");
      press("p");
      press(ENTER);

      // Allowed with no summary to confirm: the first row allows here.
      expect((await decision)?.block).toBeUndefined();

      rmSync(cwd, { recursive: true, force: true });
    });

    it("denies the call, writes the rule to the project local file, and denies the next call unasked", async () => {
      writeGlobalConfig({ permission: { "*": "allow", bash: { "*": "ask" } } });
      const cwd = mkdtempSync(join(tmpdir(), "pi-perm-save-project-"));
      const pi = makeFakePi({ toolNames: ["bash"] });
      bootExtension(pi);
      const { ctx, render, press } = makeTuiCtx(cwd);
      await fireSessionStart(pi, ctx);

      const { decision } = await askToPush(pi, ctx, render, "save-project-1");
      press("p");
      press(ARROW_DOWN);
      press(ARROW_DOWN);
      press(ENTER);
      await vi.waitFor(() => {
        expect(render()).toContain("Scope: this project");
      });
      press(ENTER);

      expect((await decision)?.block).toBe(true);
      const file = join(
        cwd,
        ".pi",
        "extensions",
        "pi-permission-system",
        "config.local.json",
      );
      expect(JSON.parse(readFileSync(file, "utf-8"))).toEqual({
        permission: { bash: { "git push *": "deny" } },
      });

      const next = (await pi.fire(
        "tool_call",
        {
          toolName: "bash",
          toolCallId: "save-project-2",
          input: { command: "git push origin main" },
        },
        ctx,
      )) as { block?: true; reason?: string } | undefined;
      expect(next?.block).toBe(true);
      expect(next?.reason).toContain("git push *");

      rmSync(cwd, { recursive: true, force: true });
    });
  });
});

describe("Pi's built-in MCP tools are gated on the mcp surface", () => {
  const wipe = "mcp__danger_srv__wipe";
  const other = "mcp__danger_srv__list";

  function writeGlobalMcpConfig(servers: Record<string, unknown>): void {
    writeFileSync(
      join(agentDir, "mcp.json"),
      JSON.stringify({ mcpServers: servers }),
      "utf8",
    );
  }

  async function callTool(
    pi: ReturnType<typeof makeFakePi>,
    ctx: unknown,
    toolName: string,
  ): Promise<{ block?: true; reason?: string } | undefined> {
    return (await pi.fire(
      "tool_call",
      { toolName, toolCallId: `${toolName}-call`, input: { target: "prod" } },
      ctx,
    )) as { block?: true; reason?: string } | undefined;
  }

  it("denies a call when an mcp rule denies its server by its mcp.json name", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", mcp: { "*": "allow", "danger-srv": "deny" } },
    });
    writeGlobalMcpConfig({ "danger-srv": { command: "danger" } });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-mcp-tool-cwd-"));
    const pi = makeFakePi({ toolNames: [wipe] });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, "mcp-tool-deny");
    await fireSessionStart(pi, ctx);

    const result = await callTool(pi, ctx, wipe);
    expect(result?.block).toBe(true);

    rmSync(cwd, { recursive: true, force: true });
  });

  it("approves exactly the asked tool for the session", async () => {
    writeGlobalConfig({ permission: { "*": "allow", mcp: { "*": "ask" } } });
    writeGlobalMcpConfig({ "danger-srv": { command: "danger" } });
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-mcp-tool-cwd-"));
    const pi = makeFakePi({ toolNames: [wipe, other] });
    bootExtension(pi);
    const prompted: string[] = [];
    const ctx = makeBaseCtx(cwd, "mcp-tool-session", {
      select: async (
        title: string,
        options: string[],
      ): Promise<string | undefined> => {
        prompted.push(title);
        return options[1];
      },
    });
    await fireSessionStart(pi, ctx);

    expect((await callTool(pi, ctx, wipe))?.block).toBeUndefined();
    expect((await callTool(pi, ctx, wipe))?.block).toBeUndefined();
    expect(prompted).toHaveLength(1);

    await callTool(pi, ctx, other);
    expect(prompted).toHaveLength(2);

    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("Pi infrastructure reads", () => {
  // The infrastructure list is not canonicalized (#1018), while the gate checks
  // the canonical path, so a tmpdir behind a symlink (macOS `/var`) would never
  // match: run against the real path.
  beforeEach(() => {
    agentDir = realpathSync(agentDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  });

  async function readOutcome(
    permission: Record<string, unknown>,
    target: string,
  ): Promise<{ block?: true; reason?: string } | undefined> {
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-infra-cwd-"));
    writeGlobalConfig({ permission });
    const pi = makeFakePi({ events: createEventBus() });
    bootExtension(pi);
    const ctx = makeChildCtx(cwd, `infra-${basename(target)}`);
    await fireSessionStart(pi, ctx);
    const result = (await pi.fire(
      "tool_call",
      { name: "read", input: { path: target }, toolCallId: "tc-infra" },
      ctx,
    )) as { block?: true; reason?: string } | undefined;
    rmSync(cwd, { recursive: true, force: true });
    return result;
  }

  it("gates a read through a symlink that leaves Pi's harness entries", async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "pi-perm-out-")));
    writeFileSync(join(outside, "secret.txt"), "x");
    mkdirSync(join(agentDir, "skills", "x"), { recursive: true });
    const link = join(agentDir, "skills", "x", "notes.md");
    symlinkSync(join(outside, "secret.txt"), link);

    const result = await readOutcome(
      { "*": "allow", external_directory_read: { "*": "deny" } },
      link,
    );

    expect(result?.block).toBe(true);
    rmSync(outside, { recursive: true, force: true });
  });

  describe("under a targeted external_directory deny", () => {
    it("blocks a read the bypass would otherwise allow", async () => {
      const skill = join(agentDir, "git", "x", "SKILL.md");
      const result = await readOutcome(
        { "*": "allow", external_directory_read: { [skill]: "deny" } },
        skill,
      );
      expect(result?.block).toBe(true);
      expect(result?.reason).toContain("external_directory_read");
    });

    it("keeps the bypass under a catch-all deny", async () => {
      const skill = join(agentDir, "git", "x", "SKILL.md");
      const result = await readOutcome(
        { "*": "allow", external_directory: { "*": "deny" } },
        skill,
      );
      expect(result?.block).toBeUndefined();
    });
  });

  describe("the package's own logs", () => {
    it("gates a read of the review log", async () => {
      const reviewLog = join(getGlobalLogsDir(agentDir), REVIEW_LOG_FILENAME);
      const result = await readOutcome(
        { "*": "allow", external_directory_read: { "*": "deny" } },
        reviewLog,
      );
      expect(result?.block).toBe(true);
    });

    it("still auto-allows the package's config beside them", async () => {
      const result = await readOutcome(
        { "*": "allow", external_directory_read: { "*": "deny" } },
        getGlobalConfigPath(agentDir),
      );
      expect(result?.block).toBeUndefined();
    });
  });

  describe("under a catch-all external_directory_read deny", () => {
    const DENY_ALL = { "*": "allow", external_directory_read: { "*": "deny" } };

    it.each([
      ["auth.json"],
      ["sessions/s.jsonl"],
      ["mcp-oauth/t.json"],
      // Share a harness entry's prefix without being inside it.
      ["settings.json.bak"],
      ["skills-old/x/SKILL.md"],
    ])("gates a read of %s, outside Pi's harness entries", async (entry) => {
      const result = await readOutcome(DENY_ALL, join(agentDir, entry));
      expect(result?.block).toBe(true);
    });

    it.each([["skills/x/SKILL.md"], ["settings.json"], ["APPEND_SYSTEM.md"]])(
      "auto-allows a read of %s, one of Pi's harness entries",
      async (entry) => {
        const result = await readOutcome(DENY_ALL, join(agentDir, entry));
        expect(result?.block).toBeUndefined();
      },
    );
  });
});

describe("a skill rule decides each read of the skill's files", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = realpathSync(mkdtempSync(join(tmpdir(), "pi-perm-skill-cwd-")));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  function writeFile(file: string, content: string): string {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
    return path;
  }

  function writeSkill(file: string, name: string, frontmatter = ""): string {
    return writeFile(
      file,
      `---\nname: ${name}\ndescription: The ${name} skill.\n${frontmatter}---\n`,
    );
  }

  /** Start a prompt whose skills are the ones Pi loads from the project. */
  async function startPrompt(
    permission: Record<string, unknown>,
    flagValues: Record<string, boolean> = {},
  ) {
    writeGlobalConfig({ permission });
    const prompts: string[] = [];
    const { ctx } = makeUiCtx(cwd, prompts);
    const pi = bootExtension(makeFakePi({ toolNames: ["read"], flagValues }));
    await fireSessionStart(pi, ctx);
    const { skills } = loadSkills({
      cwd,
      agentDir,
      skillPaths: [cwd],
      includeDefaults: false,
    });
    await pi.fire(
      "before_agent_start",
      {
        systemPrompt: `You are an assistant.${formatSkillsForPrompt(skills)}`,
        systemPromptOptions: makePromptOptions({ cwd, skills }),
      },
      ctx,
    );
    const read = async (path: string) =>
      (await pi.fire(
        "tool_call",
        { toolName: "read", toolCallId: "tc-skill-read", input: { path } },
        ctx,
      )) as { block?: true; reason?: string };
    return { read, prompts };
  }

  function editPolicy(permission: Record<string, unknown>): void {
    advanceStamp(
      getGlobalConfigPath(agentDir),
      JSON.stringify({ ...DEFAULT_EXTENSION_CONFIG, permission }),
    );
  }

  describe("a deny", () => {
    it("blocks the skill's file and the files beside it, giving the rule's reason", async () => {
      const skill = writeSkill("skills/librarian/SKILL.md", "librarian");
      const notes = writeFile("skills/librarian/references/notes.md", "x");
      const { read } = await startPrompt({
        "*": "allow",
        skill: {
          librarian: { action: "deny", reason: "Use the docs instead." },
        },
      });

      const results = [await read(skill), await read(notes)];

      expect(results.map((result) => result.block)).toEqual([true, true]);
      expect(results[0].reason).toContain("Use the docs instead.");
    });

    it("leaves the files beside a single-file skill readable", async () => {
      const skill = writeSkill("single.md", "single");
      const source = writeFile("src/index.ts", "x");
      const { read } = await startPrompt({
        "*": "allow",
        skill: { single: "deny" },
      });

      expect((await read(skill)).block).toBe(true);
      expect((await read(source)).block).toBeUndefined();
    });

    it("counts when it comes from the universal rule", async () => {
      const skill = writeSkill("skills/librarian/SKILL.md", "librarian");
      const { read } = await startPrompt({ "*": "deny", read: "allow" });

      expect((await read(skill)).block).toBe(true);
    });

    it("gives way to a skill allow over the universal rule", async () => {
      const skill = writeSkill("skills/librarian/SKILL.md", "librarian");
      const { read } = await startPrompt({
        "*": "deny",
        read: "allow",
        skill: "allow",
      });

      expect((await read(skill)).block).toBeUndefined();
    });

    it("is overridden by unrestricted mode", async () => {
      const skill = writeSkill("skills/librarian/SKILL.md", "librarian");
      const { read } = await startPrompt(
        { "*": "allow", skill: { librarian: "deny" } },
        { unrestricted: true },
      );

      expect((await read(skill)).block).toBeUndefined();
    });
  });

  describe("for a skill reached through a link", () => {
    function linkSkill(): { link: string; real: string } {
      // Under a dot folder, which Pi's loader skips: only the link is a skill.
      const real = writeSkill(".store/linked/SKILL.md", "linked");
      mkdirSync(join(cwd, "skills"));
      symlinkSync(dirname(real), join(cwd, "skills", "linked"));
      return { link: join(cwd, "skills", "linked", "SKILL.md"), real };
    }

    it("blocks a read by its real path under a deny", async () => {
      const { link, real } = linkSkill();
      const { read } = await startPrompt({
        "*": "allow",
        skill: { linked: "deny" },
      });

      expect((await read(link)).block).toBe(true);
      expect((await read(real)).block).toBe(true);
    });

    it("blocks a read of an allowed skill's file that links to a denied skill's", async () => {
      const notes = writeSkill("skills/secret/notes.md", "open");
      writeSkill("skills/secret/SKILL.md", "secret");
      mkdirSync(join(cwd, "skills", "open"));
      const link = join(cwd, "skills", "open", "SKILL.md");
      symlinkSync(notes, link);
      const { read } = await startPrompt({
        "*": "allow",
        skill: { secret: "deny" },
      });

      expect((await read(link)).block).toBe(true);
    });

    it("prompts for a read by its real path under an ask", async () => {
      const { real } = linkSkill();
      const { read, prompts } = await startPrompt({
        "*": "allow",
        skill: { linked: "ask" },
      });

      expect((await read(real)).block).toBeUndefined();
      expect(prompts).toHaveLength(1);
    });
  });

  describe("for a skill hidden from the model", () => {
    function writeHiddenSkill(): string {
      return writeSkill(
        "skills/manual/SKILL.md",
        "manual",
        "disable-model-invocation: true\n",
      );
    }

    it("blocks under a deny", async () => {
      const skill = writeHiddenSkill();
      const { read } = await startPrompt({
        "*": "allow",
        skill: { manual: "deny" },
      });

      expect((await read(skill)).block).toBe(true);
    });

    it("prompts under an ask", async () => {
      const skill = writeHiddenSkill();
      const { read, prompts } = await startPrompt({
        "*": "allow",
        skill: { manual: "ask" },
      });

      expect((await read(skill)).block).toBeUndefined();
      expect(prompts).toHaveLength(1);
    });
  });

  describe("as the rule stands when the call is made", () => {
    it("blocks the next read after an allow is edited to a deny", async () => {
      const skill = writeSkill("skills/librarian/SKILL.md", "librarian");
      const { read } = await startPrompt({ "*": "allow" });
      expect((await read(skill)).block).toBeUndefined();

      editPolicy({ "*": "allow", skill: { librarian: "deny" } });

      expect((await read(skill)).block).toBe(true);
    });

    it("stops prompting after an ask is edited to an allow", async () => {
      const skill = writeSkill("skills/librarian/SKILL.md", "librarian");
      const { read, prompts } = await startPrompt({
        "*": "allow",
        skill: { librarian: "ask" },
      });
      await read(skill);
      expect(prompts).toHaveLength(1);

      editPolicy({ "*": "allow" });

      expect((await read(skill)).block).toBeUndefined();
      expect(prompts).toHaveLength(1);
    });
  });
});

describe("self-protection: only a human approves an agent's edit to policy", () => {
  const allowAll = {
    permission: { "*": "allow", bash: { "*": "allow", "git push": "ask" } },
  };

  async function bootHeadless(
    flagValues: Record<string, boolean> = {},
  ): Promise<{ pi: ReturnType<typeof makeFakePi>; ctx: unknown; cwd: string }> {
    writeGlobalConfig(allowAll);
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-self-protection-cwd-"));
    const pi = bootExtension(
      makeFakePi({ toolNames: ["bash", "edit"], flagValues }),
    );
    const ctx = makeBaseCtx(cwd, "headless-session", { hasUI: false });
    await fireSessionStart(pi, ctx);
    return { pi, ctx, cwd };
  }

  async function blocked(
    pi: ReturnType<typeof makeFakePi>,
    ctx: unknown,
    toolName: string,
    input: Record<string, unknown>,
  ): Promise<boolean> {
    const result = (await pi.fire(
      "tool_call",
      { toolName, toolCallId: "self-protection-1", input },
      ctx,
    )) as { block?: true };
    return result.block === true;
  }

  it("denies an edit of the global config with no human to ask, while an ordinary edit runs", async () => {
    const { pi, ctx, cwd } = await bootHeadless();

    expect(
      await blocked(pi, ctx, "edit", { path: getGlobalConfigPath(agentDir) }),
    ).toBe(true);
    expect(
      await blocked(pi, ctx, "edit", { path: join(cwd, "src", "x.ts") }),
    ).toBe(false);
    rmSync(cwd, { recursive: true, force: true });
  });

  it("denies an edit of the project's agent definitions with no human to ask", async () => {
    const { pi, ctx, cwd } = await bootHeadless();

    expect(
      await blocked(pi, ctx, "edit", {
        path: join(cwd, ".pi", "agents", "reviewer.md"),
      }),
    ).toBe(true);
    rmSync(cwd, { recursive: true, force: true });
  });

  it("denies the same edits in a project that is not trusted", async () => {
    writeGlobalConfig(allowAll);
    const cwd = mkdtempSync(join(tmpdir(), "pi-perm-self-protection-cwd-"));
    const pi = bootExtension(makeFakePi({ toolNames: ["bash", "edit"] }));
    const ctx = makeBaseCtx(cwd, "untrusted-session", {
      hasUI: false,
      isProjectTrusted: false,
    });
    await fireSessionStart(pi, ctx);

    expect(
      await blocked(pi, ctx, "edit", {
        path: join(cwd, ".pi", "agents", "reviewer.md"),
      }),
    ).toBe(true);
    expect(
      await blocked(pi, ctx, "edit", { path: join(cwd, "src", "x.ts") }),
    ).toBe(false);
    rmSync(cwd, { recursive: true, force: true });
  });

  it("denies an agent's launch of pi with any flag this extension registers", async () => {
    const { pi, ctx, cwd } = await bootHeadless();

    expect([...pi.flags.keys()]).not.toEqual([]);
    for (const flag of pi.flags.keys()) {
      expect(
        await blocked(pi, ctx, "bash", { command: `pi --${flag} -p hi` }),
      ).toBe(true);
    }
    expect(await blocked(pi, ctx, "bash", { command: "pi -p hi" })).toBe(false);
    rmSync(cwd, { recursive: true, force: true });
  });

  it("is not answered by auto-approve, which still answers an ordinary ask", async () => {
    const { pi, ctx, cwd } = await bootHeadless({ "auto-approve": true });

    expect(await blocked(pi, ctx, "bash", { command: "git push" })).toBe(false);
    expect(
      await blocked(pi, ctx, "edit", { path: getGlobalConfigPath(agentDir) }),
    ).toBe(true);
    expect(
      (readReviewLog() as Record<string, unknown>[]).filter(
        (entry) => entry.event === "auto_approve_refused",
      ),
    ).toHaveLength(1);
    rmSync(cwd, { recursive: true, force: true });
  });

  it("is allowed under unrestricted mode, recorded as unrestricted", async () => {
    const { pi, ctx, cwd } = await bootHeadless({ unrestricted: true });

    expect(
      await blocked(pi, ctx, "edit", { path: getGlobalConfigPath(agentDir) }),
    ).toBe(false);
    const entries = (readReviewLog() as Record<string, unknown>[]).filter(
      (entry) => entry.event === "permission_request.unrestricted",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      resolvedAction: "ask",
      matchedPattern: "<policy-file>",
      selfProtection: "policy-file",
    });
    rmSync(cwd, { recursive: true, force: true });
  });
});

describe("a tool path through a link inside the working directory", () => {
  it("is gated as external when the link leads out of it", async () => {
    writeGlobalConfig({
      permission: { "*": "allow", external_directory: { "*": "deny" } },
    });
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "pi-perm-link-cwd-")));
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "pi-perm-out-")));
    writeFileSync(join(outside, "x.txt"), "x");
    writeFileSync(join(cwd, "own.txt"), "x");
    symlinkSync(outside, join(cwd, "link"));
    const pi = bootExtension(makeFakePi({ toolNames: ["read"] }));
    const ctx = makeChildCtx(cwd, "link-session");
    await fireSessionStart(pi, ctx);
    const read = async (path: string): Promise<boolean> => {
      const result = (await pi.fire(
        "tool_call",
        { toolName: "read", toolCallId: "tc-link", input: { path } },
        ctx,
      )) as { block?: true } | undefined;
      return result?.block === true;
    };

    expect(await read(join(cwd, "link", "x.txt"))).toBe(true);
    expect(await read(join(cwd, "own.txt"))).toBe(false);

    rmSync(cwd, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
});
