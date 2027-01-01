import { describe, expect, it } from "vitest";
import { AgentTypeRegistry, BUILTIN_TOOL_NAMES } from "#src/config/agent-types";
import type { AgentConfig } from "#src/types";
import { makeAgentConfig } from "#test/helpers/make-agent-config";

describe("AgentTypeRegistry", () => {
  function makeRegistry(userAgents: Map<string, AgentConfig> = new Map()): AgentTypeRegistry {
    return new AgentTypeRegistry(() => userAgents);
  }

  describe("construction and reload", () => {
    it("loads default agents on construction", () => {
      const registry = makeRegistry();
      expect(registry.resolveType("general-purpose")).toBe("general-purpose");
      expect(registry.resolveType("Explore")).toBe("Explore");
      expect(registry.resolveType("Plan")).toBe("Plan");
    });

    it("does not call loadUserAgents until construction", () => {
      let callCount = 0;
      const registry = new AgentTypeRegistry(() => {
        callCount++;
        return new Map();
      });
      // constructor calls reload() once
      expect(callCount).toBe(1);
      registry.reload();
      expect(callCount).toBe(2);
    });

    it("reload picks up new agents from loader", () => {
      let userAgents = new Map<string, AgentConfig>();
      const registry = new AgentTypeRegistry(() => userAgents);

      expect(registry.resolveType("auditor")).toBeUndefined();

      userAgents = new Map([["auditor", makeAgentConfig({ name: "auditor" })]]);
      registry.reload();

      expect(registry.resolveType("auditor")).toBe("auditor");
    });

    it("reload clears previous user agents", () => {
      const userAgents = new Map([["auditor", makeAgentConfig({ name: "auditor" })]]);
      const registry = new AgentTypeRegistry(() => userAgents);
      expect(registry.resolveType("auditor")).toBe("auditor");

      userAgents.clear();
      registry.reload();

      expect(registry.resolveType("auditor")).toBeUndefined();
      expect(registry.resolveType("general-purpose")).toBe("general-purpose");
    });
  });

  describe("resolveType", () => {
    it("returns canonical key for exact match", () => {
      const registry = makeRegistry();
      expect(registry.resolveType("Explore")).toBe("Explore");
      expect(registry.resolveType("general-purpose")).toBe("general-purpose");
    });

    it("returns canonical key for case-insensitive match", () => {
      const registry = makeRegistry();
      expect(registry.resolveType("explore")).toBe("Explore");
      expect(registry.resolveType("GENERAL-PURPOSE")).toBe("general-purpose");
    });

    it("returns undefined for unknown type", () => {
      const registry = makeRegistry();
      expect(registry.resolveType("nonexistent")).toBeUndefined();
    });
  });

  describe("names that differ only in case", () => {
    it("replaces a built-in with the user's agent, under the user's spelling", () => {
      const registry = makeRegistry(
        new Map([["explore", makeAgentConfig({ name: "explore", description: "Mine" })]])
      );

      expect(registry.getAvailableTypes()).toEqual(["general-purpose", "explore", "Plan"]);
      expect(registry.resolveType("Explore")).toBe("explore");
      expect(registry.resolveAgentConfig("Explore").description).toBe("Mine");
    });

    it("disables a built-in through the user's agent", () => {
      const registry = makeRegistry(
        new Map([["explore", makeAgentConfig({ name: "explore", enabled: false })]])
      );

      expect(registry.getAvailableTypes()).toEqual(["general-purpose", "Plan"]);
    });

    it("answers an unknown type with the user's General-Purpose", () => {
      const registry = makeRegistry(
        new Map([["General-Purpose", makeAgentConfig({ name: "General-Purpose", description: "Mine" })]])
      );

      expect(registry.resolveAgentConfig("nonexistent").description).toBe("Mine");
    });
  });

  describe("resolveAgentConfig", () => {
    it("returns config for a known enabled type", () => {
      const registry = makeRegistry();
      const config = registry.resolveAgentConfig("Explore");
      expect(config.name).toBe("Explore");
      expect(config.promptMode).toBe("replace");
    });

    it("performs case-insensitive lookup", () => {
      const registry = makeRegistry();
      const config = registry.resolveAgentConfig("explore");
      expect(config.name).toBe("Explore");
    });

    it("falls back to general-purpose for unknown type", () => {
      const registry = makeRegistry();
      const config = registry.resolveAgentConfig("nonexistent");
      expect(config.name).toBe("general-purpose");
    });

    it("returns config for disabled type (no fallback for existing disabled)", () => {
      const registry = makeRegistry(
        new Map([["Plan", makeAgentConfig({ name: "Plan", description: "Disabled", enabled: false })]])
      );
      const config = registry.resolveAgentConfig("Plan");
      expect(config.name).toBe("Plan");
      expect(config.enabled).toBe(false);
    });

    it("returns user-defined agent config", () => {
      const registry = makeRegistry(
        new Map([["auditor", makeAgentConfig({ name: "auditor", description: "Security auditor" })]])
      );
      const config = registry.resolveAgentConfig("auditor");
      expect(config.name).toBe("auditor");
      expect(config.description).toBe("Security auditor");
    });
  });

  describe("getAvailableTypes", () => {
    it("includes all enabled defaults", () => {
      const registry = makeRegistry();
      const types = registry.getAvailableTypes();
      expect(types).toContain("general-purpose");
      expect(types).toContain("Explore");
      expect(types).toContain("Plan");
    });

    it("excludes disabled agents", () => {
      const registry = makeRegistry(
        new Map([["Plan", makeAgentConfig({ name: "Plan", enabled: false })]])
      );
      expect(registry.getAvailableTypes()).not.toContain("Plan");
    });

    it("includes user agents", () => {
      const registry = makeRegistry(
        new Map([["auditor", makeAgentConfig({ name: "auditor" })]])
      );
      expect(registry.getAvailableTypes()).toContain("auditor");
    });
  });

  describe("getDefaultAgentNames", () => {
    it("returns only default agents", () => {
      const registry = makeRegistry(
        new Map([["auditor", makeAgentConfig({ name: "auditor" })]])
      );
      const names = registry.getDefaultAgentNames();
      expect(names).toContain("general-purpose");
      expect(names).toContain("Explore");
      expect(names).toContain("Plan");
      expect(names).not.toContain("auditor");
    });
  });

  describe("getUserAgentNames", () => {
    it("returns only user agents", () => {
      const registry = makeRegistry(
        new Map([
          ["auditor", makeAgentConfig({ name: "auditor" })],
          ["reviewer", makeAgentConfig({ name: "reviewer" })],
        ])
      );
      const names = registry.getUserAgentNames();
      expect(names).toEqual(["auditor", "reviewer"]);
      expect(names).not.toContain("general-purpose");
    });
  });

  describe("spawnRefusal", () => {
    it("is undefined for an enabled agent", () => {
      const registry = makeRegistry();
      expect(registry.spawnRefusal("general-purpose")).toBeUndefined();
      expect(registry.spawnRefusal("explore")).toBeUndefined();
    });

    it("says a disabled agent is disabled, in the agent's own spelling", () => {
      const registry = makeRegistry(
        new Map([["Plan", makeAgentConfig({ name: "Plan", enabled: false })]])
      );
      expect(registry.spawnRefusal("plan")).toBe('Agent type "Plan" is disabled');
    });

    it("is undefined for a name no agent answers to", () => {
      const registry = makeRegistry();
      expect(registry.spawnRefusal("nonexistent")).toBeUndefined();
      expect(registry.spawnRefusal("")).toBeUndefined();
    });
  });

  describe("agents whose files could not be loaded", () => {
    function brokenConfig(name: string): AgentConfig {
      return makeAgentConfig({
        name,
        toolNames: [],
        systemPrompt: "",
        enabled: false,
        loadProblem: { path: `/agents/${name}.md`, reason: "the reason" },
      });
    }

    it.for(["reviewer", "Explore"])("refuses %s, naming the file and the reason", (name) => {
      const registry = makeRegistry(new Map([[name, brokenConfig(name)]]));

      expect(registry.spawnRefusal(name)).toBe(
        `Agent type "${name}" is unavailable: /agents/${name}.md could not be loaded: the reason`,
      );
      expect(registry.getToolNamesForType(name, ["read", "bash"])).toEqual([]);
    });

    it("lists one failure per agent, and none for a disabled or healthy one", () => {
      const registry = makeRegistry(
        new Map([
          ["reviewer", brokenConfig("reviewer")],
          ["healthy", makeAgentConfig({ name: "healthy" })],
          ["plan", makeAgentConfig({ name: "Plan", enabled: false })],
          ["explore", brokenConfig("Explore")],
        ])
      );

      expect(registry.loadFailures()).toEqual([
        'Agent type "Explore" is unavailable: /agents/Explore.md could not be loaded: the reason',
        'Agent type "reviewer" is unavailable: /agents/reviewer.md could not be loaded: the reason',
      ]);
    });
  });

  describe("getToolNamesForType", () => {
    const PARENT_TOOLS = ["read", "bash", "edit", "write"];

    it("returns all built-in tools for general-purpose", () => {
      const registry = makeRegistry();
      const names = registry.getToolNamesForType("general-purpose", PARENT_TOOLS);
      expect(names).toEqual(BUILTIN_TOOL_NAMES);
    });

    it("returns restricted tools for Explore", () => {
      const registry = makeRegistry();
      const names = registry.getToolNamesForType("Explore", PARENT_TOOLS);
      expect(names).toEqual(["read", "bash", "grep", "find", "ls"]);
    });

    it("returns custom tool names for user agent", () => {
      const registry = makeRegistry(
        new Map([["auditor", makeAgentConfig({ name: "auditor", toolNames: ["read", "grep"] })]])
      );
      expect(registry.getToolNamesForType("auditor", PARENT_TOOLS)).toEqual(["read", "grep"]);
    });

    it("returns BUILTIN_TOOL_NAMES for unknown type", () => {
      const registry = makeRegistry();
      const names = registry.getToolNamesForType("nonexistent", PARENT_TOOLS);
      expect(names).toEqual(BUILTIN_TOOL_NAMES);
    });

    it("returns an empty list for an agent that declared tools: none", () => {
      const registry = makeRegistry(
        new Map([["silent", makeAgentConfig({ name: "silent", toolNames: [] })]])
      );
      expect(registry.getToolNamesForType("silent", PARENT_TOOLS)).toEqual([]);
    });

    it("returns the built-ins for a user agent that declared no tools key", () => {
      const registry = makeRegistry(
        new Map([["unrestricted", makeAgentConfig({ name: "unrestricted", toolNames: undefined })]])
      );
      expect(registry.getToolNamesForType("unrestricted", PARENT_TOOLS)).toEqual(BUILTIN_TOOL_NAMES);
    });

    it("returns a disabled agent's own list rather than the built-ins", () => {
      const registry = makeRegistry(
        new Map([
          ["retired", makeAgentConfig({ name: "retired", toolNames: ["read"], enabled: false })],
        ])
      );
      expect(registry.getToolNamesForType("retired", PARENT_TOOLS)).toEqual(["read"]);
    });

    describe("when the parent uses powershell and not bash", () => {
      const POWERSHELL_PARENT = ["read", "powershell", "edit", "write"];
      const ALL_WITH_POWERSHELL = ["read", "powershell", "edit", "write", "grep", "find", "ls"];

      it.for([
        ["general-purpose", ALL_WITH_POWERSHELL],
        ["Explore", ["read", "powershell", "grep", "find", "ls"]],
        ["Plan", ["read", "powershell", "grep", "find", "ls"]],
        ["nonexistent", ALL_WITH_POWERSHELL],
      ] as const)("gives %s powershell in bash's place", ([type, expected]) => {
        expect(makeRegistry().getToolNamesForType(type, POWERSHELL_PARENT)).toEqual(expected);
      });

      it("gives powershell to a user agent that declared no tools key", () => {
        const registry = makeRegistry(
          new Map([["unrestricted", makeAgentConfig({ name: "unrestricted", toolNames: undefined })]])
        );
        expect(registry.getToolNamesForType("unrestricted", POWERSHELL_PARENT)).toEqual(ALL_WITH_POWERSHELL);
      });

      it.for(["auditor", "Explore"])("keeps the bash that %s's own file names", (name) => {
        const registry = makeRegistry(
          new Map([[name, makeAgentConfig({ name, toolNames: ["read", "bash"] })]])
        );
        expect(registry.getToolNamesForType(name, POWERSHELL_PARENT)).toEqual(["read", "bash"]);
      });

      it("still gives bash to a later child of a parent that uses it", () => {
        const registry = makeRegistry();
        registry.getToolNamesForType("Explore", POWERSHELL_PARENT);
        registry.getToolNamesForType("general-purpose", POWERSHELL_PARENT);

        expect(registry.getToolNamesForType("Plan", PARENT_TOOLS)).toEqual(["read", "bash", "grep", "find", "ls"]);
        expect(registry.getToolNamesForType("general-purpose", PARENT_TOOLS)).toEqual([
          "read", "bash", "edit", "write", "grep", "find", "ls",
        ]);
      });
    });

    it.for([
      ["both shells", ["read", "bash", "powershell"]],
      ["neither shell", ["read", "edit"]],
    ] as const)("keeps bash when the parent uses %s", ([, parentActiveTools]) => {
      expect(makeRegistry().getToolNamesForType("Explore", parentActiveTools)).toEqual([
        "read", "bash", "grep", "find", "ls",
      ]);
    });
  });

  describe("the read-only defaults' prompts", () => {
    it.for(["Explore", "Plan"])("name no particular shell in %s", (type) => {
      const { systemPrompt } = makeRegistry().resolveAgentConfig(type);

      expect(systemPrompt).toContain("Use the shell ONLY for read-only operations");
      expect(systemPrompt).not.toMatch(/\bbash\b/i);
    });
  });

  describe("DEFAULT_AGENT_NAMES static property", () => {
    it("is defined on the class", () => {
      expect(AgentTypeRegistry.DEFAULT_AGENT_NAMES).toBeDefined();
    });

    it("contains the three built-in default names", () => {
      expect(AgentTypeRegistry.DEFAULT_AGENT_NAMES).toEqual(["general-purpose", "Explore", "Plan"]);
    });

    it("is no longer exported from types.ts", async () => {
      // DEFAULT_AGENT_NAMES was moved to AgentTypeRegistry; it must NOT appear
      // as a named export from types.ts anymore.
      const typesModule = await import("#src/types");
      expect((typesModule as Record<string, unknown>).DEFAULT_AGENT_NAMES).toBeUndefined();
    });
  });

  describe("instance isolation", () => {
    it("two registries have independent state", () => {
      const r1 = makeRegistry(new Map([["auditor", makeAgentConfig({ name: "auditor" })]]));
      const r2 = makeRegistry();

      expect(r1.resolveType("auditor")).toBe("auditor");
      expect(r2.resolveType("auditor")).toBeUndefined();
    });
  });
});
