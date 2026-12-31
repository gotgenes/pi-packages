import { afterEach, beforeEach, expect, test, vi } from "vitest";

const files = vi.hoisted(() => new Map<string, string>());

vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  const mocked = {
    ...actual,
    existsSync: (path: string) => path.startsWith("/project/"),
    readdirSync: () => [...files.keys()],
    readFileSync: (path: string) => files.get(path.slice(path.lastIndexOf("/") + 1)) ?? "",
  };
  return { ...mocked, default: mocked };
});

import { BUILTIN_TOOL_NAMES } from "#src/config/agent-types";
import { loadCustomAgents } from "#src/config/custom-agents";

/**
 * Every combination of the parts below, read through Pi's own `parseFrontmatter`.
 * Each file says `tools: read`, so an agent that loads with every built-in tool
 * lost that line without a word to its author.
 *
 * A bare `---` divider is left out: it closes the block, and the lines below it
 * cannot be told from a prompt.
 */
const BEFORE = ["", "\uFEFF", "\uFEFF\uFEFF", "\n", " ", "\t", "\u200B", " \n"];
const OPENINGS = ["---", "----", "-----", "------"];
const AFTER_OPENING = ["\n", " \n", " ", "\t", "", "x", "x\n", " # agent\n", "\u200B\n"];
const DIVIDERS = ["", "--- # tools\n", "----\n", "-------\n", "---x\n", " ---\n", "# ---\n"];
const CLOSINGS = ["---\n", "--- \n", "----\n", "--- # end\n", "---x\n", " ---\n", ""];
const LINE_ENDINGS = ["\n", "\r\n", "\r"];

function agentFiles(): string[] {
  return BEFORE.flatMap((before) =>
    OPENINGS.flatMap((opening) =>
      AFTER_OPENING.flatMap((after) =>
        DIVIDERS.flatMap((divider) =>
          CLOSINGS.flatMap((closing) =>
            LINE_ENDINGS.flatMap((lineEnding) =>
              [`tools: read\n${divider}`, `description: x\n${divider}tools: read\n`].map((block) =>
                `${before}${opening}${after}${block}${closing}Prompt.`.replaceAll("\n", lineEnding),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

beforeEach(() => {
  files.clear();
});

afterEach(() => {
  files.clear();
});

test("no agent file loads without the tools line it holds", () => {
  for (const [index, text] of agentFiles().entries()) files.set(`${index}.md`, text);

  const loaded = [...loadCustomAgents("/project").values()].filter((agent) => agent.loadProblem === undefined);
  const lostTools = loaded
    .filter((agent) => agent.toolNames?.length === BUILTIN_TOOL_NAMES.length)
    .map((agent) => files.get(`${agent.name}.md`));

  expect(lostTools).toEqual([]);
  // A check that refused every file would pass the assertion above.
  expect(loaded.length).toBeGreaterThan(100);
});
