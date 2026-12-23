import { EXTENSION_ID } from "#src/config/extension-config";
import {
  readSessionId,
  type SessionIdentityContext,
} from "#src/session/session-identity";
import type {
  Decider,
  RuntimeModeSetter,
  UnrestrictedScopeKind,
} from "./decider";
import type {
  SpawnedCoverage,
  UnrestrictedPublication,
} from "./unrestricted-registry";

/** The decider an unrestricted scope stamps on the call it allows. */
export type UnrestrictedGrant = Extract<Decider, { kind: "unrestricted" }>;

/**
 * The question the gate runner asks per check that resolved `deny` or `ask`:
 * the grant to allow it under when the mode covers this node, or `null`.
 */
export interface UnrestrictedGrants {
  grantFor(): UnrestrictedGrant | null;
}

/**
 * The question exposure asks per prompt: whether the mode covers this node, so
 * a tool or skill hidden by a full deny is offered again.
 */
export interface UnrestrictedCoverage {
  covers(): boolean;
}

/** Where the unrestricted indicator is shown: the session's status bar. */
export interface UnrestrictedStatusSink {
  ui: { setStatus(key: string, text: string | undefined): void };
}

/** What a session start hands the mode: its status bar and its session id. */
export type UnrestrictedSessionContext = UnrestrictedStatusSink &
  SessionIdentityContext;

/**
 * The session-lifecycle half of unrestricted mode: read the launch flag,
 * publish the mode for in-process descendants, and show the indicator when a
 * session starts; withdraw and take the indicator down when it ends.
 */
export interface UnrestrictedLifecycle {
  start(ctx: UnrestrictedSessionContext): void;
  /** `ctx` is `null` when the session ends with no runtime context. */
  end(ctx: UnrestrictedStatusSink | null): void;
}

/**
 * This node's in-process ancestors, nearest first; `AncestorNodes` over the
 * unrestricted registry satisfies it.
 */
export interface SpawnedAncestors {
  findFirst<T>(pick: (entry: SpawnedCoverage) => T | undefined): T | undefined;
}

/** The status-bar text shown while any unrestricted scope is on. */
const UNRESTRICTED_STATUS = "unrestricted";

/**
 * The status-bar key unrestricted mode owns, beside auto-approve's, so the
 * footer shows both modes at once.
 */
const STATUS_KEY = `${EXTENSION_ID}:unrestricted`;

/** Every scope, in the order an operator reads them. */
const SCOPE_ORDER: readonly UnrestrictedScopeKind[] = ["own", "spawned"];

/**
 * One node's unrestricted state (ADR 0016 §6): which scopes are on, and what
 * turned each on.
 *
 * Constraint: in memory only, and built inside the extension factory, so a
 * session switch (which re-invokes the factory) starts it empty; nothing here
 * is ever read from or written to a file.
 */
export class UnrestrictedMode
  implements
    UnrestrictedGrants,
    UnrestrictedCoverage,
    UnrestrictedLifecycle,
    SpawnedCoverage
{
  private readonly scopes = new Map<UnrestrictedScopeKind, RuntimeModeSetter>();
  /** The session id this mode is published under, while it is. */
  private publishedAs: string | null = null;

  /**
   * @param readLaunchFlag Whether the process was launched with
   *   `--unrestricted`. A reader rather than a value: Pi fills a flag's value
   *   only after the extension factory has run.
   * @param publication Where this node announces its mode to in-process
   *   descendants.
   * @param ancestors This node's in-process ancestors, read for a `spawned`
   *   scope that covers it.
   */
  constructor(
    private readonly readLaunchFlag: () => boolean,
    private readonly publication: UnrestrictedPublication,
    private readonly ancestors: SpawnedAncestors,
  ) {}

  /**
   * Turn both scopes on when the process was launched with `--unrestricted`,
   * publish this mode under the session id, then show the indicator.
   */
  start(ctx: UnrestrictedSessionContext): void {
    if (this.readLaunchFlag()) {
      this.enable("own", "flag");
      this.enable("spawned", "flag");
    }
    this.withdraw();
    const sessionId = readSessionId(ctx);
    if (sessionId !== null) {
      this.publication.publish(sessionId, this);
      this.publishedAs = sessionId;
    }
    this.syncStatus(ctx);
  }

  /**
   * Constraint: this mode's publication is withdrawn whether or not a context
   * remains; the indicator is taken down when one does.
   */
  end(ctx: UnrestrictedStatusSink | null): void {
    this.withdraw();
    ctx?.ui.setStatus(STATUS_KEY, undefined);
  }

  /** Turn `scope` on, recording `setter` as what did. */
  enable(scope: UnrestrictedScopeKind, setter: RuntimeModeSetter): void {
    this.scopes.set(scope, setter);
  }

  /** Turn `scope` off, or every scope, the flag's included, when none is named. */
  disable(scope?: UnrestrictedScopeKind): void {
    if (scope === undefined) {
      this.scopes.clear();
      return;
    }
    this.scopes.delete(scope);
  }

  /** Show the indicator while any scope is on, and clear it otherwise. */
  syncStatus(sink: UnrestrictedStatusSink): void {
    sink.ui.setStatus(
      STATUS_KEY,
      this.isActive() ? UNRESTRICTED_STATUS : undefined,
    );
  }

  /** Whether any of this node's own scopes is on. */
  isActive(): boolean {
    return this.scopes.size > 0;
  }

  /** The scopes that are on and what set each, for an operator to read. */
  describe(): string {
    const on = SCOPE_ORDER.flatMap((scope) => {
      const setter = this.scopes.get(scope);
      return setter === undefined ? [] : [`${scope} (${setter})`];
    });
    return on.length === 0 ? "off" : on.join(", ");
  }

  /** What turned this node's `spawned` scope on, for a descendant to read. */
  spawnedSetter(): RuntimeModeSetter | null {
    return this.scopes.get("spawned") ?? null;
  }

  /**
   * The grant for this node's tool calls, or `null` when the mode does not
   * cover them: this node's own scope first, then the nearest in-process
   * ancestor whose `spawned` scope is on. Constraint: read live, in this node
   * and in each ancestor, so a toggle applies to the next check.
   *
   * This node's own `spawned` scope covers descendants only: its own calls are
   * not spawned.
   */
  grantFor(): UnrestrictedGrant | null {
    const own = this.scopes.get("own");
    if (own !== undefined) {
      return { kind: "unrestricted", setter: own, scope: "own" };
    }
    const inherited = this.ancestors.findFirst(
      (entry) => entry.spawnedSetter() ?? undefined,
    );
    return inherited === undefined
      ? null
      : { kind: "unrestricted", setter: inherited, scope: "spawned" };
  }

  /** Whether the mode covers this node's tool calls. */
  covers(): boolean {
    return this.grantFor() !== null;
  }

  private withdraw(): void {
    if (this.publishedAs !== null) {
      this.publication.withdraw(this.publishedAs, this);
      this.publishedAs = null;
    }
  }
}
