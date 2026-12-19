import { describe, expect, it, vi } from "vitest";

import type { AskDialogRelease } from "#src/authority/ask-dialog-queue";
import type { AutoApproveLifecycle } from "#src/authority/auto-approval";
import type { UnrestrictedLifecycle } from "#src/authority/unrestricted-mode";
import {
  SESSION_ENDED_REASON,
  SessionLifecycleHandler,
  UNTRUSTED_PROJECT_MESSAGE,
} from "#src/handlers/lifecycle";
import type { ServiceLifecycle } from "#src/service/service-lifecycle";

import {
  makeConfigIssueReporter,
  makeCtx,
  makePolicyIssueReporter,
} from "#test/helpers/handler-fixtures";
import { makeLogger, makeRealSession } from "#test/helpers/session-fixtures";

// ── helpers ────────────────────────────────────────────────────────────────

function makeSetup() {
  const { session, forwarding, configStore } = makeRealSession();
  const serviceLifecycle: ServiceLifecycle = {
    activate: vi.fn<ServiceLifecycle["activate"]>(),
    teardown: vi.fn<ServiceLifecycle["teardown"]>(),
  };
  // Use a session-independent logger so assertions verify direct injection,
  // not reach-through to session.logger.
  const logger = makeLogger();
  const audit = { writeSummary: vi.fn<(logger: unknown) => void>() };
  const configIssues = makeConfigIssueReporter();
  const policyIssues = makePolicyIssueReporter();
  const dialogs = { releaseAll: vi.fn<AskDialogRelease["releaseAll"]>() };
  const autoApprove = {
    applyLaunchFlag: vi.fn<AutoApproveLifecycle["applyLaunchFlag"]>(),
    clearStatus: vi.fn<AutoApproveLifecycle["clearStatus"]>(),
  };
  const unrestricted = {
    start: vi.fn<UnrestrictedLifecycle["start"]>(),
    end: vi.fn<UnrestrictedLifecycle["end"]>(),
  };
  const handler = new SessionLifecycleHandler(
    session,
    policyIssues,
    serviceLifecycle,
    logger,
    audit,
    configIssues,
    dialogs,
    autoApprove,
    unrestricted,
  );
  return {
    handler,
    session,
    policyIssues,
    logger,
    forwarding,
    configStore,
    serviceLifecycle,
    audit,
    configIssues,
    dialogs,
    autoApprove,
    unrestricted,
  };
}

// ── handleSessionStart ─────────────────────────────────────────────────────

