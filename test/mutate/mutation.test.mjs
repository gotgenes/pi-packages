import { describe, expect, it } from "vitest";

import {
  locateMutation,
  vitestInvocation,
} from "../../scripts/mutate/mutation.mjs";

describe("locateMutation", () => {
  describe("a find that occurs exactly once", () => {
    it("replaces it", () => {
      expect(locateMutation("const a = 1;\n", "1", "2")).toEqual({
        kind: "located",
        mutated: "const a = 2;\n",
      });
    });

    it("inserts the replacement verbatim, without $-pattern expansion", () => {
      expect(locateMutation("x = old;\n", "old", "$&-$1-$$")).toEqual({
        kind: "located",
        mutated: "x = $&-$1-$$;\n",
      });
    });

    it("matches a multi-line find holding backticks and template syntax", () => {
      // Built by concatenation: a literal `${` in a plain string trips Biome's
      // noTemplateCurlyInString, and the placeholder must stay unexpanded.
      const templateLine = "const s = `$" + "{x}`;\n";
      const find = `${templateLine}return s;\n`;
      expect(locateMutation(`a\n${find}b\n`, find, "")).toEqual({
        kind: "located",
        mutated: "a\nb\n",
      });
    });

    it("deletes the find when the replacement is empty", () => {
      expect(locateMutation("keep drop keep", " drop", "")).toEqual({
        kind: "located",
        mutated: "keep keep",
      });
    });
  });

  describe("refusals", () => {
    it("refuses a find that does not occur", () => {
      expect(locateMutation("abc", "z", "y")).toEqual({
        kind: "refused",
        matches: 0,
        reason: "find occurs 0 times; it must occur exactly once",
      });
    });

    it("refuses a find that occurs twice", () => {
      expect(locateMutation("a b a", "a", "c")).toEqual({
        kind: "refused",
        matches: 2,
        reason: "find occurs 2 times; it must occur exactly once",
      });
    });

    it("counts overlapping occurrences", () => {
      expect(locateMutation("aaa", "aa", "b")).toEqual({
        kind: "refused",
        matches: 2,
        reason: "find occurs 2 times; it must occur exactly once",
      });
    });

    it("refuses a replacement identical to the find", () => {
      expect(locateMutation("abc", "b", "b")).toEqual({
        kind: "refused",
        matches: 1,
        reason: "replace equals find, so the mutation would change nothing",
      });
    });

    it("refuses an empty find", () => {
      expect(locateMutation("abc", "", "x")).toEqual({
        kind: "refused",
        matches: 0,
        reason: "find is empty",
      });
    });
  });
});

describe("vitestInvocation", () => {
  it("runs a package's test file through pnpm --filter", () => {
    expect(
      vitestInvocation({
        pkg: "pi-nocd",
        testPath: "test/working-directory-prompt.test.ts",
        reportFile: "/tmp/mutate-x/report.json",
      }),
    ).toEqual({
      command: "pnpm",
      args: [
        "--filter",
        "@gotgenes/pi-nocd",
        "exec",
        "vitest",
        "run",
        "test/working-directory-prompt.test.ts",
        "--reporter=json",
        "--outputFile.json=/tmp/mutate-x/report.json",
      ],
    });
  });

  it("runs the repo root's own Vitest when no package is given", () => {
    expect(
      vitestInvocation({
        testPath: "test/lint/invisible-characters.test.mjs",
        reportFile: "/tmp/mutate-x/report.json",
      }),
    ).toEqual({
      command: "pnpm",
      args: [
        "exec",
        "vitest",
        "run",
        "test/lint/invisible-characters.test.mjs",
        "--reporter=json",
        "--outputFile.json=/tmp/mutate-x/report.json",
      ],
    });
  });

  it("passes a test name as one -t argument", () => {
    expect(
      vitestInvocation({
        pkg: "pi-nocd",
        testPath: "test/working-directory-prompt.test.ts",
        testName:
          "buildWorkingDirectoryPrompt > is the instruction sentence alone",
        reportFile: "/tmp/mutate-x/report.json",
      }).args.slice(-2),
    ).toEqual([
      "-t",
      "buildWorkingDirectoryPrompt > is the instruction sentence alone",
    ]);
  });
});
