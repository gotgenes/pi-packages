---
issue: 1190
issue_title: "Add a project-local tool that runs one Vitest file and reports a compact, unpiped result"
---

# Add `run_tests` and `typecheck` tools, and give `mutate` the same reading of a run

## Release Recommendation

**Release:** ship independently

Every file this plan touches sits outside `packages/` (`scripts/`, `test/`, `.pi/`, `AGENTS.md`, `README.md`), so `/ship` dispatches no release; the issue is in no package roadmap.

## Problem Statement

Agents pipe `vitest run` and `pnpm run check` through `grep`, `tail`, or `head` to keep the output short, and the pipe replaces the command's exit status with the filter's.
[#973] wrote a "run Vitest bare" rule instead of building a tool, and the habit did not move.
A deny rule cannot enforce it, because the permission gate splits a pipeline into units and never sees the pipe.
A tool that returns the short answer directly removes the reason to pipe.

## Goals

- A `run_tests` tool runs a package's Vitest files (several, one, or the whole suite, optionally narrowed by test name) and returns counts plus each failure's name, location, message, and diff.
- It never reports a silent pass: a mistyped package, a mistyped path among good ones, and a test name that matches nothing are errors.
- A `typecheck` tool runs one package's `check` script, or every package's, and returns each type error with a repo-relative path.
- `mutate` and `run_tests` read a Vitest run through the same code, and a `mutate` result names the real cause when a hook or an unhandled error broke the run.
- The `testing` skill, `/tdd-plan`, and `/build-plan` name the tools, and the prose they replace goes away.

Non-breaking: project-local tools and workflow guidance only.

## Non-Goals

- **A deny rule on `vitest run` in bash.**
  Spikes (`--reporter=verbose`) and coverage runs need it.
  Whether to escalate is decided by re-measuring (see Open Questions).
- **Coverage, reporter choice, or any other Vitest flag** on `run_tests`; those runs stay in bash.
- **The root gates** (`pnpm run test`, `pnpm run lint`, `pnpm fallow dead-code`), which stay in bash with the `git-workflow` redirect recipe.
- **Giving the read-only subagents the tools.**
  `.pi/agents/*.md` list `read, grep, find, ls, bash`, and the reviewer runs root gates, not single files.
- **Showing diffs in `mutate` results.**
  A killing mutation needs the names of the tests it killed; its text stays one line per failure.
- **A shared helper for the `.pi/extensions/*.ts` shells.**
  Pi loads every `.ts` file directly in that directory as an extension, so a helper there would be reported as a broken one; the repeated wiring is short.

## Background

### The habit, measured

Regex counts over every `pi-packages` session transcript, counting `bash` calls whose command contains `vitest run` or `run check` / `tsc --noEmit`, and a pipe into `tail`, `grep`, `head`, `rg`, `sed`, or `awk`:

| Measure (2026-12-01 to 2026-12-22)                               | Count           |
| ---------------------------------------------------------------- | --------------- |
| `vitest run` commands, piped                                     | 405 of 557      |
| piped, with failing tests in the output, and reported as success | 134             |
| naming several test files / one / none                           | 252 / 184 / 121 |
| `check` commands, piped                                          | 234 of 343      |

| Measure (2026-12-13 to 2026-12-22)                                 | Count                   |
| ------------------------------------------------------------------ | ----------------------- |
| grepped runs whose filter looks for `Expected`, `Received`, errors | 64 of 226               |
| `check` commands beside Vitest / alone                             | 128 / 96                |
| failures per failing run                                           | median 3, p90 9, max 44 |
| `mutate` calls, since the prompt began naming it                   | 371                     |

So the issue's "one Vitest file" is too narrow, the diff is something agents look for, and a tool a prompt names does get used.

### What Vitest's JSON report leaves out

`mutate` runs `--reporter=json` and classifies the report in `classifyRun`.
Measured on Vitest 5.1.1 with probe files in a real package:

| Run                                                     | `classifyRun` today                                                                          |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| a file with failing tests, plus a file that cannot load | `killed`; the unloadable file is not mentioned                                               |
| a `describe`-level `beforeAll` throws                   | `errored`, detail `Error: ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL`                                |
| an error escapes after the tests pass                   | the same                                                                                     |
| `toEqual` / `toBe` fails                                | the message's first line; the diff is absent (`failureMessages` is `e.stack \|\| e.message`) |

### Silent passes, measured

| Run                                                       | Exit                                              |
| --------------------------------------------------------- | ------------------------------------------------- |
| `pnpm --filter @gotgenes/nope run check`                  | 0                                                 |
| the same with `--fail-if-no-match`                        | 1, with the reason on **stdout** and stderr empty |
| `vitest run <good path> <mistyped path>`                  | 0, running only the good one                      |
| `vitest run <path> -t "no such"`                          | 0, everything skipped                             |
| `pnpm run check` with errors in one package               | 1, and pnpm cancels the packages still running    |
| `pnpm -r --no-bail run check` with errors in two packages | 1, reporting both packages                        |

### Existing pieces

- `scripts/mutate/mutation.mjs` is the tested core of `mutate`; `.pi/extensions/mutate.ts` is its shell and imports only `runMutation` and `toToolResult`.
- `test/helpers/memory-io.mjs` is the in-memory file system the `runMutation` tests use.
- `vitest.config.mjs` includes `test/**/*.test.mjs`; `.fallowrc.json` lists `scripts/**/*.mjs` as `supportEntry` and ignores `**/test/fixtures/**` and `.pi/**`.
- Nothing type-checks `scripts/**/*.mjs` or `.pi/**`, so a renamed field is caught only by a test.
- Pi runs a whole message's tool calls in order when any of them is a tool with `executionMode: "sequential"`, and one call's error does not stop the next (`executeToolCallsSequential` in Pi 1.11.0's `pi-agent-core/dist/agent-loop.js`).

AGENTS.md constraint that applies: a tool edited or added this session is not the one the session runs, so live checks go through a fresh `pi -p`.

## Design Overview

### Placement

```text
.pi/extensions/run-tests.ts          shell for run_tests
.pi/extensions/typecheck.ts          shell for typecheck
.pi/extensions/mutate.ts             unchanged code, updated header comment
scripts/vitest/run-reporter.mjs      Vitest reporter: writes the facts of a run as JSON
scripts/vitest/test-run.mjs          invocation, reading, and execution of a run (shared)
scripts/vitest/run-tests.mjs         renders a run for run_tests
scripts/mutate/mutation.mjs          judges a run as killed / survived / no-tests / errored
scripts/typecheck/typecheck.mjs      invocation and rendering for typecheck
scripts/lib/text.mjs                 firstLine, clipLines, messageOf
```

`mutation.mjs` and `run-tests.mjs` import `test-run.mjs`; nothing imports back, and `test-run.mjs` names the reporter only by path.

### The report and the run

```ts
interface RunError { name: string; message: string; diff?: string; location?: string } // location: "test/a.test.ts:12"

interface RunReport {
  files: string[];                 // relative to the package
  filesRun: number;                // those not skipped whole
  tests: { passed: number; failed: number; skipped: number; unfinished: number };
  failures: { kind: "file" | "suite" | "test"; file: string; name: string; errors: RunError[] }[];
  unhandledErrors: RunError[];
}

type TestRun =
  | { kind: "not-run"; reason: string }
  | ({ kind: "completed"; exitCode: number; unmatchedPaths: string[] } & RunReport);
```

`run-reporter.mjs` is a default-export class with `onInit(vitest)` and `onTestRunEnd(modules, unhandledErrors)`.
It reads the output path from Vitest's own `config.outputFile`, so no environment variable is needed.
It uses the public reporter API: `module.errors()`, `module.children.allSuites()`, `suite.errors()`, `module.children.allTests()`, `test.result()`, `test.fullName`.
It strips ANSI codes from messages and diffs (a transform error's message carries them), and drops the constant `- Expected` / `+ Received` legend from a diff.
A file-level hook failure arrives as `kind: "file"` and a `describe`-level one as `kind: "suite"`; a crashed worker leaves its tests `unfinished` and adds an unhandled error (all measured).

### `test-run.mjs`

- `vitestInvocation({ pkg, testPaths, testName, reporter, reportFile })`: `pnpm [--filter @gotgenes/<pkg> --fail-if-no-match] exec vitest run <paths…> --reporter=<reporter> --outputFile=<reportFile> [--testNamePattern=<name>(?:)]`.
  The empty group makes Vitest filter by a name such as `0`, which it otherwise reads as no filter, and a path that starts with `-` gets a `./` so that it is not read as an option.
- `readTestRun({ code, killed, stdout, stderr, reportText }, testPaths, packageDir)`: pure.
  Terminated, missing-report, and unreadable-report runs are `not-run`; a missing report's reason is the first line of stderr that is neither blank nor Vitest's banner, then of stdout.
  A path is unmatched when no file in `files` contains it, by the rule of Vitest's `filterTestFiles`: the path as typed or relative to the package, in any letter case, with a trailing slash kept and a `:line` suffix dropped.
- `executeTestRun({ pkg, testPaths, testName }, { cwd, reportFile, readFile, exec })`: spawns, reads the report, and returns a `TestRun`.
  A spawn failure is `not-run` with `test run failed: <message>`, and a name that is not a valid pattern is `not-run` without spawning.
  The reporter's path is `path.join(cwd, "scripts/vitest/run-reporter.mjs")`, so a worktree uses its own copy.

### Consumers

```js
// scripts/mutate/mutation.mjs, inside runMutation's try/finally
io.writeFile(target, located.mutated);
classification = judgeRun(await executeTestRun(
  { pkg: request.pkg, testPaths: [request.testPath], testName: request.testName },
  { cwd, reportFile, readFile: io.readFile, exec },
));

// .pi/extensions/run-tests.ts
const run = await executeTestRun(request, { cwd: ctx.cwd, reportFile, readFile: readFileSync, exec });
const { text, isError } = toToolResult(run, request);
```

`judgeRun(run)` keeps today's verdict meanings, in this order:

1. `not-run` is `errored` with its reason.
2. An unmatched path is `errored`: `no test file matches <path>`.
3. A non-zero exit with `tests.failed > 0` and at least one failure of kind `test` is `killed`, never decided from `failures.length`, which also holds file and suite entries.
4. Any other non-zero exit is `errored`, naming the first file, suite, or unhandled error, else the exit code.
5. A zero exit with `tests.failed > 0` is `errored`: the report contradicts the run.
6. `tests.passed === 0` is `no-tests`.
7. Otherwise `survived`.

A failed test's message is `<name>: <first line of message>`, which matched today's text in every one of 40 replayed mutations.

### `run_tests`

| Parameter    | Required | Meaning                                                                   |
| ------------ | -------- | ------------------------------------------------------------------------- |
| `package`    | no       | Package directory name (`pi-nocd`); omit for the repo root's own tests    |
| `test_paths` | no       | Files or directories relative to the package; omit to run the whole suite |
| `test_name`  | no       | Vitest `-t` pattern; nested names join with `" > "`                       |

```text
passed: 4 tests in 1 file, 3 skipped
```

```text
failed: 1 of 3 tests failed in 2 files, 1 error outside a test, 3 skipped
× test/a.test.ts > outer > compares objects (test/a.test.ts:4)
    AssertionError: expected { a: 1 } to deeply equal { a: 2 }
      {
    -   "a": 2,
    +   "a": 1,
      }
× test/a.test.ts > hooked [suite] (test/a.test.ts:8)
    Error: hook boom
```

- A run **passed** only when it completed with exit 0, matched every path, and passed at least one test; anything else sets `isError`, as a bare bash call would.
- The first 10 failures are shown in full and the rest by name (p90 is 9 failures per failing run).
- A message or a diff longer than 40 lines is clipped with a line saying how many were cut and that a bash run shows them all (measured maxima: 34 and 48 lines).
- An unmatched path leads the text: `failed: no test file matches test/typo.test.ts (paths are relative to packages/pi-nocd)`.
- A run where nothing executed says `failed: no test ran; check test_name`.
- A non-zero exit whose report names no failure says so with the exit code, so it never reads as a pass.

### `typecheck`

One optional parameter, `package`.
With it: `pnpm --filter @gotgenes/<pkg> --fail-if-no-match run check`.
Without it: `pnpm -r --no-bail run check`, so one failing package does not hide the others.

Each error is tsc's line plus its indented continuation lines, with the path made repo-relative (`packages/pi-nocd/test/t.ts(1,14): error TS2322: …`).
Errors are grouped by pnpm's `packages/<dir> check:` prefix before continuations are attached, because a recursive run interleaves packages.
At most 20 errors are shown, with a count of the rest.
A non-zero exit with no parsed error returns the first non-blank line of stderr or stdout as the reason; the exit status decides `isError`, never the parse.

### Both shells

Both declare `executionMode: "sequential"`, a `promptSnippet` that says to use the tool instead of piping the bash command, a 10-minute timeout like `mutate`, and no `promptGuidelines`.
Sequential execution lets an `Edit` and a run share a message, and lets `run_tests` and `typecheck` share one with each reporting its own result, which replaces the `&&` recipe.

### Evidence

The prototype reporter ran beside Vitest's JSON report over 60 mutations taken from the `mutate` calls in this repo's session transcripts and re-applied to the current tree.
Verdicts and failing test names agreed in all 60, and 180 of 208 failures carried a diff.
In a 24-mutation sample the median failing result was 616 characters, against 4930 for Vitest's default output.
Every replay, across three overlapping samples of 60, 24, and 40, was a killed mutation, so the other verdicts rest on the probe files above and on the unit tests.

## Module-Level Changes

- `scripts/vitest/test-run.mjs` (new): `vitestInvocation` moved from `mutation.mjs` (Steps 1–2); `readTestRun` (Step 5); `executeTestRun` (Step 7).
- `scripts/lib/text.mjs` (new, Step 3): `firstLine` and `messageOf` from `mutation.mjs`; `clipLines` joins in Step 8.
- `scripts/vitest/run-reporter.mjs` (new, Step 4).
- `test/fixtures/vitest-run/` (new, Step 4): `vitest.config.mjs` including only `*.case.mjs`, and `failing.case.mjs`, `unloadable.case.mjs`, `late-error.case.mjs`.
- `scripts/mutate/mutation.mjs`: loses `vitestInvocation`, `classifyRun`, `failedTests`, `readReport`, `firstLine`, `messageOf`; gains `judgeRun` (Steps 1–3, 6, 7).
- `scripts/vitest/run-tests.mjs` (new, Step 8), `scripts/typecheck/typecheck.mjs` (new, Step 10).
- `.pi/extensions/run-tests.ts` (new, Step 9), `.pi/extensions/typecheck.ts` (new, Step 11).
- `.pi/extensions/mutate.ts` (Step 7): header comment only, which says the Vitest invocation and classification live in `mutation.mjs`.
- `test/vitest/test-run.test.mjs`, `test/vitest/run-reporter.test.mjs`, `test/vitest/run-tests.test.mjs`, `test/typecheck/typecheck.test.mjs` (new); `test/mutate/mutation.test.mjs` (modified).
- `.pi/skills/testing/SKILL.md`, `.pi/prompts/tdd-plan.md`, `.pi/prompts/build-plan.md`, `.pi/skills/git-workflow/SKILL.md`, `AGENTS.md`, `README.md` (Step 12), as drafted below.

### Drafted text for Step 12

`.pi/skills/testing/SKILL.md`, `## Type checking`: "Run `pnpm run check` (`tsc --noEmit`) for type-only changes." becomes "Run the `typecheck` tool for type-only changes."

`.pi/skills/testing/SKILL.md`, `## Running tests`: the bullets "Run a single file", "Run the full suite", "Run Vitest bare", "Pair a run with the typecheck", and "When a multi-file run reports a failure" are replaced by:

```markdown
- Run tests with the `run_tests` tool: `package` (omit it for the repo root's own tests), `test_paths` (files or directories relative to the package; omit it for the whole suite), and `test_name` for one test.
  It reports the real outcome with each failure's message and diff, and a mistyped package, path, or name is an error rather than a pass.
  Vitest joins a nested name with `>` (`<describe> > <test>`); a space-joined name matches nothing.
- Send `typecheck` in the same message as `run_tests` to get both results.
  Either tool makes Pi run its whole message in order, so an `Edit` placed before it has landed by the time it runs.
- Run Vitest in bash only for what the tool does not cover, such as `--coverage` or a spike's `--reporter=verbose`, and never through a pipe, which replaces the exit status with the filter's.
```

`.pi/prompts/tdd-plan.md`:

- Red, the run sentence: "Run only the affected test files with the `run_tests` tool and confirm the failures are the ones the step predicts."
- Green: "Re-run the same files and confirm green." and "…run the `typecheck` tool before committing…".
- Baseline item 1 and the after-last-step item 2: the `typecheck` tool with no `package`.

`.pi/prompts/build-plan.md` lines 64 and 112: the same `typecheck` substitution.

`.pi/skills/git-workflow/SKILL.md`, `## Gating a commit on a check`: the redirect recipe's example command changes from `pnpm run check` to `pnpm run lint`.

`AGENTS.md`, after "Never batch an edit with a call that reads, runs, copies, or diffs the same file.": "`mutate`, `run_tests`, and `typecheck` are the exception: Pi runs a message that contains one of them in order."

`README.md`, the `.pi/extensions/` bullet: add `run_tests` and `typecheck`, which run tests and type checks and report a short result.

### Predicted unchanged

- `vitest.config.mjs`: the fixtures end in `.case.mjs`, so the root suite does not collect them (measured: 334 tests with and without them).
- `.fallowrc.json`: `pnpm fallow dead-code` reported no issues with the reporter and fixtures in place (measured).
- `.pi/extensions/pi-permission-system/config.json`: neither tool runs a model-authored shell command, and `mutate` needed no entry.
- `.pi/prompts/pr-review.md` line 84: it runs checks from a second worktree, and the tools run in `ctx.cwd`.
- `.pi/skills/improvement-discovery/SKILL.md`, `.pi/skills/fallow/SKILL.md`, `.pi/skills/upstream-watch/SKILL.md`: their Vitest commands collect coverage or run in a scratch tree.
- `.pi/prompts/tdd-plan.md` step 3 (`mutate`): its verdict descriptions stay true.

## Test Impact Analysis

1. New tests: `readTestRun`, `judgeRun`, both `toToolResult` functions, and tsc parsing are pure value tests.
   The reporter gets one acceptance test that runs a real Vitest over the fixtures, since only Vitest can supply the objects it reads (measured: 0.57 s, and nesting inside the root suite works).
2. Replaced tests: the nine `classifyRun` tests go in Step 7; Steps 5 and 6 land their replacements first.
3. Tests that stay as they are: `locateMutation`, `toToolResult` in `mutation.test.mjs`, and the four `runMutation` refusal cases.
   The five located-mutation tests keep their claims; only `KILLED_REPORT`, one argument list, and `stdout` in the fakes change.

The shells have no automated tests, as nothing under `.pi/` does; Steps 9 and 11 check them live.

## Invariants at risk

- **`mutate` restores the original bytes whatever the run did.**
  Pinned by the `runMutation` located-mutation tests, which use the real `runMutation` against `memoryIo`; Step 7 must leave the `finally` untouched.
- **`mutate`'s verdicts and its killed and survived text do not change.**
  Pinned by the `toToolResult` tests and by Step 6's `judgeRun` tests; Step 7 also replays recorded mutations.
- **A `mutate` run whose mutated file breaks loading is `errored`, not `killed`.**
  Pinned today by a `classifyRun` test; its replacement in Step 6 is a `kind: "file"` failure with zero failed tests.
- **An `Edit` beside `mutate` does not race.**
  This rests on `executionMode: "sequential"`, which this plan leaves in place.

## TDD Order

The session's own `mutate` tool is the version loaded at startup.
It still reads Vitest's JSON report, so it can verify every step's mutations, including those on the new reporter.

1. **Tidy First: move `vitestInvocation` to `scripts/vitest/test-run.mjs`.**
   It keeps the file move out of Step 7's argument change.
   Move the function and its JSDoc verbatim, import it in `mutation.mjs`, and move its three tests to `test/vitest/test-run.test.mjs`.
   Commit: `refactor(scripts): move the Vitest invocation out of the mutate core`.
2. **Tidy First: take `testPaths` in `vitestInvocation`.**
   It prepares multi-file runs.
   Replace `runMutation`'s `{ ...request, reportFile }` spread with named fields and `testPaths: [request.testPath]`; nothing type-checks these files, so the exact-arguments assertion in the `runMutation` test is the guard.
   Add one test with two paths and one with none.
   Killing mutation: pass only `testPaths[0]` instead of spreading; it kills the two-path test.
   Commit: `refactor(scripts): let the Vitest invocation take several test paths`.
3. **Tidy First: move `firstLine` and `messageOf` to `scripts/lib/text.mjs`.**
   `test-run.mjs` and `mutation.mjs` both need them from Step 5 on, and `typecheck.mjs` should not import from a Vitest module.
   The existing tests cover both.
   Leave `firstLine` in `scripts/agent-docs/invocation-volume.mjs` alone; it unwraps message content and is a different function.
   Commit: `refactor(scripts): share the first-line and error-message helpers`.
4. **The reporter.**
   Acceptance test (`test/vitest/run-reporter.test.mjs`): spawn `node_modules/.bin/vitest run --root test/fixtures/vitest-run --reporter=<abs> --outputFile=<tmp>` once in `beforeAll`, and assert the whole parsed report.
   The fixtures hold a passing test, a failing `toEqual`, a skipped and a todo test, a `describe` whose `beforeAll` throws, a file that throws an ANSI-coloured message at import, and an error thrown after its test passed.
   Use a throw rather than a syntax error, because Biome checks fixtures.
   Sort `files` and `failures` by file before asserting if the order varies between runs.
   Killing mutations: skip suite errors; skip module errors; drop `diff`; return `unhandledErrors: []`; use the absolute frame path (each killed the prototype's report comparison); drop the ANSI strip, which kills the unloadable file's message.
   Run `pnpm fallow dead-code` after Green.
   Commit: `refactor(scripts): report a Vitest run with diffs, hook failures, and unhandled errors`.
5. **`readTestRun`.**
   Tests: a completed run carries the report and exit code; terminated, unreadable, and missing reports are `not-run`; the missing-report reason comes from stdout when stderr is empty; two paths with one mistyped give one unmatched path; `./test/a.test.ts`, an absolute path, and a directory all match; no requested paths means none unmatched.
   Killing mutations: read only stderr for the reason; compare paths without the `path.relative` step (kills the `./` and absolute cases); return `unmatchedPaths: []`; delete the `killed` branch.
   Commit: `refactor(scripts): read a Vitest run from its report`.
6. **`judgeRun`, beside `classifyRun`.**
   Tests, one per rule in the Design Overview's order, plus: a failed test alongside a file failure is `killed` and lists only the test; a suite failure, an unhandled error, and an exit with nothing named each give their own `errored` detail.
   Killing mutations: decide `killed` on `failures.length > 0` (kills the file-only and suite-only tests); drop the unmatched-path rule; drop the unhandled-error fallback; drop the `<name>:` prefix.
   Commit: `refactor(scripts): judge a mutation from a run's report`.
7. **Switch `mutate` onto the shared reading.**
   One commit, because the reporter flag and its reader cannot change separately.
   `vitestInvocation` emits the custom reporter and `--fail-if-no-match`; `executeTestRun` lands with tests for a spawn that rejects and a report that is missing; `runMutation` uses it with `judgeRun`; `classifyRun`, `failedTests`, `readReport`, and the old `classifyRun` tests go.
   `runMutation`'s `catch` now covers a failed mutated write and a report of the wrong shape, so reword its detail to `mutation run failed: …` and add a test for it.
   Update the header comments in `mutation.mjs` and `mutate.ts`.
   Killing mutations: drop `--fail-if-no-match`; delete `executeTestRun`'s `catch`; move the restore out of `finally`.
   Before committing, replay at least 20 recorded `mutate` calls through the new `runMutation` with a throwaway script and compare verdicts and names with `git show HEAD:scripts/mutate/mutation.mjs`.
   Commit: `fix(mutate): name the real cause when a hook or an unhandled error breaks a mutation run`.
8. **`run-tests.mjs`.**
   Tests: the passing line with and without skips; a failing run with a diff, a suite failure, and an unhandled error; the 11th failure by name only; a clipped diff names the lines cut; an unmatched path leads the text and is an error despite exit 0; nothing executed is an error despite exit 0; a non-zero exit naming no failure is an error with the exit code; unfinished tests are counted; `not-run` gives its reason.
   Killing mutations: set `isError` from `exitCode !== 0` alone (kills the unmatched and nothing-executed tests); raise the full-detail limit to 11; drop the diff; drop the "no failure named" fallback.
   Commit: `refactor(scripts): render a Vitest run for the agent`.
9. **`.pi/extensions/run-tests.ts`.**
   Check it live through `pi -p --approve --no-session --model anthropic/claude-sonnet-5-6 --tools run_tests`, asking for the result verbatim, with: `pi-nocd` and `test/working-directory-prompt.test.ts` (expect `passed`, 4 tests); the same plus `test/typo.test.ts` (expect the unmatched-path error); package `nope` (expect pnpm's no-match reason); and the root suite with no arguments.
   Confirm `git status --short` is clean, and record the size of the tool's name, description, and schema in the commit body.
   Commit: `feat(run-tests): add a run_tests tool that reports a short result with the real outcome`.
10. **`typecheck.mjs`.**
    Tests: both invocations; a clean run; one package's errors with continuation lines and repo-relative paths; interleaved output from two packages, each continuation kept with its own error; a global `error TS18003` with no file; the 21st error only counted; exit 1 with no parsed error is an error with a reason; exit 0 is clean.
    Killing mutations: attach continuations to the last error regardless of package; drop `--no-bail`; decide `isError` from the parsed error count (kills the no-parsed-error test).
    Commit: `refactor(scripts): parse and render a type check for the agent`.
11. **`.pi/extensions/typecheck.ts`.**
    Check it live the same way: one clean package, no arguments, package `nope`, and one package with a temporary file holding a type error, removed afterwards.
    Commit: `feat(typecheck): add a typecheck tool that lists type errors with the real outcome`.
12. **Docs.**
    Apply the drafted text.
    Then `rg -n "vitest run|run check" .pi/prompts .pi/skills AGENTS.md` and confirm each remaining hit is one the plan keeps: root gates, coverage, scratch trees, and rules that name the check as a concept.
    Commit: `docs: point the TDD workflow at run_tests and typecheck (#1190)`.

## Risks and Mitigations

- **Agents keep piping in bash.**
  The prompt snippet and `/tdd-plan` name the tools, which is what moved mutation runs to `mutate`; the survey in Open Questions checks it.
- **The reporter API changes in a Vitest major.**
  The acceptance test runs the installed Vitest, so an upgrade that breaks the reporter fails the root suite.
- **A mutation aimed at the reporter or `test-run.mjs` breaks the tool that runs it**, once a fresh session loads the new `mutate`.
  A reporter that writes no valid report gives `errored`, and a `killed` verdict needs the exit status, the failed count, and a named failed test to agree, so a mutated count alone cannot fake one.
  The names and counts in the result still come from the mutated reporter, so run a reporter mutation from a throwaway script when they matter.
- **The two shells are untyped and untested.**
  They hold no decisions, and the live checks run them through the real CLI.
- **Two more tools in every session's prompt.**
  The operator accepted this at the gate; Steps 9 and 11 record the measured sizes.

## Open Questions

- Did the habit move?
  Repeat the Background survey about a month after this lands.
  If piped `vitest run` commands stay common for runs the tools cover, a deny rule on plain `vitest run` in bash becomes possible, because it would no longer need to see the pipe.
- A diff with one very long line is not clipped, since clipping counts lines.
  The longest message in the replays was 883 characters; add a width limit if a real result floods the context.

[#973]: https://github.com/gotgenes/pi-packages/issues/973
