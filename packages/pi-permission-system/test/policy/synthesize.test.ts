import { describe, expect, test } from "vitest";
import { posixPathFlavor } from "#src/path/path-flavor";
import type { Rule } from "#src/policy/rule";
import { evaluate } from "#src/policy/rule";
import {
  composeRuleset,
  synthesizeBaseline,
  synthesizeDefaults,
} from "#src/policy/synthesize";

/**
 * The provenance of a config-layer input rule whose test asserts only what the
 * synthesizers and the composer do with its surface, pattern, and action.
 */
const ANY_CONFIG_ORIGIN = {
  origin: { layer: "config", scope: "global", file: "/global.json" },
} as const satisfies Pick<Rule, "origin">;

// ── synthesizeDefaults ─────────────────────────────────────────────────────

describe("synthesizeDefaults", () => {
  test("emits a single universal catch-all rule in the default layer, set by no file", () => {
    const rules = synthesizeDefaults("ask");
    expect(rules).toHaveLength(1);
    expect(rules[0]).toEqual({
      surface: "*",
      pattern: "*",
      action: "ask",
      origin: { layer: "default" },
    });
  });

  test("reflects the supplied PermissionState as the action", () => {
    expect(synthesizeDefaults("allow")[0].action).toBe("allow");
    expect(synthesizeDefaults("deny")[0].action).toBe("deny");
    expect(synthesizeDefaults("ask")[0].action).toBe("ask");
  });

  test("universal rule catches any surface via wildcardMatch", () => {
    const rules = synthesizeDefaults("ask");
    expect(evaluate("read", "*", rules, posixPathFlavor).action).toBe("ask");
    expect(evaluate("bash", "git status", rules, posixPathFlavor).action).toBe(
      "ask",
    );
    expect(
      evaluate("external_directory", "*", rules, posixPathFlavor).action,
    ).toBe("ask");
    expect(evaluate("future_surface", "*", rules, posixPathFlavor).action).toBe(
      "ask",
    );
  });

  test("universal rule is in the default layer", () => {
    const rules = synthesizeDefaults("allow");
    expect(evaluate("read", "*", rules, posixPathFlavor).origin.layer).toBe(
      "default",
    );
  });

  test("universal rule names the policy file that set the universal key", () => {
    const rules = synthesizeDefaults("ask", {
      layer: "default",
      scope: "global",
      file: "/global.json",
    });
    expect(rules[0].origin).toEqual({
      layer: "default",
      scope: "global",
      file: "/global.json",
    });
  });

  test("origin is preserved through evaluate()", () => {
    const rules = synthesizeDefaults("allow", {
      layer: "default",
      scope: "project",
      file: "/project.json",
    });
    const result = evaluate("read", "*", rules, posixPathFlavor);
    expect(result.origin).toEqual({
      layer: "default",
      scope: "project",
      file: "/project.json",
    });
  });
});

// ── synthesizeBaseline ─────────────────────────────────────────────────────

