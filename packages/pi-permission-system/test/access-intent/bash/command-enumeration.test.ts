import { describe, expect, it } from "vitest";
import {
  collectCommands,
  inlineShellPayloadNode,
} from "#src/access-intent/bash/command-enumeration";
import { WordReader } from "#src/access-intent/bash/node-text";
import {
  type BashReparser,
  getParser,
  type TSNode,
} from "#src/access-intent/bash/parser";
import { ShellVariables } from "#src/access-intent/bash/shell-variable-expansion";

/**
 * Parse a bash snippet, find its first `command` node, and ask what inline-shell
 * payload it carries — as `{ text, startIndex }`, the two facts the log's
 * command masker reads off the node.
 */
async function payloadOf(
  command: string,
): Promise<{ text: string; startIndex: number } | null> {
  const parser = await getParser();
  const tree = parser.parse(command);
  if (!tree) throw new Error("parser.parse returned null");
  try {
    const commandNode = findFirst(tree.rootNode, "command");
    if (!commandNode) throw new Error(`no command node in ${command}`);
    const payload = inlineShellPayloadNode(
      commandNode,
      new WordReader(ShellVariables.UNREBOUND),
    );
    return payload === null
      ? null
      : { text: payload.text, startIndex: payload.startIndex };
  } finally {
    tree.delete();
  }
}

function findFirst(node: TSNode, type: string): TSNode | null {
  if (node.type === type) return node;
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    const found = child ? findFirst(child, type) : null;
    if (found) return found;
  }
  return null;
}

describe("inlineShellPayloadNode", () => {
  describe("a shell or eval running an inline program", () => {
    it.each([
      [`bash -c 'rm -rf /'`, `'rm -rf /'`, 8],
      [`sh -c "ls -la"`, `"ls -la"`, 6],
      [`eval "rm x"`, `"rm x"`, 5],
      [`bash -ec 'make build'`, `'make build'`, 9],
      [`/bin/bash -c 'ls'`, `'ls'`, 13],
      [`bash -c TOKEN=abc`, `TOKEN=abc`, 8],
    ])("names the payload node of %s", async (command, text, startIndex) => {
      await expect(payloadOf(command)).resolves.toEqual({ text, startIndex });
    });

    it("skips a leading assignment prefix, so the index is not shifted by it", async () => {
      await expect(
        payloadOf(`TOKEN=outer bash -c 'API_KEY=inner x'`),
      ).resolves.toEqual({ text: `'API_KEY=inner x'`, startIndex: 20 });
    });
  });

  describe("a command carrying no inline program", () => {
    it.each([
      [`ls -la`, "an ordinary command"],
      [`sudo ls`, "an indirection wrapper hides no payload"],
      [`python3 -c 'print(1)'`, "an interpreter is not a shell"],
      [`node -e 'x'`, "an interpreter is not a shell"],
      [`bash script.sh`, "a shell running a script file"],
      [`bash --help`, "a long option is not a -c cluster"],
      [`bash -c`, "the payload position is vacant"],
      [`eval`, "the payload position is vacant"],
    ])("answers null for %s (%s)", async (command) => {
      await expect(payloadOf(command)).resolves.toBeNull();
    });
  });
});

describe("collectCommands: the executed-command trees it re-parses", () => {
  /** Enumerate `command` with `reparser`, releasing the primary tree after. */
  async function enumerate(command: string, reparser: BashReparser) {
    const parser = await getParser();
    const tree = parser.parse(command);
    if (!tree) throw new Error("parser.parse returned null");
    try {
      return collectCommands(
        tree.rootNode,
        new WordReader(ShellVariables.UNREBOUND),
        reparser,
      );
    } finally {
      tree.delete();
    }
  }

  it("deletes every tree before returning", async () => {
    const parser = await getParser();
    let parsed = 0;
    let deleted = 0;
    const counting: BashReparser = {
      parse: (input) => {
        const tree = parser.parse(input);
        if (!tree) return null;
        parsed += 1;
        return {
          rootNode: tree.rootNode,
          delete: () => {
            deleted += 1;
            tree.delete();
          },
        };
      },
    };

    await enumerate("bash -c 'sudo rm x'", counting);

    // `sudo rm x` out of the payload, then `rm x` out of `sudo`.
    expect(parsed).toBe(2);
    expect(deleted).toBe(2);
  });

  it("deletes them even when the walk throws", async () => {
    const parser = await getParser();
    let deleted = 0;
    const throwing: BashReparser = {
      parse: (input) => {
        const tree = parser.parse(input);
        if (!tree) return null;
        return {
          // A root the walk cannot read, standing in for any failure inside it.
          rootNode: {
            get isNamed(): boolean {
              throw new Error("boom");
            },
          } as unknown as TSNode,
          delete: () => {
            deleted += 1;
            tree.delete();
          },
        };
      },
    };

    await expect(enumerate("sudo rm x", throwing)).rejects.toThrow("boom");
    expect(deleted).toBe(1);
  });
});
