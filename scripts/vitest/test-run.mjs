// Runs Vitest and reads what the run did, for the project-local `mutate` and
// `run_tests` tools. What a run means (a killed mutation, a passing suite) is
// each tool's own decision.

import path from "node:path";

import { firstNonBlankLine } from "../lib/text.mjs";

/**
 * The command that runs Vitest files and writes a JSON report.
 *
 * With `pkg`, the run goes through `pnpm --filter @gotgenes/<pkg>`, so
 * `testPaths` are relative to the package; without it, the repo root's own
 * Vitest runs. No test path means the whole suite. The arguments are spawned without a shell, so `testName` needs
 * no quoting.
 *
 * @param {{ pkg?: string, testPaths: string[], testName?: string, reportFile: string }} options
 * @returns {{ command: "pnpm", args: string[] }}
 */
export function vitestInvocation({ pkg, testPaths, testName, reportFile }) {
  return {
    command: "pnpm",
    args: [
      ...(pkg === undefined ? [] : ["--filter", `@gotgenes/${pkg}`]),
      "exec",
      "vitest",
      "run",
      ...testPaths,
      "--reporter=json",
      `--outputFile.json=${reportFile}`,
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
