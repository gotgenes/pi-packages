// Renders a Vitest run as the result of the project-local `run_tests` tool
// (`.pi/extensions/run-tests.ts`): short enough that nobody pipes it, and never
// a pass unless every requested path matched and a test really ran.

/**
 * @typedef {import("./run-reporter.mjs").RunError} RunError
 * @typedef {import("./run-reporter.mjs").RunFailure} RunFailure
 * @typedef {import("./test-run.mjs").TestRun} TestRun
 * @typedef {TestRun & { kind: "completed" }} CompletedRun
 */

/** How many failures are shown with their errors; the rest are only named. */
const DETAILED_FAILURES = 10;

/** How many lines of one message or diff are shown. */
const ERROR_LINES = 40;

/**
 * @param {TestRun} run
 * @param {{ pkg?: string, testName?: string }} request
 * @returns {{ text: string, isError: boolean }}
 */
export function toToolResult(run, request) {
  if (run.kind === "not-run") {
    return { text: `failed: ${run.reason}`, isError: true };
  }
  if (isPass(run)) {
    const { passed, skipped } = run.tests;
    const text = `passed: ${count(passed, "test")} in ${count(run.files.length, "file")}${tally({ skipped })}`;
    return { text, isError: false };
  }
  const lines = [...problemLines(run, request), ...failureLines(run)];
  return { text: `failed: ${lines.join("\n")}`, isError: true };
}

/**
 * @param {CompletedRun} run
 * @returns {boolean}
 */
function isPass({ exitCode, unmatchedPaths, tests }) {
  return exitCode === 0 && unmatchedPaths.length === 0 && tests.passed > 0;
}

/**
 * What went wrong, most basic first: a run that did not test what was asked
 * says so before it says how the tests it did run went.
 *
 * @param {CompletedRun} run
 * @param {{ pkg?: string, testName?: string }} request
 * @returns {string[]}
 */
function problemLines(run, { pkg, testName }) {
  const { passed, failed, skipped, unfinished } = run.tests;
  const namesFailure = run.failures.length + run.unhandledErrors.length > 0;
  const lines = [];
  if (run.unmatchedPaths.length > 0) {
    const base = pkg === undefined ? "the repo root" : `packages/${pkg}`;
    lines.push(
      `no test file matches ${run.unmatchedPaths.join(", ")} (paths are relative to ${base})`,
    );
    if (run.files.length === 0) return lines;
  }
  if (run.exitCode !== 0 && !namesFailure) {
    lines.push(`exit code ${run.exitCode}, but the report names no failure`);
  }
  if (passed + failed + unfinished > 0 || namesFailure) {
    lines.push(summary(run));
  } else {
    const hint = testName === undefined ? "" : "; check test_name";
    lines.push(`no test ran${tally({ skipped })}${hint}`);
  }
  return lines;
}

/**
 * @param {CompletedRun} run
 * @returns {string}
 */
function summary({ files, tests, failures, unhandledErrors }) {
  const { passed, failed, skipped, unfinished } = tests;
  const outside =
    unhandledErrors.length +
    failures.filter((failure) => failure.kind !== "test").length;
  const outcome =
    failed + outside === 0
      ? `${count(passed, "test")} passed`
      : `${failed} of ${count(passed + failed + unfinished, "test")} failed`;
  const errors =
    outside === 0 ? "" : `, ${count(outside, "error")} outside a test`;
  return `${outcome} in ${count(files.length, "file")}${errors}${tally({ skipped, unfinished })}`;
}

/**
 * Every failure, an escaped error first because it can explain the others.
 *
 * @param {CompletedRun} run
 * @returns {string[]}
 */
function failureLines({ failures, unhandledErrors }) {
  const entries = [
    ...unhandledErrors.map((error) => ({
      title: "unhandled error",
      errors: [error],
    })),
    ...failures.map((failure) => ({
      title: failureTitle(failure),
      errors: failure.errors,
    })),
  ];
  const named = entries.slice(DETAILED_FAILURES);
  return [
    ...entries.slice(0, DETAILED_FAILURES).flatMap(entryLines),
    ...(named.length === 0 ? [] : [`and ${named.length} more, by name only:`]),
    ...named.map(({ title }) => `× ${title}`),
  ];
}

/**
 * @param {RunFailure} failure
 * @returns {string}
 */
function failureTitle({ kind, file, name }) {
  switch (kind) {
    case "file":
      return `${file} [file]`;
    case "suite":
      return `${file} > ${name} [suite]`;
    case "test":
      return `${file} > ${name}`;
  }
}

/**
 * @param {{ title: string, errors: RunError[] }} entry
 * @returns {string[]}
 */
function entryLines({ title, errors }) {
  return errors.flatMap((error, index) => {
    const heading = index === 0 ? `× ${title}` : "  also";
    const place = error.location === undefined ? "" : ` (${error.location})`;
    const body = [
      ...clipLines(`${error.name}: ${error.message}`),
      ...(error.diff === undefined ? [] : clipLines(error.diff)),
    ];
    return [`${heading}${place}`, ...body.map((line) => `    ${line}`)];
  });
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function clipLines(text) {
  const lines = text.split("\n");
  const cut = lines.length - ERROR_LINES;
  if (cut <= 0) return lines;
  return [
    ...lines.slice(0, ERROR_LINES),
    `… ${cut} more ${cut === 1 ? "line" : "lines"}; run Vitest in bash to see everything`,
  ];
}

/**
 * The non-zero counts, each as `, 3 skipped`.
 *
 * @param {Record<string, number>} counts
 * @returns {string}
 */
function tally(counts) {
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `, ${n} ${label}`)
    .join("");
}

/**
 * @param {number} n
 * @param {string} noun
 * @returns {string}
 */
function count(n, noun) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
