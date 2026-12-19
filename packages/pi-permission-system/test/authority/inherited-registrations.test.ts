import { describe, expect, it, vi } from "vitest";

import {
  AncestorNodes,
  type NodeIdentity,
  type NodeLocator,
  type ParentChainRegistry,
} from "#src/authority/ancestor-nodes";
import {
  InheritingToolAccessExtractorLookup,
  InheritingToolInputFormatterLookup,
} from "#src/authority/inherited-registrations";
import type { PermissionsService } from "#src/service";
import {
  type ToolAccessExtractor,
  ToolAccessExtractorRegistry,
} from "#src/tool-input/tool-access-extractor-registry";
import {
  type ToolInputFormatter,
  ToolInputFormatterRegistry,
} from "#src/tool-input/tool-input-formatter-registry";
import { makeFakePermissionsService } from "#test/helpers/service-fixtures";

// ── helpers ────────────────────────────────────────────────────────────────

const makeService = makeFakePermissionsService;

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
): NodeLocator<PermissionsService> {
  return (sessionId) => services[sessionId];
}

// ── tests ──────────────────────────────────────────────────────────────────

describe("InheritingToolAccessExtractorLookup", () => {
  const extractor: ToolAccessExtractor = () => "/etc/hosts";

  it("answers this node's own registration as local", () => {
    const local = new ToolAccessExtractorRegistry();
    local.register("ffgrep", extractor);
    const findFirst = vi.fn();
    const lookup = new InheritingToolAccessExtractorLookup(local, {
      findFirst,
    } as unknown as AncestorNodes<PermissionsService>);

    expect(lookup.resolve("ffgrep")).toEqual({ extractor, origin: "local" });
    // A local hit must not reach across the node boundary at all.
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("answers an ancestor's registration as inherited", () => {
    const parent = makeService({
      getToolAccessExtractor: vi.fn().mockReturnValue(extractor),
    });
    const lookup = new InheritingToolAccessExtractorLookup(
      new ToolAccessExtractorRegistry(),
      new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent" }),
        locatorOf({ parent }),
      ),
    );

    expect(lookup.resolve("ffgrep")).toEqual({
      extractor,
      origin: "inherited",
    });
    expect(parent.getToolAccessExtractor).toHaveBeenCalledWith("ffgrep");
  });

  it("answers undefined when neither this node nor an ancestor has one", () => {
    const lookup = new InheritingToolAccessExtractorLookup(
      new ToolAccessExtractorRegistry(),
      new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent" }),
        locatorOf({ parent: makeService() }),
      ),
    );

    expect(lookup.resolve("ffgrep")).toBeUndefined();
  });
});

describe("InheritingToolInputFormatterLookup", () => {
  const formatter: ToolInputFormatter = () => "preview";

  it("answers this node's own registration without consulting an ancestor", () => {
    const local = new ToolInputFormatterRegistry();
    local.register("my-tool", formatter);
    const findFirst = vi.fn();
    const lookup = new InheritingToolInputFormatterLookup(local, {
      findFirst,
    } as unknown as AncestorNodes<PermissionsService>);

    expect(lookup.get("my-tool")).toBe(formatter);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("answers an ancestor's registration", () => {
    const parent = makeService({
      getToolInputFormatter: vi.fn().mockReturnValue(formatter),
    });
    const lookup = new InheritingToolInputFormatterLookup(
      new ToolInputFormatterRegistry(),
      new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent" }),
        locatorOf({ parent }),
      ),
    );

    expect(lookup.get("my-tool")).toBe(formatter);
    expect(parent.getToolInputFormatter).toHaveBeenCalledWith("my-tool");
  });

  it("answers undefined when neither this node nor an ancestor has one", () => {
    const lookup = new InheritingToolInputFormatterLookup(
      new ToolInputFormatterRegistry(),
      new AncestorNodes(
        nodeIdentity("child"),
        registryOf({ child: "parent" }),
        locatorOf({ parent: makeService() }),
      ),
    );

    expect(lookup.get("my-tool")).toBeUndefined();
  });
});
