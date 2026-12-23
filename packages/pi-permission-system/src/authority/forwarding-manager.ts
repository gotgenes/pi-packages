import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { DebugReviewLogger } from "#src/logging/session-logger";
import type { InboxProcessor } from "./forwarded-request-server";
import { getSessionId } from "./forwarder-context";
import {
  normalizePermissionForwardingSessionId,
  PERMISSION_FORWARDING_POLL_INTERVAL_MS,
} from "./permission-forwarding";
import type { ServingAnnouncer } from "./serving-registry";

/**
 * Narrow interface for the forwarding lifecycle used by `PermissionSession`.
 * `ForwardingManager` satisfies it; tests can provide a plain object mock.
 */
export interface ForwardingController {
  start(ctx: ExtensionContext): void;
  stop(): void;
}

/** Constructor config for {@link ForwardingManager}. */
export interface ForwardingManagerDeps {
  /** Drains this session's forwarded-permission inbox on each tick. */
  forwarder: InboxProcessor;
  /** Publishes that this session is draining its inbox, for forwarding children. */
  serving: ServingAnnouncer;
  logger: DebugReviewLogger;
  /**
   * Whether something on this node answers a forwarded ask without a human:
   * auto-approve covering forwarded asks (ADR 0016 §5). Constraint: read on
   * every `start`, so turning it off stops a headless node serving at its next
   * turn event.
   */
  servesWithoutUI: () => boolean;
}

/**
 * Encapsulates the forwarded-permission polling lifecycle.
 *
 * Owns the timer, current context, and processing-lock state that previously
 * lived as 3 mutable fields on `ExtensionRuntime`. Call `start(ctx)` on each
 * session event that may activate forwarding; call `stop()` on session
 * shutdown.
 *
 * While polling, it publishes the session id it polls to the `ServingAnnouncer`
 * so a forwarding child can tell that someone is draining the inbox it wrote
 * into — and the review log records that id, so a child forwarding to a
 * *different* id is visible as a one-line diff against its
 * `forwarded_permission.request_created` entry (#719).
 *
 * Serving eligibility is `hasUI`, or a node that answers forwarded asks without
 * a human (auto-approve covering them): either way someone here can answer, so
 * it drains its own inbox.
 *
 * Constraint: eligibility does **not** ask whether this process looks like a
 * subagent — a spawner may export a parent-session marker from its own root
 * process so the children it later launches inherit it, which made the root
 * withdraw serving and fail every forwarded ask closed (#907).
 *
 * Constraint: eligibility does not read `AdjudicationRole` either.
 * `PermissionSession.activate` starts forwarding before it updates the
 * authorizer selection, so the role read here would be the last activation's.
 */
export class ForwardingManager {
  private timer: NodeJS.Timeout | null = null;
  private context: ExtensionContext | null = null;
  private processing = false;
  private servingSessionId: string | null = null;

  constructor(private readonly deps: ForwardingManagerDeps) {}

  /**
   * Start polling if `ctx` has UI, or this node answers forwarded asks without
   * one.
   * No-op (timer stays running) if already polling — updates the stored
   * context so the next tick uses the latest session.
   * Stops any existing poll when the context does not qualify for forwarding.
   */
  start(ctx: ExtensionContext): void {
    if (!ctx.hasUI && !this.deps.servesWithoutUI()) {
      this.stop();
      return;
    }
    this.context = ctx;
    this.announceServing(getSessionId(ctx));
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      // Constraint: this stays ahead of the processing guard. A session whose
      // human is deliberating at a forwarded dialog holds `processInbox` open
      // for as long as they take, and it is serving throughout. Refreshing
      // behind the guard would let its announcement decay exactly when it is
      // most demonstrably alive, and every other forwarding child would give up
      // on it.
      this.refreshServing();
      if (!this.context || this.processing) {
        return;
      }
      this.processing = true;
      void this.deps.forwarder.processInbox(this.context).finally(() => {
        this.processing = false;
      });
    }, PERMISSION_FORWARDING_POLL_INTERVAL_MS);
  }

  /** Stop polling and clear all internal state. */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.withdrawServing();
    this.context = null;
    this.processing = false;
  }

  // ── Private methods ────────────────────────────────────────────────

  /**
   * Publish `sessionId` as the served session, replacing any previous one.
   *
   * A no-op when the id is unchanged, since `start` runs on every
   * `before_agent_start`, `input`, and `tool_call` — the announcement must not
   * cost a log line per turn. Also a no-op for an unreachable id: a record
   * under the `"unknown"` sentinel names a session no child can target.
   *
   * Constraint: the old record is withdrawn before the new one is marked.
   * Marking the new id alone would leave two live heartbeats, and a child
   * holding the old id would wait on an inbox nobody drains.
   */
  private announceServing(sessionId: string): void {
    const served = normalizePermissionForwardingSessionId(sessionId);
    if (served === null || this.servingSessionId === served) {
      return;
    }
    this.withdrawServing();
    this.servingSessionId = served;
    this.deps.serving.markServing(served);
    this.deps.logger.review("forwarded_permission.serving_started", {
      sessionId: served,
    });
  }

  /**
   * Re-announce the served session, keeping a decayable channel current.
   *
   * Constraint: the id is re-resolved from the live context rather than trusted
   * from `start`, because a session id can change in place without a turn event
   * and `ForwardedRequestServer.processInbox` reads the live one on every tick.
   * An announcement pinned to the id captured at `start` therefore drifts away
   * from the inbox actually being drained, stranding children on both sides of
   * the change (#907).
   *
   * Constraint: only a change is logged. It is rare and diagnosis-worthy, so it
   * is delegated to {@link announceServing}; the unchanged case never reaches
   * it and stays silent, since four review entries a second would drown the log
   * the announcement exists to make readable.
   */
  private refreshServing(): void {
    if (this.servingSessionId === null || this.context === null) {
      return;
    }
    const liveSessionId = normalizePermissionForwardingSessionId(
      getSessionId(this.context),
    );
    if (liveSessionId !== null && liveSessionId !== this.servingSessionId) {
      this.announceServing(liveSessionId);
      return;
    }
    this.deps.serving.markServing(this.servingSessionId);
  }

  /** Withdraw the published session, if any. */
  private withdrawServing(): void {
    const sessionId = this.servingSessionId;
    if (sessionId === null) {
      return;
    }
    this.servingSessionId = null;
    this.deps.serving.clearServing(sessionId);
    this.deps.logger.review("forwarded_permission.serving_stopped", {
      sessionId,
    });
  }
}
