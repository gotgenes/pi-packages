import { describe, expect, it, vi } from "vitest";
import { UnrestrictedMode } from "#src/authority/unrestricted-mode";

const STATUS_KEY = "pi-permission-system:unrestricted";

function makeStatusSink() {
  return { ui: { setStatus: vi.fn<(key: string, text?: string) => void>() } };
}

describe("UnrestrictedMode", () => {
  describe("start", () => {
    it("turns both scopes on with the flag as setter when launched with --unrestricted", () => {
      const mode = new UnrestrictedMode(() => true);
      const sink = makeStatusSink();

      mode.start(sink);

      expect(mode.describe()).toBe("own (flag), spawned (flag)");
      expect(sink.ui.setStatus).toHaveBeenCalledWith(
        STATUS_KEY,
        "unrestricted",
      );
    });

    it("turns nothing on and shows no indicator without the flag", () => {
      const mode = new UnrestrictedMode(() => false);
      const sink = makeStatusSink();

      mode.start(sink);

      expect(mode.describe()).toBe("off");
      expect(mode.isActive()).toBe(false);
      expect(sink.ui.setStatus).toHaveBeenCalledWith(STATUS_KEY, undefined);
    });
  });

  describe("grantFor", () => {
    it("answers nothing when no scope is on", () => {
      const mode = new UnrestrictedMode(() => false);

      expect(mode.grantFor()).toBeNull();
      expect(mode.covers()).toBe(false);
    });

    it("answers an own-scope grant naming its setter when own is on", () => {
      const mode = new UnrestrictedMode(() => false);
      mode.enable("own", "command");

      expect(mode.grantFor()).toEqual({
        kind: "unrestricted",
        setter: "command",
        scope: "own",
      });
      expect(mode.covers()).toBe(true);
    });

    it("answers nothing when only spawned is on, since this node's own calls are not spawned", () => {
      const mode = new UnrestrictedMode(() => false);
      mode.enable("spawned", "command");

      expect(mode.grantFor()).toBeNull();
      expect(mode.covers()).toBe(false);
      expect(mode.isActive()).toBe(true);
    });

    it("follows a toggle made after start on the next call", () => {
      const mode = new UnrestrictedMode(() => false);
      mode.start(makeStatusSink());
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
      const mode = new UnrestrictedMode(() => true);
      mode.start(makeStatusSink());

      mode.disable();

      expect(mode.describe()).toBe("off");
      expect(mode.grantFor()).toBeNull();
    });

    it("leaves spawned on when only own is named", () => {
      const mode = new UnrestrictedMode(() => true);
      mode.start(makeStatusSink());

      mode.disable("own");

      expect(mode.describe()).toBe("spawned (flag)");
    });
  });

  describe("syncStatus", () => {
    it("shows the indicator while a scope is on and clears it once none is", () => {
      const mode = new UnrestrictedMode(() => false);
      const sink = makeStatusSink();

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
      const mode = new UnrestrictedMode(() => true);
      mode.start(makeStatusSink());

      expect(() => {
        mode.end(null);
      }).not.toThrow();
    });

    it("takes the indicator down when a context is present", () => {
      const mode = new UnrestrictedMode(() => true);
      mode.start(makeStatusSink());
      const sink = makeStatusSink();

      mode.end(sink);

      expect(sink.ui.setStatus).toHaveBeenCalledWith(STATUS_KEY, undefined);
    });
  });
});