describe("handleSessionStart", () => {
  it("refreshes config with ctx, trusted", async () => {
    const ctx = makeCtx();
    const { handler, configStore } = makeSetup();
    await handler.handleSessionStart({ reason: "startup" }, ctx);
    expect(configStore.refresh).toHaveBeenCalledWith(ctx.cwd, true);
  });

  it("calls resetForNewSession with ctx, trusted", async () => {
    const ctx = makeCtx();
    const { handler, session } = makeSetup();
    const spy = vi.spyOn(session, "resetForNewSession");
    await handler.handleSessionStart({ reason: "startup" }, ctx);
    expect(spy).toHaveBeenCalledWith(ctx, true);
  });

  describe("project untrusted", () => {
    function untrustedCtx(): ReturnType<typeof makeCtx> {
      return makeCtx({
        isProjectTrusted: vi.fn<() => boolean>().mockReturnValue(false),
      });
    }

    it("withholds the project scope from refreshConfig and resetForNewSession", async () => {
      const ctx = untrustedCtx();
      const { handler, configStore, session } = makeSetup();
      const spy = vi.spyOn(session, "resetForNewSession");
      await handler.handleSessionStart({ reason: "startup" }, ctx);
      expect(configStore.refresh).toHaveBeenCalledWith(ctx.cwd, false);
      expect(spy).toHaveBeenCalledWith(ctx, false);
    });

    it("loudly warns and records a review entry when untrusted", async () => {
      const ctx = untrustedCtx();
      const { handler, logger } = makeSetup();
      await handler.handleSessionStart({ reason: "startup" }, ctx);
      expect(logger.warn).toHaveBeenCalledWith(UNTRUSTED_PROJECT_MESSAGE);
      expect(logger.review).toHaveBeenCalledWith("project_trust.skipped", {
        cwd: ctx.cwd,
        phase: "session_start",
      });
    });

    it("does not warn when the project is trusted", async () => {
      const { handler, logger } = makeSetup();
      await handler.handleSessionStart({ reason: "startup" }, makeCtx());
      expect(logger.warn).not.toHaveBeenCalledWith(UNTRUSTED_PROJECT_MESSAGE);
    });
  });

  it("logs resolved config paths", async () => {
    const { handler, configStore } = makeSetup();
    await handler.handleSessionStart({ reason: "startup" }, makeCtx());
    expect(configStore.logResolvedPaths).toHaveBeenCalledOnce();
  });

  it("resolves agent name from ctx", async () => {
    const ctx = makeCtx();
    const { handler, session } = makeSetup();
    const spy = vi.spyOn(session, "resolveAgentName");
    await handler.handleSessionStart({ reason: "startup" }, ctx);
    expect(spy).toHaveBeenCalledWith(ctx);
  });

  it("drives the policy-issue report for the agent the session names", async () => {
    const ctx = makeCtx({
      sessionManager: {
        ...makeCtx().sessionManager,
        getEntries: vi.fn().mockReturnValue([
          {
            type: "custom",
            customType: "active_agent",
            data: { name: "reviewer" },
          },
        ]),
      } as unknown as ReturnType<typeof makeCtx>["sessionManager"],
    });
    const { handler, policyIssues } = makeSetup();
    await handler.handleSessionStart({ reason: "startup" }, ctx);
    expect(policyIssues.report).toHaveBeenCalledExactlyOnceWith("reviewer");
  });

  it("drives the policy-issue report for no agent when none is named", async () => {
    const { handler, policyIssues } = makeSetup();
    await handler.handleSessionStart({ reason: "startup" }, makeCtx());
    expect(policyIssues.report).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("does not warn on its own when there is nothing to report", async () => {
    const { handler, logger } = makeSetup();
    await handler.handleSessionStart({ reason: "startup" }, makeCtx());
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("writes lifecycle.reload debug log when reason is reload", async () => {
    const ctx = makeCtx({ cwd: "/proj" });
    const { handler, logger } = makeSetup();
    await handler.handleSessionStart({ reason: "reload" }, ctx);
    expect(logger.debug).toHaveBeenCalledWith("lifecycle.reload", {
      triggeredBy: "session_start",
      reason: "reload",
      cwd: "/proj",
    });
  });

  it("does not write lifecycle.reload debug log for non-reload reasons", async () => {
    const { handler, logger } = makeSetup();
    await handler.handleSessionStart({ reason: "startup" }, makeCtx());
    expect(logger.debug).not.toHaveBeenCalled();
  });

  it("activates the service for the session with ctx", async () => {
    const ctx = makeCtx();
    const { handler, serviceLifecycle } = makeSetup();
    await handler.handleSessionStart({ reason: "startup" }, ctx);
    expect(serviceLifecycle.activate).toHaveBeenCalledWith(ctx);
  });

  // `resetForNewSession` activates the session, which is what binds the
  // context `PermissionSession.notify` delivers through. Refreshing after it
  // means anything the config path reports — a debug-write IO failure, a
  // config issue — has a UI to reach (#933).
  it("calls resetForNewSession before refreshConfig", async () => {
    const callOrder: string[] = [];
    const { handler, session, configStore } = makeSetup();
    vi.spyOn(configStore, "refresh").mockImplementation(() => {
      callOrder.push("refreshConfig");
    });
    vi.spyOn(session, "resetForNewSession").mockImplementation(() => {
      callOrder.push("resetForNewSession");
    });
    await handler.handleSessionStart({ reason: "startup" }, makeCtx());
    expect(callOrder).toEqual(["resetForNewSession", "refreshConfig"]);
  });

  // Activation starts forwarding, which serves a headless node only when its
  // auto-approve answers forwarded asks, so the launch flag is read first.
  it("applies the auto-approve launch flag before resetForNewSession", async () => {
    const callOrder: string[] = [];
    const { handler, session, autoApprove } = makeSetup();
    autoApprove.applyLaunchFlag.mockImplementation(() => {
      callOrder.push("applyLaunchFlag");
    });
    vi.spyOn(session, "resetForNewSession").mockImplementation(() => {
      callOrder.push("resetForNewSession");
    });
    const ctx = makeCtx();

    await handler.handleSessionStart({ reason: "startup" }, ctx);

    expect(callOrder).toEqual(["applyLaunchFlag", "resetForNewSession"]);
    expect(autoApprove.applyLaunchFlag).toHaveBeenCalledWith(ctx);
  });

  it("starts unrestricted mode with the session's context", async () => {
    const { handler, unrestricted } = makeSetup();
    const ctx = makeCtx();

    await handler.handleSessionStart({ reason: "startup" }, ctx);

    expect(unrestricted.start).toHaveBeenCalledExactlyOnceWith(ctx);
  });

  describe("config issues", () => {
    it("reports them, so one present before the session starts is shown", async () => {
      const { handler, configIssues } = makeSetup();
      await handler.handleSessionStart({ reason: "startup" }, makeCtx());
      expect(configIssues.report).toHaveBeenCalledOnce();
    });

    it("reports after the config is refreshed, not before", async () => {
      const callOrder: string[] = [];
      const { handler, configStore, configIssues } = makeSetup();
      vi.spyOn(configStore, "refresh").mockImplementation(() => {
        callOrder.push("refreshConfig");
      });
      configIssues.report.mockImplementation(() => {
        callOrder.push("report");
      });
      await handler.handleSessionStart({ reason: "startup" }, makeCtx());
      expect(callOrder).toEqual(["refreshConfig", "report"]);
    });
  });
});

// ── handleResourcesDiscover ────────────────────────────────────────────────

describe("handleResourcesDiscover", () => {
  it("does nothing when reason is not reload", async () => {
    const { handler, session } = makeSetup();
    const spy = vi.spyOn(session, "reload");
    await handler.handleResourcesDiscover({ reason: "startup" }, makeCtx());
    expect(spy).not.toHaveBeenCalled();
  });

  it("reloads the session with the trust flag on reload", async () => {
    const { handler, session } = makeSetup();
    const spy = vi.spyOn(session, "reload");
    await handler.handleResourcesDiscover({ reason: "reload" }, makeCtx());
    expect(spy).toHaveBeenCalledWith(true);
  });

  it("withholds the project scope and warns on an untrusted reload", async () => {
    const ctx = makeCtx({
      cwd: "/proj",
      isProjectTrusted: vi.fn<() => boolean>().mockReturnValue(false),
    });
    const { handler, session, logger } = makeSetup();
    const spy = vi.spyOn(session, "reload");
    await handler.handleResourcesDiscover({ reason: "reload" }, ctx);
    expect(spy).toHaveBeenCalledWith(false);
    expect(logger.warn).toHaveBeenCalledWith(UNTRUSTED_PROJECT_MESSAGE);
    expect(logger.review).toHaveBeenCalledWith("project_trust.skipped", {
      cwd: "/proj",
      phase: "resources_discover",
    });
  });

  it("writes lifecycle.reload debug log on reload", async () => {
    const ctx = makeCtx({ cwd: "/proj" });
    const { handler, session, logger } = makeSetup();
    session.activate(ctx);
    await handler.handleResourcesDiscover({ reason: "reload" }, ctx);
    expect(logger.debug).toHaveBeenCalledWith("lifecycle.reload", {
      triggeredBy: "resources_discover",
      reason: "reload",
      cwd: "/proj",
    });
  });

  it("logs cwd as null when runtimeContext is null on reload", async () => {
    const { handler, logger } = makeSetup();
    await handler.handleResourcesDiscover({ reason: "reload" }, makeCtx());
    expect(logger.debug).toHaveBeenCalledWith("lifecycle.reload", {
      triggeredBy: "resources_discover",
      reason: "reload",
      cwd: null,
    });
  });
});

// ── handleSessionShutdown ──────────────────────────────────────────────────

describe("handleSessionShutdown", () => {
  it("takes the auto-approve indicator down when runtime context is present", async () => {
    const ctx = makeCtx();
    const { handler, session, autoApprove } = makeSetup();
    session.activate(ctx);
    await handler.handleSessionShutdown();
    expect(autoApprove.clearStatus).toHaveBeenCalledWith(ctx);
  });

  it("ends unrestricted mode with the runtime context when one is present", async () => {
    const ctx = makeCtx();
    const { handler, session, unrestricted } = makeSetup();
    session.activate(ctx);
    await handler.handleSessionShutdown();
    expect(unrestricted.end).toHaveBeenCalledExactlyOnceWith(ctx);
  });

  it("still ends unrestricted mode when there is no runtime context", async () => {
    const { handler, unrestricted } = makeSetup();
    await handler.handleSessionShutdown();
    expect(unrestricted.end).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("does not throw when runtime context is null", async () => {
    const { handler } = makeSetup();
    await expect(handler.handleSessionShutdown()).resolves.not.toThrow();
  });

  it("calls shutdown on the session", async () => {
    const { handler, session } = makeSetup();
    const spy = vi.spyOn(session, "shutdown");
    await handler.handleSessionShutdown();
    expect(spy).toHaveBeenCalledOnce();
  });

  it("calls serviceLifecycle.teardown", async () => {
    const { handler, serviceLifecycle } = makeSetup();
    await handler.handleSessionShutdown();
    expect(serviceLifecycle.teardown).toHaveBeenCalledOnce();
  });

  it("writes the decision-audit summary to the logger", async () => {
    const { handler, audit, logger } = makeSetup();
    await handler.handleSessionShutdown();
    expect(audit.writeSummary).toHaveBeenCalledWith(logger);
  });

  it("releases every ask still waiting for an answer", async () => {
    const { handler, dialogs } = makeSetup();
    await handler.handleSessionShutdown();
    expect(dialogs.releaseAll).toHaveBeenCalledWith(SESSION_ENDED_REASON);
  });

  it("releases pending asks before shutting the session down", async () => {
    const { handler, session, dialogs } = makeSetup();
    const order: string[] = [];
    dialogs.releaseAll.mockImplementation(() => {
      order.push("release");
    });
    vi.spyOn(session, "shutdown").mockImplementation(() => {
      order.push("shutdown");
    });

    await handler.handleSessionShutdown();

    // A drain awaiting a forwarded ask can only write its response once that
    // ask is settled, and shutdown stops the forwarding lifecycle.
    expect(order).toEqual(["release", "shutdown"]);
  });
});
