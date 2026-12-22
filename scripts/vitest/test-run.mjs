// Runs Vitest and reads what the run did, for the project-local `mutate` and
// `run_tests` tools. What a run means (a killed mutation, a passing suite) is
// each tool's own decision.

import path from "node:path";

import { firstNonBlankLine, messageOf } from "../lib/text.mjs";

/**
 * `pkg` is a directory name under `packages/`; without it, the repo root's own
 * tests run. `testPaths` are relative to that directory, and none means the
 * whole suite.
 *
 * @typedef {{ pkg?: string, testPaths: string[], testName?: string }} TestRequest
 * @typedef {(command: string, args: string[], options: { cwd: string }) => Promise<{ code: number, killed: boolean, stdout: string, stderr: string }>} Exec
 */

/**
 * Run Vitest and read what it did.
 *
 * It never rejects: a run that cannot be spawned is a `not-run` one.
 *
 * @param {TestRequest} request
 * @param {{ cwd: string, reportFile: string, readFile: (path: string) => Buffer, exec: Exec }} deps
 * @returns {Promise<TestRun>}
 */
export async function executeTestRun(
  { pkg, testPaths, testName },
  { cwd, reportFile, readFile, exec },
) {
  const { command, args } = vitestInvocation({
    pkg,
    testPaths,
    testName,
    reporter: path.join(cwd, "scripts/vitest/run-reporter.mjs"),
    reportFile,
  });
  let finished;
  try {
    finished = await exec(command, args, { cwd });
  } catch (error) {
    return notRun(`test run failed: ${messageOf(error)}`);
  }
  return readTestRun(
    { ...finished, reportText: readReport(readFile, reportFile) },
    testPaths,
    pkg === undefined ? cwd : path.join(cwd, "packages", pkg),
  );
}

/**
 * The command that runs a request with `reporter` writing to `reportFile`.
 *
 * `--fail-if-no-match` makes pnpm fail on a package that does not exist, which
 * it otherwise skips with a zero exit. The arguments are spawned without a
 * shell, so `testName` needs no quoting.
 *
 * @param {TestRequest & { reporter: string, reportFile: string }} options
 * @returns {{ command: "pnpm", args: string[] }}
 */
export function vitestInvocation({
  pkg,
  testPaths,
  testName,
  reporter,
  reportFile,
}) {
  return {
    command: "pnpm",
    args: [
      ...(pkg === undefined
        ? []
        : ["--filter", `@gotgenes/${pkg}`, "--fail-if-no-match"]),
      "exec",
      "vitest",
      "run",
      ...testPaths,
      `--reporter=${reporter}`,
      `--outputFile=${reportFile}`,
      ...(testName === undefined ? [] : ["-t", testName]),
    ],
  };
}

/**
 * `unmatchedPaths` holds each requested path that selected no test file, as it
 * was given: Vitest runs the paths that do match and says nothing of the rest.
 *
 * @typedef {{ kind: "not-run", reason: string }
 *   | ({ kind: "completed", exitCode: number, unmatchedPaths: string[] } & import("./run-reporter.mjs").RunReport)} TestRun
 */

/**
 * Read a finished Vitest process and the report it wrote.
 *
 * @param {{ code: number, killed: boolean, stdout: string, stderr: string, reportText: string | undefined }} finished
 * @param {string[]} testPaths
 * @param {string} packageDir The directory `testPaths` are relative to.
 * @returns {TestRun}
 */
export function readTestRun(
  { code, killed, stdout, stderr, reportText },
  testPaths,
  packageDir,
) {
  if (killed) return notRun("terminated (timeout or abort)");
  if (reportText === undefined) {
    // pnpm gives its reason for not running a script on stdout.
    const reason =
      firstNonBlankLine(stderr) ??
      firstNonBlankLine(stdout) ??
      `exit code ${code} with no output`;
    return notRun(`no Vitest report: ${reason}`);
  }
  let report;
  try {
    report = JSON.parse(reportText);
  } catch {
    return notRun("unreadable Vitest report");
  }
  return {
    kind: "completed",
    exitCode: code,
    unmatchedPaths: testPaths.filter(
      (testPath) => !matchesAny(report.files, testPath, packageDir),
    ),
    ...report,
  };
}

/**
 * @param {string} reason
 * @returns {TestRun}
 */
function notRun(reason) {
  return { kind: "not-run", reason };
}

/**
 * Whether Vitest's own path filter would select one of `files`: it resolves
 * the path, then accepts any file whose path contains it.
 *
 * @param {string[]} files
 * @param {string} testPath
 * @param {string} packageDir
 * @returns {boolean}
 */
function matchesAny(files, testPath, packageDir) {
  const filter = path.relative(packageDir, path.resolve(packageDir, testPath));
  return files.some((file) => file.includes(filter));
}

/**
 * @param {(path: string) => Buffer} readFile
 * @param {string} reportFile
 * @returns {string | undefined}
 */
function readReport(readFile, reportFile) {
  try {
    return readFile(reportFile).toString("utf8");
  } catch {
    return undefined;
  }
}
