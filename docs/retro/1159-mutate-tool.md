---
issue: 1159
issue_title: "Add a mutate tool that applies, tests, and restores a killing mutation in one call"
---

# Retro: #1159 — Add a mutate tool that applies, tests, and restores a killing mutation in one call

## Stage: Planning (2026-12-13T01:09:42Z)

### Session summary

Planned a project-local `mutate` tool: a tested functional core in `scripts/mutate/mutation.mjs` (root `test/mutate/`), a thin shell in `.pi/extensions/mutate.ts`, and a `/tdd-plan` step 3 rewrite.
The operator chose the `scripts/` core over `.pi/extensions/`-only and a private workspace package, and structured Vitest arguments over a free-form command.
The plan is `docs/plans/1159-mutate-tool.md`: two Tidy-First `test:` steps, five `refactor(scripts):` core steps, one `feat(mutate):` shell step with a live `pi -p` check, and one `docs:` step.

### Observations

- The issue's "what it does not fix" caveat was wrong: Pi 1.10.0's `executeToolCalls` (`pi-agent-core/dist/agent-loop.js:374`) runs the **whole batch** sequentially when any call names a tool with `executionMode: "sequential"`, so a sequential `mutate` also removes the batched-`Edit` race.
- Exit status cannot classify a mutation run (measured): `pnpm --filter` matching no project exits 0 and writes no report, and a transform error exits 1 with zero failed assertions.
  The design reads Vitest's JSON report (`--outputFile.json` into a fresh `mkdtemp` dir; without it Vitest 5 writes `<pkg>/.vitest/json/output.json`) and returns `killed` / `survived` / `no-tests` / `errored`.
- `String.prototype.replace` interprets `$&` in the replacement; the plan builds the mutated text by slicing, pinned by a Step 3 test.
- Rejected: free-form `command` (bypasses `bash:` rules without a `shellTools` entry, see #984); private package (release tooling and labels enumerate `packages/*/` with no `private` handling).
- The Tidy-First assessor recommended moving `memoryIo` to `test/helpers/` and making its `readFile` throw like `readFileSync`; both are folded in as Steps 1–2.
  Its "14+ `writes` assertions" count re-derived to 7.
- The implementing session cannot use `mutate` for its own pins (not loaded in its process); it uses the old `cp` procedure until Step 8's live check.
- No follow-up issues filed.

## Stage: Implementation — TDD (2026-12-13T01:32:49Z)

### Session summary

I did all 9 plan steps: two Tidy-First `test:` commits, five `refactor(scripts):` commits building `scripts/mutate/mutation.mjs`, the `feat(mutate):` shell `.pi/extensions/mutate.ts`, and the `docs:` rewrite of `/tdd-plan` step 3 plus a README bullet.
Root tests went from 297 to 331 (+34), and every named killing mutation killed exactly the predicted tests.

### Observations

- The pins were checked with one throwaway battery script (`/tmp/battery-1159.mjs`: assert one match, run, restore from memory).
  This is the existing `/tdd-plan` battery allowance, and it is also the shape `mutate` now implements.
  The `..` path-guard mutation killed both escape tests, not only the `../` one: on POSIX an absolute path outside `cwd` also comes back from `path.relative` with a `..` prefix.
- Deviations, all minor:
  - the errored detail for a thrown run reads `test run failed: …` rather than `test run failed to start: …`, because the catch also covers a mutated-write failure and a `classifyRun` throw;
  - the no-report detail is prefixed `no Vitest report: `;
  - the multi-line `locateMutation` test builds its `${` by concatenation, because Biome's `noTemplateCurlyInString` warns on a literal one.
- Biome reformatted the staged files on the first commit attempt of Steps 3–5.
  Running `pnpm exec biome check --write` before `git add` avoided this from Step 6 on.
- The live checks went through `pi -p --approve --no-session --tools mutate`: pi-nocd killed 1 of 4, pi-nocd `"working_directory"` survived 4, and the root-suite mutation killed 3 of 34.
  The tree was clean afterwards, with no `.vitest/` left behind and no leaked temp dirs.
  The schema measured 1020 characters against the estimated 1000.
- Pre-completion reviewer: WARN.
- Reviewer warnings, both open and each a single-commit fix:
  1. `restore()`'s throw-to-`false` path and the `classifyRun`-throws path have no test, so deleting the `try/catch` in `restore()` would survive the suite.
  2. A run with a non-zero exit, no failed assertion and no failed suite (for example a Vitest unhandled error) reports an empty `errored` detail; falling back to `firstLine(stderr)` would close it.

## Stage: User Note (2026-12-13T01:45:01Z)

When pre-completion reviewer warnings are outstanding, do not recommend `/ship` or `/sync-worktree`; first ask the operator how to resolve them.
Recommend those next steps only once the warnings have been addressed.
The TDD stage's summary for this issue recommended `/sync-worktree` with both WARN findings still open.

## Stage: Sync (worktree) (2026-12-13T01:48:40Z)

### Session summary

`pnpm run lint` and `pnpm fallow dead-code` passed before the rebase.
The plan's marker is `**Release:** ship independently`, and every changed file is outside `packages/`, so nothing is released; there are no follow-ups.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1159--/2026-12-12T23-53-28-778Z_01a26cad-07c9-7392-b729-69fe799fa099.jsonl`; read it with `read_session_file({ path: "<path>" })`.

### Observations

- The operator chose to fix both open WARN findings before the sync.
  - `test(scripts): pin a throwing restore write as restored: false` closes finding 1; deleting `restore()`'s `try/catch` kills the new test.
  - `fix(scripts): give an errored mutation run a reason when no test or suite failed` closes finding 2.
    It departs from the reviewer's stderr-only suggestion because of a measurement: a Vitest file throwing after its tests pass exits 1 with a passing JSON report and **empty** stderr.
    So the fallback chain ends in an exit-code sentence.
- The delta re-review returned PASS.
  It confirmed the measurement from Vitest 5.1.1's source (`JsonReporter` ignores `unhandledErrors`) and left one optional nit: the last fallback says "stderr is empty" when only its first line is.
- Restart Pi before using `mutate`: the root session that runs `/ship` won't have it loaded.
