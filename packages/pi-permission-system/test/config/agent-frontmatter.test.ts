import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { parseAgentFrontmatter } from "#src/config/agent-frontmatter";

/** The `yaml` version a package's manifest asks for. */
function yamlDependencyOf(packageDir: string): string | undefined {
  const manifest = JSON.parse(
    readFileSync(join(packageDir, "package.json"), "utf8"),
  ) as { dependencies?: Record<string, string> };
  return manifest.dependencies?.yaml;
}

it("parses with the exact yaml version Pi does, so both read one tree", () => {
  const own = yamlDependencyOf(join(import.meta.dirname, "..", ".."));

  expect(own).toMatch(/^\d+\.\d+\.\d+$/);
  expect(own).toBe(yamlDependencyOf(getPackageDir()));
});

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

    it("reads a file with a byte order mark and CRLF line endings", () => {
      const markdown = "\uFEFF---\r\npermission:\r\n  bash: deny\r\n---\r\n";

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { bash: "deny" } },
        issues: [],
      });
    });

    it("finds a YAML tag in a file with a byte order mark and CRLF line endings", () => {
      const markdown =
        "\uFEFF---\r\npermission:\r\n  bash:\r\n    !x: allow\r\n---\r\n";

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML tag '!x:' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
      });
    });

    it("finds a YAML tag in a file with CR line endings", () => {
      const markdown = "---\rpermission:\r  bash:\r    !x: allow\r---\r";

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML tag '!x:' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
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

  describe("an unclosed frontmatter", () => {
    // Pi reads a file that opens with `---` and has no later line opening
    // with `---` as having no frontmatter, so its rules would load as none.
    const unclosed = {
      config: {},
      issues: [
        "Failed to read config: the frontmatter opened with '---' has no closing '---'",
      ],
    };

    it.each([
      {
        shape: "a permission block with no closing line",
        markdown:
          "---\nname: coder\npermission:\n  bash: deny\n\nYou write code.\n",
      },
      {
        shape: "a body opening with a thematic break",
        markdown: "---\n\nYou write code.\n",
      },
      {
        shape: "a body opening with a longer thematic break",
        markdown: "----\n\nYou write code.\n",
      },
      {
        shape: "a first line that only starts with ---",
        markdown: "--- title\nYou write code.\n",
      },
      { shape: "a file that is only the opening line", markdown: "---\n" },
      {
        shape: "a file with a byte order mark and CRLF line endings",
        markdown: "\uFEFF---\r\nname: coder\r\npermission:\r\n  bash: deny\r\n",
      },
      {
        shape: "a file with CR line endings",
        markdown: "---\rpermission:\r  bash: deny\r",
      },
    ])("reports $shape as a read failure", ({ markdown }) => {
      expect(parseAgentFrontmatter(markdown)).toStrictEqual(unclosed);
    });

    it("reads a block closed by a line that starts with ---, as Pi does", () => {
      const markdown = "---\npermission:\n  bash: deny\n----\nbody\n";

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { bash: "deny" } },
        issues: [],
      });
    });

    it("reads a closed empty block as no rules", () => {
      expect(parseAgentFrontmatter("---\n---\nbody\n")).toStrictEqual({
        config: {},
        issues: [],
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

  describe("a YAML tag, anchor, or alias in the permission block", () => {
    // YAML strips these markers from the value it hands back, so `!x: allow`
    // as a surface's only pattern would read as a surface-wide allow.
    it("rejects a tag that an unquoted pattern starting with ! becomes", () => {
      const markdown = [
        "---",
        "permission:",
        "  bash:",
        "    !important: allow",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML tag '!important:' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
      });
    });

    it("rejects an anchor that an unquoted pattern starting with & becomes", () => {
      const markdown = [
        "---",
        "permission:",
        "  bash:",
        "    &x: allow",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML anchor '&x:' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
      });
    });

    it("rejects an alias to a value outside the block", () => {
      const markdown = [
        "---",
        "name: &n allow",
        "permission:",
        "  bash: *n",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML alias '*n' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
      });
    });

    it("rejects a permission key written as an alias, reading every marker in the frontmatter", () => {
      const markdown = [
        "---",
        "name: &k permission",
        "*k :",
        "  bash:",
        "    !x: allow",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML anchor '&k' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
          "Invalid config value at 'permission': YAML alias '*k' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
          "Invalid config value at 'permission': YAML tag '!x:' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
      });
    });

    it("rejects an alias key that shadows a literal permission key", () => {
      // Pi's parse keeps the later, alias-spelled block; the tree lookup
      // finds the literal one first.
      const markdown = [
        "---",
        "name: &k permission",
        "permission:",
        "  bash: deny",
        "*k :",
        "  bash:",
        "    !x: allow",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML anchor '&k' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
          "Invalid config value at 'permission': YAML alias '*k' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
          "Invalid config value at 'permission': YAML tag '!x:' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
      });
    });

    it("reads a quoted pattern starting with ! as written", () => {
      const markdown = [
        "---",
        "permission:",
        "  bash:",
        '    "!important": allow',
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { bash: { "!important": "allow" } } },
        issues: [],
      });
    });

    it("rejects a binary key that shadows a literal permission key", () => {
      // The base64 decodes to `permission`: Pi's parse keeps this later block,
      // while the tree lookup finds the literal one.
      const markdown = [
        "---",
        "permission:",
        "  bash: deny",
        "!!binary cGVybWlzc2lvbg==:",
        "  bash:",
        "    !x: allow",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML tag 'tag:yaml.org,2002:binary' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
          "Invalid config value at 'permission': YAML tag '!x:' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
      });
    });

    it("rejects a shadowing key whose block reorders the literal block's patterns", () => {
      // The same entries in another order are another policy: the last
      // matching pattern wins, so this order allows `rm *`.
      const markdown = [
        "---",
        "permission:",
        "  bash:",
        '    "*": allow',
        '    "rm *": deny',
        "!!binary cGVybWlzc2lvbg==:",
        "  bash:",
        '    "rm *": deny',
        '    "*": allow',
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: {},
        issues: [
          "Invalid config value at 'permission': YAML tag 'tag:yaml.org,2002:binary' is not allowed; quote a key or value that starts with '!', '&', or '*'.",
        ],
      });
    });

    it("ignores an alias key outside the block that does not spell permission", () => {
      const markdown = [
        "---",
        "name: &n foo",
        "*n : bar",
        "permission:",
        "  bash: deny",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { bash: "deny" } },
        issues: [],
      });
    });

    it("ignores a tag outside the block", () => {
      const markdown = [
        "---",
        "model: !custom sonnet",
        "permission:",
        "  bash: deny",
        "---",
        "",
      ].join("\n");

      expect(parseAgentFrontmatter(markdown)).toStrictEqual({
        config: { permission: { bash: "deny" } },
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
