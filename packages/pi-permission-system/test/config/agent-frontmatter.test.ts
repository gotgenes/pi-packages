import { describe, expect, it } from "vitest";
import { parseAgentFrontmatter } from "#src/config/agent-frontmatter";

describe("parseAgentFrontmatter", () => {
  describe("a definition with no permission block", () => {
    it("reads a file with no frontmatter as empty", () => {
      expect(parseAgentFrontmatter("# Coder\n\nWrites code.\n")).toStrictEqual({
        config: {},
        issues: [],
      });
    });

    it("reads frontmatter without a permission key as empty", () => {
      expect(
        parseAgentFrontmatter(
          "---\nname: coder\ndescription: Writes code\n---\n",
        ),
      ).toStrictEqual({ config: {}, issues: [] });
    });
  });

  describe("a permission block", () => {
    it("loads a pattern map", () => {
      const markdown = [
        "---",
        "name: coder",
        "permission:",
        "  bash:",
        '    "git status": allow',
        '    "git push *": deny',
        "  read: ask",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {
          permission: {
            bash: { "git status": "allow", "git push *": "deny" },
            read: "ask",
          },
        },
        issues: [],
      });
    });

    it("loads a deny-with-reason object under a pattern", () => {
      const markdown = [
        "---",
        "permission:",
        "  bash:",
        '    "rm *":',
        "      action: deny",
        "      reason: destructive",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {
          permission: {
            bash: { "rm *": { action: "deny", reason: "destructive" } },
          },
        },
        issues: [],
      });
    });

    it("drops an entry whose action is not a permission state", () => {
      const markdown = [
        "---",
        "permission:",
        "  bash:",
        '    "git status": allow',
        '    "git push *": denny',
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { bash: { "git status": "allow" } } },
        issues: [],
      });
    });
  });
});
