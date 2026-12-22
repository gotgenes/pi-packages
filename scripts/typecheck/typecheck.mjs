// The functional core of the project-local `typecheck` tool
// (`.pi/extensions/typecheck.ts`): which command checks the types, and what its
// output says. The exit status alone decides pass or fail, so output this file
// cannot parse is still reported as a failure.

import path from "node:path";

import { count, firstNonBlankLine } from "../lib/text.mjs";

/** How many type errors are shown; the rest are only counted. */
const SHOWN_ERRORS = 20;

/**
 * The command that type-checks one package, or every package without `pkg`.
 *
 * pnpm skips a package that does not exist with a zero exit unless
 * `--fail-if-no-match` is given, and stops at the first failing package of a
 * recursive run unless `--no-bail` is.
 *
 * @param {string | undefined} pkg A directory name under `packages/`.
 * @returns {{ command: "pnpm", args: string[] }}
 */
export function typecheckInvocation(pkg) {
  return {
    command: "pnpm",
    args:
      pkg === undefined
        ? ["-r", "--no-bail", "run", "check"]
        : [
            "--filter",
            `@gotgenes/${pkg}`,
            "--fail-if-no-match",
            "run",
            "check",
          ],
  };
}

/**
 * @param {{ code: number, killed: boolean, stdout: string, stderr: string }} finished
 * @param {string | undefined} pkg
 * @returns {{ text: string, isError: boolean }}
 */
export function toToolResult(finished, pkg) {
  if (finished.killed) return failed(["terminated (timeout or abort)"]);
  if (finished.code === 0) {
    const scope = pkg === undefined ? "any package" : `packages/${pkg}`;
    return { text: `passed: no type errors in ${scope}`, isError: false };
  }
  const errorsByPackage = typeErrors(finished.stdout, pkg);
  const errors = [...errorsByPackage.values()].flat();
  if (errors.length === 0) return failed([failureReason(finished)]);

  const scope =
    pkg === undefined
      ? count(errorsByPackage.size, "package")
      : `packages/${pkg}`;
  const rest = errors.length - SHOWN_ERRORS;
  return failed([
    `${count(errors.length, "type error")} in ${scope}`,
    ...errors.slice(0, SHOWN_ERRORS).map((lines) => lines.join("\n")),
    ...(rest > 0 ? [`and ${count(rest, "more type error")}`] : []),
  ]);
}

/**
 * @param {string[]} lines
 * @returns {{ text: string, isError: true }}
 */
function failed(lines) {
  return { text: `failed: ${lines.join("\n")}`, isError: true };
}

/**
 * Each type error's lines, tsc's indented detail included, by package
 * directory.
 *
 * A recursive run interleaves the packages' output, so a detail line belongs to
 * the last error of its own package, not to the last error printed.
 *
 * @param {string} stdout
 * @param {string | undefined} pkg
 * @returns {Map<string, string[][]>}
 */
function typeErrors(stdout, pkg) {
  /** @type {Map<string, string[][]>} */
  const byPackage = new Map();
  for (const { dir, text } of packageLines(stdout, pkg)) {
    const error = locatedError(text, dir);
    if (error !== undefined) {
      byPackage.set(dir, [...(byPackage.get(dir) ?? []), [error]]);
    } else if (/^\s+\S/.test(text)) {
      byPackage.get(dir)?.at(-1)?.push(text);
    }
  }
  return byPackage;
}

/**
 * The lines the check scripts printed, each with its package's directory.
 *
 * pnpm prefixes each line of a recursive run with `packages/<dir> check: `, and
 * prints a single package's output as it is.
 *
 * @param {string} stdout
 * @param {string | undefined} pkg
 * @returns {{ dir: string, text: string }[]}
 */
function packageLines(stdout, pkg) {
  const lines = stdout.split("\n");
  if (pkg !== undefined) {
    return lines.map((text) => ({ dir: `packages/${pkg}`, text }));
  }
  return lines.flatMap((line) => {
    const match = /^(\S+) check: (.*)$/.exec(line);
    return match ? [{ dir: match[1], text: match[2] }] : [];
  });
}

/**
 * A line that starts a type error, with its path made relative to the repo
 * root, or `undefined` for any other line.
 *
 * @param {string} text
 * @param {string} dir
 * @returns {string | undefined}
 */
function locatedError(text, dir) {
  if (/^error TS\d+: /.test(text)) return `${dir}: ${text}`;
  const match = /^(\S.*?)(\(\d+,\d+\): error TS\d+: .*)$/.exec(text);
  return match ? path.posix.join(dir, match[1]) + match[2] : undefined;
}

/**
 * @param {{ code: number, stdout: string, stderr: string }} finished
 * @returns {string}
 */
function failureReason({ code, stdout, stderr }) {
  // pnpm echoes the script it runs to stderr as `$ tsc --noEmit`.
  const withoutEcho = stderr.replace(/^\$ .*$/gm, "");
  return (
    firstNonBlankLine(withoutEcho) ??
    firstNonBlankLine(stdout) ??
    `exit code ${code} with no output`
  );
}
