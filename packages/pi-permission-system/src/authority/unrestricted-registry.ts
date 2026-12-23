/**
 * unrestricted-registry.ts — Which in-process nodes publish an unrestricted
 * mode, keyed by session id.
 *
 * An in-process subagent inherits its parent's `spawned` scope live: the parent
 * publishes its mode object here, and a child walks its parent links to the
 * first ancestor whose entry covers `spawned`. Constraint: the entry is the one
 * mode fact ADR 0016 §6 admits across a node boundary; it moves no registration
 * and no live authority.
 *
 * Stored on `globalThis` (via `Symbol.for()`) for the same reason the subagent
 * registry is: each session's `ResourceLoader` creates its own jiti instance,
 * so a parent and its in-process child share no module state — only process
 * globals. A child in another process shares neither, so it stays restricted.
 */

import type { RuntimeModeSetter } from "./decider";

/** Process-global key for the shared registry slot. Exported for test teardown. */
export const UNRESTRICTED_SESSION_REGISTRY_KEY = Symbol.for(
  "@gotgenes/pi-permission-system:unrestricted-registry",
);

/** What a descendant reads off an ancestor's published entry. */
export interface SpawnedCoverage {
  /** What turned the ancestor's `spawned` scope on, or `null` while it is off. */
  spawnedSetter(): RuntimeModeSetter | null;
}

/** The publishing half: a node announces and withdraws its own entry. */
export interface UnrestrictedPublication {
  publish(sessionId: string, entry: SpawnedCoverage): void;
  withdraw(sessionId: string, entry: SpawnedCoverage): void;
}

/**
 * Registry of each node's published unrestricted mode.
 *
 * A process-global singleton — obtain it via
 * {@link getUnrestrictedSessionRegistry}, never `new`. It stores the live
 * object, so a toggle in the publishing node needs no re-publication.
 */
export class UnrestrictedSessionRegistry implements UnrestrictedPublication {
  private readonly entries = new Map<string, SpawnedCoverage>();

  publish(sessionId: string, entry: SpawnedCoverage): void {
    this.entries.set(sessionId, entry);
  }

  /**
   * Constraint: removes `sessionId`'s entry only while it is still `entry`, so
   * a superseded `/reload` generation's shutdown cannot evict its successor.
   */
  withdraw(sessionId: string, entry: SpawnedCoverage): void {
    if (this.entries.get(sessionId) === entry) {
      this.entries.delete(sessionId);
    }
  }

  get(sessionId: string): SpawnedCoverage | undefined {
    return this.entries.get(sessionId);
  }
}

/** Return the process-global registry, creating it on first call. */
export function getUnrestrictedSessionRegistry(): UnrestrictedSessionRegistry {
  const store = globalThis as Record<symbol, unknown>;
  const existing = store[UNRESTRICTED_SESSION_REGISTRY_KEY] as
    | UnrestrictedSessionRegistry
    | undefined;
  if (existing) {
    return existing;
  }
  const registry = new UnrestrictedSessionRegistry();
  store[UNRESTRICTED_SESSION_REGISTRY_KEY] = registry;
  return registry;
}
