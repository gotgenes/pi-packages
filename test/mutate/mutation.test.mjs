import { describe, expect, it } from "vitest";

import {
  classifyRun,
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

describe("classifyRun", () => {
  const ESC = String.fromCodePoint(0x1b);

  /**
   * A Vitest JSON report in the measured shape, reduced to the fields read.
   *
   * @param {{ passed: number, failed: number, pending?: number, testResults?: object[] }} counts
   */
  function report({ passed, failed, pending = 0, testResults = [] }) {
    return JSON.stringify({
      numPassedTests: passed,
      numFailedTests: failed,
      numPendingTests: pending,
      testResults,
    });
  }

  it("reports killed with each failed test's nested name and first message line", () => {
    const reportText = report({
      passed: 3,
      failed: 1,
      testResults: [
        {
          status: "failed",
          message: "",
          assertionResults: [
            {
              ancestorTitles: ["buildWorkingDirectoryPrompt"],
              title: "is the instruction sentence alone",
              status: "failed",
              failureMessages: [
                "AssertionError: expected 'a' to be 'b' // Object.is equality\n    at test.ts:12:3",
              ],
            },
            {
              ancestorTitles: ["buildWorkingDirectoryPrompt"],
              title: "names the path",
              status: "passed",
              failureMessages: [],
            },
          ],
        },
      ],
    });
    expect(
      classifyRun({ code: 1, killed: false, stderr: "", reportText }),
    ).toEqual({
      verdict: "killed",
      testsRun: 4,
      failedTests: [
        {
          name: "buildWorkingDirectoryPrompt > is the instruction sentence alone",
          message:
            "AssertionError: expected 'a' to be 'b' // Object.is equality",
        },
      ],
    });
  });

  it("reports survived when every test that ran passed", () => {
    const reportText = report({ passed: 4, failed: 0 });
    expect(
      classifyRun({ code: 0, killed: false, stderr: "", reportText }),
    ).toEqual({
      verdict: "survived",
      testsRun: 4,
      failedTests: [],
    });
  });

  it("reports no-tests when the run passed with nothing executed", () => {
    const reportText = report({ passed: 0, failed: 0, pending: 4 });
    expect(
      classifyRun({ code: 0, killed: false, stderr: "", reportText }),
    ).toEqual({
      verdict: "no-tests",
      testsRun: 0,
      failedTests: [],
    });
  });

  describe("errored", () => {
    it("when no report was written, despite a zero exit", () => {
      expect(
        classifyRun({
          code: 0,
          killed: false,
          stderr: 'No projects matched the filters in "/repo"\n',
          reportText: undefined,
        }),
      ).toEqual({
        verdict: "errored",
        testsRun: 0,
        failedTests: [],
        detail: 'no Vitest report: No projects matched the filters in "/repo"',
      });
    });

    it("when a suite failed to load and no assertion failed", () => {
      const reportText = report({
        passed: 0,
        failed: 0,
        testResults: [
          {
            status: "failed",
            message: `${ESC}[1mTransform failed with 1 error:\n\n${ESC}[31m[PARSE_ERROR] ${ESC}[0mUnexpected token`,
            assertionResults: [],
          },
        ],
      });
      expect(
        classifyRun({ code: 1, killed: false, stderr: "", reportText }),
      ).toEqual({
        verdict: "errored",
        testsRun: 0,
        failedTests: [],
        detail: "Transform failed with 1 error:",
      });
    });

    it("when the run was terminated", () => {
      const reportText = report({ passed: 4, failed: 0 });
      expect(
        classifyRun({ code: 143, killed: true, stderr: "", reportText }),
      ).toEqual({
        verdict: "errored",
        testsRun: 0,
        failedTests: [],
        detail: "terminated (timeout or abort)",
      });
    });

    it("when the report is not JSON", () => {
      expect(
        classifyRun({
          code: 1,
          killed: false,
          stderr: "",
          reportText: "{trunc",
        }),
      ).toEqual({
        verdict: "errored",
        testsRun: 0,
        failedTests: [],
        detail: "unreadable Vitest report",
      });
    });
  });
});
