/**
 * ancestor-nodes.ts — Walk this node's in-process ancestors, nearest first.
 *
 * The walk reads what each ancestor published, and nothing more: which node
 * spawned which comes from the subagent registry, and what a node published is
 * resolved through the locator the caller supplies. What a lookup may take
 * from an ancestor is the caller's decision, stated in the caller's module.
 *
 * In-process only, by construction: an out-of-process child shares no
 * `globalThis`, so it reaches no ancestor's publication.
 */

/** This node's own session id, or `null` when the host exposes none. */
export interface NodeIdentity {
  currentSessionId(): string | null;
}

/**
 * The read shape {@link AncestorNodes} needs from the subagent registry (ISP):
 * which node spawned the one named by `sessionId`.
 */
export interface ParentChainRegistry {
  get(sessionId: string): { parentSessionId?: string } | undefined;
}

/** Resolves what a node published, by session id. */
export type NodeLocator<TNode> = (sessionId: string) => TNode | undefined;

/**
 * This node's ancestors in the current process, nearest first.
 *
 * Binds the three collaborators the walk needs so each lookup takes one of
 * these rather than repeating them.
 */
export class AncestorNodes<TNode> {
  constructor(
    private readonly node: NodeIdentity,
    private readonly registry: ParentChainRegistry,
    private readonly locate: NodeLocator<TNode>,
  ) {}

  /**
   * The first non-`undefined` answer `pick` gives for an ancestor's
   * publication.
   *
   * The walk is transitive rather than one hop, so in a nested spawn a
   * grandchild reaches past its own parent.
   *
   * Constraint: a hop that published nothing is stepped over rather than ending
   * the walk, since the registry still names that node's own parent.
   *
   * Constraint: each hop is resolved through the locator per call, never
   * cached, so a torn-down node simply stops answering.
   */
  findFirst<T>(pick: (node: TNode) => T | undefined): T | undefined {
    let sessionId = this.node.currentSessionId();
    // Constraint: a node is consulted once, since a malformed chain must not
    // hang a tool call.
    const visited = new Set<string>();

    while (sessionId !== null && !visited.has(sessionId)) {
      visited.add(sessionId);
      const parentSessionId = this.registry.get(sessionId)?.parentSessionId;
      if (parentSessionId === undefined) {
        return undefined;
      }
      const published = this.locate(parentSessionId);
      const answer = published === undefined ? undefined : pick(published);
      if (answer !== undefined) {
        return answer;
      }
      sessionId = parentSessionId;
    }
    return undefined;
  }
}
