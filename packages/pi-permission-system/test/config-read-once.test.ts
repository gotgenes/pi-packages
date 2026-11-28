/**
 * The extension settings (`ConfigStore`) and the permission policy
 * (`FilePolicyLoader`) read one `config.json`, and they derive from one parse
 * of it: an unchanged file is read once however many prompts and tool calls
 * consult it.
 *
 * Counted at `node:fs`, not at `loadUnifiedConfig`: a module mock cannot see
 * a call made inside the module that defines it.
 */
import type * as fs from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SUBAGENT_ENV_HINT_KEYS } from "#src/authority/permission-forwarding";
import {
  getGlobalConfigPath,
  getGlobalLocalConfigPath,
} from "#src/config/config-paths";
import { makePromptOptions } from "#test/helpers/handler-fixtures";
import { bootExtension, makeFakePi } from "#test/helpers/make-fake-pi";
import { advanceStamp } from "#test/helpers/tmp-fixture";

const { readFileSyncSpy } = vi.hoisted(() => ({
  readFileSyncSpy: vi.fn(),
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof fs>();
  readFileSyncSpy.mockImplementation(actual.readFileSync);
  return {
    ...actual,
    default: { ...actual, readFileSync: readFileSyncSpy },
    readFileSync: readFileSyncSpy,
  };
});

const GLOBAL_SLOTS = [
  "@gotgenes/pi-permission-system:subagent-registry",
  "@gotgenes/pi-permission-system:serving-registry",
  "@gotgenes/pi-permission-system:session-services",
].map((key) => Symbol.for(key));

let agentDir: string;
let cwd: string;

beforeEach(() => {
  for (const key of SUBAGENT_ENV_HINT_KEYS) {
    vi.stubEnv(key, undefined);
  }
  agentDir = mkdtempSync(join(tmpdir(), "pi-perm-read-once-agent-"));
  cwd = mkdtempSync(join(tmpdir(), "pi-perm-read-once-cwd-"));
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  vi.stubEnv("PI_CODING_AGENT_SESSION_DIR", undefined);
});

afterEach(() => {
  const store = globalThis as Record<symbol, unknown>;
  for (const slot of GLOBAL_SLOTS) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Symbol-keyed global property
    delete store[slot];
  }
  vi.unstubAllEnvs();
  rmSync(agentDir, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
});

function makeCtx(): unknown {
  return {
    cwd,
    hasUI: false,
    isProjectTrusted: (): boolean => true,
    sessionManager: {
      getEntries: (): unknown[] => [],
      getSessionId: (): string => "read-once-session",
      getSessionDir: (): string => cwd,
      getSessionName: (): string | undefined => undefined,
    },
    ui: {
      notify: (): void => {},
      setStatus: (): void => {},
      select: async (): Promise<string | undefined> => undefined,
      input: async (): Promise<string | undefined> => undefined,
    },
  };
}

/** How many times the global `config.json` has been read from disk. */
function globalConfigReads(): number {
  return readsOf(getGlobalConfigPath(agentDir));
}

/** How many times `path` has been read from disk. */
function readsOf(path: string): number {
  return readFileSyncSpy.mock.calls.filter(([file]) => file === path).length;
}

describe("each config file is parsed once per change", () => {
  it("reads an unchanged global config once across a session's prompts and tool calls", async () => {
    const path = getGlobalConfigPath(agentDir);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ permission: { "*": "allow" } }));
    readFileSyncSpy.mockClear();

    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);
    const ctx = makeCtx();
    await pi.fire("session_start", { reason: "start" }, ctx);
    await pi.fire(
      "before_agent_start",
      { systemPrompt: "", systemPromptOptions: makePromptOptions({ cwd }) },
      ctx,
    );
    await pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "t-1", input: {} },
      ctx,
    );

    expect(globalConfigReads()).toBe(1);

    advanceStamp(path, JSON.stringify({ permission: { "*": "ask" } }));
    await pi.fire(
      "tool_call",
      { toolName: "demo", toolCallId: "t-2", input: {} },
      ctx,
    );
    await pi.fire(
      "before_agent_start",
      { systemPrompt: "", systemPromptOptions: makePromptOptions({ cwd }) },
      ctx,
    );

    expect(globalConfigReads()).toBe(2);

    await pi.fire("session_shutdown");
  });

  it("reads an unchanged global local file once, and applies an edit to it at the next tool call", async () => {
    const path = getGlobalLocalConfigPath(agentDir);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ permission: { "*": "allow" } }));
    readFileSyncSpy.mockClear();

    const pi = makeFakePi({ toolNames: ["demo"] });
    bootExtension(pi);
    const ctx = makeCtx();
    const fireDemo = (toolCallId: string) =>
      pi.fire(
        "tool_call",
        { toolName: "demo", toolCallId, input: {} },
        ctx,
      ) as Promise<{ block?: true } | undefined>;
    await pi.fire("session_start", { reason: "start" }, ctx);
    await pi.fire(
      "before_agent_start",
      { systemPrompt: "", systemPromptOptions: makePromptOptions({ cwd }) },
      ctx,
    );

    expect((await fireDemo("t-1"))?.block).toBeUndefined();
    expect(readsOf(path)).toBe(1);

    advanceStamp(path, JSON.stringify({ permission: { "*": "deny" } }));

    expect((await fireDemo("t-2"))?.block).toBe(true);
    expect(readsOf(path)).toBe(2);

    await pi.fire("session_shutdown");
  });
});
