import { describe, expect, it } from "vitest";

import { vitestInvocation } from "../../scripts/vitest/test-run.mjs";

describe("vitestInvocation", () => {
  it("runs a package's test file through pnpm --filter", () => {
    expect(
      vitestInvocation({
        pkg: "pi-nocd",
        testPaths: ["test/working-directory-prompt.test.ts"],
        reportFile: "/tmp/mutate-x/report.json",
      }),
    ).toEqual({
      command: "pnpm",
      args: [
        "--filter",
        "@gotgenes/pi-nocd",
        "exec",
        "vitest",
        "run",
        "test/working-directory-prompt.test.ts",
        "--reporter=json",
        "--outputFile.json=/tmp/mutate-x/report.json",
      ],
    });
  });

  it("runs the repo root's own Vitest when no package is given", () => {
    expect(
      vitestInvocation({
        testPaths: ["test/lint/invisible-characters.test.mjs"],
        reportFile: "/tmp/mutate-x/report.json",
      }),
    ).toEqual({
      command: "pnpm",
      args: [
        "exec",
        "vitest",
        "run",
        "test/lint/invisible-characters.test.mjs",
        "--reporter=json",
        "--outputFile.json=/tmp/mutate-x/report.json",
      ],
    });
  });

  it("passes each test path as its own argument", () => {
    expect(
      vitestInvocation({
        testPaths: ["test/lint", "test/mutate/mutation.test.mjs"],
        reportFile: "/tmp/mutate-x/report.json",
      }).args,
    ).toEqual([
      "exec",
      "vitest",
      "run",
      "test/lint",
      "test/mutate/mutation.test.mjs",
      "--reporter=json",
      "--outputFile.json=/tmp/mutate-x/report.json",
    ]);
  });

  it("runs the whole suite when given no test path", () => {
    expect(
      vitestInvocation({
        testPaths: [],
        reportFile: "/tmp/mutate-x/report.json",
      }).args,
    ).toEqual([
      "exec",
      "vitest",
      "run",
      "--reporter=json",
      "--outputFile.json=/tmp/mutate-x/report.json",
    ]);
  });

  it("passes a test name as one -t argument", () => {
    expect(
      vitestInvocation({
        pkg: "pi-nocd",
        testPaths: ["test/working-directory-prompt.test.ts"],
        testName:
          "buildWorkingDirectoryPrompt > is the instruction sentence alone",
        reportFile: "/tmp/mutate-x/report.json",
      }).args.slice(-2),
    ).toEqual([
      "-t",
      "buildWorkingDirectoryPrompt > is the instruction sentence alone",
    ]);
  });
});
