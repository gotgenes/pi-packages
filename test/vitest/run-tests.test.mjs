import { describe, expect, it } from "vitest";

import { toToolResult } from "../../scripts/vitest/run-tests.mjs";

/**
 * A completed run of one passing file, for a test to change one part of.
 *
 * @param {Record<string, unknown>} changes
 */
function completed(changes) {
  return {
    kind: "completed",
    exitCode: 0,
    unmatchedPaths: [],
    files: ["test/a.test.ts"],
    filesRun: 1,
    tests: { passed: 4, failed: 0, skipped: 0, unfinished: 0 },
    failures: [],
    unhandledErrors: [],
    ...changes,
  };
}

/** @param {number} n */
function failedTest(n) {
  return {
    kind: "test",
    file: "test/a.test.ts",
    name: `case ${n}`,
    errors: [{ name: "Error", message: `boom ${n}` }],
  };
}

/** @param {number} count */
function numberedLines(count) {
  return Array.from({ length: count }, (_, i) => `line ${i + 1}`);
}

describe("toToolResult", () => {
  describe("a passing run", () => {
    it("is one line", () => {
      expect(toToolResult(completed({}), { pkg: "pi-nocd" })).toEqual({
        text: "passed: 4 tests in 1 file",
        isError: false,
      });
    });

    it("counts what was skipped", () => {
      expect(
        toToolResult(
          completed({
            files: ["test/a.test.ts", "test/b.test.ts"],
            filesRun: 2,
            tests: { passed: 2, failed: 0, skipped: 3, unfinished: 0 },
          }),
          { pkg: "pi-nocd" },
        ),
      ).toEqual({
        text: "passed: 2 tests in 2 files, 3 skipped",
        isError: false,
      });
    });

    it("does not count a file whose every test was skipped", () => {
      expect(
        toToolResult(
          completed({
            files: ["test/a.test.ts", "test/b.test.ts"],
            filesRun: 1,
            tests: { passed: 1, failed: 0, skipped: 6, unfinished: 0 },
          }),
          { pkg: "pi-nocd", testName: "a > is 1" },
        ),
      ).toEqual({
        text: "passed: 1 test in 1 file, 6 skipped",
        isError: false,
      });
    });
  });

  describe("a failing run", () => {
    it("shows each failure's place, message, and diff", () => {
      expect(
        toToolResult(
          completed({
            exitCode: 1,
            files: ["test/a.test.ts", "test/b.test.ts", "test/c.test.ts"],
            filesRun: 2,
            tests: { passed: 2, failed: 1, skipped: 3, unfinished: 0 },
            failures: [
              {
                kind: "suite",
                file: "test/a.test.ts",
                name: "hooked",
                errors: [
                  {
                    name: "Error",
                    message: "hook boom",
                    location: "test/a.test.ts:8",
                  },
                ],
              },
              {
                kind: "test",
                file: "test/a.test.ts",
                name: "outer > compares objects",
                errors: [
                  {
                    name: "AssertionError",
                    message: "expected { a: 1 } to deeply equal { a: 2 }",
                    diff: '  {\n-   "a": 2,\n+   "a": 1,\n  }',
                    location: "test/a.test.ts:4",
                  },
                ],
              },
              {
                kind: "file",
                file: "test/b.test.ts",
                name: "test/b.test.ts",
                errors: [{ name: "Error", message: "cannot load\nthis file" }],
              },
            ],
          }),
          { pkg: "pi-nocd" },
        ),
      ).toEqual({
        text: [
          "failed: 1 of 3 tests failed in 2 files, 2 errors outside a test, 3 skipped",
          "× test/a.test.ts > hooked [suite] (test/a.test.ts:8)",
          "    Error: hook boom",
          "× test/a.test.ts > outer > compares objects (test/a.test.ts:4)",
          "    AssertionError: expected { a: 1 } to deeply equal { a: 2 }",
          "      {",
          '    -   "a": 2,',
          '    +   "a": 1,',
          "      }",
          "× test/b.test.ts [file]",
          "    Error: cannot load",
          "    this file",
        ].join("\n"),
        isError: true,
      });
    });

    it("shows every error of a test that failed more than once", () => {
      expect(
        toToolResult(
          completed({
            exitCode: 1,
            tests: { passed: 0, failed: 1, skipped: 0, unfinished: 0 },
            failures: [
              {
                kind: "test",
                file: "test/a.test.ts",
                name: "soft",
                errors: [
                  {
                    name: "Error",
                    message: "first",
                    location: "test/a.test.ts:4",
                  },
                  {
                    name: "Error",
                    message: "second",
                    location: "test/a.test.ts:5",
                  },
                ],
              },
            ],
          }),
          {},
        ).text,
      ).toBe(
        [
          "failed: 1 of 1 test failed in 1 file",
          "× test/a.test.ts > soft (test/a.test.ts:4)",
          "    Error: first",
          "  also (test/a.test.ts:5)",
          "    Error: second",
        ].join("\n"),
      );
    });

    it("leads with an error that escaped, and counts the tests it left unfinished", () => {
      expect(
        toToolResult(
          completed({
            exitCode: 1,
            tests: { passed: 1, failed: 1, skipped: 0, unfinished: 2 },
            failures: [failedTest(1)],
            unhandledErrors: [
              {
                name: "Error",
                message: "late boom",
                location: "test/a.test.ts:9",
              },
            ],
          }),
          {},
        ),
      ).toEqual({
        text: [
          "failed: 1 of 4 tests failed in 1 file, 1 error outside a test, 2 unfinished",
          "× unhandled error (test/a.test.ts:9)",
          "    Error: late boom",
          "× test/a.test.ts > case 1",
          "    Error: boom 1",
        ].join("\n"),
        isError: true,
      });
    });

    it("gives only the names after the tenth failure", () => {
      const lines = toToolResult(
        completed({
          exitCode: 1,
          tests: { passed: 0, failed: 12, skipped: 0, unfinished: 0 },
          failures: Array.from({ length: 12 }, (_, i) => failedTest(i + 1)),
        }),
        {},
      ).text.split("\n");

      expect(lines.slice(0, 3)).toEqual([
        "failed: 12 of 12 tests failed in 1 file",
        "× test/a.test.ts > case 1",
        "    Error: boom 1",
      ]);
      expect(lines.slice(-5)).toEqual([
        "× test/a.test.ts > case 10",
        "    Error: boom 10",
        "and 2 more, by name only:",
        "× test/a.test.ts > case 11",
        "× test/a.test.ts > case 12",
      ]);
    });

    describe("a long message or diff", () => {
      /** @param {{ message: string, diff?: string }} error */
      function textFor(error) {
        return toToolResult(
          completed({
            exitCode: 1,
            tests: { passed: 0, failed: 1, skipped: 0, unfinished: 0 },
            failures: [
              {
                kind: "test",
                file: "test/a.test.ts",
                name: "long",
                errors: [{ name: "Error", ...error }],
              },
            ],
          }),
          {},
        ).text.split("\n");
      }
      const HEADER = [
        "failed: 1 of 1 test failed in 1 file",
        "× test/a.test.ts > long",
      ];

      it("is whole at 40 lines", () => {
        expect(
          textFor({ message: "m", diff: numberedLines(40).join("\n") }),
        ).toEqual([
          ...HEADER,
          "    Error: m",
          ...numberedLines(40).map((line) => `    ${line}`),
        ]);
      });

      it("is cut after 40 lines, saying how many are missing", () => {
        expect(
          textFor({
            message: numberedLines(41).join("\n"),
            diff: numberedLines(43).join("\n"),
          }),
        ).toEqual([
          ...HEADER,
          "    Error: line 1",
          ...numberedLines(40)
            .slice(1)
            .map((line) => `    ${line}`),
          "    … 1 more line; run Vitest in bash to see everything",
          ...numberedLines(40).map((line) => `    ${line}`),
          "    … 3 more lines; run Vitest in bash to see everything",
        ]);
      });
    });
  });

  describe("a run that did not test what was asked", () => {
    it("leads with a path that matched nothing, despite a zero exit", () => {
      expect(
        toToolResult(completed({ unmatchedPaths: ["test/typo.test.ts"] }), {
          pkg: "pi-nocd",
        }),
      ).toEqual({
        text: [
          "failed: no test file matches test/typo.test.ts (paths are relative to packages/pi-nocd)",
          "4 tests passed in 1 file",
        ].join("\n"),
        isError: true,
      });
    });

    it("says nothing else when no path matched", () => {
      expect(
        toToolResult(
          completed({
            exitCode: 1,
            unmatchedPaths: ["test/x.test.mjs", "test/y.test.mjs"],
            files: [],
            tests: { passed: 0, failed: 0, skipped: 0, unfinished: 0 },
          }),
          {},
        ),
      ).toEqual({
        text: "failed: no test file matches test/x.test.mjs, test/y.test.mjs (paths are relative to the repo root)",
        isError: true,
      });
    });

    it("is an error when test_name matched nothing, despite a zero exit", () => {
      expect(
        toToolResult(
          completed({
            tests: { passed: 0, failed: 0, skipped: 4, unfinished: 0 },
          }),
          { pkg: "pi-nocd", testName: "no such" },
        ),
      ).toEqual({
        text: "failed: no test ran, 4 skipped; check test_name",
        isError: true,
      });
    });

    it("does not blame test_name when none was given", () => {
      expect(
        toToolResult(
          completed({
            tests: { passed: 0, failed: 0, skipped: 4, unfinished: 0 },
          }),
          { pkg: "pi-nocd" },
        ),
      ).toEqual({ text: "failed: no test ran, 4 skipped", isError: true });
    });
  });

  it("is an error when the exit fails but the report names no failure", () => {
    expect(toToolResult(completed({ exitCode: 1 }), {})).toEqual({
      text: [
        "failed: exit code 1, but the report names no failure",
        "4 tests passed in 1 file",
      ].join("\n"),
      isError: true,
    });
  });

  it("gives the reason when the run did not happen", () => {
    expect(
      toToolResult(
        {
          kind: "not-run",
          reason:
            'no Vitest report: No projects matched the filters in "/repo"',
        },
        { pkg: "nope" },
      ),
    ).toEqual({
      text: 'failed: no Vitest report: No projects matched the filters in "/repo"',
      isError: true,
    });
  });
});
