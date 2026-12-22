import { describe, expect, it } from "vitest";

import {
  readTestRun,
  vitestInvocation,
} from "../../scripts/vitest/test-run.mjs";

describe("vitestInvocation", () => {
  it("runs a package's test file through pnpm --filter", () => {
    expect(
      vitestInvocation({
        pkg: "pi-nocd",
        testPaths: ["test/working-directory-prompt.test.ts"],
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
        testPaths: ["test/lint/invisible-characters.test.mjs"],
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

  it("passes each test path as its own argument", () => {
    expect(
      vitestInvocation({
        testPaths: ["test/lint", "test/mutate/mutation.test.mjs"],
        reportFile: "/tmp/mutate-x/report.json",
      }).args,
    ).toEqual([
      "exec",
      "vitest",
      "run",
      "test/lint",
      "test/mutate/mutation.test.mjs",
      "--reporter=json",
      "--outputFile.json=/tmp/mutate-x/report.json",
    ]);
  });

  it("runs the whole suite when given no test path", () => {
    expect(
      vitestInvocation({
        testPaths: [],
        reportFile: "/tmp/mutate-x/report.json",
      }).args,
    ).toEqual([
      "exec",
      "vitest",
      "run",
      "--reporter=json",
      "--outputFile.json=/tmp/mutate-x/report.json",
    ]);
  });

  it("passes a test name as one -t argument", () => {
    expect(
      vitestInvocation({
        pkg: "pi-nocd",
        testPaths: ["test/working-directory-prompt.test.ts"],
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

describe("readTestRun", () => {
  const PACKAGE_DIR = "/repo/packages/pi-nocd";

  /** @param {string[]} files */
  function passingReport(files) {
    return {
      files,
      tests: { passed: 4, failed: 0, skipped: 0, unfinished: 0 },
      failures: [],
      unhandledErrors: [],
    };
  }

  it("carries the report and the exit code of a completed run", () => {
    const report = {
      files: ["test/a.test.ts"],
      tests: { passed: 1, failed: 1, skipped: 2, unfinished: 3 },
      failures: [
        {
          kind: "test",
          file: "test/a.test.ts",
          name: "a > is 1",
          errors: [{ name: "Error", message: "boom" }],
        },
      ],
      unhandledErrors: [{ name: "Error", message: "late" }],
    };
    expect(
      readTestRun(
        {
          code: 1,
          killed: false,
          stdout: "",
          stderr: "",
          reportText: JSON.stringify(report),
        },
        ["test/a.test.ts"],
        PACKAGE_DIR,
      ),
    ).toEqual({
      kind: "completed",
      exitCode: 1,
      unmatchedPaths: [],
      ...report,
    });
  });

  describe("a run that did not complete", () => {
    it("was terminated, whatever report it left", () => {
      expect(
        readTestRun(
          {
            code: 143,
            killed: true,
            stdout: "",
            stderr: "",
            reportText: JSON.stringify(passingReport(["test/a.test.ts"])),
          },
          [],
          PACKAGE_DIR,
        ),
      ).toEqual({ kind: "not-run", reason: "terminated (timeout or abort)" });
    });

    it("left a report that is not JSON", () => {
      expect(
        readTestRun(
          {
            code: 1,
            killed: false,
            stdout: "",
            stderr: "",
            reportText: "{trunc",
          },
          [],
          PACKAGE_DIR,
        ),
      ).toEqual({ kind: "not-run", reason: "unreadable Vitest report" });
    });

    it.each([
      [
        "stderr's first line that is not blank",
        { stderr: "\n  Error: bad config\n  at x\n", stdout: "RUN v5\n" },
        "no Vitest report: Error: bad config",
      ],
      [
        "stdout's when stderr is blank",
        {
          stderr: "\n",
          stdout: '\nNo projects matched the filters in "/repo"\n',
        },
        'no Vitest report: No projects matched the filters in "/repo"',
      ],
      [
        "the exit code when both are blank",
        { stderr: "", stdout: "" },
        "no Vitest report: exit code 1 with no output",
      ],
    ])("left no report, and gives %s", (_label, output, reason) => {
      expect(
        readTestRun(
          { code: 1, killed: false, reportText: undefined, ...output },
          [],
          PACKAGE_DIR,
        ),
      ).toEqual({ kind: "not-run", reason });
    });
  });

  describe("unmatched paths", () => {
    /**
     * @param {string[]} testPaths
     * @param {string[]} files
     */
    function unmatchedPaths(testPaths, files) {
      return readTestRun(
        {
          code: 0,
          killed: false,
          stdout: "",
          stderr: "",
          reportText: JSON.stringify(passingReport(files)),
        },
        testPaths,
        PACKAGE_DIR,
      ).unmatchedPaths;
    }

    it("names the mistyped path among good ones, as it was given", () => {
      expect(
        unmatchedPaths(
          ["test/a.test.ts", "./test/typo.test.ts"],
          ["test/a.test.ts"],
        ),
      ).toEqual(["./test/typo.test.ts"]);
    });

    it.each([
      ["a leading ./", "./test/a.test.ts"],
      ["an absolute path", `${PACKAGE_DIR}/test/a.test.ts`],
      ["a directory", "test/"],
      ["part of a file name", "a.test"],
    ])("matches %s", (_label, testPath) => {
      expect(unmatchedPaths([testPath], ["test/a.test.ts"])).toEqual([]);
    });

    it("are none when no path was asked for", () => {
      expect(unmatchedPaths([], ["test/a.test.ts"])).toEqual([]);
    });
  });
});
