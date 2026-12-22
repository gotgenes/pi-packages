// A Vitest reporter that writes the facts of a run as JSON, for the
// project-local `mutate` and `run_tests` tools (`test-run.mjs` names this file
// on Vitest's command line and reads what it writes).
//
// Vitest's own JSON report omits what an agent needs to act on a failure: the
// diff, an error thrown by a `describe`-level hook, and an error that escapes
// after every test passed.

import { writeFileSync } from "node:fs";
import path from "node:path";
import { inspect, stripVTControlCharacters } from "node:util";

/**
 * `location` is `file:line`, or the file alone when the line is unknown.
 *
 * @typedef {{ name: string, message: string, diff?: string, location?: string }} RunError
 * @typedef {{ kind: "file" | "suite" | "test", file: string, name: string, errors: RunError[] }} RunFailure
 * @typedef {{ passed: number, failed: number, skipped: number, unfinished: number }} TestCounts
 */

/**
 * Every path in it is relative to the directory Vitest ran in. `files` holds
 * every file that was selected, and `filesRun` counts those not skipped whole.
 *
 * @typedef {{ files: string[], filesRun: number, tests: TestCounts, failures: RunFailure[], unhandledErrors: RunError[] }} RunReport
 */

/** Vitest's name for each test state, and the count it belongs to. */
const COUNT_OF_STATE = {
  passed: "passed",
  failed: "failed",
  skipped: "skipped",
  pending: "unfinished",
};

export default class RunReporter {
  #config;

  /** @param {import("vitest/node").Vitest} vitest */
  onInit(vitest) {
    this.#config = vitest.config;
  }

  /**
   * @param {ReadonlyArray<import("vitest/node").TestModule>} modules
   * @param {ReadonlyArray<import("vitest/node").SerializedError>} unhandledErrors
   */
  onTestRunEnd(modules, unhandledErrors) {
    const { root, outputFile } = this.#config;
    writeFileSync(
      outputFile,
      JSON.stringify(runReport(modules, unhandledErrors, root)),
    );
  }
}

/**
 * @param {ReadonlyArray<import("vitest/node").TestModule>} modules
 * @param {ReadonlyArray<import("vitest/node").SerializedError>} unhandledErrors
 * @param {string} root
 * @returns {RunReport}
 */
function runReport(modules, unhandledErrors, root) {
  const tests = { passed: 0, failed: 0, skipped: 0, unfinished: 0 };
  for (const module of modules) {
    for (const test of module.children.allTests()) {
      tests[COUNT_OF_STATE[test.result().state]] += 1;
    }
  }
  return {
    files: modules.map((module) => module.relativeModuleId),
    filesRun: modules.filter((module) => module.state() !== "skipped").length,
    tests,
    failures: modules.flatMap((module) => moduleFailures(module, root)),
    unhandledErrors: unhandledErrors.map((error) => runError(error, root)),
  };
}

/**
 * A module's own failure, then its suites', then its tests'.
 *
 * @param {import("vitest/node").TestModule} module
 * @param {string} root
 * @returns {RunFailure[]}
 */
function moduleFailures(module, root) {
  const file = module.relativeModuleId;
  const failure = (kind, name, errors) => ({
    kind,
    file,
    name,
    errors: errors.map((error) => runError(error, root)),
  });
  return [
    ...(module.errors().length > 0
      ? [failure("file", file, module.errors())]
      : []),
    ...[...module.children.allSuites()]
      .filter((suite) => suite.errors().length > 0)
      .map((suite) => failure("suite", suite.fullName, suite.errors())),
    ...[...module.children.allTests("failed")].map((test) =>
      failure("test", test.fullName, test.result().errors),
    ),
  ];
}

/**
 * A thrown value that is not an `Error` reaches a reporter without a name, and
 * with whatever its own `message`, `diff`, `stack`, and `stacks` hold, so none
 * of them can be trusted to have its declared type.
 *
 * @param {import("vitest/node").SerializedError & { diff?: string }} error
 * @param {string} root
 * @returns {RunError}
 */
function runError(error, root) {
  return {
    name: asText(error.name ?? "Thrown value"),
    message: asText(error.message ?? "(no message)"),
    diff:
      typeof error.diff === "string"
        ? withoutLegend(stripVTControlCharacters(error.diff))
        : undefined,
    location: errorLocation(error, root),
  };
}

/**
 * `inspect` rather than `String`, which throws on an object whose `toString` is
 * not a function, as Vitest leaves it when it serializes one.
 *
 * @param {unknown} value
 * @returns {string}
 */
function asText(value) {
  return stripVTControlCharacters(
    typeof value === "string" ? value : inspect(value),
  );
}

/**
 * Drop the `- Expected` / `+ Received` lines, which are the same on every diff.
 *
 * @param {string} diff
 * @returns {string}
 */
function withoutLegend(diff) {
  return diff.replace(/^- Expected\n\+ Received\n\n/, "");
}

/**
 * The first parsed frame. An unhandled error reaches the reporter without
 * parsed frames, so its raw stack is read instead.
 *
 * @param {import("vitest/node").SerializedError} error
 * @param {string} root
 * @returns {string | undefined}
 */
function errorLocation(error, root) {
  const frame = error.stacks?.[0];
  return typeof frame?.file === "string" && typeof frame.line === "number"
    ? `${path.relative(root, frame.file)}:${frame.line}`
    : unhandledErrorLocation(error, root);
}

/**
 * An unhandled error carries its raw stack and the path of the test file that
 * was running, whose own line is in the stack when the error came from it.
 *
 * @param {import("vitest/node").SerializedError} error
 * @param {string} root
 * @returns {string | undefined}
 */
function unhandledErrorLocation({ stack, VITEST_TEST_PATH: testFile }, root) {
  if (typeof testFile !== "string") return undefined;
  const file = path.relative(root, testFile);
  if (typeof stack !== "string") return file;
  const [, afterPath = ""] = stack.split(`${testFile}:`);
  const line = /^\d+/.exec(afterPath);
  return line ? `${file}:${line[0]}` : file;
}
