import { describe, expect, it } from "vitest";

import {
  toToolResult,
  typecheckInvocation,
} from "../../scripts/typecheck/typecheck.mjs";

describe("typecheckInvocation", () => {
  it("runs one package's check script, failing when the package does not exist", () => {
    expect(typecheckInvocation("pi-nocd")).toEqual({
      command: "pnpm",
      args: [
        "--filter",
        "@gotgenes/pi-nocd",
        "--fail-if-no-match",
        "run",
        "check",
      ],
    });
  });

  it("runs every package's, going on after one fails", () => {
    expect(typecheckInvocation(undefined)).toEqual({
      command: "pnpm",
      args: ["-r", "--no-bail", "run", "check"],
    });
  });
});

describe("toToolResult", () => {
  /** @param {Record<string, unknown>} changes */
  function finished(changes) {
    return { code: 0, killed: false, stdout: "", stderr: "", ...changes };
  }

  describe("a clean check", () => {
    it("names the package", () => {
      expect(
        toToolResult(finished({ stderr: "$ tsc --noEmit\n" }), "pi-nocd"),
      ).toEqual({
        text: "passed: no type errors in packages/pi-nocd",
        isError: false,
      });
    });

    it("covers every package", () => {
      expect(
        toToolResult(
          finished({
            stdout: [
              "Scope: 9 of 10 workspace projects",
              "packages/pi-nocd check$ tsc --noEmit",
              "packages/pi-nocd check: Done",
            ].join("\n"),
          }),
          undefined,
        ),
      ).toEqual({
        text: "passed: no type errors in any package",
        isError: false,
      });
    });
  });

  describe("one package's errors", () => {
    it("keeps each error's detail and gives paths from the repo root", () => {
      expect(
        toToolResult(
          finished({
            code: 1,
            stdout: [
              "test/t.ts(1,47): error TS2322: Type 'number' is not assignable to type 'string'.",
              "test/t.ts(2,14): error TS2322: Type 'A' is not assignable to type 'B'.",
              "  Types of parameters 'a' and 'a' are incompatible.",
              "    Type 'C' is not assignable to type 'D'.",
              "../pi-colgrep/src/x.ts(3,1): error TS2304: Cannot find name 'y'.",
              "",
            ].join("\n"),
            stderr: "$ tsc --noEmit\n[ELIFECYCLE] Command failed.\n",
          }),
          "pi-nocd",
        ),
      ).toEqual({
        text: [
          "failed: 3 type errors in packages/pi-nocd",
          "packages/pi-nocd/test/t.ts(1,47): error TS2322: Type 'number' is not assignable to type 'string'.",
          "packages/pi-nocd/test/t.ts(2,14): error TS2322: Type 'A' is not assignable to type 'B'.",
          "  Types of parameters 'a' and 'a' are incompatible.",
          "    Type 'C' is not assignable to type 'D'.",
          "packages/pi-colgrep/src/x.ts(3,1): error TS2304: Cannot find name 'y'.",
        ].join("\n"),
        isError: true,
      });
    });

    it("names the package for an error that has no file", () => {
      expect(
        toToolResult(
          finished({
            code: 2,
            stdout:
              "error TS18003: No inputs were found in config file 'tsconfig.json'.\n",
          }),
          "pi-nocd",
        ),
      ).toEqual({
        text: [
          "failed: 1 type error in packages/pi-nocd",
          "packages/pi-nocd: error TS18003: No inputs were found in config file 'tsconfig.json'.",
        ].join("\n"),
        isError: true,
      });
    });

    it("counts the errors after the twentieth", () => {
      const errors = Array.from(
        { length: 22 },
        (_, i) => `src/a.ts(${i + 1},1): error TS2304: Cannot find name 'x'.`,
      );
      expect(
        toToolResult(
          finished({ code: 1, stdout: errors.join("\n") }),
          "pi-nocd",
        ).text.split("\n"),
      ).toEqual([
        "failed: 22 type errors in packages/pi-nocd",
        ...errors.slice(0, 20).map((error) => `packages/pi-nocd/${error}`),
        "and 2 more type errors",
      ]);
    });
  });

  it("keeps each package's detail with its own error when their output interleaves", () => {
    expect(
      toToolResult(
        finished({
          code: 1,
          stdout: [
            "Scope: 9 of 10 workspace projects",
            "packages/pi-nocd check$ tsc --noEmit",
            "packages/pi-colgrep check$ tsc --noEmit",
            "packages/pi-nocd check: test/t.ts(2,14): error TS2322: nocd error.",
            "packages/pi-colgrep check: test/u.ts(1,14): error TS2322: colgrep error.",
            "packages/pi-nocd check:   nocd detail.",
            "packages/pi-colgrep check:   colgrep detail.",
            "packages/pi-nocd check: Failed",
            "[ELIFECYCLE] Command failed with exit code 1.",
            "packages/pi-colgrep check: Failed",
          ].join("\n"),
          stderr: "Error: ERR_PNPM_RECURSIVE_FAIL\n",
        }),
        undefined,
      ),
    ).toEqual({
      text: [
        "failed: 2 type errors in 2 packages",
        "packages/pi-nocd/test/t.ts(2,14): error TS2322: nocd error.",
        "  nocd detail.",
        "packages/pi-colgrep/test/u.ts(1,14): error TS2322: colgrep error.",
        "  colgrep detail.",
      ].join("\n"),
      isError: true,
    });
  });

  describe("a check that failed without a type error", () => {
    it.each([
      [
        "pnpm's reason on stdout",
        { stdout: 'No projects matched the filters in "/repo"\n' },
        'failed: No projects matched the filters in "/repo"',
      ],
      [
        "stderr's first line that is not the echoed script",
        {
          stdout: "something else\n",
          stderr: "$ tsc --noEmit\nsh: tsc: command not found\n",
        },
        "failed: sh: tsc: command not found",
      ],
      [
        "the exit code when there is no output",
        {},
        "failed: exit code 1 with no output",
      ],
    ])("gives %s", (_label, output, text) => {
      expect(toToolResult(finished({ code: 1, ...output }), "pi-nocd")).toEqual(
        { text, isError: true },
      );
    });

    it("says it was terminated, whatever it had printed", () => {
      expect(
        toToolResult(
          finished({
            code: 143,
            killed: true,
            stdout: "src/a.ts(1,1): error TS2304: Cannot find name 'x'.\n",
          }),
          "pi-nocd",
        ),
      ).toEqual({
        text: "failed: terminated (timeout or abort)",
        isError: true,
      });
    });
  });
});
