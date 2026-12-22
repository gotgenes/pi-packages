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
