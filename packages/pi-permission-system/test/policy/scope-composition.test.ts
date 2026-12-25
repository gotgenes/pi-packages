import { describe, expect, it } from "vitest";
import type { ConfigRule } from "#src/policy/rule-suspension";
import { composeScopes } from "#src/policy/scope-composition";
import { SuspendedRules } from "#src/session/suspended-rules";
import type { FlatPermissionConfig } from "#src/types";

describe("composeScopes", () => {
  describe("rule placement", () => {
    it("composes nothing from no scopes", () => {
      expect(composeScopes([]).rules).toEqual([]);
    });

    it("places a later scope's catch-all after an earlier scope's specific pattern", () => {
      const { rules } = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { bash: { "*": "ask", "git *": "allow" } } },
        },
        {
          name: "agent",
          file: "/agents/coder.md",
          config: { permission: { bash: { "*": "deny" } } },
        },
      ]);
      expect(rules).toEqual([
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/global.json" },
        },
        {
          surface: "bash",
          pattern: "*",
          action: "deny",
          origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
        },
      ]);
    });

    it("moves a pattern a later scope redefines to the later scope's position", () => {
      const { rules } = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { bash: { "git *": "ask", "ls *": "allow" } } },
        },
        {
          name: "project",
          file: "/project.json",
          config: { permission: { bash: { "git *": "allow" } } },
        },
      ]);
      expect(rules).toEqual([
        {
          surface: "bash",
          pattern: "ls *",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/global.json" },
        },
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "config", scope: "project", file: "/project.json" },
        },
      ]);
    });

    it("keeps an earlier scope's string catch-all ahead of a later scope's pattern map", () => {
      const { rules } = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { bash: "allow" } },
        },
        {
          name: "project",
          file: "/project.json",
          config: { permission: { bash: { "rm *": "deny" } } },
        },
      ]);
      expect(rules).toEqual([
        {
          surface: "bash",
          pattern: "*",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/global.json" },
        },
        {
          surface: "bash",
          pattern: "rm *",
          action: "deny",
          origin: { layer: "config", scope: "project", file: "/project.json" },
        },
      ]);
    });

    it("places a later scope's string catch-all after an earlier scope's pattern map", () => {
      const { rules } = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { bash: { "git *": "allow" } } },
        },
        {
          name: "project",
          file: "/project.json",
          config: { permission: { bash: "deny" } },
        },
      ]);
      expect(rules).toEqual([
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/global.json" },
        },
        {
          surface: "bash",
          pattern: "*",
          action: "deny",
          origin: { layer: "config", scope: "project", file: "/project.json" },
        },
      ]);
    });

    it("places the scopes in the order given, each rule stamped with its scope and file", () => {
      const { rules } = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { read: "ask" } },
        },
        {
          name: "project-local",
          file: "/project/config.local.json",
          config: { permission: { write: "deny" } },
        },
        {
          name: "agent",
          file: "/agents/coder.md",
          config: { permission: { bash: "deny" } },
        },
        {
          name: "project-agent",
          file: "/project/agents/coder.md",
          config: { permission: { mcp: "allow" } },
        },
      ]);
      expect(rules.map((rule) => [rule.surface, rule.origin])).toEqual([
        ["read", { layer: "config", scope: "global", file: "/global.json" }],
        [
          "write",
          {
            layer: "config",
            scope: "project-local",
            file: "/project/config.local.json",
          },
        ],
        ["bash", { layer: "config", scope: "agent", file: "/agents/coder.md" }],
        [
          "mcp",
          {
            layer: "config",
            scope: "project-agent",
            file: "/project/agents/coder.md",
          },
        ],
      ]);
    });

    it("skips a scope with no permission key", () => {
      const { rules } = composeScopes([
        { name: "global", file: "/global.json", config: {} },
        {
          name: "project",
          file: "/project.json",
          config: { permission: { bash: "allow" } },
        },
      ]);
      expect(rules).toEqual([
        {
          surface: "bash",
          pattern: "*",
          action: "allow",
          origin: { layer: "config", scope: "project", file: "/project.json" },
        },
      ]);
    });

    it("skips a scope with no location", () => {
      const { rules } = composeScopes([
        { name: "project", file: null, config: {} },
        {
          name: "agent",
          file: "/agents/coder.md",
          config: { permission: { bash: "allow" } },
        },
      ]);
      expect(rules).toEqual([
        {
          surface: "bash",
          pattern: "*",
          action: "allow",
          origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
        },
      ]);
    });

    it("expands directional sugar per scope, attributed to the authoring scope", () => {
      const { rules } = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { bash: "ask" } },
        },
        {
          name: "project",
          file: "/project.json",
          config: { permission: { path: { "*": "ask" } } },
        },
      ]);
      expect(rules).toEqual([
        {
          surface: "bash",
          pattern: "*",
          action: "ask",
          origin: { layer: "config", scope: "global", file: "/global.json" },
        },
        {
          surface: "path_read",
          pattern: "*",
          action: "ask",
          origin: { layer: "config", scope: "project", file: "/project.json" },
        },
        {
          surface: "path_write",
          pattern: "*",
          action: "ask",
          origin: { layer: "config", scope: "project", file: "/project.json" },
        },
      ]);
    });
  });

  describe("a shorthand key and its directional keys in one file", () => {
    /** What one file's permission composes to, as surface, pattern, action. */
    function composedFrom(permission: FlatPermissionConfig) {
      return composeScopes([
        { name: "global", file: "/global.json", config: { permission } },
      ]).rules.map(({ surface, pattern, action }) => [
        surface,
        pattern,
        action,
      ]);
    }

    it("keeps a wildcard surface written before the shorthand ahead of it", () => {
      expect(
        composedFrom({ "path_*": { "*": "allow" }, path: { "*": "ask" } }),
      ).toEqual([
        ["path_*", "*", "allow"],
        ["path_read", "*", "ask"],
        ["path_write", "*", "ask"],
      ]);
    });

    it("keeps a wildcard surface written after the shorthand behind it", () => {
      expect(
        composedFrom({ path: { "*": "ask" }, "path_*": { "*": "allow" } }),
      ).toEqual([
        ["path_read", "*", "ask"],
        ["path_write", "*", "ask"],
        ["path_*", "*", "allow"],
      ]);
    });

    it("places the shorthand's entry at a directional key written before it", () => {
      expect(
        composedFrom({
          path_write: { "/x/*": "deny" },
          "path_*": { "*": "allow" },
          path: { "*": "ask" },
        }),
      ).toEqual([
        ["path_write", "*", "ask"],
        ["path_write", "/x/*", "deny"],
        ["path_*", "*", "allow"],
        ["path_read", "*", "ask"],
      ]);
    });

    it("places the directional entries after the shorthand's", () => {
      expect(
        composedFrom({
          path: { "*": "ask", "~/.ssh/*": "deny" },
          path_read: { "~/dev/*": "allow" },
        }),
      ).toEqual([
        ["path_read", "*", "ask"],
        ["path_read", "~/.ssh/*", "deny"],
        ["path_read", "~/dev/*", "allow"],
        ["path_write", "*", "ask"],
        ["path_write", "~/.ssh/*", "deny"],
      ]);
    });

    it("composes the same rules when the two keys are written in the other order", () => {
      expect(
        composedFrom({
          external_directory_read: { "~/dev/*": "allow" },
          external_directory: { "*": "ask" },
        }),
      ).toEqual([
        ["external_directory_read", "*", "ask"],
        ["external_directory_read", "~/dev/*", "allow"],
        ["external_directory_write", "*", "ask"],
      ]);
    });

    it("lists a pattern the directional key redefines once, at that key's position", () => {
      expect(
        composedFrom({
          path: { "*": "ask", "~/.ssh/*": "deny" },
          path_read: { "*": "allow" },
        }),
      ).toEqual([
        ["path_read", "~/.ssh/*", "deny"],
        ["path_read", "*", "allow"],
        ["path_write", "*", "ask"],
        ["path_write", "~/.ssh/*", "deny"],
      ]);
    });

    it("reads a string shorthand as a catch-all beside a directional map", () => {
      expect(
        composedFrom({ path: "ask", path_write: { "~/scratch/*": "allow" } }),
      ).toEqual([
        ["path_read", "*", "ask"],
        ["path_write", "*", "ask"],
        ["path_write", "~/scratch/*", "allow"],
      ]);
    });
  });

  describe("relocated Pi MCP tool keys", () => {
    it("relocates a top-level key within its own scope, ahead of a later scope's mcp rules", () => {
      const { rules } = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { mcp__srv__tool: "allow" } },
        },
        {
          name: "agent",
          file: "/agents/coder.md",
          config: { permission: { mcp: { "*": "deny" } } },
        },
      ]);
      expect(rules).toEqual([
        {
          surface: "mcp__srv__tool",
          pattern: "*",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/global.json" },
        },
        {
          surface: "mcp",
          pattern: "mcp__srv__tool",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/global.json" },
        },
        {
          surface: "mcp",
          pattern: "*",
          action: "deny",
          origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
        },
      ]);
    });

    it("composes the rules as written separately, so a relocated copy never drops a written rule from them", () => {
      const composed = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { mcp: { mcp__srv__x: "allow" } } },
        },
        {
          name: "agent",
          file: "/agents/coder.md",
          config: { permission: { mcp__srv__x: "deny" } },
        },
      ]);
      expect(composed.rules).toEqual([
        {
          surface: "mcp__srv__x",
          pattern: "*",
          action: "deny",
          origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
        },
        {
          surface: "mcp",
          pattern: "mcp__srv__x",
          action: "deny",
          origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
        },
      ]);
      expect(composed.writtenRules).toEqual([
        {
          surface: "mcp",
          pattern: "mcp__srv__x",
          action: "allow",
          origin: { layer: "config", scope: "global", file: "/global.json" },
        },
        {
          surface: "mcp__srv__x",
          pattern: "*",
          action: "deny",
          origin: { layer: "config", scope: "agent", file: "/agents/coder.md" },
        },
      ]);
    });

    it("lists each relocated key in scope order", () => {
      const composed = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { mcp__a__x: "deny" } },
        },
        {
          name: "project",
          file: "/project.json",
          config: { permission: { mcp__b__y: "deny" } },
        },
      ]);
      expect(composed.relocatedMcpToolKeys).toEqual(["mcp__a__x", "mcp__b__y"]);
    });
  });

  describe("suspended rules", () => {
    const GLOBAL = {
      layer: "config",
      scope: "global",
      file: "/global.json",
    } as const;
    const PROJECT = {
      layer: "config",
      scope: "project",
      file: "/project.json",
    } as const;

    /** A global file and a project file, composed with `rules` suspended. */
    function composeSuspending(
      rules: readonly ConfigRule[],
      global: FlatPermissionConfig,
      project: FlatPermissionConfig = {},
    ) {
      const suspension = new SuspendedRules();
      for (const rule of rules) suspension.suspend(rule);
      return composeScopes(
        [
          {
            name: "global",
            file: "/global.json",
            config: { permission: global },
          },
          {
            name: "project",
            file: "/project.json",
            config: { permission: project },
          },
        ],
        suspension,
      );
    }

    it("lists a suspended rule in its place and leaves it out of the rules", () => {
      const rmDeny: ConfigRule = {
        surface: "bash",
        pattern: "rm *",
        action: "deny",
        origin: GLOBAL,
      };

      const composed = composeSuspending([rmDeny], {
        bash: { "*": "allow", "rm *": "deny", "git push *": "ask" },
      });

      const catchAll: ConfigRule = {
        surface: "bash",
        pattern: "*",
        action: "allow",
        origin: GLOBAL,
      };
      const pushAsk: ConfigRule = {
        surface: "bash",
        pattern: "git push *",
        action: "ask",
        origin: GLOBAL,
      };
      expect(composed.entries).toEqual([
        { rule: catchAll, suspended: false },
        { rule: rmDeny, suspended: true },
        { rule: pushAsk, suspended: false },
      ]);
      expect(composed.rules).toEqual([catchAll, pushAsk]);
      expect(composed.writtenRules).toEqual([catchAll, pushAsk]);
    });

    it("brings back the earlier scope's rule a suspended one redefined", () => {
      const projectDeny: ConfigRule = {
        surface: "bash",
        pattern: "git push *",
        action: "deny",
        origin: PROJECT,
      };

      const composed = composeSuspending(
        [projectDeny],
        { bash: { "git push *": "ask" } },
        { bash: { "git push *": "deny" } },
      );

      expect(composed.entries).toEqual([
        {
          rule: {
            surface: "bash",
            pattern: "git push *",
            action: "ask",
            origin: GLOBAL,
          },
          suspended: false,
        },
        { rule: projectDeny, suspended: true },
      ]);
    });

    it("brings back an earlier scope's identical deny, which its own file wrote", () => {
      const deny = {
        surface: "bash",
        pattern: "rm *",
        action: "deny",
      } as const;

      const composed = composeSuspending(
        [{ ...deny, origin: PROJECT }],
        { bash: { "rm *": "deny" } },
        { bash: { "rm *": "deny" } },
      );

      expect(composed.rules).toEqual([{ ...deny, origin: GLOBAL }]);
    });

    it("brings back the shorthand's entry a suspended directional one redefined", () => {
      const writeDeny: ConfigRule = {
        surface: "path_write",
        pattern: "/x/*",
        action: "deny",
        origin: GLOBAL,
      };

      const composed = composeSuspending([writeDeny], {
        path: { "/x/*": "ask" },
        path_write: { "/x/*": "deny" },
      });

      expect(composed.entries).toEqual([
        {
          rule: {
            surface: "path_read",
            pattern: "/x/*",
            action: "ask",
            origin: GLOBAL,
          },
          suspended: false,
        },
        {
          rule: {
            surface: "path_write",
            pattern: "/x/*",
            action: "ask",
            origin: GLOBAL,
          },
          suspended: false,
        },
        { rule: writeDeny, suspended: true },
      ]);
    });

    it("suspends a shorthand's one direction and not the other", () => {
      const composed = composeSuspending(
        [
          {
            surface: "path_write",
            pattern: "/x/*",
            action: "deny",
            origin: GLOBAL,
          },
        ],
        { path: { "/x/*": "deny" } },
      );

      expect(composed.rules).toEqual([
        {
          surface: "path_read",
          pattern: "/x/*",
          action: "deny",
          origin: GLOBAL,
        },
      ]);
    });

    it("suspends together two entries of one file that state the same rule", () => {
      const writeDeny: ConfigRule = {
        surface: "path_write",
        pattern: "/x/*",
        action: "deny",
        origin: GLOBAL,
      };

      const composed = composeSuspending([writeDeny], {
        path: { "/x/*": "deny" },
        path_write: { "/x/*": "deny" },
      });

      expect(composed.entries).toEqual([
        {
          rule: { ...writeDeny, surface: "path_read" },
          suspended: false,
        },
        { rule: writeDeny, suspended: true },
        { rule: writeDeny, suspended: true },
      ]);
    });

    it("drops a suspended rule an active later one redefines", () => {
      const composed = composeSuspending(
        [
          {
            surface: "bash",
            pattern: "rm *",
            action: "deny",
            origin: GLOBAL,
          },
        ],
        { bash: { "rm *": "deny" } },
        { bash: { "rm *": "ask" } },
      );

      expect(composed.entries).toEqual([
        {
          rule: {
            surface: "bash",
            pattern: "rm *",
            action: "ask",
            origin: PROJECT,
          },
          suspended: false,
        },
      ]);
    });

    it("suspends a top-level Pi MCP tool key with its copy, and still reports the key as relocated", () => {
      const key: ConfigRule = {
        surface: "mcp__srv__wipe",
        pattern: "*",
        action: "deny",
        origin: GLOBAL,
      };

      const composed = composeSuspending([key], { mcp__srv__wipe: "deny" });

      expect(composed.entries).toEqual([
        { rule: key, suspended: true },
        {
          rule: { ...key, surface: "mcp", pattern: "mcp__srv__wipe" },
          suspended: true,
        },
      ]);
      expect(composed.rules).toEqual([]);
      expect(composed.relocatedMcpToolKeys).toEqual(["mcp__srv__wipe"]);
    });
  });

  describe("universal fallback", () => {
    it("is absent when no scope sets the universal key", () => {
      const composed = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { bash: "ask" } },
        },
      ]);
      expect(composed.universalFallback).toBeUndefined();
    });

    it("is decided by the last scope that sets it, names that scope's file, and is not a rule", () => {
      const composed = composeScopes([
        {
          name: "global",
          file: "/global.json",
          config: { permission: { "*": "ask", bash: "allow" } },
        },
        {
          name: "project",
          file: "/project.json",
          config: { permission: { "*": "deny" } },
        },
        {
          name: "agent",
          file: "/agents/coder.md",
          config: { permission: { read: "allow" } },
        },
      ]);
      expect(composed.universalFallback).toEqual({
        action: "deny",
        origin: { layer: "default", scope: "project", file: "/project.json" },
      });
      expect(composed.rules.map((rule) => rule.surface)).toEqual([
        "bash",
        "read",
      ]);
    });
  });
});