describe("synthesizeBaseline", () => {
  test("returns empty ruleset when config has no mcp allow rules", () => {
    const configRules = [
      {
        surface: "mcp",
        pattern: "*",
        action: "deny" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    expect(synthesizeBaseline(configRules)).toEqual([]);
  });

  test("returns empty ruleset for empty config rules", () => {
    expect(synthesizeBaseline([])).toEqual([]);
  });

  test("synthesizes 5 baseline rules when at least one mcp allow config rule exists", () => {
    const configRules = [
      {
        surface: "mcp",
        pattern: "exa:*",
        action: "allow" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const rules = synthesizeBaseline(configRules);
    expect(rules).toHaveLength(5);
  });

  test("baseline rules are all allows in the baseline layer", () => {
    const configRules = [
      {
        surface: "mcp",
        pattern: "exa:*",
        action: "allow" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const rules = synthesizeBaseline(configRules);
    for (const rule of rules) {
      expect(rule.action).toBe("allow");
      expect(rule.surface).toBe("mcp");
      expect(rule.origin).toEqual({ layer: "baseline" });
    }
  });

  test("baseline rules cover the 5 MCP metadata targets", () => {
    const configRules = [
      {
        surface: "mcp",
        pattern: "exa:*",
        action: "allow" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const rules = synthesizeBaseline(configRules);
    const patterns = rules.map((r) => r.pattern);
    expect(patterns).toContain("mcp_status");
    expect(patterns).toContain("mcp_list");
    expect(patterns).toContain("mcp_search");
    expect(patterns).toContain("mcp_describe");
    expect(patterns).toContain("mcp_connect");
  });

  test("baseline is NOT synthesized when allow rule is on a non-mcp surface", () => {
    const configRules = [
      {
        surface: "bash",
        pattern: "git *",
        action: "allow" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    expect(synthesizeBaseline(configRules)).toEqual([]);
  });

  test("baseline auto-allows mcp_status when an mcp allow rule exists", () => {
    const configRules = [
      {
        surface: "mcp",
        pattern: "exa:*",
        action: "allow" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const rules = synthesizeBaseline(configRules);
    const result = evaluate("mcp", "mcp_status", rules, posixPathFlavor);
    expect(result.action).toBe("allow");
    expect(result.origin).toEqual({ layer: "baseline" });
  });
});

// ── composeRuleset ─────────────────────────────────────────────────────────

describe("composeRuleset", () => {
  test("returns concatenation of all layers in order", () => {
    const defaults = synthesizeDefaults("ask");
    const baseline = synthesizeBaseline([
      {
        surface: "mcp",
        pattern: "exa:*",
        action: "allow",
        ...ANY_CONFIG_ORIGIN,
      },
    ]);
    const config = [
      {
        surface: "bash",
        pattern: "rm -rf *",
        action: "deny" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const composed = composeRuleset(defaults, baseline, config);
    expect(composed.length).toBe(
      defaults.length + baseline.length + config.length,
    );
  });

  test("defaults come first (lowest priority), config comes last (highest priority)", () => {
    const defaults = synthesizeDefaults("ask");
    const config = [
      {
        surface: "bash",
        pattern: "*",
        action: "deny" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const composed = composeRuleset(defaults, [], config);
    const result = evaluate("bash", "echo hello", composed, posixPathFlavor);
    expect(result.action).toBe("deny");
    expect(result.origin.layer).toBe("config");
  });

  test("config beats default for matching patterns", () => {
    const defaults = synthesizeDefaults("ask");
    const config = [
      {
        surface: "read",
        pattern: "*",
        action: "allow" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const composed = composeRuleset(defaults, [], config);
    const result = evaluate("read", "*", composed, posixPathFlavor);
    expect(result.action).toBe("allow");
    expect(result.origin.layer).toBe("config");
  });

  test("baseline beats default but config beats baseline", () => {
    const defaults = synthesizeDefaults("ask");
    const baseline = [
      {
        surface: "mcp",
        pattern: "mcp_status",
        action: "allow" as const,
        origin: { layer: "baseline" as const },
      },
    ];
    const config = [
      {
        surface: "mcp",
        pattern: "mcp_status",
        action: "deny" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const composed = composeRuleset(defaults, baseline, config);
    const result = evaluate("mcp", "mcp_status", composed, posixPathFlavor);
    expect(result.action).toBe("deny");
    expect(result.origin.layer).toBe("config");
  });

  test("config beats baseline for specific patterns", () => {
    const defaults = synthesizeDefaults("ask");
    const baseline = [
      {
        surface: "mcp",
        pattern: "mcp_status",
        action: "allow" as const,
        origin: { layer: "baseline" as const },
      },
    ];
    const config = [
      {
        surface: "mcp",
        pattern: "exa_web_search",
        action: "allow" as const,
        ...ANY_CONFIG_ORIGIN,
      },
    ];
    const composed = composeRuleset(defaults, baseline, config);
    const result = evaluate("mcp", "exa_web_search", composed, posixPathFlavor);
    expect(result.action).toBe("allow");
    expect(result.origin.layer).toBe("config");
  });

  test("handles empty layers gracefully", () => {
    const defaults = synthesizeDefaults("ask");
    const composed = composeRuleset(defaults, [], []);
    expect(composed).toEqual(defaults);
  });
});
