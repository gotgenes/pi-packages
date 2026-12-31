import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentFileWarnings } from "#src/handlers/agent-file-warnings";

describe("AgentFileWarnings", () => {
  let failures: string[];
  const notify = vi.fn<(message: string, type: "warning") => void>();
  const warnOnStderr = vi.fn<(message: string) => void>();
  let warnings: AgentFileWarnings;

  beforeEach(() => {
    failures = ["reviewer is broken"];
    warnings = new AgentFileWarnings({ loadFailures: () => failures }, warnOnStderr);
  });

  /** A session's context: whether it has a UI, and the parent its header names. */
  function session(hasUI: boolean, parentSession?: string) {
    return { hasUI, ui: { notify }, sessionManager: { getHeader: () => ({ parentSession }) } };
  }

  describe("what is reported", () => {
    it("reports every failure as its own warning", () => {
      failures = ["reviewer is broken", "auditor is broken"];

      warnings.report(session(true));

      expect(notify.mock.calls).toEqual([
        ["reviewer is broken", "warning"],
        ["auditor is broken", "warning"],
      ]);
    });

    it("does not repeat a failure that has not changed", () => {
      warnings.report(session(true));
      warnings.report(session(true));

      expect(notify).toHaveBeenCalledExactlyOnceWith("reviewer is broken", "warning");
    });

    it("reports a failure whose reason changed", () => {
      warnings.report(session(true));
      failures = ["reviewer is broken differently"];
      warnings.report(session(true));

      expect(notify).toHaveBeenLastCalledWith("reviewer is broken differently", "warning");
    });

    it("reports a failure again when it was fixed in between", () => {
      warnings.report(session(true));
      failures = [];
      warnings.report(session(true));
      failures = ["reviewer is broken"];
      warnings.report(session(true));

      expect(notify).toHaveBeenCalledTimes(2);
    });
  });

  describe("where it is reported", () => {
    it("notifies through the UI, and leaves stderr alone, when the session has one", () => {
      warnings.report(session(true));

      expect(notify).toHaveBeenCalledOnce();
      expect(warnOnStderr).not.toHaveBeenCalled();
    });

    it("writes to stderr when the session has no UI", () => {
      warnings.report(session(false));

      expect(warnOnStderr).toHaveBeenCalledExactlyOnceWith("[pi-subagents] reviewer is broken");
      expect(notify).not.toHaveBeenCalled();
    });

    it("writes to stderr when the session has no header", () => {
      warnings.report({ hasUI: false, ui: { notify }, sessionManager: { getHeader: () => null } });

      expect(warnOnStderr).toHaveBeenCalledOnce();
    });

    it("says nothing in a subagent's own session, whose header names its parent by session ID", () => {
      warnings.report(session(false, "0198f2c4-7a1b-7c3d-9e4f-5a6b7c8d9e0f"));

      expect(warnOnStderr).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });

    it("writes to stderr in a fork, whose header names its parent by file path", () => {
      warnings.report(session(false, "/sessions/parent.jsonl"));

      expect(warnOnStderr).toHaveBeenCalledExactlyOnceWith("[pi-subagents] reviewer is broken");
    });
  });
});
