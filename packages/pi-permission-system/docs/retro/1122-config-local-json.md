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
