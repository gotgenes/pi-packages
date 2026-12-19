import { EXTENSION_ID } from "#src/config/extension-config";
import type {
  Decider,
  RuntimeModeSetter,
  UnrestrictedScopeKind,
} from "./decider";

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

/**
 * The session-lifecycle half of unrestricted mode: read the launch flag and
 * show the indicator when a session starts, and take it down when it ends.
 */
export interface UnrestrictedLifecycle {
  start(ctx: UnrestrictedStatusSink): void;
  /** `ctx` is `null` when the session ends with no runtime context. */
  end(ctx: UnrestrictedStatusSink | null): void;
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
 * In memory only, and built inside the extension factory, so a session switch
 * (which re-invokes the factory) starts it empty; nothing here is ever read
 * from or written to a file.
 */
export class UnrestrictedMode
  implements UnrestrictedGrants, UnrestrictedCoverage, UnrestrictedLifecycle
{
  private readonly scopes = new Map<UnrestrictedScopeKind, RuntimeModeSetter>();

  /**
   * @param readLaunchFlag Whether the process was launched with
   *   `--unrestricted`. A reader rather than a value: Pi fills a flag's value
   *   only after the extension factory has run.
   */
  constructor(private readonly readLaunchFlag: () => boolean) {}

  /**
   * Turn both scopes on when the process was launched with `--unrestricted`,
   * then show the indicator.
   */
  start(ctx: UnrestrictedStatusSink): void {
    if (this.readLaunchFlag()) {
      this.enable("own", "flag");
      this.enable("spawned", "flag");
    }
    this.syncStatus(ctx);
  }

  /** Take the indicator down, when the session ends with a context. */
  end(ctx: UnrestrictedStatusSink | null): void {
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

  /**
   * The grant for this node's tool calls, or `null` when the mode does not
   * cover them. Read live, so a toggle applies to the next check.
   *
   * `spawned` covers descendants only: this node's own calls are not spawned.
   */
  grantFor(): UnrestrictedGrant | null {
    const own = this.scopes.get("own");
    return own === undefined
      ? null
      : { kind: "unrestricted", setter: own, scope: "own" };
  }

  /** Whether the mode covers this node's tool calls. */
  covers(): boolean {
    return this.grantFor() !== null;
  }
}
