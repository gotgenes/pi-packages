import { describe, expect, it, vi } from "vitest";

import {
  AncestorNodes,
  type NodeIdentity,
  type NodeLocator,
  type ParentChainRegistry,
} from "#src/authority/ancestor-nodes";
import type { PermissionsService } from "#src/service";
import { makeFakePermissionsService } from "#test/helpers/service-fixtures";

// ── helpers ────────────────────────────────────────────────────────────────

const makeService = makeFakePermissionsService;

type PermissionsServiceLocator = NodeLocator<PermissionsService>;

function nodeIdentity(sessionId: string | null): NodeIdentity {
  return { currentSessionId: () => sessionId };
}

/** A registry over a child → parent map, matching the real one's read shape. */
function registryOf(parents: Record<string, string>): ParentChainRegistry {
  return {
    get: (sessionId) =>
      sessionId in parents
        ? { parentSessionId: parents[sessionId] }
        : undefined,
  };
}

function locatorOf(
  services: Record<string, PermissionsService>,
): PermissionsServiceLocator {
  return (sessionId) => services[sessionId];
}

// ── tests ──────────────────────────────────────────────────────────────────

describe("AncestorNodes", () => {
  describe("findFirst", () => {
    it("answers from the immediate parent", () => {
      const parent = makeService();
      const ancestors = new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent" }),
        locatorOf({ parent }),
      );

      expect(
        ancestors.findFirst((s) => (s === parent ? "hit" : undefined)),
      ).toBe("hit");
    });

    it("keeps walking to a grandparent when the parent declines", () => {
      const grandparent = makeService();
      const parent = makeService();
      const ancestors = new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent", parent: "grandparent" }),
        locatorOf({ parent, grandparent }),
      );

      expect(
        ancestors.findFirst((s) => (s === grandparent ? "hit" : undefined)),
      ).toBe("hit");
    });

    it("walks past a hop that published no service", () => {
      // A node with no service still names its own parent in the registry, so
      // an unpublished intermediate must not end the walk.
      const grandparent = makeService();
      const ancestors = new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent", parent: "grandparent" }),
        locatorOf({ grandparent }),
      );

      expect(
        ancestors.findFirst((s) => (s === grandparent ? "hit" : undefined)),
      ).toBe("hit");
    });

    it("answers undefined when this node has no session id", () => {
      const locate = vi.fn<PermissionsServiceLocator>();
      const ancestors = new AncestorNodes(
        nodeIdentity(null),
        registryOf({ child: "parent" }),
        locate,
      );

      expect(ancestors.findFirst(() => "hit")).toBeUndefined();
      expect(locate).not.toHaveBeenCalled();
    });

    it("answers undefined for a root node with no registry entry", () => {
      const locate = vi.fn<PermissionsServiceLocator>();
      const ancestors = new AncestorNodes(
        nodeIdentity("root"),
        registryOf({}),
        locate,
      );

      expect(ancestors.findFirst(() => "hit")).toBeUndefined();
      expect(locate).not.toHaveBeenCalled();
    });

    it("answers undefined when no ancestor answers", () => {
      const ancestors = new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent" }),
        locatorOf({ parent: makeService() }),
      );

      expect(
        ancestors.findFirst((): string | undefined => undefined),
      ).toBeUndefined();
    });

    it("terminates on a cycle in the parent chain", () => {
      const ancestors = new AncestorNodes(
        nodeIdentity("a"),
        registryOf({ a: "b", b: "a" }),
        locatorOf({ a: makeService(), b: makeService() }),
      );

      expect(
        ancestors.findFirst((): string | undefined => undefined),
      ).toBeUndefined();
    });

    it("resolves each hop through the locator rather than caching a service", () => {
      const parent = makeService();
      const locate = vi.fn<PermissionsServiceLocator>().mockReturnValue(parent);
      const ancestors = new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent" }),
        locate,
      );

      ancestors.findFirst(() => "hit");
      ancestors.findFirst(() => "hit");

      expect(locate).toHaveBeenCalledTimes(2);
      expect(locate).toHaveBeenCalledWith("parent");
    });
  });
});
