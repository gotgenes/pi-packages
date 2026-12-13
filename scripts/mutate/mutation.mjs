// The functional core of the project-local `mutate` tool
// (`.pi/extensions/mutate.ts`), which `/tdd-plan` uses to verify a step's
// killing mutation in one call: apply one exact find/replace, run one Vitest
// file, restore the original bytes whatever the run did, and report a verdict.
//
// Separate save, `Edit`, and restore calls raced when batched, because Pi runs
// one message's tool calls concurrently. The tool declares
// `executionMode: "sequential"`, which makes Pi run every call in a batch that
// contains it one at a time; that guarantee lives in Pi's agent loop
// (`executeToolCalls`), not here.

import { stripVTControlCharacters } from "node:util";

/**
 * @typedef {{ kind: "located", mutated: string }
 *   | { kind: "refused", matches: number, reason: string }} Located
 */

/**
 * Locate `find` in `text` and return the mutated text, or refuse.
 *
 * Overlapping occurrences count, so a find is unambiguous only when it starts
 * at exactly one index. The replacement is spliced in by slicing, because
 * `String.prototype.replace` would expand `$&`, `$1`, and `$$` in it.
 *
 * @param {string} text
 * @param {string} find
 * @param {string} replace
 * @returns {Located}
 */
export function locateMutation(text, find, replace) {
  if (find === "")
    return { kind: "refused", matches: 0, reason: "find is empty" };
  const indexes = occurrences(text, find);
  if (indexes.length !== 1) {
    return {
      kind: "refused",
      matches: indexes.length,
      reason: `find occurs ${indexes.length} times; it must occur exactly once`,
    };
  }
  if (replace === find) {
    return {
      kind: "refused",
      matches: 1,
      reason: "replace equals find, so the mutation would change nothing",
    };
  }
  const [index] = indexes;
  return {
    kind: "located",
    mutated: text.slice(0, index) + replace + text.slice(index + find.length),
  };
}

/**
 * The command that runs one Vitest file and writes its JSON report.
 *
 * With `pkg`, the run goes through `pnpm --filter @gotgenes/<pkg>`, so
 * `testPath` is relative to the package; without it, the repo root's own
 * Vitest runs. The arguments are spawned without a shell, so `testName` needs
 * no quoting.
 *
 * @param {{ pkg?: string, testPath: string, testName?: string, reportFile: string }} options
 * @returns {{ command: "pnpm", args: string[] }}
 */
export function vitestInvocation({ pkg, testPath, testName, reportFile }) {
  return {
    command: "pnpm",
    args: [
      ...(pkg === undefined ? [] : ["--filter", `@gotgenes/${pkg}`]),
      "exec",
      "vitest",
      "run",
      testPath,
      "--reporter=json",
      `--outputFile.json=${reportFile}`,
      ...(testName === undefined ? [] : ["-t", testName]),
    ],
  };
}

/**
 * @typedef {"killed" | "survived" | "no-tests" | "errored"} Verdict
 * @typedef {{ name: string, message: string }} FailedTest
 * @typedef {{ verdict: Verdict, testsRun: number, failedTests: FailedTest[], detail?: string }} Classification
 */

/**
 * Classify a mutation run from Vitest's JSON report.
 *
 * The exit status alone cannot decide it: `pnpm --filter` matching no project
 * exits 0 without writing a report, and a suite that fails to load exits 1
 * with no assertion failing. Only assertion failures count as a kill.
 *
 * @param {{ code: number, killed: boolean, stderr: string, reportText: string | undefined }} run
 * @returns {Classification}
 */
export function classifyRun({ code, killed, stderr, reportText }) {
  if (killed) return errored("terminated (timeout or abort)");
  if (reportText === undefined) {
    return errored(`no Vitest report: ${firstLine(stderr)}`);
  }
  let report;
  try {
    report = JSON.parse(reportText);
  } catch {
    return errored("unreadable Vitest report");
  }
  const testsRun = report.numPassedTests + report.numFailedTests;
  if (report.numFailedTests > 0) {
    return { verdict: "killed", testsRun, failedTests: failedTests(report) };
  }
  if (code !== 0) {
    const suite = report.testResults.find(
      (result) => result.status === "failed",
    );
    return errored(firstLine(stripVTControlCharacters(suite?.message ?? "")));
  }
  if (report.numPassedTests === 0) {
    return { verdict: "no-tests", testsRun, failedTests: [] };
  }
  return { verdict: "survived", testsRun, failedTests: [] };
}

/**
 * @param {string} detail
 * @returns {Classification}
 */
function errored(detail) {
  return { verdict: "errored", testsRun: 0, failedTests: [], detail };
}

/**
 * Each failed assertion, named the way Vitest's `-t` filter joins it.
 *
 * @param {{ testResults: { assertionResults: { ancestorTitles: string[], title: string, status: string, failureMessages: string[] }[] }[] }} report
 * @returns {FailedTest[]}
 */
function failedTests(report) {
  return report.testResults
    .flatMap((result) => result.assertionResults)
    .filter((assertion) => assertion.status === "failed")
    .map((assertion) => ({
      name: [...assertion.ancestorTitles, assertion.title].join(" > "),
      message: firstLine(assertion.failureMessages[0] ?? ""),
    }));
}

/**
 * @param {string} text
 * @returns {string}
 */
function firstLine(text) {
  return text.split("\n")[0];
}

/**
 * Every index at which a non-empty `find` starts, overlapping ones included.
 *
 * @param {string} text
 * @param {string} find
 * @returns {number[]}
 */
function occurrences(text, find) {
  const indexes = [];
  for (
    let index = text.indexOf(find);
    index !== -1;
    index = text.indexOf(find, index + 1)
  ) {
    indexes.push(index);
  }
  return indexes;
}
