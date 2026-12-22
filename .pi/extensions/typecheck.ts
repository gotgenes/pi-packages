/**
 * typecheck — type-check one package, or all of them, and report the errors with the real outcome.
 *
 * Project-local extension (auto-discovered from `.pi/extensions/`). Piping `pnpm run check`
 * through a filter to shorten it replaces its exit status with the filter's; this tool gives the
 * short answer directly. The decisions (the command, parsing tsc's errors, rendering them) live in
 * `scripts/typecheck/typecheck.mjs`, where the root Vitest suite tests them; this file only wires
 * Pi's context and `pi.exec` to that core.
 *
 * `executionMode: "sequential"` makes Pi run every call of a message that holds this one in order,
 * so an `Edit` placed before it has landed by the time the check runs.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import {
  toToolResult,
  typecheckInvocation,
} from "../../scripts/typecheck/typecheck.mjs";

// Generous headroom for checking every package, not an expected duration.
const TIMEOUT_MS = 10 * 60 * 1000;

export default function typecheck(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "typecheck",
    label: "Typecheck",
    description:
      "Type-check one package, or every package, with tsc and report pass or fail with each type error's location and message. " +
      "A package that does not exist is an error.",
    promptSnippet:
      "Type-check packages and get a short result with the real outcome; use it instead of piping `pnpm run check` in bash.",
    executionMode: "sequential",
    parameters: Type.Object({
      package: Type.Optional(
        Type.String({
          description:
            "Package directory name under packages/ (e.g. pi-nocd); omit to check every package.",
        }),
      ),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const { command, args } = typecheckInvocation(params.package);
      const finished = await pi.exec(command, args, {
        cwd: ctx.cwd,
        signal,
        timeout: TIMEOUT_MS,
      });
      const { text, isError } = toToolResult(finished, params.package);
      return { content: [{ type: "text", text }], details: finished, isError };
    },
  });
}
