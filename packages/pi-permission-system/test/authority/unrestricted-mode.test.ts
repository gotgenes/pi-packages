import { describe, expect, it, vi } from "vitest";
import type { RuntimeModeSetter } from "#src/authority/decider";
import {
  type SpawnedAncestors,
  UnrestrictedMode,
} from "#src/authority/unrestricted-mode";
import type { SpawnedCoverage } from "#src/authority/unrestricted-registry";

const STATUS_KEY = "pi-permission-system:unrestricted";

function makeSessionCtx(sessionId = "node-1") {
  return {
    sessionManager: { getSessionId: () => sessionId },
    ui: { setStatus: vi.fn<(key: string, text?: string) => void>() },
  };
}

/** A walker over a fixed ancestor list, nearest first, like `AncestorNodes`. */
function ancestorsOf(entries: readonly SpawnedCoverage[]): SpawnedAncestors {
  return {
    findFirst<T>(pick: (entry: SpawnedCoverage) => T | undefined) {
      for (const entry of entries) {
        const answer = pick(entry);
        if (answer !== undefined) return answer;
      }
      return undefined;
    },
  };
}

function makePublication() {
  return {
    publish: vi.fn<(sessionId: string, entry: SpawnedCoverage) => void>(),
    withdraw: vi.fn<(sessionId: string, entry: SpawnedCoverage) => void>(),
  };
}

function makeMode(
  options: {
    flag?: boolean;
    ancestors?: readonly SpawnedCoverage[];
    publication?: ReturnType<typeof makePublication>;
  } = {},
): UnrestrictedMode {
  return new UnrestrictedMode(
    () => options.flag ?? false,
    options.publication ?? makePublication(),
    ancestorsOf(options.ancestors ?? []),
  );
}

/** An ancestor whose `spawned` scope answers `setter`. */
function spawnedBy(setter: RuntimeModeSetter | null): SpawnedCoverage {
  return { spawnedSetter: () => setter };
}

