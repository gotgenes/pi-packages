import { afterEach, describe, expect, it } from "vitest";
import {
  getUnrestrictedSessionRegistry,
  type SpawnedCoverage,
  UNRESTRICTED_SESSION_REGISTRY_KEY,
} from "#src/authority/unrestricted-registry";

function entry(): SpawnedCoverage {
  return { spawnedSetter: () => "command" };
}

afterEach(() => {
  const store = globalThis as Record<symbol, unknown>;
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Symbol-keyed global property
  delete store[UNRESTRICTED_SESSION_REGISTRY_KEY];
});

describe("getUnrestrictedSessionRegistry", () => {
  it("answers one instance across calls", () => {
    expect(getUnrestrictedSessionRegistry()).toBe(
      getUnrestrictedSessionRegistry(),
    );
  });

  it("answers what a session published, and nothing for one that published none", () => {
    const registry = getUnrestrictedSessionRegistry();
    const published = entry();

    registry.publish("parent", published);

    expect(registry.get("parent")).toBe(published);
    expect(registry.get("other")).toBeUndefined();
  });

  describe("withdraw", () => {
    it("removes the entry when the publisher withdraws it", () => {
      const registry = getUnrestrictedSessionRegistry();
      const published = entry();
      registry.publish("parent", published);

      registry.withdraw("parent", published);

      expect(registry.get("parent")).toBeUndefined();
    });

    it("leaves a successor's entry when a superseded instance withdraws", () => {
      // A /reload generation's shutdown runs after its successor published.
      const registry = getUnrestrictedSessionRegistry();
      const superseded = entry();
      const successor = entry();
      registry.publish("parent", superseded);
      registry.publish("parent", successor);

      registry.withdraw("parent", superseded);

      expect(registry.get("parent")).toBe(successor);
    });
  });
});
