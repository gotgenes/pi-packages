---
issue: 1160
issue_title: "pi-autoformat: snapshotGlobs never matches a file because the extension wires no glob resolver"
---

# Resolve `snapshotGlobs` so bash-edited files get formatted

## Release Recommendation

**Release:** ship independently

`pi-autoformat` has no architecture roadmap (`packages/pi-autoformat/docs/architecture/` does not exist), so this fix belongs to no release batch.

## Problem Statement

`shellMutationDetection.snapshotGlobs` is documented, schema-validated, and loaded, but it never formats anything.
A user enables `shellMutationDetection`, sets `snapshotGlobs: ["src/**/*.ts"]`, and the agent runs a `bash` command (a `python3 - <<EOF` heredoc, a codegen script) that rewrites `src/a.ts`.
The turn ends and `src/a.ts` is not formatted: no status line, no steering message.

`createAutoformatExtension` builds `new SnapshotTracker({ cwd, globs })` with no `resolveGlobs`, so the tracker falls back to `defaultResolveGlobs`, which returns `[]`.
`before()` snapshots nothing, `after()` reports nothing.
Only `test/shell-mutation-detector.test.ts` injects a resolver, so the unit tests pass while the wired path is inert, and the acceptance suite cannot drive `bash` over RPC (`docs/testing.md`).

Once the resolver works, two more defects in the same tracker become reachable:

1. The documented 5,000-entry cap warning is silent: `onWarn` is never wired by `extension.ts`.
2. The tracker holds one snapshot slot, but Pi runs tool calls in parallel: every `tool_call` fires first, then the calls execute concurrently and each `tool_result` fires as its call completes (`executeToolCallsParallel` in `packages/agent/src/agent-loop.ts`; read, not run).
   When the agent sends `python3 gen.py` (slow) and `ls` (fast) in one message, `ls`'s `after()` consumes the shared snapshot, and whatever `gen.py` writes after that is never reported.

## Goals

- A file matching a `snapshotGlobs` pattern whose mtime advances across a `bash` call is formatted at the next flush, as `docs/configuration.md` describes.
- Each `bash` call is compared against its own pre-call snapshot, so parallel `bash` calls each report their own changes.
- The documented overflow warning reaches the user, once per session.
- An integration test through `createAutoformatExtension` over a real temp directory pins the wiring the unit tests cannot see.
- Declare the Node floor the resolver needs: `engines.node` `>=22.19.0`, Pi's own floor.
- Non-breaking: ship as `fix(pi-autoformat):`.
  No default changes; an already-configured feature starts doing what its docs say.
  `SnapshotTracker`'s method signatures change, but the operator classified that as non-breaking: the published `package.json` has no `main`/`exports`/`types` (`pnpm view @gotgenes/pi-autoformat main exports types` prints all three empty), so the `src/index.ts` re-export cannot be resolved by package name, and nothing in this monorepo imports it.

## Non-Goals

- No built-in exclusion of `node_modules` or any other directory.
  Globs are literal; the docs explain what `**` traverses and recommend scoped globs (operator decision: a documented recommendation over a new mechanism).
- No `.gitignore` awareness.
- No new config field (`snapshotExclude`, a configurable cap).
- Formatting files changed by a `bash` call that ends in error stays out of scope: the `tool_result` handler ignores every `isError` result today, for every mutation source, and this plan keeps that.
  An errored call's snapshot is discarded at `turn_end`.
- Enabling `snapshotGlobs` in this repo's own `.pi/extensions/pi-autoformat/config.json` is a separate decision for after the fix releases (see Open Questions).
- Removing `SnapshotTracker` from `src/index.ts` (the operator declined the unexport option).
- Asynchronous globbing (`fs.promises.glob`): the measured sync cost below does not justify it.

## Background

