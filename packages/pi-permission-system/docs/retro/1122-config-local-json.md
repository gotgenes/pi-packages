---
issue: 1122
issue_title: "pi-permission-system: load a machine-local config.local.json at the global and project scopes"
---

# Retro: #1122 — pi-permission-system: load a machine-local config.local.json at the global and project scopes

## Stage: Planning (2026-11-28T17:51:39Z)

### Session summary

Planned the two machine-local scopes (`global-local` at slot 1.5, `project-local` at slot 2.5) through both config views, with #1142 (a toggle writes only its knob) and #1158 (deeply read-only shared parse) folded in, as the Phase 16 roadmap directs.
The plan has 12 steps: the read-only typing first, then preparatory tidyings, then the policy scopes, the settings view, attributed issues, the knob writes, and docs.

### Observations

- Operator decisions at the gate (all three recommended options): new `RuleOrigin` literals `global-local` / `project-local` (additive under ADR 0016 K5); a toggle writes only the toggled knob, `reset` all three; each config file's validation issue is prefixed with its path.
- Settled without a gate, by ADR text: both local files floor when invalid (K3, "an invalid channel above global floors"), although the issue names only the project-local one.
  Non-breaking: with no local file present nothing resolves differently; the `config.resolved` `scopes` array grows 4 → 6.
- Extending the origin decision to `commandEffects` adds `declared-global-local` / `declared-project-local` to `EffectSource`, a published wire vocabulary; an older parent drops such a forwarded payload and renders the ask from its other fields (recorded as an accepted risk, not put to the operator).
- The local path is derived as the sibling of each scope's `config.json` inside `FilePolicyLoader`, so `PolicyLoaderOptions` gains no field and no test reads the user's real file.
- #1158 spike (reverted): read-only object types are assignable to mutable ones in TypeScript, so only array boundaries surfaced; the cascade was 4 `src/` files plus `config-pipeline.test.ts`.
- Tidy-First assessor found the `jsonc-parser` trap: `modify(…, undefined)` deletes a key, so a partial knob save must skip absent keys.
  It also found `makeLoader` puts the global and project files in one directory, which would make their local siblings the same file.
- PR #692 (Adam Spiers) introduced the project `config.local.json` slot; step 7 carries his `Co-authored-by:` trailer.

#### Deferred tidyings

- `src/config/config-store.ts`: `ConfigStoreDeps` `agentDir`/`configFiles` clustering — still no field added, so not acted on.
- `src/config/config-loader.ts` `loadAndMergeConfigs`: the project read under an empty `cwd` (`cwd ?? ""`) resolves relative to the process cwd when trusted; a behavior change of its own.

## Stage: Implementation — TDD (2026-11-28T18:38:34Z)

### Session summary

All 12 plan steps landed, plus three commits answering the pre-completion review: both `config.local.json` files load as their own scopes in the policy and the settings views, validation warnings name their file, a modal toggle saves only its knob ([#1142]) to the global local file, and the shared config parse is typed `DeepReadonly` ([#1158]).
The package suite grew from 6766 to 6788 tests.

### Observations

- **A mutation leaked into a commit.**
  In step 10's re-run, the mutating `Edit`, the `cp` restore, and the test ran in one batch; `pi-autoformat` formats at `turn_end` and wrote the mutated file back over the restore, so the `fix:` commit shipped `written[key] = value;` without its `undefined` guard (two tests red at that commit).
  Caught by reading the file in step 11, repaired by stashing and amending the unpushed commit.
  From then on a mutation `Edit` ran in its own turn and the restore in the next; AGENTS.md already warns against batching an edit with a same-file copy.
  The earlier steps' mutations were checked for leaks by grepping each mutation signature in `HEAD`; none other survived.
- **Python edits skipped the formatter.**
  Steps 1–7 edited files with Python scripts; two Biome format failures reached root lint before the operator asked whether that was easier than `Edit`.
  It was not; the rest of the session used `Edit`, and lint came back clean on the first run.
- Deviations from the plan:
  - Step 1 typed the store's config through a new `ReadonlyExtensionConfig` rather than making `PermissionSystemExtensionConfig`'s arrays `readonly`; the read-only cascade also reached `authorizer-selection.ts`, `logging.ts`, and `session-logger.ts`, and needed an `isEffectsShorthand` guard in `declared-command-effects.ts` because `Array.isArray` does not narrow a read-only array; `config-pipeline.test.ts` needed no change.
  - Step 2 derived `EFFECT_SOURCES` from a `Record<EffectSource, true>` filtered by a type guard, avoiding a cast.
  - Step 4: `sources` order was already pinned (the assessor said it was not), so only the issue order was added.
  - Step 8: the read-once test stays green under the "drop the `global-local` merge entry" mutation, because the policy side alone reads that file once; it pins the shared parse, and the loader and store tests pin the settings view.
  - Step 9 also dropped `parseUnifiedConfigText`'s unused `path` parameter.
  - Step 10's store save iterates `RUNTIME_KNOB_KEYS` (ESLint flagged the `Object.entries` filter as unnecessary).
  - Step 11 added `readSavedConfig` / `writeSavedConfig` test helpers instead of repointing the load helpers.
- Pre-completion reviewer: WARN, then WARN on the delta.
  The first round's findings were answered (`getShellToolAliases` read-only, a forwarded-payload test over every declared source, a stale `config-file-reader.ts` doc line); the delta round flagged a new `session` → `core` import, removed by typing the return as `ReadonlyExtensionConfig["shellTools"]` and folded into the refactor commit.
  Reviewer warnings left as-is: the always-true filter deriving `EFFECT_SOURCES` (it narrows without a cast), and `config-store.test.ts`'s real-file tests reading project files under `process.cwd()` when `cwd` is undefined (predates this change; a fixture cwd would harden it).
- `/ship` should close [#1142] and [#1158] with this issue; their commits carry `Refs`, not closing keywords.

[#1142]: https://github.com/gotgenes/pi-packages/issues/1142
[#1158]: https://github.com/gotgenes/pi-packages/issues/1158
