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
