#!/usr/bin/env node
// Rejects an over-long entry in pi-permission-system's module tree.
//
// A tree entry says what a file is for. Rules written there are read by nobody
// who edits the file they bind, and the tree once grew to hold more than a
// hundred of them, so an entry gets one line and a rule goes to the source.
//
// Usage: node scripts/lint/module-tree.mjs
//
// There is no `--fix`: shortening an entry means deciding where its text goes.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ARCHITECTURE_DOCUMENT =
  "packages/pi-permission-system/docs/architecture/architecture.md";
const MAX_ENTRY_LENGTH = 160;
const TREE_HEADING = "## Module structure";

/**
 * Every line of the module tree that is longer than the limit, in reading
 * order, or null when the document has no tree. `length` counts code points.
 *
 * @param {string} text
 * @returns {{line: number, length: number}[] | null}
 */
export function findLongEntries(text) {
  const lines = text.split("\n");
  const tree = locateTree(lines);
  if (tree === null) return null;
  return lines
    .map((line, index) => ({ line: index + 1, length: [...line].length }))
    .slice(tree.start, tree.end)
    .filter(({ length }) => length > MAX_ENTRY_LENGTH);
}

/**
 * @param {string} path
 * @param {{readFile: (path: string) => Buffer}} io
 * @returns {{lines: string[], exitCode: number}}
 */
export function run(path, io) {
  const findings = findLongEntries(io.readFile(path).toString("utf8"));
  if (findings === null) {
    return {
      lines: [
        `${path}: no \`\`\`text module tree under \`${TREE_HEADING}\`, so there is nothing to check`,
      ],
      exitCode: 1,
    };
  }
  if (findings.length === 0) return { lines: [], exitCode: 0 };
  return {
    lines: [
      ...findings.map(
        ({ line, length }) =>
          `${path}:${line}: module-tree entry is ${length} characters (at most ${MAX_ENTRY_LENGTH})`,
      ),
      "An entry says what the file is for, in one line.",
      "Move a rule to a `Constraint:` comment in the module's source, or to constraints.md when it spans modules.",
    ],
    exitCode: 1,
  };
}

/**
 * The half-open line range inside the tree's fence, or null when the heading's
 * own section holds no closed `text` fence.
 *
 * @param {string[]} lines
 * @returns {{start: number, end: number} | null}
 */
function locateTree(lines) {
  const heading = lines.indexOf(TREE_HEADING);
  if (heading === -1) return null;
  const fence = lines.findIndex(
    (line, index) =>
      index > heading && (line === "```text" || line.startsWith("## ")),
  );
  if (fence === -1 || lines[fence] !== "```text") return null;
  const end = lines.indexOf("```", fence);
  return end === -1 ? null : { start: fence + 1, end };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { lines, exitCode } = run(ARCHITECTURE_DOCUMENT, {
    readFile: readFileSync,
  });
  for (const line of lines) console.error(line);
  process.exitCode = exitCode;
}
