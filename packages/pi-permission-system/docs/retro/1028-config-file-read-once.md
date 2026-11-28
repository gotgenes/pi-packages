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

## Stage: Final Retrospective (2026-11-28T17:30:12Z)

### Session summary

The root session fast-forward-merged the peer branch (15 commits from the plan commit through the sync note), passed root lint and `fallow dead-code`, pushed, and CI went green on the first run.
It closed #1028 and the folded-in #1125, released `pi-permission-system` v46.0.1, and tore down the worktree.
Across all four stages, the issue landed as planned, nine steps plus one reviewer follow-up, with no rework commits.

### Observations

#### What went well

- The plan's numeric predictions held when measured: the read-once pin went from 4 reads of the global `config.json` to 1, exactly as estimated before the Tidy-First correction moved the pin from a `loadUnifiedConfig` spy to a `node:fs` `readFileSync` count.
- The `tidy-first-assessor` caught a test design that could never go red: a `vi.spyOn` on a module export cannot see calls made inside the same module, so the planned spy would have passed against the unfixed code.
- Step 8's mutation testing found dead code: restoring `save()`'s in-memory patch on its own turned nothing red, because the save changes the stamp and the next read reloads over it.
- The ship ran clean end to end: the ff-merge was predicted, both gates passed unpiped, CI passed on the first run, and the release run took one dispatch.

#### What caused friction

- `slip` — the peer ran three bash calls with `cd`: `cd packages/pi-permission-system && …` (planning) and `cd packages/pi-permission-system 2>/dev/null; …` (TDD) were denied by the `cd packages/*` policy, and `cd /tmp && true; …` (TDD mutation batch) was allowed and then broke every relative path in the call.
  This recurs in at least ten earlier retros (for example `packages/pi-permission-system/docs/retro/1134-scopes-as-one-ordered-list.md`), and the deny rule is already the mechanism; the `cd /tmp` form is new and was caught by the failed paths, not by a gate.
  Impact: three re-issued calls; the `/tmp` batch touched nothing.
  Self-identified.
- `rule-ignored` — the first `pre-completion-reviewer` dispatch was handed a base ref (`0b6b2e0d…`) typed from memory, not pasted from the `git rev-parse` output printed one call earlier (Principle 4).
  It recurs from `packages/pi-subagents/docs/retro/1088-collapsible-transcript-blocks.md`.
  Impact: none on the result; the reviewer fell back to the plan commit's parent.
  Self-identified.
- `rule-ignored` — in Sync, two `ask_user` calls went out with the briefing in thinking and no visible text, and the `ask-user-text-first` guard blocked both.
  `clarification-gates` was in context from planning, and the guard is the mechanism, which worked as intended.
  Impact: two blocked calls, recovered by replying in plain text.
  Tool-caught.
- `judgment` — the Sync gate on the reviewer WARN offered "leave it as a note" without first saying who could reach the shared parse, so the operator answered with a question instead of a choice.
  `clarification-gates` § When the operator answers with a question covers the recovery, which the agent followed: it answered, then asked again.
  Impact: one extra round trip, and three `grep` calls to establish reachability that belonged in the first briefing.
  Operator-caught.

#### What the operator steered

- `steer:choice`: "Shape: (b) Shared reader + #1125", against the recommended shared-reader-only option; this turned a no-release `refactor:` plan into a `fix:` that closed two issues.
  Reach unstated.
- `steer:fact`: "Please explain more to me.
  I don't understand what could mutate the reader.
  Can the harness itself do this?", in place of a choice at the reviewer-WARN gate.
- `steer:choice`: "File a follow up.", against the recommended "Leave it as a recorded note".
  Reach unstated.
- `steer:choice`: "Fold it.", folding #1158 into #1122 against the recommended "Defer to a later phase".
  Reach unstated.
- Earlier `steer:choice` entries that also override a keep-as-is or defer recommendation: `packages/pi-subagents/docs/retro/1088-collapsible-transcript-blocks.md` ("Include in this plan" against deferring; "Fire up a subagent so I can explore." against leaving the check until `/ship`), `packages/pi-subagents/docs/retro/1111-shutdown-stopped-agents-notice.md` ("Re-run under 1.0.0" against "Accept all as-is"), `packages/pi-permission-system/docs/retro/1134-scopes-as-one-ordered-list.md` ("(b) Log the list" against keeping the flat fields; a refactor step against "Accept as-is"), and `docs/retro/1137-refresh-tooling.md` ("Adopt default" against the status quo).
  None states the choice in general terms, and the subjects differ.

### Diagnostic details

- **Model-performance correlation** — every turn ran on `anthropic/claude-opus-5-5`: the peer session (181 turns), the `tidy-first-assessor` (28), both `pre-completion-reviewer` rounds (38 and 9), and this root session.
  The two subagents did judgment-heavy work, so there was no mismatch.
- **Escalation-delay tracking** — no stretch went past five consecutive calls on one error.
- **Feedback-loop gap analysis** — TDD ran the targeted `vitest` set and `check` after each step and before each commit, and ran `fallow dead-code` at step 1; there was no end-only verification.

### Changes made

1. `.pi/agents/pre-completion-reviewer.md`: the reviewer derives the section 2k base ref itself from the issue number (`git rev-parse` of the plan commit's parent, or Step 1's `$BASE` with no plan commit), `git rev-parse` joins its allowed commands, and 2k always applies.
2. `.pi/skills/pre-completion/SKILL.md`: the dispatcher no longer passes a base ref, so no SHA is copied by hand into the dispatch prompt; the example prompt drops its `Base ref:` line.

Proposed and declined: P1, a `clarification-gates` rule to recommend acting now over keeping as is or deferring; the operator ruled the act-now overrides particular to their cases, so they stay recorded here only.
