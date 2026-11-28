---
issue: 1028
issue_title: "pi-permission-system: each config.json is parsed by two loaders that never share the result"
---

# Retro: #1028 — pi-permission-system: each config.json is parsed by two loaders that never share the result

## Stage: Planning (2026-11-28T16:41:08Z)

### Session summary

Planned one `ConfigFileReader` (a per-path, mtime-stamped cache of `loadUnifiedConfig`) built once in `index.ts` and shared by `ConfigStore` and `FilePolicyLoader`.
By operator decision the plan also folds in #1125: `ConfigStore` re-derives on any read whose source stamp changed, so knobs and `commandEffects` take effect at the next tool call.
Plan committed as `packages/pi-permission-system/docs/plans/1028-config-file-read-once.md`, nine steps (four preparatory, two `refactor:` for the shared read, one `refactor:` for `sources`, the `fix:`, docs).

### Observations

- The issue's suspected legacy-file divergence is already gone: #1126 stopped reading the legacy files, verified in `loadAndMergeConfigs`.
- Gate decision 1: the operator chose to fold #1125 in, against the recommended shared-reader-only option, so this plan closes both issues and releases via the `fix:` commit.
- Gate decision 2: #1127's locator/reader split stays on #1127, despite the roadmap note that it would land here if #1028 were planned first; pressure-tested as giving #1028 no leverage (the reader swap is one call either way).
- The roadmap's `loadUnifiedConfig(` baseline of 9 is stale: measured 4 at planning (as #1126's `Landed:` note recomputed); predicted 2.
- The Tidy-First assessor corrected two design points: a spy on `config-loader`'s `loadUnifiedConfig` cannot see intra-module calls, so the parse-once pin counts `node:fs` `readFileSync` calls instead (estimated 4 → 1); and `ConfigFileScopeSource` must keep its own `ScopeConfig` cache keyed on the reader's returned stamp, because `policy-loader.test.ts` asserts identity.
- Two behavior differences go to Risks: a same-`mtimeMs` rewrite is missed by the knobs too, and a modal toggle of a knob a trusted project also sets shows the project's value at once (the #1142 class); `save()`'s in-memory patch is removed.
- `refresh()` still re-derives every prompt, which keeps the `config.loaded` debug entry, legacy-file notices, and trust changes on their current cadence; only the reads between prompts became stamp-driven.
- #1125's roadmap clause "the status bar follows it" is obsolete since #1118.

#### Deferred tidyings

- `src/config/config-store.ts`: `ConfigStoreDeps` reaches six fields with `agentDir` and `configFiles` clustering; revisit when #1122 adds the local files to the reader.
- `FileCacheEntry<T>` is declared in both `policy-loader.ts` and `permission-manager.ts` (assessor: optional, trivial).

## Stage: Implementation — TDD (2026-11-28T17:06:43Z)

### Session summary

All nine plan steps landed as nine commits, plus one follow-up `docs:` commit for a reviewer finding: four preparatory (`fileStamp` move, the `advanceStamp` fixture helper, the `mergeResult` builder with a real-files describe, the `derive` extraction), three `refactor:` (the cached reader read by the policy, the settings view on the same reader, `MergedConfigResult.sources`), the `fix:` for next-tool-call knob propagation, and docs.
`pi-permission-system` tests went from 6726 to 6746 (+20).

### Observations

- The read-once pin measured exactly the predicted baseline: 4 reads of the global `config.json` across session start, one prompt, and one tool call, then 1 after step 6.
- Step 7 deviated by one line: `sources` is a required field, so `tsc` forced `sources: []` into `config-store.test.ts`'s `mergeResult` builder in step 7 rather than step 8.
- Step 8's third mutation behaved as the plan predicted only in its combined form: restoring `save()`'s in-memory patch alone kills nothing, because the save changes the stamp and the next read reloads over the patch (the patch was dead code).
  Combined with `ensureFresh` ignoring the global file, the project-override test goes red and the saved-knob test stays green.
- The step 2 helper's first mutation was not a no-op: `new Date(mtimeMs)` truncates the fractional millisecond, so restoring the "same" mtime still changed the stamp.
  An early `return` was the clean mutation; all seven migrated users went red.
- Named the store's remembered `{ cwd, projectTrusted }` `LoadTarget`, not the plan's `scope`, to keep clear of the glossary's config-scope term.
- A batched mutation shell call ran from `/tmp` after a stray `cd /tmp`, failed every path, and touched nothing; mutations moved to a reusable `/tmp/mutate.mjs` that asserts a unique match and restores in `finally`.
- The first reviewer dispatch was handed a base ref (`0b6b2e0d…`) that does not exist, typed from memory instead of the `git rev-parse` output printed one call earlier; the reviewer fell back to the plan commit's parent.
  Paste the command's output, never retype it.
- Pre-completion reviewer: WARN (round 1), WARN (delta round).
  Reviewer warnings: the `config-store.ts` architecture entry's stale status-bar clause (fixed in `docs(pi-permission-system): drop the stale status-bar clause from the ConfigStore entry`); no `readonly` typing enforces that the shared cached parse is never mutated (left as a note: the audit found no mutator, and deep-readonly zod-inferred types would ripple through the merge code).
  Informational: a later roadmap step's `Target:` still lists the deleted `src/config/status.ts`.

## Stage: Sync (worktree) (2026-11-28T17:18:55Z)

### Session summary

Root `pnpm run lint` and `pnpm fallow dead-code` pass; the branch rebases onto local `main`.
The plan's marker is `**Release:** ship independently`; the release vehicle is the `fix(pi-permission-system): apply runtime knob and commandEffects edits at the next tool call` commit, and `/ship` should close both #1028 and #1125.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1028--/2026-11-28T16-24-38-096Z_01a222f9-11cf-7231-944c-70a63a117ad5.jsonl` — read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time.

### Observations

- The open reviewer WARN (no type-level guard on the shared cached parse) was settled with the operator: filed as #1158 and, by operator decision, folded into #1122 (`docs(pi-permission-system): disposition #1158 against Phase 16`).
- The operator first asked what could mutate the reader at all; the answer that settled it: only this package's own code can reach the cached parse (it lives in the factory closure, and no `pi.events` payload or `PermissionsService` method carries a config object), so the guard is against our own future edits.
- Two `ask_user` calls in this session were blocked for carrying no visible text; the briefing has to be plain reply text, with the question asked in chat.