- `src/shell-mutation-detector.ts` holds all three shell-mutation strategies.
  Strategy 2 is `SnapshotTracker` (`before()`/`after()`), with injectable `resolveGlobs`, `stat`, `maxEntries`, `onWarn`.
  `before()` and `after()` each carry their own copy of the resolve → absolutize → stat loop, and they apply the cap differently: `before()` stops when the count of stat-able files reaches `maxEntries`, `after()` when the count of resolved paths does.
- `src/extension.ts` `createAutoformatExtension`: `ensureState(cwd)` builds the tracker only when `detection.enabled && detection.snapshotGlobs.length > 0`; the `tool_call` handler calls `before()` for `bash`; the `tool_result` handler (after the `isError` early return) calls `after()` and feeds each path to `autoformatter.addTouchedPath`; `turn_end` flushes.
- `src/index.ts` re-exports `SnapshotTracker`; Pi loads only `src/extension.ts`'s default export.
- `fs.globSync` is in `node:fs` since 22.0.0 and stable since 22.17.0 (Node 22 docs' YAML history for `fs.globSync`: "v22.17.0 — Marking the API stable").
  On 22.16.0 it prints an `ExperimentalWarning` (measured).
  Pi's `engines` is `>=22.19.0` at the pinned 0.79.1 and at 1.6.1 (read from the installed `package.json`s), and Pi itself imports `globSync` from `node:fs` (`packages/coding-agent/src/core/package-manager.ts`), so every Node that runs Pi has the stable API.
  `@types/node` is 22.19.19, which types `globSync(pattern: string | readonly string[], { cwd })`.
- `globSync` traversal, measured by a temp-dir probe on Node 26.13.1 and 22.16.0 (identical results): it does not descend into dot-directories under `**` (`.hidden/`, `node_modules/.pnpm/`), though an explicit `.pi/skills/*/SKILL.md` matches (30 files in this repo; `**/SKILL.md` matches 0 under `.pi`); it does not follow symlinked directories (so pnpm's `node_modules` is never walked); it does descend into a real (npm-style) `node_modules/`; it dedupes overlapping patterns; it returns paths relative to `cwd` for relative patterns and absolute paths for absolute patterns.
- Cost, measured from this repo's root with `globSync` + `statSync` (a probe script, not the extension's code), third warm pass: `packages/*/src/**/*.ts` + `packages/*/test/**/*.ts` + `**/*.md` matched 2,148 files in 25–33 ms per pass; so about 50–65 ms per `bash` call for the before/after pair (estimated).
- Pi's `ExtensionContext` is flagged stale after session replacement (`runner.ts`: "Do not use a captured pi or command ctx…"), so the design below reports per event and never captures a `ctx` in the long-lived session state.
- `TouchedFilesQueue` stores paths in a `Set`, so a file reported by two overlapping snapshots is queued once.

## Design Overview

### Resolution

`defaultResolveGlobs(cwd, globs)` becomes `globSync(globs, { cwd })`.
The default is the production resolver, so an unwired construction site can no longer be inert; `resolveGlobs` stays injectable for in-memory unit tests.
`extension.ts`'s construction call is unchanged by this part.

### One scan, per-call snapshots

A private `scan()` replaces the two duplicated loops (preparatory refactor, Tidy-First assessor's recommendation):

```typescript
private scan(): { mtimes: Map<string, number>; truncated: boolean }
```

The unified cap rule is `before()`'s: stop once `maxEntries` stat-able files are recorded; `truncated` is true when resolved paths remain.
The behavior change in `after()` (counting stat-able files, not resolved paths) is unobservable in production today because the resolver returns `[]`; the refactor's commit body says so.

The single `snapshot` slot becomes a map keyed by Pi's `toolCallId`:

```typescript
export class SnapshotTracker {
  constructor(options: SnapshotTrackerOptions); // cwd, globs, resolveGlobs?, stat?, maxEntries?
  /** Snapshot for one bash call. Returns the overflow warning the first time the cap is exceeded, else undefined. */
  before(toolCallId: string): string | undefined;
  /** Absolute paths whose mtime advanced (or that appeared) since before(toolCallId); consumes the entry. Unknown id → []. */
  after(toolCallId: string): string[];
  /** Drop snapshots whose call never reached after() (blocked or errored bash calls). */
  discardPending(): void;
}
```

The pending-snapshot map's whole lifecycle:

- **set** in `before(toolCallId)`, from the `tool_call` handler for `bash`;
- **read and deleted** in `after(toolCallId)`, from the `tool_result` handler for a non-error `bash` result;
- **cleared** by `discardPending()`, from the `turn_end` handler before the flush.
  `turn_end` follows every `tool_result` of the turn (package skill's upstream assumptions), so nothing pending at `turn_end` will ever be consumed: a blocked call goes through Pi's "immediate" path and fires no `tool_result`, and an errored call hits the `isError` early return.

Overlapping calls each see the other's writes inside their own window; the queue's `Set` dedupes the duplicates.

### Cap warning

The `onWarn` option is removed.
`before()` returns the warning text the first time `scan()` truncates in the tracker's lifetime, and `undefined` after that; the tracker owns that once-only flag (a fact about its own truncation).
The tracker lives in `SessionState`, so "once per tracker" is "once per session".
The message drops its `pi-autoformat:` prefix, because `reportMessage` already attributes it (`[pi-autoformat]` on the console path):

```text
snapshotGlobs matched more than 5000 files; tracking truncated.
```

The `tool_call` handler's call site:

```typescript
const warning = sessionState.snapshotTracker?.before(event.toolCallId);
if (warning) {
  reportMessage(ctx, warning, "warning");
}
```

Reporting with the event's own `ctx` avoids capturing one in session state.

### Edge cases and the steps that test them

| Edge case                                                             | Behavior                     | Test step      |
| --------------------------------------------------------------------- | ---------------------------- | -------------- |
| Pattern relative to session `cwd`, not `process.cwd()`                | resolved against `cwd`       | 2              |
| `**` and dot-directories                                              | not traversed (documented)   | 2              |
| `enabled: false` with globs set                                       | no tracker, nothing reported | 2              |
| Two overlapping `bash` calls, slow one writes after fast one finishes | slow call reports its file   | 3              |
| `after()` for an unknown id                                           | `[]`                         | 3              |
| Call that never reaches `tool_result`                                 | discarded at `turn_end`      | 3              |
| New file created during the call                                      | reported (existing test)     | 1 (kept green) |
| Overflow on two consecutive calls                                     | warned once                  | 4              |

### Import edges

`shell-mutation-detector.ts` gains `globSync` from `node:fs` (already imports `statSync` from it).
No new intra-package edge.

## Module-Level Changes

- `packages/pi-autoformat/src/shell-mutation-detector.ts`:
  - private `scan()` extracted from `before()`/`after()` (step 1);
  - `defaultResolveGlobs` → `globSync(globs, { cwd })`, its stale comment removed (step 2);
  - `snapshot` slot → pending map keyed by `toolCallId`; `before(id)`, `after(id)`, new `discardPending()` (step 3);
  - `onWarn` removed from `SnapshotTrackerOptions`; `before()` returns the once-only warning; the `options` field type collapses to `Required<SnapshotTrackerOptions>` (step 4).
- `packages/pi-autoformat/src/extension.ts`: `tool_call` passes `event.toolCallId` (step 3) and reports the returned warning (step 4); `tool_result` passes `event.toolCallId` (step 3); `turn_end` calls `discardPending()` (step 3).
  The construction call in `ensureState` is predicted unchanged: the default resolver makes it work as written.
- `packages/pi-autoformat/test/shell-mutation-detector.test.ts`: default-resolver tests (step 2); the 4 existing `SnapshotTracker` tests gain `toolCallId` args plus new per-call tests (step 3); the `onWarn` test rewritten to assert the return value, and the then-unused `vi` import dropped (step 4).
- `packages/pi-autoformat/test/extension.test.ts`: a new nested `describe("snapshotGlobs")` under `describe("createAutoformatExtension")`, with a `mkdtemp` `beforeEach`/`afterEach` like `describe("global config scope")` (steps 2–4).
- `packages/pi-autoformat/package.json`: `engines.node` `>=22` → `>=22.19.0` (step 5).
  `pnpm-lock.yaml` is predicted unchanged (it records no `engines` for workspace importers); run `pnpm install` and commit it if it does change.
- `packages/pi-autoformat/docs/configuration.md`: the `snapshotGlobs` bullet gains resolution and traversal semantics, per-call snapshots, and "warning once per session" (step 6).
- `packages/pi-autoformat/docs/testing.md`: the `bash` shell-mutation coverage line names `test/extension.test.ts` (integration over a real temp directory) alongside the unit file (step 6).
- `.pi/skills/package-pi-autoformat/SKILL.md`: a new `## Upstream assumptions` row: `tool_call` and `tool_result` for one call share `toolCallId`; under parallel execution every `tool_call` fires before the batch executes, and a blocked call fires no `tool_result`.
  Upstream files: `packages/agent/src/agent-loop.ts` (`executeToolCallsParallel`), `packages/coding-agent/src/core/extensions/runner.ts` (`emitToolCall`).
  Breaks as: behavioral-silent, because a mismatched id makes `after()` return `[]` (step 6).

Predicted unchanged, with the claim each rests on:

- `src/index.ts`: still re-exports `SnapshotTracker` (operator declined unexport).
- `schemas/pi-autoformat.schema.json`: the `snapshotGlobs` description ("Globs whose mtimes are snapshotted before/after each bash invocation…") stays accurate.
- `README.md` line 105: names `shellMutationDetection` without snapshot detail.
- `docs/plans/0004-shell-driven-mutation-coverage.md`, `docs/plans/0010-*.md`, `docs/retro/1061-*.md`: historical records.
- `src/config-loader.ts`: config shape unchanged.

## Test Impact Analysis

1. New tests this enables: an integration test through `createAutoformatExtension` over a real temp directory.
   Before this change no test in `extension.test.ts` emits `tool_call`, and none could observe the snapshot path.
2. Redundant tests: none.
   The 4 injected-resolver unit tests keep covering mtime-diff semantics without the filesystem.
3. Kept as-is: the existing `"forwards bash tool output to the autoformatter"` test (argument-parsing route, detection disabled, so no tracker is built).

The cap test in step 4 writes 5,001 real files.
Measured on this machine: create 303–315 ms, glob 17–126 ms, remove 159–313 ms. The assessor rejected adding a tracker-injection seam to `AutoformatExtensionDependencies` just to shrink this test.

## Invariants at risk

No roadmap step has refactored this surface.
The tracker's existing semantics stay pinned by `test/shell-mutation-detector.test.ts`, which constructs a real `SnapshotTracker` (no mock of the layer): "reports files whose mtime advanced", "ignores files whose mtime did not change", "reports newly created files".
Each must stay green through step 1 unchanged and through step 3 with only `toolCallId` args added.

## TDD Order

1. `refactor(pi-autoformat): extract SnapshotTracker's shared scan loop`
   - Extract private `scan(): { mtimes; truncated }` below `after()` (stepdown); `before()` stores `scan().mtimes` and calls `onWarn` when `truncated`; `after()` diffs `scan().mtimes` against the stored snapshot.
   - Unify the cap rule on stat-able-file count; say in the commit body that `after()`'s cap counted resolved paths before, unobservable while the resolver returned `[]`.
   - Prepares steps 3 and 4: both rewrite `before()`/`after()`, which would otherwise mean editing the duplicated loop twice each.
   - Verify: the 4 existing `SnapshotTracker` tests pass unchanged; `pnpm --filter @gotgenes/pi-autoformat run check`.
   - No new tests, so no killing mutation.
2. `fix(pi-autoformat): format files matched by snapshotGlobs after a bash call`
   - Red, `test/extension.test.ts`, new `describe("snapshotGlobs")`:
     - "formats a file whose mtime a bash call advanced": real temp `cwd` holding `src/a.ts`; `loadConfig` stub returning `createFormatterConfig()` with `shellMutationDetection: { enabled: true, argumentParsing: true, snapshotGlobs: ["src/**/*.ts"], wrappers: [] }`; autoformatter stub with `addTouchedPath` spy.
       Emit `tool_call` `{ toolName: "bash", toolCallId: "call-1", input: { command: "python3 gen.py" } }`, push `src/a.ts`'s mtime forward with `utimesSync` (avoids mtime granularity), emit the matching `tool_result`.
       Assert `addTouchedPath` was called exactly once, with `join(cwd, "src/a.ts")`.
     - "builds no snapshot when shellMutationDetection is disabled": same flow with `enabled: false`; `addTouchedPath` not called.
   - Red, `test/shell-mutation-detector.test.ts`, nested `describe("default glob resolution")` (real temp dir, no injected `resolveGlobs`):
     - "resolves patterns against the tracker's cwd";
     - "does not descend into dot-directories under `**`" (pins the docs claim from step 6).
   - Green: `defaultResolveGlobs` returns `globSync(globs, { cwd })`; delete the stale "wiring layer" comment.
   - Killing mutations:
     - make `defaultResolveGlobs` return `[]` → kills both extension "formats…" and the cwd unit test;
     - drop `{ cwd }` from the `globSync` call → kills the cwd unit test and the extension test (`process.cwd()` is not the temp dir);
     - build the tracker in `ensureState` regardless of `detection.enabled` → kills "builds no snapshot when disabled".
3. `fix(pi-autoformat): track snapshotGlobs per bash call so parallel calls keep their files`
   - Red, unit (`describe("SnapshotTracker")`; add tests under a nested `describe("per-call snapshots")`):
     - "reports a slower overlapping call's later write": `before("a")`, `before("b")`, `after("a")` → `[]`, mutate, `after("b")` → the file;
     - "returns nothing for an unknown call";
     - "discardPending drops an unreported snapshot": `before("a")`, mutate, `discardPending()`, `after("a")` → `[]`.
   - Red, extension (`describe("snapshotGlobs")`):
     - "reports a file written after a parallel bash call finished": `tool_call` a, `tool_call` b, `tool_result` a, bump mtime, `tool_result` b → `addTouchedPath` called with the file;
     - "discards a call's snapshot at turn_end": `tool_call` a, `turn_end`, bump mtime, `tool_result` a → `addTouchedPath` not called.
   - Same commit: the 4 existing unit tests pass a `toolCallId` to `before`/`after` (the signature change breaks them at type level).
   - Green: pending `Map<string, Map<string, number>>`; `before(id)` sets, `after(id)` reads and deletes, `discardPending()` clears; `extension.ts` passes `event.toolCallId` in `tool_call` and `tool_result` and calls `snapshotTracker?.discardPending()` at the top of the `turn_end` handler.
   - Killing mutations:
     - make `after()` ignore its id (read and clear whichever single entry exists, the old slot behavior) → kills "slower overlapping call" (unit and extension);
     - make `discardPending()` a no-op → kills the unit discard test and the extension `turn_end` test;
     - delete the `discardPending()` call from the `turn_end` handler → kills the extension `turn_end` test only;
     - pass `"x"` instead of `event.toolCallId` in the `tool_result` handler → kills extension "formats…" (step 2) and "parallel".
4. `fix(pi-autoformat): warn once per session when snapshotGlobs exceeds the tracking cap`
   - Red, unit (rewrites "warns when the cap is exceeded"):
     - first truncating `before()` returns exactly `"snapshotGlobs matched more than 3 files; tracking truncated."` (`toBe`);
     - a second truncating `before()` returns `undefined`;
     - a non-truncating `before()` returns `undefined`.
   - Red, extension: a temp `src/` with 5,001 `.ts` files and a `notify` spy (`hasUI: true`); two `tool_call`s → `notify` called exactly once, with `("snapshotGlobs matched more than 5000 files; tracking truncated.", "warning")`.
   - Green: remove `onWarn`; the tracker keeps a `truncationReported` flag; `before()` returns the message when `scan()` truncates and the flag is unset; the `options` type becomes `Required<SnapshotTrackerOptions>`; the `tool_call` handler reports a returned warning via `reportMessage(ctx, warning, "warning")`; drop the `vi` import the rewritten unit test no longer uses.
   - Killing mutations:
     - delete the once-only flag check → kills the unit "second truncating" test and the extension "once" assertion;
     - make `before()` always return `undefined` → kills the unit "first truncating" test and the extension test;
     - delete the `reportMessage` call in the `tool_call` handler → kills the extension test only.
5. `chore(pi-autoformat): require Node 22.19.0, Pi's own floor`
   - `package.json` `engines.node` → `>=22.19.0`; run `pnpm install` and stage `pnpm-lock.yaml` only if it changed.
   - Verify: `pnpm --filter @gotgenes/pi-autoformat run check`.
6. `docs(pi-autoformat): document snapshotGlobs resolution and per-call tracking`
   - `docs/configuration.md` `snapshotGlobs` bullet:
     - patterns resolve with Node's `fs.globSync` against the session's working directory, absolute patterns allowed;
     - `**` skips dot-directories (name one explicitly, e.g. `.pi/**/*.md`) and does not follow symlinked directories, but does descend into a real `node_modules/`, so scope globs to source directories rather than `**/*.ts`;
     - every `bash` call globs and stats the matches twice;
     - each call is snapshotted separately;
     - the overflow warning appears once per session.
   - `docs/testing.md`: add the extension integration test to the `bash` coverage line.
   - `.pi/skills/package-pi-autoformat/SKILL.md`: the new upstream-assumption row.
   - Verify: `pnpm exec rumdl check packages/pi-autoformat/docs/configuration.md packages/pi-autoformat/docs/testing.md .pi/skills/package-pi-autoformat/SKILL.md`.
   - Before shipping, try it once for real: enable `shellMutationDetection` with a scoped glob in a scratch project, have an agent rewrite a file through `python3 - <<EOF`, and confirm the flush formats it.

## Risks and Mitigations

- Risk: a broad glob in an npm-layout repo (`**/*.ts`) walks `node_modules`, hits the cap, and formats dependency files that a `bash` call (`npm install`) touched.
  Mitigation: the cap warning is now visible, and the docs name the traversal rule and recommend scoped globs; the operator chose docs over a built-in exclude.
- Risk: sync globbing blocks the event loop on each `bash` call.
  Mitigation: 25–33 ms per pass for 2,148 files (measured), and the cap bounds the stat count; the docs say each call globs twice.
- Risk: mtime granularity (a write in the same millisecond as `before()`) goes unseen.
  Mitigation: inherent to the documented mtime design; tests push mtimes forward with `utimesSync` so they are deterministic.
- Risk: an overlapping `write`/`edit`, or a concurrent child session in the same `cwd`, shows up in a `bash` call's snapshot.
  Mitigation: such files are formatted anyway (in-scope, deduped by the queue); no harm beyond attribution.
- Risk: a deep-importing third party breaks on the new `before`/`after` signatures.
  Mitigation: the operator classified this non-breaking: the export is not resolvable by package name.

## Open Questions

- Should this repo's own `.pi/extensions/pi-autoformat/config.json` enable `shellMutationDetection` with scoped `snapshotGlobs` (the motivation from the [#1122] retrospective)?
  Decide after this fix releases and the root session runs it.

[#1122]: https://github.com/gotgenes/pi-packages/issues/1122
