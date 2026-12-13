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
