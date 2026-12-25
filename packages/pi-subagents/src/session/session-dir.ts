/**
 * session-dir.ts — Subagent session directory derivation and ephemeral temp-dir lifecycle.
 *
 * Subagent sessions are nested under the parent session's basename so they are
 * discoverable via the parent session path without cluttering the main session list.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { debugLog } from "#src/debug";

/**
 * Derive the session directory for a subagent from the parent session file.
 *
 * Layout: `<parent-dir>/<parent-basename>/tasks/`
 *
 * Example:
 *   parent: `~/.pi/agent/sessions/--project--/2026-05-20T12-00-00Z_.jsonl`
 *   result: `~/.pi/agent/sessions/--project--/2026-05-20T12-00-00Z_/tasks`
 *
 * Falls back to a temp directory when the parent session is not persisted
 * (e.g. API/headless mode where the parent uses `SessionManager.inMemory()`).
 */
export function deriveSubagentSessionDir(
  parentSessionFile: string | undefined,
  cwd: string,
  fallbackRoot?: string,
): string {
  if (parentSessionFile) {
    const dir = dirname(parentSessionFile);
    const base = basename(parentSessionFile, ".jsonl");
    return join(dir, base, "tasks");
  }

  // Fallback: use a temp directory keyed by uid and cwd (or an explicit per-session
  // root) so different projects don't collide when the parent session is not persisted.
  const encoded = cwd.replace(/[/\\]/g, "-").replace(/^[A-Za-z]:-/, "").replace(/^-+/, "");
  const root = fallbackRoot ?? join(tmpdir(), `pi-subagents-${process.getuid?.() ?? 0}`);
  return join(root, encoded, "tasks");
}

/**
 * Per-session subagent directory resolver.
 *
 * Persisted parent sessions delegate directly without touching the filesystem.
 * Unpersisted (`--no-session`) parents lazily allocate one unique temp root on
 * first child spawn so transcripts stay readable during the run and concurrent
 * headless runs in the same cwd never collide; `cleanup()` removes that tree on
 * `session_shutdown`.
 */
export interface SubagentSessionDirResolver {
  derive(parentSessionFile: string | undefined, cwd: string): string;
  cleanup(): void;
}

/** Create a per-session directory resolver for subagent transcripts. */
export function createSubagentSessionDirResolver(): SubagentSessionDirResolver {
  return new EphemeralSessionDirResolver();
}

class EphemeralSessionDirResolver implements SubagentSessionDirResolver {
  private tempRoot: string | undefined;

  derive(parentSessionFile: string | undefined, cwd: string): string {
    if (parentSessionFile) {
      return deriveSubagentSessionDir(parentSessionFile, cwd);
    }
    this.tempRoot ??= mkdtempSync(join(tmpdir(), "pi-subagents-"));
    return deriveSubagentSessionDir(undefined, cwd, this.tempRoot);
  }

  cleanup(): void {
    const root = this.tempRoot;
    if (!root) return;
    this.tempRoot = undefined;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (err) {
      debugLog("rmSync subagent temp session dir", err);
    }
  }
}
