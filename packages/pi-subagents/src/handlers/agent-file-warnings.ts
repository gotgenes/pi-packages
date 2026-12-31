/**
 * Tells the operator about each agent file that could not be loaded.
 *
 * The file's agent is refused by name until it is fixed, which only the model
 * sees, so the operator hears about it here: at session start, and when a later
 * `subagent` call rereads the files and finds a new failure.
 */

import { isAbsolute } from "node:path";

/** Narrow registry interface: one sentence per agent whose file could not be loaded. */
interface LoadFailureSource {
  loadFailures(): readonly string[];
}

/** Minimal context shape: where to warn, and whose session this is. */
export interface AgentFileWarningContext {
  readonly hasUI: boolean;
  readonly ui: { notify(message: string, type: "warning"): void };
  readonly sessionManager: { getHeader(): { readonly parentSession?: string } | null };
}

/**
 * Reports each load failure once, for as long as it lasts.
 *
 * What was reported is replaced on every report, so a file that is fixed and
 * breaks again is reported again.
 */
export class AgentFileWarnings {
  private reported: ReadonlySet<string> = new Set();

  constructor(
    private readonly registry: LoadFailureSource,
    private readonly warnOnStderr: (message: string) => void,
  ) {}

  report(ctx: AgentFileWarningContext): void {
    const failures = this.registry.loadFailures();
    for (const failure of failures) {
      if (!this.reported.has(failure)) this.send(failure, ctx);
    }
    this.reported = new Set(failures);
  }

  /** A child stays silent: its parent already warned, and its stderr would draw over the parent's screen. */
  private send(failure: string, ctx: AgentFileWarningContext): void {
    if (ctx.hasUI) {
      ctx.ui.notify(failure, "warning");
    } else if (!isSubagentSession(ctx)) {
      this.warnOnStderr(`[pi-subagents] ${failure}`);
    }
  }
}

/**
 * Whether this is a subagent's own session.
 *
 * Constraint: `createSubagentSession` stores the parent's session ID in the
 * child's header, where Pi stores a file path for a fork. Pi allows no path
 * separator in a session ID, so an absolute path is always a fork's.
 */
function isSubagentSession(ctx: AgentFileWarningContext): boolean {
  const parent = ctx.sessionManager.getHeader()?.parentSession;
  return parent !== undefined && !isAbsolute(parent);
}
