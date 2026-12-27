/**
 * Acceptance: a path rule judges a typed path with its `..` segments resolved,
 * so an allow on a directory does not cover a path that leaves it.
 *
 * Exercised through the real parse, resolver, session layer, and runner, with a
 * human who refuses every ask, so a call an allow covers runs and any other is
 * blocked.
 */

import { describe, expect, it, vi } from "vitest";

import type { AskEscalator } from "#src/authority/authorizer-selection";
import { ToolCallGatePipeline } from "#src/handlers/gates/tool-call-gate-pipeline";
import { posixPathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import { PermissionResolver } from "#src/policy/permission-resolver";
import { SessionRules } from "#src/session/session-rules";
import { DECIDED_BY_HUMAN } from "#test/helpers/decision-fixtures";
import {
  makeGateInputs,
  makeGateRunner,
  makeTcc,
} from "#test/helpers/gate-fixtures";
import { createInMemoryGlobalManager } from "#test/helpers/manager-harness";

type Permission = Parameters<
  typeof createInMemoryGlobalManager
>[0]["permission"];

const cwd = "/projects/my-app";

function gateOver(permission: Permission, rules = new SessionRules()) {
  const resolver = new PermissionResolver(
    createInMemoryGlobalManager({ permission }),
    rules,
  );
  const { runner } = makeGateRunner({
    resolve: (intent) => resolver.resolve(intent),
    escalate: vi.fn<AskEscalator["escalate"]>().mockResolvedValue({
      approved: false,
      state: "denied",
      decidedBy: DECIDED_BY_HUMAN,
    }),
  });
  const pipeline = new ToolCallGatePipeline(
    resolver,
    makeGateInputs({
      getPathNormalizer: () => new PathNormalizer(posixPathFlavor, cwd),
    }),
  );
  const actionOf = async (toolName: string, input: Record<string, unknown>) =>
    (await pipeline.evaluate(makeTcc({ toolName, input, cwd }), runner)).action;
  return {
    bash: (command: string) => actionOf("bash", { command }),
    extensionTool: (path: string) => actionOf("my_extension_tool", { path }),
  };
}

describe("a path rule judges a typed path with its `..` resolved", () => {
  describe("an external_directory allow on /tmp/*", () => {
    const permission: Permission = {
      "*": "allow",
      external_directory: { "*": "ask", "/tmp/*": "allow" },
    };

    it.each([
      ["cat /tmp/../etc/passwd", "block"],
      ["cat /tmp/a/../x", "allow"],
      ["cat /tmp/x", "allow"],
    ])("bash: %s is judged %s", async (command, expected) => {
      expect(await gateOver(permission).bash(command)).toBe(expected);
    });

    it.each([
      ["/tmp/../etc/passwd", "block"],
      ["/tmp/a/../x", "allow"],
    ])("an extension tool: %s is judged %s", async (path, expected) => {
      expect(await gateOver(permission).extensionTool(path)).toBe(expected);
    });
  });

  describe("a path allow on src/*", () => {
    const permission: Permission = {
      "*": "allow",
      path: { "*": "ask", "src/*": "allow" },
    };

    it.each([
      ["cat src/../secrets/x", "block"],
      ["cat src/a/../x", "allow"],
    ])("bash: %s is judged %s", async (command, expected) => {
      expect(await gateOver(permission).bash(command)).toBe(expected);
    });

    it.each([
      ["src/../secrets/x", "block"],
      ["src/a/../x", "allow"],
    ])("an extension tool: %s is judged %s", async (path, expected) => {
      expect(await gateOver(permission).extensionTool(path)).toBe(expected);
    });
  });

  it("a path deny on ../other/* still covers a longer spelling of a file there", async () => {
    const gate = gateOver({
      "*": "allow",
      path: { "*": "allow", "../other/*": "deny" },
    });

    expect(await gate.bash("cat ../other/a/../b")).toBe("block");
  });

  describe("a session approval of /tmp/*", () => {
    it.each([
      ["cat /tmp/../etc/passwd", "block"],
      ["cat /tmp/x", "allow"],
    ])("bash: %s is judged %s", async (command, expected) => {
      const rules = new SessionRules();
      rules.approve("external_directory", "/tmp/*", "prompt");
      const gate = gateOver(
        { "*": "allow", external_directory: { "*": "ask" } },
        rules,
      );

      expect(await gate.bash(command)).toBe(expected);
    });
  });
});
