import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

// An acceptance test, because only Vitest can supply the objects the reporter
// reads: a Vitest upgrade that changes them fails here.
describe("the run reporter, over a real Vitest run", () => {
  /** @type {string} */
  let dir;
  /** @type {{ status: number | null, stdout: string, stderr: string }} */
  let run;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "run-reporter-"));
    run = spawnSync(
      path.join(REPO_ROOT, "node_modules/.bin/vitest"),
      [
        "run",
        "--root",
        "test/fixtures/vitest-run",
        `--reporter=${path.join(REPO_ROOT, "scripts/vitest/run-reporter.mjs")}`,
        `--outputFile=${path.join(dir, "report.json")}`,
      ],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes every file, count, failure, and unhandled error", () => {
    expect(run).toMatchObject({ status: 1 });
    const report = JSON.parse(
      readFileSync(path.join(dir, "report.json"), "utf8"),
    );
    // Files finish in no fixed order; within a file the order is the source's.
    report.files.sort();
    report.failures.sort((a, b) => a.file.localeCompare(b.file));
    report.unhandledErrors.sort((a, b) => b.message.localeCompare(a.message));

    expect(report).toEqual({
      files: [
        "failing.case.mjs",
        "late-error.case.mjs",
        "skipped.case.mjs",
        "unloadable.case.mjs",
      ],
      filesRun: 3,
      tests: { passed: 2, failed: 3, skipped: 4, unfinished: 0 },
      failures: [
        {
          kind: "suite",
          file: "failing.case.mjs",
          name: "hooked",
          errors: [
            {
              name: "Error",
              message: "hook boom",
              location: "failing.case.mjs:28",
            },
          ],
        },
        {
          kind: "test",
          file: "failing.case.mjs",
          name: "outer > compares objects",
          errors: [
            {
              name: "AssertionError",
              message: "expected { a: 1 } to deeply equal { a: 2 }",
              diff: '  {\n-   "a": 2,\n+   "a": 1,\n  }',
              location: "failing.case.mjs:9",
            },
          ],
        },
        {
          kind: "test",
          file: "failing.case.mjs",
          name: "outer > throws a value that is not an Error",
          errors: [{ name: "Thrown value", message: "(no message)" }],
        },
        {
          kind: "test",
          file: "failing.case.mjs",
          name: "outer > throws an object whose fields are not text",
          errors: [
            {
              name: "Thrown value",
              message: "{ toString: 'Function<toString>' }",
            },
          ],
        },
        {
          kind: "file",
          file: "unloadable.case.mjs",
          name: "unloadable.case.mjs",
          errors: [
            {
              name: "Error",
              message: "cannot load this file",
              location: "unloadable.case.mjs:2",
            },
          ],
        },
      ],
      unhandledErrors: [
        {
          name: "Thrown value",
          message: "late object",
          location: "late-error.case.mjs",
        },
        {
          name: "Error",
          message: "late boom",
          location: "late-error.case.mjs:8",
        },
      ],
    });
  });
});
