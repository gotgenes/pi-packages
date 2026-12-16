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

    it("loads only the block, ignoring the frontmatter's other keys", () => {
      const markdown = [
        "---",
        "name: coder",
        "description: Writes code",
        "tools: [read, bash]",
        "max_turns: 5",
        "permission:",
        "  read: allow",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { read: "allow" } },
        issues: [],
      });
    });
  });

  describe("a malformed permission block", () => {
    it("rejects an entry whose action is not a permission state", () => {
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
        config: {},
        issues: ["Invalid config value at 'permission.bash': Invalid input"],
      });
    });

    it("rejects a block that is not a map", () => {
      expect(
        parseAgentFrontmatter("---\npermission: deny\n---\n"),
      ).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': Invalid input: expected object, received string",
        ],
      });
    });

    it("rejects an empty permission key, which an indentation slip leaves", () => {
      const markdown = ["---", "permission:", "bash: deny", "---", ""].join(
        "\n",
      );

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': Invalid input: expected object, received null",
        ],
      });
    });

    it("rejects a pattern map under the universal fallback", () => {
      const markdown = [
        "---",
        "permission:",
        '  "*":',
        '    "*": deny',
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: ["Invalid config value at 'permission.*': Invalid input"],
      });
    });

    it("rejects a misspelled directional surface", () => {
      const markdown = [
        "---",
        "permission:",
        '  path_wrote: { "*": deny }',
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission.path_wrote': Unknown directional surface key \"path_wrote\". The legal spellings are path_read, path_write, external_directory_read, external_directory_write.",
        ],
      });
    });
  });
});
