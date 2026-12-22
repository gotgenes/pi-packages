import { describe, expect, it, vi } from "vitest";

import {
  executeTestRun,
  readTestRun,
  vitestInvocation,
} from "../../scripts/vitest/test-run.mjs";
import { memoryIo } from "../helpers/memory-io.mjs";

describe("vitestInvocation", () => {
  it("runs a package's test file through pnpm --filter", () => {
    expect(
      vitestInvocation({
        pkg: "pi-nocd",
        testPaths: ["test/working-directory-prompt.test.ts"],
        reporter: "/repo/scripts/vitest/run-reporter.mjs",
        reportFile: "/tmp/mutate-x/report.json",
      }),
    ).toEqual({
      command: "pnpm",
      args: [
        "--filter",
        "@gotgenes/pi-nocd",
        "--fail-if-no-match",
        "exec",
        "vitest",
        "run",
        "test/working-directory-prompt.test.ts",
        "--reporter=/repo/scripts/vitest/run-reporter.mjs",
        "--outputFile=/tmp/mutate-x/report.json",
      ],
    });
  });

  it("runs the repo root's own Vitest when no package is given", () => {
    expect(
      vitestInvocation({
        testPaths: ["test/lint/invisible-characters.test.mjs"],
        reporter: "/repo/scripts/vitest/run-reporter.mjs",
        reportFile: "/tmp/mutate-x/report.json",
      }),
    ).toEqual({
      command: "pnpm",
      args: [
        "exec",
        "vitest",
        "run",
        "test/lint/invisible-characters.test.mjs",
        "--reporter=/repo/scripts/vitest/run-reporter.mjs",
        "--outputFile=/tmp/mutate-x/report.json",
      ],
    });
  });

  it("passes each test path as its own argument", () => {
    expect(
      vitestInvocation({
        testPaths: ["test/lint", "test/mutate/mutation.test.mjs"],
        reporter: "/repo/scripts/vitest/run-reporter.mjs",
        reportFile: "/tmp/mutate-x/report.json",
      }).args,
    ).toEqual([
      "exec",
      "vitest",
      "run",
      "test/lint",
      "test/mutate/mutation.test.mjs",
      "--reporter=/repo/scripts/vitest/run-reporter.mjs",
      "--outputFile=/tmp/mutate-x/report.json",
    ]);
  });

  it("keeps a path that starts with a dash from being read as an option", () => {
    expect(
      vitestInvocation({
        testPaths: ["-", "test/a.test.ts"],
        reporter: "/repo/scripts/vitest/run-reporter.mjs",
        reportFile: "/tmp/mutate-x/report.json",
      }).args.slice(3, 5),
    ).toEqual(["./-", "test/a.test.ts"]);
  });

  it("runs the whole suite when given no test path", () => {
    expect(
      vitestInvocation({
        testPaths: [],
        reporter: "/repo/scripts/vitest/run-reporter.mjs",
        reportFile: "/tmp/mutate-x/report.json",
      }).args,
    ).toEqual([
      "exec",
      "vitest",
      "run",
      "--reporter=/repo/scripts/vitest/run-reporter.mjs",
      "--outputFile=/tmp/mutate-x/report.json",
    ]);
  });

  it.each(["0", "-x"])(
    "passes the name %s so that Vitest filters by it",
    (testName) => {
      expect(
        vitestInvocation({
          testPaths: [],
          testName,
          reporter: "/repo/scripts/vitest/run-reporter.mjs",
          reportFile: "/tmp/mutate-x/report.json",
        }).args.at(-1),
      ).toBe(`--testNamePattern=${testName}(?:)`);
    },
  );

  it("passes a test name as one argument", () => {
    expect(
      vitestInvocation({
        pkg: "pi-nocd",
        testPaths: ["test/working-directory-prompt.test.ts"],
        testName:
          "buildWorkingDirectoryPrompt > is the instruction sentence alone",
        reporter: "/repo/scripts/vitest/run-reporter.mjs",
        reportFile: "/tmp/mutate-x/report.json",
      }).args.at(-1),
    ).toBe(
      "--testNamePattern=buildWorkingDirectoryPrompt > is the instruction sentence alone(?:)",
    );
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
        "the line under Vitest's banner",
        {
          stderr:
            "\n⎯⎯⎯⎯⎯⎯⎯ Startup Error ⎯⎯⎯⎯⎯⎯⎯⎯\nSyntaxError: Invalid regular expression: /zz)/: Unmatched ')'\n",
          stdout: "",
        },
        "no Vitest report: SyntaxError: Invalid regular expression: /zz)/: Unmatched ')'",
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

    it("names a directory that only begins a file's name", () => {
      expect(
        unmatchedPaths(
          ["test/work/", "test/working.test.ts"],
          ["test/working.test.ts"],
        ),
      ).toEqual(["test/work/"]);
    });

    it.each([
      ["a leading ./", "./test/a.test.ts"],
      ["an absolute path", `${PACKAGE_DIR}/test/a.test.ts`],
      ["a directory", "test/"],
      ["the package directory", "./"],
      ["a file and line", "test/a.test.ts:12"],
      ["part of a file name", "a.test"],
      ["part of a path that starts with a slash", "/a.test"],
      ["another letter case", "Test/A.test.ts"],
    ])("matches %s", (_label, testPath) => {
      expect(unmatchedPaths([testPath], ["test/a.test.ts"])).toEqual([]);
    });

    it("matches a file whose own name has capitals", () => {
      expect(unmatchedPaths(["test/A.test.ts"], ["test/A.test.ts"])).toEqual(
        [],
      );
    });

    it("are none when no path was asked for", () => {
      expect(unmatchedPaths([], ["test/a.test.ts"])).toEqual([]);
    });
  });
});

