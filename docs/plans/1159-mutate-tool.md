---
issue: 1159
issue_title: "Add a mutate tool that applies, tests, and restores a killing mutation in one call"
---

# Add a `mutate` tool for `/tdd-plan`'s killing-mutation check

## Release Recommendation

**Release:** ship independently

Every file this plan touches sits outside `packages/` (`scripts/`, `test/`, `.pi/`, `README.md`), so `/ship` dispatches no release; the issue is in no package roadmap.

## Problem Statement

`/tdd-plan`'s step 3 ("Verify the pins") verifies each killing mutation with three separate tool calls: a `cp` saving the green file, a mutating `Edit`, and a test run that ends with a restoring `cp`.
Pi runs the calls of one assistant message concurrently, so any two of them batched together race.
The race has now reached three retros ([#912], [#1007], [#1122]); in [#1122] the save `cp` ran concurrently with the `Edit`, saved the mutated file, and the restore put the mutation back, so a `fix:` commit landed with two tests red.

[#973] closed docs-only and named a mutation-apply/run/restore tool as the candidate if this race recurred; this issue is that recurrence.

## Goals

- A project-local `mutate` tool performs the whole cycle in one call: assert `find` occurs exactly once, write the mutation, run one Vitest file, restore the original bytes from memory whatever the run did, verify the restore, and return a structured verdict.
- The verdict separates `killed` (assertion failures) from `errored` (the mutated code did not load, or no report was written) and `no-tests` (the run passed with zero tests executed), so a crash or a vacuous filter never reads as a kill or a survival.
- The tool declares `executionMode: "sequential"`, which makes Pi run its whole message's tool calls one at a time, so a `mutate` call batched beside an `Edit` of the same file no longer races.
- `/tdd-plan` step 3 names the tool, and its `cp` save/restore instructions go away.

Non-breaking: a new project-local tool plus workflow guidance; no package code, config default, or published behavior changes.

## Non-Goals

- **A free-form test `command` parameter.**
  The operator chose structured Vitest arguments at the planning gate.
  A free-form command would bypass `pi-permission-system`'s `bash:` rules unless the project config added a `shellTools` entry (the mechanism [#984] asks to make declarable at runtime), and its verdict could rest only on the exit status, which measured unreliable (see Background).
- **A private workspace package** (the [#973] Open Questions candidate).
  `scripts/release/lib.sh` and `scripts/issue-package-labels.sh` enumerate every `packages/*/` with no notion of `private`, so the release tooling, labels, issue templates, and README table would all need edits (Principle 5).
- **A mutation spanning two files at once.**
  The tool mutates one file per call; `/tdd-plan` keeps a one-sentence fallback (a script that restores in-memory originals in `finally`) for that case.
- **Cross-session concurrency.**
  `executionMode: "sequential"` serializes one session's batch; a subagent or peer session mutating the same worktree concurrently is not guarded.
- **Restoring after a process kill.**
  If Pi itself dies mid-run (`SIGKILL`), the mutation stays on disk; `git diff` shows it, and `/tdd-plan` already re-runs before committing.
- **Generated mutants.**
  `fallow mutation` stays the operator-level tool; `mutate` runs the hand-authored mutation a plan names.

## Background

### The race and what triggers it

Pi 1.10.0 (the installed release) decides batch execution in `pi-agent-core/dist/agent-loop.js:374` (`executeToolCalls`).
A message's tool calls go to `executeToolCallsParallel` unless the session is configured sequential **or any call in the batch names a tool whose `executionMode` is `"sequential"`**, in which case `executeToolCallsSequential` runs every call in message order.
`pi-coding-agent/dist/core/tools/tool-definition-wrapper.js:11` passes an extension tool's `executionMode` through unchanged, and `NestedToolCallRunner` honors it for codemode-nested calls too.
So the trigger of all three recorded races is the default parallel path, and a sequential `mutate` removes it for any batch that contains a `mutate` call.

### Measurements (2026-12-13, Vitest 5.1.1, through a throwaway node script doing apply/run/restore in one process)

| Run (`pi-nocd`, `test/working-directory-prompt.test.ts`)                   | Exit | Observed                                                                                                     |
| -------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------ |
| `"Just run the command directly."` → `"Just run it."`, default reporter    | 1    | stdout `× is the instruction sentence alone 3ms` (leaf name only), `Tests  1 failed \| 3 passed (4)`         |
| same, `--reporter=json --outputFile.json=<tmp>`                            | 1    | `numFailedTests: 1`; assertion `ancestorTitles: ["buildWorkingDirectoryPrompt"]`, `title`, `failureMessages` |
| `"working_directory"` → `"working_dir"`                                    | 0    | survived (no test reads the constant's value)                                                                |
| syntax-breaking mutation (trailing `+`)                                    | 1    | `numFailedTests: 0`, `numFailedTestSuites: 1`, suite `message` starts `Transform failed` (ANSI-coloured)     |
| unmutated, `-t "no such test"`                                             | 0    | `numPassedTests: 0`, `numPendingTests: 4`                                                                    |
| `pnpm --filter @gotgenes/nope exec vitest run …`                           | 0    | stderr `No projects matched the filters`; **no report file written**                                         |
| root `pnpm exec vitest run test/lint/invisible-characters.test.mjs` (json) | 0    | `numPassedTests: 48`                                                                                         |
| `--reporter=json` without `--outputFile.json`                              | n/a  | Vitest 5 writes `<pkg>/.vitest/json/output.json`, an untracked file in the package                           |

Every restore in these runs was byte-identical.
Two rows show why exit status alone cannot classify: a filter matching no project exits 0 with nothing run, and a transform error exits 1 with no assertion failing.

### Existing pieces

- `.pi/extensions/` holds `worktree.ts` (commands via `pi.exec`) and `ask-user-text-first.ts` (event guard); neither registers a tool.
  Nothing under `.pi/` is type-checked, ESLinted, or tested, and `.fallowrc.json` ignores `.pi/**`.
- Root repo tooling follows `scripts/<area>/*.mjs` (plain ESM, JSDoc types) tested by `test/<area>/*.test.mjs`; `vitest.config.mjs` includes `test/**/*.test.mjs`, and `.fallowrc.json` lists `scripts/**/*.mjs` as `supportEntry`.
- `test/lint/memory-io.mjs` exports `memoryIo(tree)`, an in-memory `readFile`/`writeFile` stand-in used by `test/lint/invisible-characters.test.mjs:13` and `test/lint/unicode-escapes.test.mjs:12`.
  Its `readFile` returns `undefined` for a missing path where `readFileSync` throws.
- Pi's extension loader aliases `typebox`, and jiti loads a `.pi/extensions/*.ts` file that imports a relative `.mjs` (verified with the installed `jiti` against a scratch tree).
- `pi.exec(command, args, { cwd, signal, timeout })` spawns with `shell: false` and resolves `{ stdout, stderr, code, killed }` (`pi-coding-agent/dist/core/exec.d.ts`).

AGENTS.md constraints that apply: an edit to the tool needs a Pi restart to take effect ("Stale in-process extension code"), and never batch an edit with a call that reads or runs the same file (still true for `bash`/`Edit`; `mutate` is exempt only because it serializes its batch).

## Design Overview

### Placement

```text
.pi/extensions/mutate.ts        thin Pi shell: registerTool, ctx.cwd, pi.exec, node:fs, temp dir
scripts/mutate/mutation.mjs     functional core + injected-I/O orchestration (tested)
test/mutate/mutation.test.mjs   root Vitest suite for the core
test/helpers/memory-io.mjs      moved from test/lint/ (Tidy First)
```

### Tool contract

Parameters follow the sibling tools' snake_case (`issue_number`, `skip_sha_validation`):

| Parameter   | Required | Meaning                                                                                       |
| ----------- | -------- | --------------------------------------------------------------------------------------------- |
| `path`      | yes      | Source file to mutate, relative to the repo root (`ctx.cwd`)                                  |
| `find`      | yes      | Exact text to replace; must occur exactly once (overlapping occurrences count)                |
| `replace`   | yes      | Replacement, inserted verbatim (`$&` stays literal); empty string deletes                     |
| `package`   | no       | Package directory name (`pi-nocd`); omit to run the repo root's own Vitest                    |
| `test_path` | yes      | Test file, relative to the package directory (or the repo root)                               |
| `test_name` | no       | Vitest `-t` pattern; nested names join with `" > "`                                           |

The tool declares `executionMode: "sequential"`, a `promptSnippet`, and no `promptGuidelines`: `/tdd-plan` names the tool, so no pre-choice guidance needs to sit in every system prompt.
Estimated prompt cost: about 1000 characters of name, description, and schema, roughly 250 tokens (estimated from a draft; the Step 8 live check records the real character count).

### Core shapes (`scripts/mutate/mutation.mjs`, JSDoc in the file)

```ts
type Located =
  | { kind: "located"; mutated: string }
  | { kind: "refused"; matches: number; reason: string };

interface Invocation { command: "pnpm"; args: string[] }

type Verdict = "killed" | "survived" | "no-tests" | "errored";

interface FailedTest { name: string; message: string } // name = [...ancestorTitles, title].join(" > ")

interface Classification {
  verdict: Verdict;
  testsRun: number;          // numPassedTests + numFailedTests
  failedTests: FailedTest[]; // message = first line of failureMessages[0]
  detail?: string;           // why errored: suite message (ANSI-stripped first line), stderr head, "terminated"
}

type MutationResult =
  | { outcome: "refused"; reason: string; matches?: number }
  | ({ outcome: "ran"; restored: boolean } & Classification);

interface Io { readFile(path: string): Buffer; writeFile(path: string, data: string | Buffer): void }
type Exec = (command: string, args: string[], options: { cwd: string }) =>
  Promise<{ code: number; killed: boolean; stderr: string }>;
```

Exports and what each owns:

- `locateMutation(text, find, replace): Located` (pure).
  Refuses an empty `find` (the overlapping counter would never advance), `find === replace` (a no-op reads as survived), and any count other than 1.
  Counts overlapping occurrences (`indexOf(find, i + 1)`), so `"aa"` in `"aaa"` is 2.
  Builds the result by slicing (`text.slice(0, i) + replace + text.slice(i + find.length)`), never `String.prototype.replace`, whose replacement string interprets `$&`, `$1`, and `$$`.
- `vitestInvocation({ pkg, testPath, testName, reportFile }): Invocation` (pure).
  With `pkg`: `["--filter", "@gotgenes/<pkg>", "exec", "vitest", "run", testPath, "--reporter=json", "--outputFile.json=<reportFile>"]`; without: the same from `"exec"` on.
  `testName` appends `"-t", testName` as two argv elements; no shell quoting is involved because `pi.exec` spawns with `shell: false`.
- `classifyRun({ code, killed, stderr, reportText }): Classification` (pure).
  Decision order:
  1. `killed` → `errored`, detail `terminated (timeout or abort)`.
  2. `reportText === undefined` → `errored`, detail = first line of `stderr` (the measured `No projects matched the filters`).
  3. unparseable JSON → `errored`, detail `unreadable Vitest report`.
  4. `numFailedTests > 0` → `killed`, with every failed assertion's name and message.
  5. `code !== 0` → `errored`, detail = the first failed suite's `message`, passed through `node:util`'s `stripVTControlCharacters` and cut to its first line (avoids a control-character regex, which Biome's recommended preset rejects).
  6. `numPassedTests === 0` → `no-tests`.
  7. otherwise `survived`.
- `runMutation(request, { cwd, reportFile, io, exec }): Promise<MutationResult>` (orchestration, injected I/O).
  Resolves `path` against `cwd` and refuses one that escapes it (`path.relative` starting with `..` or absolute); refuses an unreadable file; refuses a `locateMutation` refusal.
  A refusal writes nothing and runs nothing.
  Otherwise: keep the original `Buffer`, `try { io.writeFile(target, mutated); outcome = await exec(...) } catch → errored with the thrown message, finally { io.writeFile(target, original); restored = io.readFile(target).equals(original) }`, then read the report (`io.readFile(reportFile)`, a throw meaning "no report") and classify.
  A throwing restore write yields `restored: false`, never an exception.
- `toToolResult(result): { text: string; isError: boolean }` (pure presentation).
  `isError` is true for `refused` and for `restored: false`; a `survived`, `no-tests`, or `errored` verdict is a finding, not a tool failure.
  A failed restore's text leads with `RESTORE FAILED: <path> still holds the mutation` so it cannot be skimmed past; a `refused` text with zero matches adds that `pi-autoformat` may have reflowed the file since `find` was composed.

### Shell call site (`.pi/extensions/mutate.ts`, sketch)

```ts
execute: async (_id, params, signal, _onUpdate, ctx) => {
  const dir = mkdtempSync(join(tmpdir(), "mutate-"));       // fresh per call: no stale report
  try {
    const result = await runMutation(params, {
      cwd: ctx.cwd, reportFile: join(dir, "report.json"),
      io: { readFile: readFileSync, writeFile: writeFileSync },
      exec: (c, a, o) => pi.exec(c, a, { ...o, signal, timeout: TIMEOUT_MS }),
    });
    const { text, isError } = toToolResult(result);
    return { content: [{ type: "text", text }], details: result, isError };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
```

The shell tells the core what to do and renders what it returns; it makes no decision of its own.
`TIMEOUT_MS` is 10 minutes, generous for a single test file.

### Edge cases stated as behavior, and the step that tests each

| Behavior                                                                       | Step |
| ------------------------------------------------------------------------------ | ---- |
| zero, two, and overlapping matches refuse with the count                       | 3    |
| empty `find` and `find === replace` refuse                                     | 3    |
| `$&` and multi-line text with backticks land verbatim; empty `replace` deletes | 3    |
| `-t` name with spaces and `>` is one argv element                              | 4    |
| no report file → `errored` with stderr head                                    | 5, 6 |
| suite transform error → `errored`, not `killed`                                | 5    |
| zero tests run → `no-tests`, not `survived`                                    | 5    |
| terminated process → `errored`                                                 | 5    |
| path escaping the repo root refuses without writing                            | 6    |
| `exec` throwing still restores                                                 | 6    |
| restore that does not verify → `restored: false`                               | 6    |
| `refused` and failed restore set `isError`                                     | 7    |

## Module-Level Changes

- `test/lint/memory-io.mjs` → `test/helpers/memory-io.mjs` (moved, Step 1); `readFile` throws an `ENOENT`-coded `Error` for a path not in the tree, and the `writeFile` JSDoc widens to `string | Buffer` (Step 2).
- `test/lint/invisible-characters.test.mjs`, `test/lint/unicode-escapes.test.mjs`: import path `./memory-io.mjs` → `../helpers/memory-io.mjs` (Step 1).
- `scripts/mutate/mutation.mjs` (new, Steps 3–7): the core described above, with a header comment naming its consumer (`.pi/extensions/mutate.ts`) and why `executionMode` matters.
- `test/mutate/mutation.test.mjs` (new, Steps 3–7): one `describe` per export.
- `.pi/extensions/mutate.ts` (new, Step 8): the shell.
- `.pi/prompts/tdd-plan.md` (Step 9): step 3 "Verify the pins" — line 94's "then revert it" and lines 103–108 (save `cp`, Green-step `cp` append, restoring `cp` append, `Edit`-and-confirm, battery script) replaced by the `mutate` instruction drafted below; lines 109–111 (prefer a compared literal, too-few reds, count the reds) stay.
- `README.md` (Step 9): add a `.pi/extensions/` bullet to the "Agentic development workflow" access list, naming `/worktree`, the `ask_user` text-first guard, and the `mutate` tool.

Drafted replacement for `.pi/prompts/tdd-plan.md` lines 103–108:

```markdown
   Run each mutation with the `mutate` tool: the source `path`, an exact `find` that occurs once and its `replace`, and the `package`, `test_path`, and (for one test) `test_name` of the step's tests.
   It writes the mutation, runs that Vitest file, and restores the file's original bytes whatever the run did, so no save, `Edit`, or restore call is needed.
   It reports `killed` with the failing test names, `survived`, `no-tests` (the filter ran nothing), or `errored` (the mutated code did not load, or no test file matched), which is not a discrimination signal.
   A `mutate` call makes Pi run its whole message one call at a time, so a battery is several `mutate` calls in one message, and an `Edit` beside one no longer races.
   A `refused` result means `find` matched zero or several times: re-read the file, since `pi-autoformat` may have reflowed it, and widen `find`.
   A mutation that must change two files at once is outside `mutate`; run it as one script that asserts each pattern once and restores the in-memory originals in `finally`.
   Never commit with a mutation in the tree; a result whose restore did not verify says so and is an error.
```

Predicted unchanged, with the claim each rests on:

- `vitest.config.mjs`: `test/**/*.test.mjs` already matches `test/mutate/mutation.test.mjs`, and `test/helpers/memory-io.mjs` is not a `.test.mjs`, so it is not collected.
- `.fallowrc.json`: `supportEntry: ["scripts/**/*.mjs"]` makes `scripts/mutate/mutation.mjs` an entry, so exports its only production consumer (the fallow-ignored `.pi/extensions/mutate.ts`) uses are not flagged; every export also has a test consumer.
  Step 3 runs `pnpm fallow dead-code` to confirm.
- `.pi/extensions/pi-permission-system/config.json`: no `shellTools` entry is needed, because `mutate` runs no model-authored shell command.
- `AGENTS.md`: its batching rule stays true for `bash`/`Edit`/`Write`; the "Stale in-process extension code" passage already covers a tool edit needing a restart.
- `.pi/skills/testing/SKILL.md` line 97 and `.pi/skills/edit-tool/SKILL.md` line 32 (confirm a scripted mutation applied with `git diff --stat`): they govern scripted edits outside the tool, such as a `/plan-issue` prototype run.
- `.pi/prompts/plan-issue.md` lines 252–256 (each step names a killing mutation as an edit a reader could apply): the find/replace shape already fits `mutate`.

## Test Impact Analysis

1. New tests the design enables: every decision (`locateMutation`, `vitestInvocation`, `classifyRun`, `toToolResult`) is a pure value test, and `runMutation`'s ordering and restore guarantees are interaction tests against `memoryIo` and a fake `exec`.
   The fake `exec` captures `io.files[target]` at call time to prove the mutated bytes were on disk during the run; a final `io.files[target]` equal to the original plus `writes` of length 2 proves the restore, with no change to `memoryIo`'s `writes` shape, which 7 lint assertions read (measured: `rg -c '\.writes\)' test/lint/`).
   A failed restore overrides `writeFile` per test (`{ ...memoryIo(tree), writeFile: … }`), which works because the methods close over `files`, not `this`.
2. Redundant tests: none; this is new code.
3. Tests that stay as-is: the two `test/lint/` suites keep their assertions; only their import path changes (Step 1), and Step 2's throwing `readFile` is invisible to them because `scanFiles`/`repairFiles` only read the paths they are handed.

The shell has no automated test (nothing under `.pi/` is tested); Step 8's live check through the real CLI is its verification:

```bash
pi -p --approve --no-session --model anthropic/claude-sonnet-5-5 --tools mutate \
  'Call mutate with path "packages/pi-nocd/src/working-directory-prompt.ts", find "\"Just run the command directly.\"", replace "\"Just run it.\"", package "pi-nocd", test_path "test/working-directory-prompt.test.ts". Print its result verbatim.'
git status --short
```

Expected (from the planning measurement): `killed`, one failed test `buildWorkingDirectoryPrompt > is the instruction sentence alone`, restore verified, and an empty `git status --short`.
A second run with find `"working_directory"` → replace `"working_dir"` is expected to report `survived` with 4 tests run.

## Invariants at risk

- **The `test/lint/` suites stay green** across the helper move and the throwing `readFile` (Steps 1–2); constituency: the pre-commit and CI lint scripts those suites pin.
  Pinned by the suites themselves; `pnpm test:scripts` runs after each step.
- **`/tdd-plan` step 3's mutation-choice guidance** (lines 109–111) survives the rewrite; Step 9's diff must show only lines 94 and 103–108 changing.
- **Byte-identical restore** is the tool's core invariant; Step 6's tests pin it (`io.files[target]` equals the original `Buffer`), and the Step 8 live check confirms it on disk with `git status --short`.

## TDD Order

The implementing session cannot use `mutate` to verify its own pins: the tool does not exist in that session's process.
Verify Steps 3–7's pins with the current `/tdd-plan` step 3 procedure (`cp` save and restore, each in its own call).

1. **Tidy First: move `memoryIo` to `test/helpers/`.**
   It prepares Step 6, whose tests would otherwise import `../lint/memory-io.mjs` and tie the mutate suite to the lint directory's name.
   `git mv test/lint/memory-io.mjs test/helpers/memory-io.mjs`, update the two imports, run `pnpm test:scripts`.
   No new tests, no mutation.
   Commit: `test: move memoryIo to test/helpers for reuse beyond lint`.
2. **Tidy First: make `memoryIo.readFile` throw for a missing path.**
   It prepares Step 6's no-report case, which would otherwise pass only because `undefined.toString()` throws a `TypeError`, not because the core handles a missing report the way it will meet one from `readFileSync`.
   Throw an `Error` with `code: "ENOENT"`; widen the `writeFile` JSDoc to `string | Buffer`.
   `pnpm test:scripts` stays green; the killing evidence is Step 6's no-report test.
   Commit: `test: make memoryIo.readFile throw for a missing path like readFileSync`.
3. **`locateMutation`.**
   Tests (`describe("locateMutation")`): one match returns the mutated text; zero matches refuse with `matches: 0`; two separate matches refuse with `2`; `"aa"` in `"aaa"` refuses with `2`; `replace` `"$&x"` lands literally; a multi-line `find` holding backticks and `${` lands verbatim; empty `replace` deletes; `find === replace` refuses; empty `find` refuses.
   Killing mutations: (a) count with `text.split(find).length - 1` kills the overlapping test; (b) build with `text.replace(find, replace)` kills the `$&` test; (c) delete the `find === replace` guard kills that test.
   The empty-`find` guard has no clean mutation: without it the counter never advances and the run hangs, which is a crash rather than a discrimination signal.
   Run `pnpm fallow dead-code` after Green (new module).
   Commit: `refactor(scripts): locate a mutation's find text exactly once`.
4. **`vitestInvocation`.**
   Tests: package form returns the exact args (literal list); root form starts at `"exec"`; `testName` `"buildWorkingDirectoryPrompt > is the instruction sentence alone"` appends `"-t"` and the name as one element.
   Killing mutations: (a) drop the `--outputFile.json=` element kills both form tests; (b) drop the `-t` branch kills the name test.
   Commit: `refactor(scripts): build the Vitest invocation for a mutation run`.
5. **`classifyRun`.**
   Tests use literal report objects in the measured shapes (Background table): killed (one failed assertion → name joined with `" > "`, message first line); survived (exit 0, 4 passed); `no-tests` (exit 0, 0 passed, 4 pending); `errored` with no report (exit 0, stderr `No projects matched the filters in "/repo"\n`); `errored` on a suite transform error (exit 1, 0 failed tests, a message beginning with an ANSI colour sequence → detail `Transform failed with 1 error:`); `errored` when `killed`; `errored` on unparseable JSON.
   Killing mutations, one per class: (a) classify on `code === 0 ? "survived" : "killed"` before reading the report kills the no-report and transform-error tests; (b) delete the `numPassedTests === 0` branch kills the `no-tests` test; (c) delete the `killed` branch kills the terminated test; (d) drop `stripVTControlCharacters` kills the transform-error detail assertion; (e) join names with `" "` kills the killed test's name assertion.
   Commit: `refactor(scripts): classify a mutation run from Vitest's JSON report`.
6. **`runMutation`.**
   Tests (`describe("runMutation")`, `memoryIo` from Step 1 plus a fake `exec` built with `vi.fn`): refusals (path `../outside.ts`, an absolute path outside `cwd`, a path not in the tree, zero matches) write nothing and never call `exec`; the happy path tells `exec` the `vitestInvocation` command and args with `{ cwd }`, `exec` observes the mutated bytes, and afterwards the file equals the original with `writes` of length 2 and `restored: true`; an `exec` that rejects still restores and yields `errored` with its message; a `writeFile` override that corrupts the second write yields `restored: false`; no report in the tree yields `errored` through the Step 2 throw.
   Killing mutations: (a) delete the early return after a refusal kills the refusal tests; (b) move the restore write before `await exec` kills the observed-bytes test; (c) move the restore out of `finally` into the `try` kills the rejecting-`exec` test; (d) make the verify `restored = true` unconditionally kills the corrupt-restore test; (e) drop the `..` check from the path guard kills the escape test.
   Commit: `refactor(scripts): apply, run, and restore a mutation with injected I/O`.
7. **`toToolResult`.**
   Tests: killed text lists each failing name and states the restore verified, `isError: false`; survived and `errored` are `isError: false`; `refused` with `matches: 0` is `isError: true` and mentions `pi-autoformat`; `restored: false` is `isError: true` and its text starts with `RESTORE FAILED:`.
   Killing mutations: (a) set `isError` to `result.outcome === "refused"` only kills the failed-restore test; (b) drop the `RESTORE FAILED:` prefix kills its text assertion.
   Commit: `refactor(scripts): render a mutation result for the agent`.
8. **`.pi/extensions/mutate.ts`.**
   Register the tool per the call-site sketch, with `executionMode: "sequential"`, `promptSnippet`, and the parameter descriptions from the contract table.
   No automated test; run the two live checks in Test Impact Analysis, confirm `git status --short` is empty after each, and record the tool's character count (`JSON.stringify` of name, description, and parameters) in the commit body against the 1000-character estimate.
   Commit: `feat(mutate): add a mutate tool that applies, tests, and restores a killing mutation in one call`.
9. **Docs.**
   Replace `.pi/prompts/tdd-plan.md` line 94's "then revert it" and lines 103–108 with the drafted text; confirm with `git diff` that lines 109–111 are untouched and that no other passage in the file still prescribes the `cp` save/restore (`rg -n 'green\.ts|cp ' .pi/prompts/tdd-plan.md` prints nothing).
   Add the README `.pi/extensions/` bullet.
   Commit: `docs: point /tdd-plan's mutation check at the mutate tool (#1159)`.

## Risks and Mitigations

- **`executionMode: "sequential"` stops serializing the batch in a later Pi release.**
  The claim rests on Pi 1.10.0's compiled `executeToolCalls`; the live check cannot force a batched `Edit` beside a `mutate`.
  Mitigation: the header comment in `mutation.mjs` and `mutate.ts` names the dependency, so an `upstream-watch` triage can find it; `mutate` itself stays correct without it, and only the batched-`Edit` race returns.
- **The model composes `find` from text `pi-autoformat` has since reflowed.**
  Mitigation: an exact-once refusal names the count and the likely cause, and writes nothing.
- **A crash between the mutated write and the restore** (Pi killed) leaves the mutation on disk.
  Accepted (Non-Goals); `/tdd-plan` re-runs before committing.
- **The tool writes a file without passing `pi-permission-system`'s path gates.**
  Mitigation: `runMutation` refuses any path outside `ctx.cwd`, and every write is reverted before the call returns.
- **The shell is untyped and untested.**
  Mitigation: it stays a few lines of wiring with no decision in it, and Step 8's live check exercises it through the real CLI.
- **Prompt-token cost in every session** (estimated about 250 tokens).
  Accepted at the planning gate; Step 8 records the measured size.

## Open Questions

- Should the shell cap `failedTests` for a run that fails dozens of tests?
  Defer until a real result shows one; a single test file bounds the list today.

[#912]: https://github.com/gotgenes/pi-packages/issues/912
[#973]: https://github.com/gotgenes/pi-packages/issues/973
[#984]: https://github.com/gotgenes/pi-packages/issues/984
[#1007]: https://github.com/gotgenes/pi-packages/issues/1007
[#1122]: https://github.com/gotgenes/pi-packages/issues/1122
