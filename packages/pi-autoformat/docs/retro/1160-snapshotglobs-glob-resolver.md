---
issue: 1160
issue_title: "pi-autoformat: snapshotGlobs never matches a file because the extension wires no glob resolver"
---

# Retro: #1160 — pi-autoformat: snapshotGlobs never matches a file because the extension wires no glob resolver

## Stage: Planning (2026-11-28T21:17:26Z)

### Session summary

Confirmed the issue's source trace: `extension.ts` builds `SnapshotTracker` without `resolveGlobs`, and the default returns `[]`.
Planned a six-step fix: a `scan()` extraction, a `fs.globSync` default resolver, per-`toolCallId` snapshots, a once-per-session cap warning, an `engines` bump, and docs.
The plan is committed at `packages/pi-autoformat/docs/plans/1160-snapshotglobs-glob-resolver.md`.

### Observations

- Domain facts settled the issue's open question about `fs.globSync` stability.
  It went stable in Node 22.17.0, and Pi's `engines` is `>=22.19.0` (pinned 0.79.1 and 1.6.1).
  Node 22.16.0 emits an `ExperimentalWarning` (measured).
- `globSync` traversal was measured with a temp-dir probe on Node 26.13.1 and 22.16.0.
  It skips dot-directories under `**`, does not follow symlinked directories (so it never walks pnpm's `node_modules`), descends into a real npm-style `node_modules/`, and dedupes results.
  Cost: 25–33 ms per glob+stat pass for 2,148 files at this repo's root.
- Two adjacent defects become reachable once resolution works.
  First, `onWarn` was never wired, so the documented cap warning was silent.
  Second, the single snapshot slot loses files across parallel `bash` calls (`executeToolCallsParallel` fires every `tool_call` before execution).
  The operator chose to fix both in this plan.
- Operator decisions:
  - globs stay literal, with a docs recommendation and no built-in `node_modules` exclude;
  - `engines.node` goes to `>=22.19.0`;
  - the `SnapshotTracker` signature change is non-breaking, because the published `package.json` has no `main`/`exports`/`types` and the `src/index.ts` re-export cannot be resolved by package name.
- The warning is returned from `before()` and reported with the event's own `ctx`, rather than wired through an `onWarn` closure that captures `ctx`.
  Pi flags a captured ctx as stale after session replacement.
- Snapshots that are still pending at `turn_end` (blocked or errored `bash` calls) are dropped by `discardPending()`.
- The Tidy-First assessor recommended extracting `scan()` first.
  It also flagged that `before()` and `after()` apply the cap differently (stat-able count vs. resolved-path count); the plan unifies them on the stat-able count.
- The step-1 `bash` attempt to `cd packages/pi-autoformat` was denied by the permission policy; use root-relative paths.

#### Deferred tidyings

- `packages/pi-autoformat/test/extension.test.ts`: 32 inline `flushPrompt: vi.fn()` autoformatter stubs could share a factory (assessor rejected as scope creep for this change).

## Stage: Implementation — TDD (2026-11-28T21:58:23Z)

### Session summary

Completed all six plan steps, each as its own commit: the `scan()` refactor; real `globSync` resolution; per-`toolCallId` snapshots with `discardPending()` at `turn_end`; the once-per-session cap warning (`onWarn` removed); the `engines.node` bump to `>=22.19.0`; and the docs.
The two touched test files went from 79 to 91 tests (+12, measured), and the package suite is at 333 tests.

### Observations

- There were no deviations from the plan.
  `pnpm-lock.yaml` stayed unchanged after the `engines` bump, as predicted.
- Every killing mutation the plan named turned its tests red, in a scripted battery (`/tmp/mutate.mjs`: assert one occurrence, apply, run, restore).
  The single-slot mutation in step 3 also killed "returns nothing for an unknown call", one more red than the plan predicted.
  I added one unplanned boundary mutation in step 4 (`truncated` when exactly at the cap), and it killed "returns nothing when the matches fit under the cap".
- Several tests stayed green during their Red step by design: "builds no snapshot when shellMutationDetection is disabled" and the two "returns nothing" cap tests.
  Each was confirmed as a pin by its own mutation.
- I tried the fix once for real in a scratch project (`/tmp/snaptrial`) with the recorder formatter fixture.
  `pi -p` with `--model anthropic/claude-sonnet-5-5` and the worktree's extension loaded through `-e` ran `python3 -c "open('src/a.ts','a')…"`, and the recorder logged `src/a.ts`.
  The control, the same prompt against the plan commit's `src/` extracted with `git archive`, logged nothing.
  The bare `--model sonnet` is ambiguous between the `anthropic` and `radius` providers, so name the provider.
- The 5,001-file cap test runs in about 0.5 s (vitest reported 525 ms during Red).
- Pre-completion reviewer: PASS.
  It independently grepped for `onWarn` and zero-arg `before()`/`after()` callers and found none outside the plan and retro.

## Stage: Sync (worktree) (2026-11-29T17:00:59Z)

### Session summary

Root `pnpm run lint` and `pnpm fallow dead-code` pass.
Local `main` equals `origin/main` and is already an ancestor of the branch, so the rebase is a no-op and the ff-merge should succeed.
The plan's marker is `**Release:** ship independently`; all three user-facing commits are `fix(pi-autoformat):`, so the release is a patch-level fix for `pi-autoformat`, non-breaking by the operator's planning decision.
No follow-up issues were filed; the plan's one open question (enabling `snapshotGlobs` in this repo's own config) waits on the release.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1160--/2026-11-28T20-38-58-116Z_01a223e1-eb43-71c9-b7e1-33df1c762c18.jsonl` — read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time.

### Observations

- The real-session trial (scratch project `/tmp/snaptrial`, recorder formatter, the worktree's extension loaded with `-e`) is recorded in the TDD stage; it is worth repeating after release against the published package.
