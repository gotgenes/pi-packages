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
