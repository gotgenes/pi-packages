import { describe, expect, it } from "vitest";

import { findLongEntries, run } from "../../scripts/lint/module-tree.mjs";
import { memoryIo } from "../helpers/memory-io.mjs";

const PATH = "docs/architecture.md";

/** @param {number} length */
function entryOfLength(length) {
  return "│   ├── a.ts  ".padEnd(length, "x");
}

/** @param {string[]} entries */
function documentWithTree(entries) {
  return [
    "# Architecture",
    "",
    "## Module structure",
    "",
    "```text",
    ...entries,
    "```",
    "",
    "## Afterwards",
    "",
  ].join("\n");
}

describe("findLongEntries", () => {
  it("accepts an entry of exactly 160 characters", () => {
    expect(findLongEntries(documentWithTree([entryOfLength(160)]))).toEqual([]);
  });

  it("reports an entry of 161 characters with its line and length", () => {
    expect(
      findLongEntries(documentWithTree(["src/", entryOfLength(161)])),
    ).toEqual([{ line: 7, length: 161 }]);
  });

  it("counts an astral character once", () => {
    const entry = `${entryOfLength(159)}\u{1F600}`;
    expect(findLongEntries(documentWithTree([entry]))).toEqual([]);
  });

  it("reports every long entry in reading order", () => {
    const document = documentWithTree([
      entryOfLength(200),
      entryOfLength(10),
      entryOfLength(170),
    ]);
    expect(findLongEntries(document)).toEqual([
      { line: 6, length: 200 },
      { line: 8, length: 170 },
    ]);
  });

  it("ignores a long line outside the tree", () => {
    const document = [
      entryOfLength(300),
      documentWithTree([entryOfLength(20)]),
      entryOfLength(300),
      "```text",
      entryOfLength(300),
      "```",
    ].join("\n");
    expect(findLongEntries(document)).toEqual([]);
  });

  it("finds no tree in a document without the heading", () => {
    expect(
      findLongEntries("# Architecture\n\n```text\nsrc/\n```\n"),
    ).toBeNull();
  });

  it("does not take a later section's fence for the tree", () => {
    const document =
      "## Module structure\n\nProse.\n\n## Afterwards\n\n```text\nsrc/\n```\n";
    expect(findLongEntries(document)).toBeNull();
  });

  it("finds no tree when its fence never closes", () => {
    expect(
      findLongEntries("## Module structure\n\n```text\nsrc/\n"),
    ).toBeNull();
  });
});

describe("run", () => {
  /** @param {string} document */
  const runOver = (document) =>
    run(PATH, memoryIo({ [PATH]: Buffer.from(document) }));

  it("passes silently when every entry fits", () => {
    expect(runOver(documentWithTree([entryOfLength(160)]))).toEqual({
      lines: [],
      exitCode: 0,
    });
  });

  it("names each long entry and says where its text belongs", () => {
    expect(runOver(documentWithTree([entryOfLength(161)]))).toEqual({
      lines: [
        "docs/architecture.md:6: module-tree entry is 161 characters (at most 160)",
        "An entry says what the file is for, in one line.",
        "Move a rule to a `Constraint:` comment in the module's source, or to constraints.md when it spans modules.",
      ],
      exitCode: 1,
    });
  });

  it("fails when there is no tree to check", () => {
    expect(runOver("# Architecture\n")).toEqual({
      lines: [
        "docs/architecture.md: no ```text module tree under `## Module structure`, so there is nothing to check",
      ],
      exitCode: 1,
    });
  });
});
