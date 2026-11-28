---
issue: 1028
issue_title: "pi-permission-system: each config.json is parsed by two loaders that never share the result"
---

# Each config file is read once, and knobs take effect at the next tool call

## Release Recommendation

**Release:** ship independently

Both roadmap steps this plan lands, this issue's and [#1125]'s, carry `Release: independent` in the Phase 16 roadmap, and the roadmap's `Release batches` subsection says there is no batch.
This issue's half is `refactor:` (no release); the [#1125] half is the `fix:` commit that cuts the release.
By operator decision at the planning gate this plan closes both issues.

## Problem Statement

Each permission-system `config.json` (global, and the project one when trusted) is parsed and zod-validated by two loaders that never share a result.
`ConfigStore.refresh` → `loadAndMergeConfigs` (`src/config/config-loader.ts`) re-reads both files on every `refresh` (factory init, `session_start`, and every `before_agent_start`) whether or not they changed, for the runtime knobs and `commandEffects`.
`FilePolicyLoader`'s `ConfigFileScopeSource` (`src/config/policy-loader.ts`) reads the same files through the same `loadUnifiedConfig` for the `permission` block, cached on the file's mtime and re-read when it changes.

The two views can disagree in time: a rule edit takes effect at the next tool call, while a knob or `commandEffects` edit waits for the next prompt, which can be many tool calls away.
ADR 0016 K7 decides that every channel takes effect at the next tool call, in both directions, and that the knobs and `commandEffects` move onto the per-check file stamp the rules already use ([#1125]).
The roadmap records that one read is what gives the knobs that stamp, which is why [#1125] hard-depends on this issue.

The issue's suspected second divergence (legacy policy files reaching `ConfigStore` but not the policy) is gone: [#1126] stopped reading them.
Verified in `loadAndMergeConfigs`: it reads only `getGlobalConfigPath(agentDir)` and `getProjectConfigPath(cwd)`, and `findLegacyPolicyFiles` only probes the legacy paths with `existsSync` to raise a notice.

## Goals

- One `ConfigFileReader`, constructed once per extension instance in `index.ts`, parses and validates each `config.json` once per stamp change; `ConfigStore` and `FilePolicyLoader` both read through it.
- The runtime knobs and `commandEffects` take effect at the next read after an edit, in both directions, without waiting for `before_agent_start`: `ConfigStore` re-derives when the stamp of any config file it read has changed, the same mechanism `PermissionManager.resolvePermissions` uses for rules ([#1125]).
- `refresh(cwd, projectTrusted)` keeps its signature, still takes no `ExtensionContext`, and still re-derives on every call, so the per-prompt `config.loaded` debug entry, the legacy-file notice, and a trust change keep their cadence.
- Non-breaking.
  A propagation-timing change is observable only after a user edits a file mid-session, and the decision is ADR 0016 K7's; the roadmap types the [#1125] step `fix:`.
- Lines naming `loadUnifiedConfig(` in `src/`: measured 4 today (the roadmap's 9 is the pre-[#1126] baseline), predicted 2 (its definition and the reader's one call).

## Non-Goals

- The locator/reader split of `ConfigFileScopeSource` / `AgentFileScopeSource` stays [#1127]'s ride-along (operator decision at this plan's gate: it does not shrink this change, since the reader swap is one call either way).
- `config-file-writer.ts` re-parses the global file at save time through `parseUnifiedConfigText`.
  A writer must validate the bytes it is about to edit, not a cached parse, so it stays a third parse.
- Issue reporting cadence: `ConfigIssueReporter` and `PolicyIssueReporter` still report at `session_start` and `before_agent_start`.
  A knob issue introduced mid-turn applies at the next tool call and is reported at the next prompt, exactly as a rule-file issue is today.
- Trust changes mid-session: unchanged (the store sees them at the next `refresh`, the policy at the next `configureForCwd`).
- A toggle copying a project's knob values into the global file ([#1142]) and the knob writes moving to `config.local.json` ([#1122]).
- [#1125]'s roadmap clause "and the status bar follows it": obsolete, since [#1118] made the status bar auto-approve's own indicator and no longer config-derived (`config/status.ts` is gone).
- Sharpening the stamp beyond `mtimeMs` (size, inode).
  The policy has lived on `mtimeMs` alone; see Risks.

## Background

- `loadUnifiedConfig(path)` (`config-loader.ts`): `existsSync` → `readFileSync` → `parseUnifiedConfigText` (strip comments, `JSON.parse`, `unifiedConfigSchema.safeParse`); an absent file is `{ config: {}, issues: [] }`, a rejected one `{ config: {}, issues: [...] }`.
  Callers in `src/` today: `config-loader.ts` (2, inside `loadAndMergeConfigs`) and `policy-loader.ts` (1, `ConfigFileScopeSource.load`).
- `ConfigFileScopeSource.load` caches `ScopeConfig` per stamp (`getFileStamp`: `String(statSync(path).mtimeMs)` or `"missing"`), keeps only `permission` and an `invalid` flag, and discards the issues because `ConfigStore` reports them ([#953]).
  `getFileStamp` is private to `policy-loader.ts` and also stamps agent files and the MCP config.
- `PermissionManager` builds its `FilePolicyLoader` from `agentDir` in the constructor and again in `configureForCwd` (`derivePolicyLoaderOptions(agentDir, cwd)`), so the loader's caches die with each `configureForCwd`.
- `ConfigStore` (`config-store.ts`) holds `config`, `declared`, and `configIssues` from the last `refresh`; `save()` writes the four runtime knobs through `writeConfigValues` (atomic temp-file rename) and patches `this.config` in memory.
- The logger reads `configStore.current()` through a thunk on every write (`index.ts`), so `ConfigStore`'s own `config.loaded` debug write calls back into `current()`.
- `SessionTurnPrep.prepare` calls `session.refreshConfig(ctx, ctx.isProjectTrusted())` every prompt; `handleSessionStart` calls it after `resetForNewSession`.
- `authorizerChain` is read on every ask (`authorizer-selection.ts`), so it is observable at a tool call.
- Constraints from the roadmap step: `ConfigStore.refresh` takes no `ExtensionContext` ([#933]); the manager stays string-based (ADR 0002).
  Module-scoped state persists across same-cwd session switches (package skill, Jiti isolation), so the reader is built inside the factory, never at module level.

## Design Overview

### Behavior, before and after

| Scenario                                           | Today                                                                             | After                                                                             |
| -------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Unchanged files, one prompt with tool calls        | `ConfigStore` parses both files per `refresh`; policy parses each once per loader | Each file parsed once; every later read is a cache hit                            |
| Knob or `commandEffects` edited mid-turn           | In effect at the next prompt                                                      | In effect at the next read (the next tool call at the latest), in both directions |
| Rule edited mid-turn                               | Next tool call                                                                    | Next tool call (unchanged)                                                        |
| A file rewritten with its `mtimeMs` unchanged      | Knobs pick it up at the next prompt; rules never                                  | Neither picks it up until the stamp changes                                       |
| Modal toggle of a knob a trusted project also sets | Shows the toggled value until the next prompt, then the project's                 | Shows the project's value at the next read                                        |

The last two rows are the only behavior differences outside propagation timing; both are in Risks.

### The reader

`src/config/config-file-reader.ts` (new, zone `config/`):

```ts
/** A file's stamp: its mtime, or "missing" when it cannot be stat'ed. */
export function fileStamp(path: string): string;

/** Parses each config file once per stamp; shared by the settings view and the policy view. */
export class ConfigFileReader implements ConfigFileSource {
  private readonly cache = new Map<string, StampedConfigLoad>();

  read(path: string): StampedConfigLoad {
    const stamp = fileStamp(path); // before reading: an edit mid-read re-reads next time
    const cached = this.cache.get(path);
    if (cached?.stamp === stamp) return cached;
    const loaded = { ...loadUnifiedConfig(path), stamp };
    this.cache.set(path, loaded);
    return loaded;
  }

  stamp(path: string): string {
    return fileStamp(path);
  }
}
```

The narrow interface lives in `config-loader.ts`, its first consumer, so the only edge is `config-file-reader.ts` → `config-loader.ts` (no cycle; both in zone `config/`):

```ts
/** One config file's validated contents and the stamp of the file they were read from. */
export interface StampedConfigLoad extends UnifiedConfigLoadResult {
  readonly stamp: string;
}

/** Where config files are read from: parsed once per stamp. */
export interface ConfigFileSource {
  read(path: string): StampedConfigLoad;
  stamp(path: string): string;
}
```

The cached result is shared by reference between both views.
Aliasing is safe only while no consumer mutates it: audited at planning time (a grep for assignments, `push`, `delete`, and in-place `sort` on config-derived values in `src/`, re-checked by the Tidy-First assessor), `mergeUnifiedConfigs`, `mergeFlatPermissions`, `foldDeclaredCommandEffects`, `normalizePermissionSystemConfig`, and `composeScopes` / `expandDirectionalSugar` all build new objects; none writes into its input.

### The policy view

`PolicyLoaderOptions` gains `configFiles?: ConfigFileSource`, defaulting to a fresh `ConfigFileReader` (the options bag's optional-with-default precedent).
`ConfigFileScopeSource` takes it and keeps its own `ScopeConfig` cache, keyed on the stamp the reader returns, so object identity on a cache hit holds (`policy-loader.test.ts` "returns cached value on second call" asserts `toBe`):

```ts
const { stamp, config, issues } = this.files.read(this.path);
if (this.cache?.stamp === stamp) return this.cache.value;
const value: ScopeConfig = { permission: config.permission, ...(issues.length > 0 ? { invalid: true } : {}) };
```

`stamp()` and `getCacheStamp` keep using `fileStamp`, now imported.
`PermissionManagerOptions` gains `configFiles?`, held as a field and passed to `derivePolicyLoaderOptions(agentDir, cwd, configFiles)` in the constructor and in `configureForCwd`, so the reader's cache survives a `configureForCwd` while the loader is rebuilt.

### The settings view

`loadAndMergeConfigs(files: ConfigFileSource, agentDir, cwd, options)`: the reader is a required first parameter (the hazard this issue names is a silent second reader, so no default), and it replaces both direct `loadUnifiedConfig` calls.
`MergedConfigResult` gains `sources: readonly ConfigFileStamp[]` (`{ path, stamp }`): every config file it read, an absent one included (stamp `"missing"`, so its creation is seen), and the project file only when the project scope is included.
Legacy paths are not sources: they are probed, never read, and `refresh` still re-derives every prompt.

`ConfigStore` (`ConfigStoreDeps.configFiles: ConfigFileSource`, a sixth field):

```ts
refresh(cwd: string | undefined, projectTrusted: boolean): void {
  this.scope = { cwd, projectTrusted };
  this.derive();
}

current(): PermissionSystemExtensionConfig {
  this.ensureFresh();
  return this.config;
}
// declaredCommandEffects() and getConfigIssues() open with the same ensureFresh()

private ensureFresh(): void {
  const changed = this.sources.some(({ path, stamp }) => this.deps.configFiles.stamp(path) !== stamp);
  if (changed) this.derive();
}
```

`derive()` is today's `refresh` body plus `this.sources = mergeResult.sources`, with every field assigned **before** the `config.loaded` debug write: that write calls the logger's `getConfig` thunk, which calls `current()`, which must then find the store fresh.
Before the first `refresh`, `sources` is empty and the store answers its defaults (production primes with `refresh(undefined, false)` at factory init).
`save()` drops its in-memory patch: the atomic write changes the global file's stamp, so the next read re-derives from disk, which is the single source of truth.

### The composition root

```ts
const configFiles = new ConfigFileReader();
const permissionManager = new PermissionManager({ agentDir, flavor: hostFlavor, configFiles });
configStore = new ConfigStore({ agentDir, configFiles, policyPaths: permissionManager, logger, coreCommandWords, wrapperCommandWords });
```

Built inside the factory, so a session switch (which re-runs the factory) starts with an empty cache.

### Edge cases and where each is tested

| Edge case                                                                                                | Test step                           |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Unchanged stamp → same object, no re-parse                                                               | 5 (reader unit)                     |
| Stamp change → re-parse                                                                                  | 5 (reader unit)                     |
| Absent file → `{}`, no issues, stamp `"missing"`; created later → read                                   | 5 (reader unit)                     |
| Invalid file → issues cached until the stamp changes                                                     | 5 (reader unit)                     |
| Policy and settings share one parse                                                                      | 5 (policy identity), 6 (read count) |
| Untrusted project → not a source; its edit re-derives nothing                                            | 7 (`config-loader`), 8 (store)      |
| Knob edit → in effect without `refresh`, both directions                                                 | 8 (store, composition root)         |
| `commandEffects` edit and a newly invalid file → `declaredCommandEffects()` / `getConfigIssues()` follow | 8 (store)                           |
| Logger thunk re-entering `current()` during `derive`                                                     | 8 (store)                           |
| After `save`, `current()` reflects the file                                                              | 8 (store)                           |

### Design review

- Dependency width: `ConfigStoreDeps` grows to six fields; `agentDir` and `configFiles` cluster (where the files are, how they are read).
  Track and watch: [#1122] adds two files to the same reader, which is the moment to decide whether a `ConfigFiles` value owns both.
- `ConfigFileSource` is narrow: the store reads `stamp` and (through `loadAndMergeConfigs`) `read`; the policy source reads `read`.
- No Law-of-Demeter reach-through: the store asks its own injected collaborator for a stamp; the freshness decision stays with the store that holds the state.
- `fallow guard`: every new edge stays inside zone `config/`, except `policy/permission-manager.ts` → `config/` (allowed: `may import zones … pi-permission-system/config`) and `index.ts` → `config/` (allowed).

## Module-Level Changes

Source:

- `src/config/config-file-reader.ts` (new): `fileStamp` (step 1), `ConfigFileReader` (step 5).
- `src/config/config-loader.ts`: `StampedConfigLoad`, `ConfigFileSource`, `ConfigFileStamp` (steps 5–7); `loadAndMergeConfigs` takes the reader (step 6) and returns `sources` (step 7).
- `src/config/policy-loader.ts`: `getFileStamp` removed in favor of the imported `fileStamp` (step 1); `PolicyLoaderOptions.configFiles`, `ConfigFileScopeSource` reads through it, its #953 doc comment rewritten (step 5).
- `src/policy/permission-manager.ts`: `PermissionManagerOptions.configFiles`, the field, `derivePolicyLoaderOptions`'s third parameter (step 6); `getPolicyIssues`' JSDoc #953 sentence rewritten (step 5).
- `src/config/config-store.ts`: `ConfigStoreDeps.configFiles` (step 6); `derive` extracted (step 4); `scope`, `sources`, `ensureFresh`, the `save` patch removed (step 8).
- `src/index.ts`: one `ConfigFileReader` passed to both (step 6).

Tests:

- `test/helpers/tmp-fixture.ts`: a deterministic stamp-advancing helper (step 2).
- `test/config/policy-loader.test.ts`: migrate `waitForMtimeTick` and the inline `utimesSync` calls to the helper (step 2); the shared-reader identity test (step 5).
- `test/config/config-store.test.ts`: `mergeResult(overrides)` builder (step 3); a nested `describe("against real files")` calling through to the real loader (step 3); the three `toHaveBeenCalledWith(agentDir, …)` assertions gain the reader argument (step 6); freshness tests, and "updates current()" rewritten to refresh first over real files (step 8).
- `test/config/config-file-reader.test.ts` (new, step 5).
- `test/config/config-loader.test.ts`: 21 `loadAndMergeConfigs(` call sites gain `new ConfigFileReader()` (step 6); `sources` tests (step 7).
- `test/config/config-pipeline.test.ts`: 7 call sites (step 6).
- `test/config-read-once.test.ts` (new, step 6): the read-count pin.
- `test/composition-root.test.ts`: the next-tool-call propagation test (step 8).
- `test/policy/permission-manager.test.ts`: the #953 comment near "over a rejected config file" (step 5).

Docs (step 9):

- `docs/glossary.md` § Propagation: knobs are re-read at the next tool call too.
- `docs/architecture/architecture.md`: module-tree entries for `config-loader.ts`, `config-store.ts`, `policy-loader.ts`, `permission-manager.ts` (the loader it builds now shares the reader), and a new `config-file-reader.ts` entry; the `permission-session.ts` entry's stale "then syncs the status bar" (the config gateway this plan reworks); the roadmap headings for this issue and [#1125], each marked `✅`, with `Landed:` notes and the recomputed `loadUnifiedConfig(` count, and the Mermaid nodes `S1028` / `S1125` marked `✅`.

Predicted unchanged, with the claim each rests on:

- `src/handlers/session-turn-prep.ts`, `src/session/permission-session.ts` (code), `test/session/permission-session.test.ts`: [#1125]'s roadmap target names them, but `refreshConfig` keeps calling `refresh(cwd, trusted)` per prompt, and propagation moves into the store.
- `test/config/config-modal.test.ts`: it drives a fake `CommandConfigStore`, not `ConfigStore`.
- `src/config/config-file-writer.ts`: the writer reads at save time on purpose (Non-Goals).
- `test/helpers/manager-harness.ts`: `createManagerFromPaths` and friends get a fresh reader by default.
- `docs/glossary.md` § Prompt ("this package refreshes its runtime config … there"): still true, since `refresh` still runs per prompt.
- `docs/decisions/0016-policy-channels.md`'s channel table ("knobs at the next prompt"): a decision record describing the state it decided against.
- `.pi/skills/package-pi-permission-system/SKILL.md`: names neither cadence nor `getFileStamp`; its `commandEffects` sentence stays true.

## Test Impact Analysis

1. New tests the extraction enables: the reader's cache contract is unit-testable over real temp files without a manager or store; the store's freshness is testable over real files once its results carry `sources`.
2. Redundant tests: none removed.
   `policy-loader.test.ts`'s "mtime caching" pair keeps pinning the scope source's own `ScopeConfig` cache, which still exists.
3. Tests that stay as they are because they exercise the layer: `config-loader.test.ts`'s `loadUnifiedConfig` / `parseUnifiedConfigText` / `validateUnifiedConfig` tests (the reader delegates to them), and the `#644` and `#933` composition-root tests (trust gating and issue reporting, both unchanged).

## Invariants at risk

| Invariant (source)                                                                                 | Constituency                           | Pinned by                                                                                                                                             |
| -------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| A knob save never erases what it did not set; all four toggles survive a refresh ([#1102] Outcome) | Operator using the modal               | `config-store.test.ts` "persists the double-press setting across the next refresh" (real loader) and the `save()` keep-keys test                      |
| Legacy files are never read; each present one raises one notice ([#1126] Outcome)                  | Users migrating from the legacy layout | `config-loader.test.ts` `describe("legacy config files")`; holds because `refresh` still derives per prompt                                           |
| A config file's schema error is reported once, by `ConfigStore` ([#953])                           | Operator reading warnings              | `permission-manager.test.ts` "over a rejected config file"; the policy source still discards issues                                                   |
| An untrusted project's config is never loaded ([#644], ADR 0001)                                   | Users opening an untrusted repo        | composition-root `describe("project trust gates project-scoped config (#644)")`; step 8 adds the store-level "untrusted project is not a source" test |
| `refresh` takes no `ExtensionContext`; the factory priming load reports nothing ([#933])           | Operator seeing session-start warnings | signature unchanged; composition-root `describe("a config issue present at session start")`                                                           |
| Per-session state is rebuilt per factory run (Jiti isolation)                                      | Users switching sessions in one cwd    | The reader is constructed in the factory body; step 6 reviews the diff for a module-level instance                                                    |

Quantitative: reads of the global `config.json` across factory init, `session_start`, one `before_agent_start`, and one `tool_call` are estimated at 4 today (counted from source: three `refresh` calls plus one policy read) and predicted at 1; step 6's red run measures the 4.
Added `statSync` calls: at most 2 per `ConfigStore` read (estimated, not measured), against the policy's existing 4 per resolve.

## TDD Order

1. **Move the file stamp into its own module.**

   Create `src/config/config-file-reader.ts` exporting `fileStamp(path)` (the body of `policy-loader.ts`'s `getFileStamp`); `policy-loader.ts` imports it at all five sites and drops its copy.
   No new tests: `policy-loader.test.ts`'s `getCacheStamp` and mtime-caching tests pin it.
   Commit: `refactor(pi-permission-system): move the config file stamp into config-file-reader`.

2. **One way to advance a file's stamp in tests.**

   Add a deterministic helper to `test/helpers/tmp-fixture.ts` that sets a file's mtime past its current one with `utimesSync` (optionally rewriting its content first), and migrate `policy-loader.test.ts`'s `waitForMtimeTick` busy-waits and inline `utimesSync` calls to it so the helper ships with consumers.
   These tests pass before and after (characterization).
   Killing mutation: make the helper a no-op; `policy-loader.test.ts` "reloads when file mtime changes" and the `getCacheStamp` "changes when …" tests go red.
   Commit: `test(pi-permission-system): advance a file's stamp with one fixture helper`.

3. **Prepare `config-store.test.ts` for results that carry sources.**

   Build its twelve mocked `loadAndMergeConfigs` results (the `beforeEach` default included) through one `mergeResult(overrides)` builder, so step 8 adds `sources: []` in one place: a result missing it would throw at run time, and `vi.fn()` is untyped, so `tsc` would not catch it.
   Move "persists the double-press setting across the next refresh" into a nested `describe("against real files")` whose `beforeEach` installs the call-through to the real `loadAndMergeConfigs` (today a per-test `vi.importActual`), as the home for step 8's tests.
   Same assertions before and after; no new tests.
   Commit: `test(pi-permission-system): build ConfigStore's merge results with one helper`.

4. **Extract `ConfigStore.derive` from `refresh`.**

   `refresh(cwd, projectTrusted)` becomes a call to a private `derive(cwd, projectTrusted)` holding today's body; keep the assignments above the `config.loaded` debug write.
   `config-store.test.ts`'s `refresh()` describe pins it; no new tests.
   Commit: `refactor(pi-permission-system): extract ConfigStore's derivation from refresh`.

5. **A reader that parses each config file once per stamp, read by the policy.**

   Add `StampedConfigLoad` and `ConfigFileSource` to `config-loader.ts` and `ConfigFileReader` to `config-file-reader.ts`; `PolicyLoaderOptions.configFiles` (default a fresh reader) reaches `ConfigFileScopeSource`, which reads through it and keys its cache on the returned stamp.
   Rewrite the #953 comments in `policy-loader.ts` (`ConfigFileScopeSource`), `permission-manager.ts` (`getPolicyIssues`), and `test/policy/permission-manager.test.ts` ("over a rejected config file") to say both views read through one reader.
   Tests, new `test/config/config-file-reader.test.ts` over a tmp fixture, each asserting the full result:
   - an unchanged file read twice returns the same object (`toBe`);
   - after step 2's helper advances the stamp with new content, the next read returns the new config and a different stamp;
   - an absent path returns `{ config: {}, issues: [], stamp: "missing" }` (`toStrictEqual`), and once the file is created the next read returns its config;
   - an invalid file's issues are returned on both reads, as the same object.

   And in `policy-loader.test.ts`, a new `describe("reads config files through the given source")`: a `ConfigFileReader` that has already read the global file is passed as `configFiles`, and the global scope's `permission` is the reader's cached `config.permission` (`toBe`).
   Killing mutations:
   - Make `ConfigFileReader.read` skip the cache (always `loadUnifiedConfig`): the two `toBe` reader tests and the policy identity test go red.
   - Make it ignore the stamp (return any cached entry): the stamp-advance and created-later tests go red.
   - Make `ConfigFileScopeSource` call `loadUnifiedConfig` directly: the policy identity test goes red.

   Commit: `refactor(pi-permission-system): read the policy's config files through one cached reader`.

6. **The settings view reads through the same reader.**

   `loadAndMergeConfigs(files, agentDir, cwd, options)` takes the reader as a required first parameter and replaces its two `loadUnifiedConfig` calls; `ConfigStoreDeps.configFiles` passes it; `PermissionManagerOptions.configFiles` reaches `derivePolicyLoaderOptions` in the constructor and `configureForCwd`; `index.ts` builds one `ConfigFileReader` in the factory body and hands it to both.
   In the same commit, because the signature change breaks them at the type level: the 21 call sites in `config-loader.test.ts` and 7 in `config-pipeline.test.ts` gain `new ConfigFileReader()`, and `config-store.test.ts`'s three `toHaveBeenCalledWith(agentDir, …)` assertions gain the store's reader as their first argument.
   Red test first, new `test/config-read-once.test.ts`: a call-through `vi.mock("node:fs")` (spread `importActual`, wrap `readFileSync` in a `vi.fn`) counts reads of the global `config.json` path while `bootExtension` → `session_start` → `before_agent_start` → one `tool_call` run against a `PI_CODING_AGENT_DIR` tmp dir; it expects exactly 1.
   It is red before this step (estimated 4: the three `refresh` reads and the policy's).
   The file follows the composition-root rules: `vi.stubEnv("PI_CODING_AGENT_DIR", …)` and clearing every `Symbol.for()` slot in `afterEach`.
   Killing mutation: in `index.ts`, give `ConfigStore` its own `new ConfigFileReader()`; the count reads 2.
   Run `pnpm --filter @gotgenes/pi-permission-system run check` right after, since a shared signature changed.
   Commit: `refactor(pi-permission-system): parse each config file once for the settings and the policy`.

7. **Report which config files a merge read, and at which stamp.**

   `MergedConfigResult.sources`: global always, project only when the project scope is included, each `{ path, stamp }` as returned by the reader.
   Tests in `config-loader.test.ts`, under `describe("loadAndMergeConfigs")`, a new `describe("sources")`, asserting the full array with `toStrictEqual`:
   - trusted with both files → both paths with their reader stamps;
   - untrusted → the global path only;
   - no files on disk → both paths with stamp `"missing"`.

   Killing mutations:
   - Drop the project entry: the trusted test goes red.
   - Push the project entry whatever the trust: the untrusted test goes red.

   No consumer reads `sources` yet, but it is a field on an existing exported type, so fallow sees no new export.
   Commit: `refactor(pi-permission-system): report the config files a merge read`.

8. **Knobs and `commandEffects` take effect at the next tool call.**

   `ConfigStore` remembers the scope `refresh` was given and the `sources` of its last derivation; `current()`, `declaredCommandEffects()`, and `getConfigIssues()` re-derive first when any source's stamp changed.
   `derive` assigns `sources` with the other fields, before the debug write.
   `save()` drops its in-memory patch.
   `mergeResult`'s default gains `sources: []`.
   Tests in `config-store.test.ts` `describe("against real files")`, each with a real `ConfigFileReader` in the deps:
   - after `refresh`, a global edit setting `debugLog: true` is in `current()` with no further `refresh`; removing it again restores `false` (both directions);
   - a `commandEffects` edit is in `declaredCommandEffects()` with no further `refresh`;
   - an edit that makes the file invalid is in `getConfigIssues()` with no further `refresh`;
   - an untrusted store ignores an edit to the project file (`current()` unchanged);
   - a store whose logger's `debug` calls `store.current()`, as the production thunk does, derives once per edit (assert `config.loaded` written exactly twice: `refresh` and the one re-derivation);
   - an unchanged file causes no re-derivation (`config.loaded` written once across several `current()` calls);
   - "updates current()" rewritten: `refresh` first, then `save({ debugLog: true })`, then `current().debugLog` is `true`, read from the file;
   - a trusted project that sets `debugLog: true`: after `save({ debugLog: false })`, `current().debugLog` is `true`, pinning the behavior change named in Risks.

   And in `test/composition-root.test.ts`, a new `describe("runtime knobs take effect at the next tool call")` modeled on "service and chain share one authorizer registry": `session_start` with no `authorizerChain`, a link registered that denies; a `tool_call` reaches the UI prompt; the global file gains `authorizerChain: [<link>]` (step 2's helper); the next `tool_call`, with no `before_agent_start` between, is blocked without a prompt; removing the key again makes the following `tool_call` prompt.
   Killing mutations:
   - Make `ensureFresh` a no-op: every no-`refresh` test above and both composition-root transitions go red.
   - Move the `sources` assignment below the `config.loaded` write: the logger-reentry test exceeds the expected count (or overflows the stack).
   - Restore `save()`'s in-memory patch and make `ensureFresh` ignore the global file: the rewritten "updates current()" test stays green while the project-override test goes red, which is the signal that the file, not the patch, answers.

   Commit: `fix(pi-permission-system): apply runtime knob and commandEffects edits at the next tool call`, body `Closes #1125.`

9. **Docs.**

   The glossary's Propagation entry, the architecture module-tree entries, the stale `permission-session.ts` status-bar clause, the two roadmap `✅` headings with `Landed:` notes (recompute `grep -rn 'loadUnifiedConfig(' packages/pi-permission-system/src | wc -l`, predicted 2), the health-metrics row, and the `S1028` / `S1125` Mermaid nodes, per Module-Level Changes.
   Commit: `docs(pi-permission-system): record one config read and next-tool-call knob propagation`.

## Risks and Mitigations

- **An edit that leaves `mtimeMs` unchanged is missed by the knobs.**
  Today the per-prompt `refresh` re-parsed regardless; now it hits the cache.
  `mtimeMs` is sub-millisecond on APFS and ext4 and one second on HFS+; `writeConfigValues` writes by atomic rename, which sets a fresh mtime.
  The rules have carried the same exposure since the mtime cache shipped; sharpening the stamp is deferred (Non-Goals) and named to the operator at the planning gate.
- **The cached parse is shared by reference.**
  A consumer that mutated `current().shellTools` (or any nested value) would corrupt both views.
  Mitigation: the planning-time audit found no mutation; the implementing session re-runs the grep in step 6 before committing.
- **Logger re-entry.**
  `derive` → `logger.debug` → `getConfig` → `current()` → `ensureFresh`; with `sources` unassigned it re-derives recursively.
  Mitigation: step 8's logger-reentry test and its killing mutation.
- **A modal toggle of a knob a trusted project also sets now shows the project's value at once.**
  The toggle wrote the global file; the project still overrides it.
  Today the in-memory patch showed the toggled value until the next prompt, then silently reverted.
  The new behavior is the true merged value; [#1142] and [#1122] own what a toggle should write.
  Pinned by step 8's project-override test.
- **`config-store.test.ts`'s untyped mocks.**
  A mocked result without `sources` throws at run time, which `tsc` cannot catch.
  Mitigation: step 3's builder; step 8 adds the field in one place.
- **Extra `statSync` calls on every `ConfigStore` read.**
  At most two per read (estimated).
  Mitigation: the same order of cost the policy already pays per resolve; no measurement planned unless the full suite's runtime moves.

## Open Questions

- Whether `ConfigStoreDeps`' `agentDir` and `configFiles` become one value when [#1122] adds the two local files to the reader.

[#933]: https://github.com/gotgenes/pi-packages/issues/933
[#953]: https://github.com/gotgenes/pi-packages/issues/953
[#1102]: https://github.com/gotgenes/pi-packages/issues/1102
[#1118]: https://github.com/gotgenes/pi-packages/issues/1118
[#1122]: https://github.com/gotgenes/pi-packages/issues/1122
[#1125]: https://github.com/gotgenes/pi-packages/issues/1125
[#1126]: https://github.com/gotgenes/pi-packages/issues/1126
[#1127]: https://github.com/gotgenes/pi-packages/issues/1127
[#1142]: https://github.com/gotgenes/pi-packages/issues/1142
[#644]: https://github.com/gotgenes/pi-packages/issues/644
