/**
 * mutate — apply one killing mutation, run its Vitest file, and restore the file in one call.
 *
 * Project-local extension (auto-discovered from `.pi/extensions/`). `/tdd-plan` uses it to
 * verify each step's killing mutation. The decisions (locating the mutation, judging the run,
 * rendering the result) live in `scripts/mutate/mutation.mjs`, and running Vitest and reading
 * its report in `scripts/vitest/`, shared with `run_tests`. The root Vitest suite tests both;
 * this file only wires Pi's context, `pi.exec`, and the file system to them.
 *
 * `executionMode: "sequential"` is load-bearing: Pi's agent loop (`executeToolCalls`) runs every
 * call in a batch one at a time, in message order, when any call names a sequential tool. That is
 * what stops a `mutate` call batched beside an `Edit` of the same file from racing it.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { runMutation, toToolResult } from "../../scripts/mutate/mutation.mjs";

// One test file per call; ten minutes is generous headroom, not an expected duration.
const TIMEOUT_MS = 10 * 60 * 1000;

export default function mutate(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "mutate",
    label: "Mutate",
    description:
      "Apply one killing mutation to a source file, run one Vitest file, restore the file's original bytes whatever the run did, and report killed, survived, no-tests, or errored with the failing test names. " +
      "find must occur exactly once in the file. No save or restore call is needed.",
    promptSnippet:
      "Apply a killing mutation, run its Vitest file, and restore the file in one call.",
    executionMode: "sequential",
    parameters: Type.Object({
      path: Type.String({
        description: "Source file to mutate, relative to the repo root.",
      }),
      find: Type.String({
        description: "Exact text to replace; must occur exactly once.",
      }),
      replace: Type.String({
        description: "Replacement text, inserted verbatim; empty deletes.",
      }),
      package: Type.Optional(
        Type.String({
          description:
            "Package directory name under packages/ (e.g. pi-nocd); omit for the repo root's own tests.",
        }),
      ),
      test_path: Type.String({
        description:
          "Test file to run, relative to the package (or the repo root).",
      }),
      test_name: Type.Optional(
        Type.String({
          description: "Vitest -t pattern; join nested names with ' > '.",
        }),
      ),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const dir = mkdtempSync(join(tmpdir(), "mutate-"));
      try {
        const result = await runMutation(
          {
            path: params.path,
            find: params.find,
            replace: params.replace,
            pkg: params.package,
            testPath: params.test_path,
            testName: params.test_name,
          },
          {
            cwd: ctx.cwd,
            reportFile: join(dir, "report.json"),
            io: { readFile: readFileSync, writeFile: writeFileSync },
            exec: (command, args, options) =>
              pi.exec(command, args, {
                ...options,
                signal,
                timeout: TIMEOUT_MS,
              }),
          },
        );
        const { text, isError } = toToolResult(result);
        return { content: [{ type: "text", text }], details: result, isError };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  });
}
