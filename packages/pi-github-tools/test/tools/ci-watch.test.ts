import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { registerCiWatch } from "#src/tools/ci-watch";

describe("ci_watch tool", () => {
  it("runs in order with the calls beside it, so one placed after it sees the finished run", () => {
    const registerTool = vi.fn<ExtensionAPI["registerTool"]>();

    registerCiWatch({ registerTool } as unknown as ExtensionAPI);

    expect(registerTool).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: "ci_watch",
        executionMode: "sequential",
      }),
    );
  });
});
