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

import path from "node:path";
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
    return errored(
      firstLine(stripVTControlCharacters(suite?.message ?? "")) ||
        firstLine(stderr) ||
        `exit code ${code}, but no test or suite failed and stderr is empty`,
    );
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
 * @typedef {{ path: string, find: string, replace: string, pkg?: string, testPath: string, testName?: string }} MutationRequest
 * @typedef {{ readFile: (path: string) => Buffer, writeFile: (path: string, data: string | Buffer) => void }} Io
 * @typedef {(command: string, args: string[], options: { cwd: string }) => Promise<{ code: number, killed: boolean, stderr: string }>} Exec
 * @typedef {{ outcome: "refused", path: string, reason: string, matches?: number }
 *   | ({ outcome: "ran", path: string, restored: boolean } & Classification)} MutationResult
 */

/**
 * Apply one mutation, run its tests, and restore the file's original bytes.
 *
 * A refusal writes nothing and runs nothing. Once the mutated text is
 * written, the original is written back in `finally` and read again to
 * verify it, whatever the run did; a restore that does not verify is
 * reported as `restored: false`, never thrown.
 *
 * @param {MutationRequest} request
 * @param {{ cwd: string, reportFile: string, io: Io, exec: Exec }} deps
 * @returns {Promise<MutationResult>}
 */
export async function runMutation(request, { cwd, reportFile, io, exec }) {
  const refuse = (reason, extra = {}) => ({
    outcome: "refused",
    path: request.path,
    ...extra,
    reason,
  });
  const target = path.resolve(cwd, request.path);
  const relative = path.relative(cwd, target);
  if (
    relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    return refuse(`path escapes the repo root: ${request.path}`);
  }
  let original;
  try {
    original = io.readFile(target);
  } catch (error) {
    return refuse(`cannot read ${request.path}: ${messageOf(error)}`);
  }
  const located = locateMutation(
    original.toString("utf8"),
    request.find,
    request.replace,
  );
  if (located.kind === "refused") {
    return refuse(located.reason, { matches: located.matches });
  }

  const { command, args } = vitestInvocation({ ...request, reportFile });
  let classification;
  let restored;
  try {
    io.writeFile(target, located.mutated);
    const run = await exec(command, args, { cwd });
    classification = classifyRun({
      ...run,
      reportText: readReport(io, reportFile),
    });
  } catch (error) {
    classification = errored(`test run failed: ${messageOf(error)}`);
  } finally {
    restored = restore(io, target, original);
  }
  return { outcome: "ran", path: request.path, restored, ...classification };
}

/**
 * Render a mutation result as the tool's text and error flag.
 *
 * A survived, no-tests, or errored verdict is a finding about the tests, so
 * only a refusal and a restore that did not verify are tool errors.
 *
 * @param {MutationResult} result
 * @returns {{ text: string, isError: boolean }}
 */
export function toToolResult(result) {
  if (result.outcome === "refused") {
    const lines = [`mutate refused ${result.path}: ${result.reason}`];
    if (result.matches === 0) {
      lines.push(
        "pi-autoformat may have reflowed the file since find was composed; re-read it and copy find from the current text.",
      );
    }
    return { text: lines.join("\n"), isError: true };
  }
  const verdict = verdictLines(result);
  if (!result.restored) {
    return {
      text: [
        `RESTORE FAILED: ${result.path} still holds the mutation; restore it before anything else.`,
        ...verdict,
      ].join("\n"),
      isError: true,
    };
  }
  return {
    text: [...verdict, `${result.path} restored and verified.`].join("\n"),
    isError: false,
  };
}

/**
 * @param {Classification} classification
 * @returns {string[]}
 */
function verdictLines({ verdict, testsRun, failedTests, detail }) {
  switch (verdict) {
    case "killed":
      return [
        `killed: ${failedTests.length} of ${testsRun} tests failed`,
        ...failedTests.map((test) => `  × ${test.name}: ${test.message}`),
      ];
    case "survived":
      return [`survived: all ${testsRun} tests passed`];
    case "no-tests":
      return [
        "no-tests: the run executed no test; check test_path and test_name",
      ];
    case "errored":
      return [`errored: ${detail} (not a discrimination signal)`];
  }
}

/**
 * @param {Io} io
 * @param {string} reportFile
 * @returns {string | undefined}
 */
function readReport(io, reportFile) {
  try {
    return io.readFile(reportFile).toString("utf8");
  } catch {
    return undefined;
  }
}

/**
 * Write the original bytes back and confirm they landed.
 *
 * @param {Io} io
 * @param {string} target
 * @param {Buffer} original
 * @returns {boolean}
 */
function restore(io, target, original) {
  try {
    io.writeFile(target, original);
    return io.readFile(target).equals(original);
  } catch {
    return false;
  }
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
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