describe("UnrestrictedMode", () => {
  describe("start", () => {
    it("turns both scopes on with the flag as setter when launched with --unrestricted", () => {
      const mode = makeMode({ flag: true });
      const sink = makeSessionCtx();

      mode.start(sink);

      expect(mode.describe()).toBe("own (flag), spawned (flag)");
      expect(sink.ui.setStatus).toHaveBeenCalledWith(
        STATUS_KEY,
        "unrestricted",
      );
    });

    it("turns nothing on and shows no indicator without the flag", () => {
      const mode = makeMode();
      const sink = makeSessionCtx();

      mode.start(sink);

      expect(mode.describe()).toBe("off");
      expect(mode.isActive()).toBe(false);
      expect(sink.ui.setStatus).toHaveBeenCalledWith(STATUS_KEY, undefined);
    });
  });

  describe("grantFor", () => {
    it("answers nothing when no scope is on", () => {
      const mode = makeMode();

      expect(mode.grantFor()).toBeNull();
      expect(mode.covers()).toBe(false);
    });

    it("answers an own-scope grant naming its setter when own is on", () => {
      const mode = makeMode();
      mode.enable("own", "command");

      expect(mode.grantFor()).toEqual({
        kind: "unrestricted",
        setter: "command",
        scope: "own",
      });
      expect(mode.covers()).toBe(true);
    });

    it("answers nothing when only spawned is on, since this node's own calls are not spawned", () => {
      const mode = makeMode();
      mode.enable("spawned", "command");

      expect(mode.grantFor()).toBeNull();
      expect(mode.covers()).toBe(false);
      expect(mode.isActive()).toBe(true);
    });

    it("follows a toggle made after start on the next call", () => {
      const mode = makeMode();
      mode.start(makeSessionCtx());
      expect(mode.grantFor()).toBeNull();

      mode.enable("own", "command");
      expect(mode.grantFor()).toEqual({
        kind: "unrestricted",
        setter: "command",
        scope: "own",
      });

      mode.disable("own");
      expect(mode.grantFor()).toBeNull();
    });
  });

  describe("disable", () => {
    it("clears every scope, the flag's included, when none is named", () => {
      const mode = makeMode({ flag: true });
      mode.start(makeSessionCtx());

      mode.disable();

      expect(mode.describe()).toBe("off");
      expect(mode.grantFor()).toBeNull();
    });

    it("leaves spawned on when only own is named", () => {
      const mode = makeMode({ flag: true });
      mode.start(makeSessionCtx());

      mode.disable("own");

      expect(mode.describe()).toBe("spawned (flag)");
    });
  });

  describe("syncStatus", () => {
    it("shows the indicator while a scope is on and clears it once none is", () => {
      const mode = makeMode();
      const sink = makeSessionCtx();

      mode.enable("spawned", "command");
      mode.syncStatus(sink);
      mode.disable();
      mode.syncStatus(sink);

      expect(sink.ui.setStatus.mock.calls).toEqual([
        [STATUS_KEY, "unrestricted"],
        [STATUS_KEY, undefined],
      ]);
    });
  });

  describe("end", () => {
    it("tolerates a shutdown with no runtime context", () => {
      const mode = makeMode({ flag: true });
      mode.start(makeSessionCtx());

      expect(() => {
        mode.end(null);
      }).not.toThrow();
    });

    it("takes the indicator down when a context is present", () => {
      const mode = makeMode({ flag: true });
      mode.start(makeSessionCtx());
      const sink = makeSessionCtx();

      mode.end(sink);

      expect(sink.ui.setStatus).toHaveBeenCalledWith(STATUS_KEY, undefined);
    });
  });
  describe("inherited from an in-process ancestor", () => {
    it("answers a spawned grant naming the ancestor's setter", () => {
      const mode = makeMode({ ancestors: [spawnedBy("command")] });

      expect(mode.grantFor()).toEqual({
        kind: "unrestricted",
        setter: "command",
        scope: "spawned",
      });
      expect(mode.covers()).toBe(true);
    });

    it("prefers this node's own scope to an ancestor's spawned one", () => {
      const mode = makeMode({ ancestors: [spawnedBy("flag")] });
      mode.enable("own", "command");

      expect(mode.grantFor()).toEqual({
        kind: "unrestricted",
        setter: "command",
        scope: "own",
      });
    });

    it("answers nothing for an ancestor whose own scope alone is on", () => {
      const parent = makeMode();
      parent.enable("own", "command");
      const mode = makeMode({ ancestors: [parent] });

      expect(mode.grantFor()).toBeNull();
      expect(mode.covers()).toBe(false);
    });

    it("follows the ancestor's toggle on the next call", () => {
      const parent = makeMode();
      const mode = makeMode({ ancestors: [parent] });

      parent.enable("spawned", "command");
      expect(mode.grantFor()?.scope).toBe("spawned");

      parent.disable("spawned");
      expect(mode.grantFor()).toBeNull();
    });
  });

  describe("spawnedSetter", () => {
    it("answers the setter of the spawned scope only", () => {
      const mode = makeMode();
      mode.enable("own", "command");
      expect(mode.spawnedSetter()).toBeNull();

      mode.enable("spawned", "flag");
      expect(mode.spawnedSetter()).toBe("flag");
    });
  });

  describe("publication", () => {
    it("publishes itself under the session id at start", () => {
      const publication = makePublication();
      const mode = makeMode({ publication });

      mode.start(makeSessionCtx("parent-1"));

      expect(publication.publish).toHaveBeenCalledExactlyOnceWith(
        "parent-1",
        mode,
      );
    });

    it("withdraws what it published at end, with or without a context", () => {
      const publication = makePublication();
      const mode = makeMode({ publication });
      mode.start(makeSessionCtx("parent-1"));

      mode.end(null);

      expect(publication.withdraw).toHaveBeenCalledExactlyOnceWith(
        "parent-1",
        mode,
      );
    });

    it("withdraws nothing at end when it never started", () => {
      const publication = makePublication();
      const mode = makeMode({ publication });

      mode.end(null);

      expect(publication.withdraw).not.toHaveBeenCalled();
    });
  });
});
