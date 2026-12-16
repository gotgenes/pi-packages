import { describe, expect, it } from "vitest";
import { parseAgentFrontmatter } from "#src/config/agent-frontmatter";

describe("parseAgentFrontmatter", () => {
  describe("the frontmatter, read as YAML", () => {
    it("reads a comment-suffixed value without its comment", () => {
      // `docs/configuration.md`'s "locked" example, verbatim.
      const markdown = [
        "---",
        "name: locked",
        "permission:",
        '  "*": deny # any check no rule matches',
        "  bash:",
        '    "*": deny # overrides the global bash patterns too',
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { "*": "deny", bash: { "*": "deny" } } },
        issues: [],
      });
    });

    it("reads a quoted pattern containing a colon", () => {
      const markdown = [
        "---",
        "permission:",
        "  mcp:",
        '    "exa:*": allow',
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { mcp: { "exa:*": "allow" } } },
        issues: [],
      });
    });

    it("reads a flow map", () => {
      const markdown = [
        "---",
        "permission:",
        '  bash: { "git push *": deny }',
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { bash: { "git push *": "deny" } } },
        issues: [],
      });
    });

    it("reads a list root as empty", () => {
      expect(parseAgentFrontmatter("---\n- a\n- b\n---\n")).toStrictEqual({
        config: {},
        issues: [],
      });
    });

    it("reports a duplicate key as a read failure", () => {
      const markdown = [
        "---",
        "permission:",
        "  mcp: allow",
        "  mcp: deny",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          expect.stringMatching(
            /^Failed to read config: Map keys must be unique/,
          ),
        ],
      });
    });

    it("reports an unquoted * key as a read failure", () => {
      const markdown = ["---", "permission:", "  *: deny", "---", ""].join(
        "\n",
      );

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [expect.stringMatching(/^Failed to read config: /)],
      });
    });
  });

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
