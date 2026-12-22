import { describe, expect, it, vi } from "vitest";

import {
  classifyRun,
  judgeRun,
  locateMutation,
  runMutation,
  toToolResult,
} from "../../scripts/mutate/mutation.mjs";
import { memoryIo } from "../helpers/memory-io.mjs";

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

    describe("when the exit is non-zero but no test or suite failed", () => {
      // Measured: an error thrown after every test passed exits 1 with a
      // passing report and, under the JSON reporter, nothing on stderr.
      const reportText = report({
        passed: 2,
        failed: 0,
        testResults: [{ status: "passed", message: "", assertionResults: [] }],
      });

      it("gives stderr's first line", () => {
        expect(
          classifyRun({
            code: 1,
            killed: false,
            stderr: "Error: boom after pass\n    at a.test.mjs:2:3\n",
            reportText,
          }),
        ).toEqual({
          verdict: "errored",
          testsRun: 0,
          failedTests: [],
          detail: "Error: boom after pass",
        });
      });

      it("names the exit code when stderr is empty", () => {
        expect(
          classifyRun({ code: 1, killed: false, stderr: "", reportText }),
        ).toEqual({
          verdict: "errored",
          testsRun: 0,
          failedTests: [],
          detail:
            "exit code 1, but no test or suite failed and stderr is empty",
        });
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

describe("judgeRun", () => {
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
      tests: { passed: 4, failed: 0, skipped: 0, unfinished: 0 },
      failures: [],
      unhandledErrors: [],
      ...changes,
    };
  }

  const FAILED_TEST = {
    kind: "test",
    file: "test/a.test.ts",
    name: "a > is 1",
    errors: [
      {
        name: "AssertionError",
        message: "expected 2 to be 1 // Object.is equality\nmore",
        diff: "- 1\n+ 2",
        location: "test/a.test.ts:4",
      },
    ],
  };
  const FAILED_FILE = {
    kind: "file",
    file: "test/b.test.ts",
    name: "test/b.test.ts",
    errors: [{ name: "Error", message: "Transform failed with 1 error:\n\n[" }],
  };
  const FAILED_SUITE = {
    kind: "suite",
    file: "test/a.test.ts",
    name: "a > hooked",
    errors: [{ name: "Error", message: "hook boom" }],
  };

  describe("killed", () => {
    const KILLED = {
      verdict: "killed",
      testsRun: 4,
      failedTests: [
        {
          name: "a > is 1",
          message: "AssertionError: expected 2 to be 1 // Object.is equality",
        },
      ],
    };

    it("names each failed test with the first line of its error", () => {
      expect(
        judgeRun(
          completed({
            exitCode: 1,
            tests: { passed: 3, failed: 1, skipped: 2, unfinished: 0 },
            failures: [FAILED_TEST],
          }),
        ),
      ).toEqual(KILLED);
    });

    it("lists only the tests when a file and a suite failed too", () => {
      expect(
        judgeRun(
          completed({
            exitCode: 1,
            tests: { passed: 3, failed: 1, skipped: 0, unfinished: 0 },
            failures: [FAILED_FILE, FAILED_SUITE, FAILED_TEST],
          }),
        ),
      ).toEqual(KILLED);
    });
  });

  it("is survived when every test that ran passed", () => {
    expect(
      judgeRun(
        completed({
          tests: { passed: 4, failed: 0, skipped: 3, unfinished: 0 },
        }),
      ),
    ).toEqual({ verdict: "survived", testsRun: 4, failedTests: [] });
  });

  it("is no-tests when the run passed with nothing executed", () => {
    expect(
      judgeRun(
        completed({
          tests: { passed: 0, failed: 0, skipped: 4, unfinished: 0 },
        }),
      ),
    ).toEqual({ verdict: "no-tests", testsRun: 0, failedTests: [] });
  });

  describe("errored", () => {
    it.each([
      [
        "a run that did not happen",
        { kind: "not-run", reason: "terminated (timeout or abort)" },
        "terminated (timeout or abort)",
      ],
      [
        "a path that selects no test file, despite a zero exit",
        completed({ unmatchedPaths: ["test/typo.test.ts"] }),
        "no test file matches test/typo.test.ts",
      ],
      [
        "a file that cannot load",
        completed({ exitCode: 1, failures: [FAILED_FILE] }),
        "test/b.test.ts: Error: Transform failed with 1 error:",
      ],
      [
        "a suite whose hook threw",
        completed({ exitCode: 1, failures: [FAILED_SUITE] }),
        "a > hooked: Error: hook boom",
      ],
      [
        "an error that escaped the passing tests",
        completed({
          exitCode: 1,
          unhandledErrors: [{ name: "Error", message: "late boom\nmore" }],
        }),
        "unhandled error: Error: late boom",
      ],
      [
        "a failing exit whose report names no failure",
        completed({ exitCode: 1 }),
        "exit code 1, but the report names no failure",
      ],
    ])("gives the cause of %s", (_label, run, detail) => {
      expect(judgeRun(run)).toEqual({
        verdict: "errored",
        testsRun: 0,
        failedTests: [],
        detail,
      });
    });
  });
});

describe("runMutation", () => {
  const TARGET = "/repo/src/a.ts";
  const ORIGINAL = Buffer.from("const a = 1;\n", "utf8");
  const REPORT_FILE = "/tmp/mutate-x/report.json";
  const KILLED_REPORT = JSON.stringify({
    numPassedTests: 0,
    numFailedTests: 1,
    numPendingTests: 0,
    testResults: [
      {
        status: "failed",
        message: "",
        assertionResults: [
          {
            ancestorTitles: ["a"],
            title: "is 1",
            status: "failed",
            failureMessages: ["AssertionError: expected 2 to be 1"],
          },
        ],
      },
    ],
  });

  /** @param {Record<string, unknown>} overrides */
  function request(overrides = {}) {
    return {
      path: "src/a.ts",
      find: "1",
      replace: "2",
      pkg: "pi-nocd",
      testPath: "test/a.test.ts",
      ...overrides,
    };
  }

  describe("refusals write nothing and run nothing", () => {
    it.each([
      [
        "a path above the repo root",
        { path: "../outside.ts" },
        "path escapes the repo root: ../outside.ts",
      ],
      [
        "an absolute path outside the repo root",
        { path: "/elsewhere/a.ts" },
        "path escapes the repo root: /elsewhere/a.ts",
      ],
      [
        "a file that cannot be read",
        { path: "src/missing.ts" },
        "cannot read src/missing.ts: ENOENT: no such file or directory, open '/repo/src/missing.ts'",
      ],
    ])("refuses %s", async (_label, overrides, reason) => {
      const io = memoryIo({ [TARGET]: ORIGINAL });
      const exec = vi.fn();
      await expect(
        runMutation(request(overrides), {
          cwd: "/repo",
          reportFile: REPORT_FILE,
          io,
          exec,
        }),
      ).resolves.toEqual({ outcome: "refused", path: overrides.path, reason });
      expect(io.writes).toEqual([]);
      expect(exec).not.toHaveBeenCalled();
    });

    it("refuses a find that does not occur exactly once", async () => {
      const io = memoryIo({ [TARGET]: ORIGINAL });
      const exec = vi.fn();
      await expect(
        runMutation(request({ find: "9" }), {
          cwd: "/repo",
          reportFile: REPORT_FILE,
          io,
          exec,
        }),
      ).resolves.toEqual({
        outcome: "refused",
        path: "src/a.ts",
        matches: 0,
        reason: "find occurs 0 times; it must occur exactly once",
      });
      expect(io.writes).toEqual([]);
      expect(exec).not.toHaveBeenCalled();
    });
  });

  describe("a located mutation", () => {
    it("runs the tests against the mutated file, then restores the original bytes", async () => {
      const io = memoryIo({ [TARGET]: ORIGINAL });
      /** @type {string | undefined} */
      let onDiskDuringRun;
      const exec = vi.fn(async () => {
        onDiskDuringRun = io.files[TARGET].toString("utf8");
        io.files[REPORT_FILE] = Buffer.from(KILLED_REPORT, "utf8");
        return { code: 1, killed: false, stderr: "" };
      });

      const result = await runMutation(request({ testName: "a > is 1" }), {
        cwd: "/repo",
        reportFile: REPORT_FILE,
        io,
        exec,
      });

      expect(exec).toHaveBeenCalledWith(
        "pnpm",
        [
          "--filter",
          "@gotgenes/pi-nocd",
          "exec",
          "vitest",
          "run",
          "test/a.test.ts",
          "--reporter=json",
          `--outputFile.json=${REPORT_FILE}`,
          "-t",
          "a > is 1",
        ],
        { cwd: "/repo" },
      );
      expect(onDiskDuringRun).toBe("const a = 2;\n");
      expect(io.files[TARGET].equals(ORIGINAL)).toBe(true);
      expect(io.writes).toEqual([TARGET, TARGET]);
      expect(result).toEqual({
        outcome: "ran",
        path: "src/a.ts",
        restored: true,
        verdict: "killed",
        testsRun: 1,
        failedTests: [
          { name: "a > is 1", message: "AssertionError: expected 2 to be 1" },
        ],
      });
    });

    it("restores the file when the test run fails to start", async () => {
      const io = memoryIo({ [TARGET]: ORIGINAL });
      const exec = vi.fn(async () => {
        throw new Error("spawn pnpm ENOENT");
      });

      const result = await runMutation(request(), {
        cwd: "/repo",
        reportFile: REPORT_FILE,
        io,
        exec,
      });

      expect(io.files[TARGET].equals(ORIGINAL)).toBe(true);
      expect(result).toEqual({
        outcome: "ran",
        path: "src/a.ts",
        restored: true,
        verdict: "errored",
        testsRun: 0,
        failedTests: [],
        detail: "test run failed: spawn pnpm ENOENT",
      });
    });

    it("reports a restore that does not leave the original bytes", async () => {
      const io = memoryIo({ [TARGET]: ORIGINAL });
      const writeFile = io.writeFile;
      let calls = 0;
      io.writeFile = (path, data) => {
        calls += 1;
        writeFile(path, calls === 1 ? data : "corrupted");
      };
      const exec = vi.fn(async () => {
        io.files[REPORT_FILE] = Buffer.from(KILLED_REPORT, "utf8");
        return { code: 1, killed: false, stderr: "" };
      });

      const result = await runMutation(request(), {
        cwd: "/repo",
        reportFile: REPORT_FILE,
        io,
        exec,
      });

      expect(io.files[TARGET].toString("utf8")).toBe("corrupted");
      expect(result).toEqual({
        outcome: "ran",
        path: "src/a.ts",
        restored: false,
        verdict: "killed",
        testsRun: 1,
        failedTests: [
          { name: "a > is 1", message: "AssertionError: expected 2 to be 1" },
        ],
      });
    });

    it("reports a restore whose write throws instead of rejecting", async () => {
      const io = memoryIo({ [TARGET]: ORIGINAL });
      const writeFile = io.writeFile;
      let calls = 0;
      io.writeFile = (path, data) => {
        calls += 1;
        if (calls > 1) throw new Error("EACCES: permission denied");
        writeFile(path, data);
      };
      const exec = vi.fn(async () => {
        io.files[REPORT_FILE] = Buffer.from(KILLED_REPORT, "utf8");
        return { code: 1, killed: false, stderr: "" };
      });

      const result = await runMutation(request(), {
        cwd: "/repo",
        reportFile: REPORT_FILE,
        io,
        exec,
      });

      expect(result).toEqual({
        outcome: "ran",
        path: "src/a.ts",
        restored: false,
        verdict: "killed",
        testsRun: 1,
        failedTests: [
          { name: "a > is 1", message: "AssertionError: expected 2 to be 1" },
        ],
      });
    });

    it("reports errored when the run wrote no report", async () => {
      const io = memoryIo({ [TARGET]: ORIGINAL });
      const exec = vi.fn(async () => ({
        code: 0,
        killed: false,
        stderr: 'No projects matched the filters in "/repo"\n',
      }));

      const result = await runMutation(request(), {
        cwd: "/repo",
        reportFile: REPORT_FILE,
        io,
        exec,
      });

      expect(result).toEqual({
        outcome: "ran",
        path: "src/a.ts",
        restored: true,
        verdict: "errored",
        testsRun: 0,
        failedTests: [],
        detail: 'no Vitest report: No projects matched the filters in "/repo"',
      });
    });
  });
});

describe("toToolResult", () => {
  describe("a run whose restore verified", () => {
    it("lists each failing test for a kill", () => {
      expect(
        toToolResult({
          outcome: "ran",
          path: "src/a.ts",
          restored: true,
          verdict: "killed",
          testsRun: 4,
          failedTests: [
            { name: "a > is 1", message: "AssertionError: expected 2 to be 1" },
            {
              name: "a > is odd",
              message: "AssertionError: expected false to be true",
            },
          ],
        }),
      ).toEqual({
        text: [
          "killed: 2 of 4 tests failed",
          "  × a > is 1: AssertionError: expected 2 to be 1",
          "  × a > is odd: AssertionError: expected false to be true",
          "src/a.ts restored and verified.",
        ].join("\n"),
        isError: false,
      });
    });

    it("reports a survival as a finding, not an error", () => {
      expect(
        toToolResult({
          outcome: "ran",
          path: "src/a.ts",
          restored: true,
          verdict: "survived",
          testsRun: 4,
          failedTests: [],
        }),
      ).toEqual({
        text: "survived: all 4 tests passed\nsrc/a.ts restored and verified.",
        isError: false,
      });
    });

    it("says a no-tests run executed nothing", () => {
      expect(
        toToolResult({
          outcome: "ran",
          path: "src/a.ts",
          restored: true,
          verdict: "no-tests",
          testsRun: 0,
          failedTests: [],
        }),
      ).toEqual({
        text: "no-tests: the run executed no test; check test_path and test_name\nsrc/a.ts restored and verified.",
        isError: false,
      });
    });

    it("gives the reason for an errored run", () => {
      expect(
        toToolResult({
          outcome: "ran",
          path: "src/a.ts",
          restored: true,
          verdict: "errored",
          testsRun: 0,
          failedTests: [],
          detail: "Transform failed with 1 error:",
        }),
      ).toEqual({
        text: "errored: Transform failed with 1 error: (not a discrimination signal)\nsrc/a.ts restored and verified.",
        isError: false,
      });
    });
  });

  it("leads with RESTORE FAILED when the restore did not verify", () => {
    expect(
      toToolResult({
        outcome: "ran",
        path: "src/a.ts",
        restored: false,
        verdict: "killed",
        testsRun: 1,
        failedTests: [
          { name: "a > is 1", message: "AssertionError: expected 2 to be 1" },
        ],
      }),
    ).toEqual({
      text: [
        "RESTORE FAILED: src/a.ts still holds the mutation; restore it before anything else.",
        "killed: 1 of 1 tests failed",
        "  × a > is 1: AssertionError: expected 2 to be 1",
      ].join("\n"),
      isError: true,
    });
  });

  describe("a refusal", () => {
    it("suggests a reflow when find matched nothing", () => {
      expect(
        toToolResult({
          outcome: "refused",
          path: "src/a.ts",
          matches: 0,
          reason: "find occurs 0 times; it must occur exactly once",
        }),
      ).toEqual({
        text: [
          "mutate refused src/a.ts: find occurs 0 times; it must occur exactly once",
          "pi-autoformat may have reflowed the file since find was composed; re-read it and copy find from the current text.",
        ].join("\n"),
        isError: true,
      });
    });

    it("gives the reason alone otherwise", () => {
      expect(
        toToolResult({
          outcome: "refused",
          path: "../outside.ts",
          reason: "path escapes the repo root: ../outside.ts",
        }),
      ).toEqual({
        text: "mutate refused ../outside.ts: path escapes the repo root: ../outside.ts",
        isError: true,
      });
    });
  });
});
