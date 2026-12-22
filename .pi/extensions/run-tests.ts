/**
 * run_tests — run a package's Vitest files and report a short result with the real outcome.
 *
 * Project-local extension (auto-discovered from `.pi/extensions/`). Piping `vitest run` through
 * `grep` or `tail` to shorten it replaces Vitest's exit status with the filter's; this tool gives
 * the short answer directly. The decisions (the invocation, reading the run, rendering it) live in
 * `scripts/vitest/`, where the root Vitest suite tests them; this file only wires Pi's context,
 * `pi.exec`, and the file system to them.
 *
 * `executionMode: "sequential"` makes Pi run every call of a message that holds this one in order,
 * so an `Edit` placed before it has landed by the time the tests run.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { toToolResult } from "../../scripts/vitest/run-tests.mjs";
import { executeTestRun } from "../../scripts/vitest/test-run.mjs";

// Generous headroom for a whole package suite, not an expected duration.
const TIMEOUT_MS = 10 * 60 * 1000;

export default function runTests(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "run_tests",
    label: "Run tests",
    description:
      "Run Vitest in one package and report pass or fail with counts and each failure's location, message, and diff. " +
      "A package, path, or test name that matches nothing is an error.",
    promptSnippet:
      "Run Vitest files and get a short result with the real outcome; use it instead of piping `vitest run` in bash.",
    executionMode: "sequential",
    parameters: Type.Object({
      package: Type.Optional(
        Type.String({
          description:
            "Package directory name under packages/ (e.g. pi-nocd); omit for the repo root's own tests.",
        }),
      ),
      test_paths: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Test files or directories, relative to the package (or the repo root); omit to run the whole suite.",
        }),
      ),
      test_name: Type.Optional(
        Type.String({
          description: "Vitest -t pattern; join nested names with ' > '.",
        }),
      ),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const request = {
        pkg: params.package,
        testPaths: params.test_paths ?? [],
        testName: params.test_name,
      };
      const dir = mkdtempSync(join(tmpdir(), "run-tests-"));
      try {
        const run = await executeTestRun(request, {
          cwd: ctx.cwd,
          reportFile: join(dir, "report.json"),
          readFile: readFileSync,
          exec: (command, args, options) =>
            pi.exec(command, args, { ...options, signal, timeout: TIMEOUT_MS }),
        });
        const { text, isError } = toToolResult(run, request);
        return { content: [{ type: "text", text }], details: run, isError };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  });
}