describe("executeTestRun", () => {
  const REPORT_FILE = "/tmp/run-x/report.json";
  const REPORT = {
    files: ["test/a.test.ts"],
    tests: { passed: 1, failed: 0, skipped: 3, unfinished: 0 },
    failures: [],
    unhandledErrors: [],
  };

  it("spawns Vitest from the repo root with its own reporter, and reads the report", async () => {
    const io = memoryIo({});
    const exec = vi.fn(async () => {
      io.writeFile(REPORT_FILE, JSON.stringify(REPORT));
      return { code: 0, killed: false, stdout: "", stderr: "" };
    });

    const run = await executeTestRun(
      {
        pkg: "pi-nocd",
        testPaths: ["/repo/packages/pi-nocd/test/a.test.ts", "test/b.test.ts"],
        testName: "a > is 1",
      },
      { cwd: "/repo", reportFile: REPORT_FILE, readFile: io.readFile, exec },
    );

    expect(exec).toHaveBeenCalledWith(
      "pnpm",
      [
        "--filter",
        "@gotgenes/pi-nocd",
        "--fail-if-no-match",
        "exec",
        "vitest",
        "run",
        "/repo/packages/pi-nocd/test/a.test.ts",
        "test/b.test.ts",
        "--reporter=/repo/scripts/vitest/run-reporter.mjs",
        `--outputFile=${REPORT_FILE}`,
        "--testNamePattern=a > is 1(?:)",
      ],
      { cwd: "/repo" },
    );
    expect(run).toEqual({
      kind: "completed",
      exitCode: 0,
      unmatchedPaths: ["test/b.test.ts"],
      ...REPORT,
    });
  });

  it("resolves paths against the repo root when no package is given", async () => {
    const io = memoryIo({
      [REPORT_FILE]: Buffer.from(JSON.stringify(REPORT), "utf8"),
    });
    const exec = async () => ({
      code: 0,
      killed: false,
      stdout: "",
      stderr: "",
    });

    await expect(
      executeTestRun(
        { testPaths: ["/repo/test/a.test.ts"] },
        { cwd: "/repo", reportFile: REPORT_FILE, readFile: io.readFile, exec },
      ),
    ).resolves.toEqual({
      kind: "completed",
      exitCode: 0,
      unmatchedPaths: [],
      ...REPORT,
    });
  });

  it.each([
    ["zz)|(", "Invalid regular expression: /zz)|(/: Unmatched ')'"],
    // The appended group would complete this one into a valid pattern.
    ["(a\\", "Invalid regular expression: /(a\\/: \\ at end of pattern"],
  ])(
    "runs nothing for the name %s, which is not a pattern",
    async (testName, message) => {
      const exec = vi.fn();

      await expect(
        executeTestRun(
          { testPaths: [], testName },
          {
            cwd: "/repo",
            reportFile: REPORT_FILE,
            readFile: memoryIo({}).readFile,
            exec,
          },
        ),
      ).resolves.toEqual({
        kind: "not-run",
        reason: `test_name is not a valid pattern: ${message}`,
      });
      expect(exec).not.toHaveBeenCalled();
    },
  );

  it("gives the reason when Vitest cannot be spawned", async () => {
    const exec = async () => {
      throw new Error("spawn pnpm ENOENT");
    };

    await expect(
      executeTestRun(
        { testPaths: [] },
        {
          cwd: "/repo",
          reportFile: REPORT_FILE,
          readFile: memoryIo({}).readFile,
          exec,
        },
      ),
    ).resolves.toEqual({
      kind: "not-run",
      reason: "test run failed: spawn pnpm ENOENT",
    });
  });

  it("gives the reason when the run wrote no report", async () => {
    const exec = async () => ({
      code: 1,
      killed: false,
      stdout: 'No projects matched the filters in "/repo"\n',
      stderr: "",
    });

    await expect(
      executeTestRun(
        { pkg: "nope", testPaths: [] },
        {
          cwd: "/repo",
          reportFile: REPORT_FILE,
          readFile: memoryIo({}).readFile,
          exec,
        },
      ),
    ).resolves.toEqual({
      kind: "not-run",
      reason: 'no Vitest report: No projects matched the filters in "/repo"',
    });
  });
});
