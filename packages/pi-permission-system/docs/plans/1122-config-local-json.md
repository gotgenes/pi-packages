---
issue: 1122
issue_title: "pi-permission-system: load a machine-local config.local.json at the global and project scopes"
---

# A machine-local `config.local.json` at the global and project scopes

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap step for this issue carries `Release: independent`, and the roadmap's `Release batches` subsection says there is no batch.
The `feat:` commits cut a minor release; the `fix:` for [#1142] rides the same release.

## Problem Statement

The package has no channel for personal policy that should not be committed, and no file an extension write may target without machine-editing an authored one.
ADR 0016 (`docs/decisions/0016-policy-channels.md`) §2–§4 admits two machine-local files, a global `config.local.json` at slot 1.5 and a project `config.local.json` at slot 2.5, and makes `*.local.json` the only writable layer: "a `config.json` is never machine-written".
Today the `/permission-system` modal writes its knobs into the authored global `config.json`.

The roadmap folds two issues into this step by operator decision:

- [#1142]: a modal toggle saves all three knobs, building the two it did not change from the *merged* config, so a trusted project's knob value is copied into the global file and applies in every project.
- [#1158]: the parse `ConfigFileReader` caches is shared by reference with `ConfigStore` and `FilePolicyLoader`, and only a doc comment keeps code from mutating it.
  This step adds two files to that reader, so it also types the shared parse deeply read-only.

## Goals

- `FilePolicyLoader` delivers six scopes in precedence order: `global`, `global-local`, `project`, `project-local`, `agent`, `project-agent`.
  Each local file is its own scope: sugar expands per scope, the file is validated strictly, its rules carry its own origin, and it joins the per-check file stamp.
- Both local files floor the composed policy `allow`→`ask` when invalid (ADR 0016 K3: "an invalid channel above global floors"); the global `config.json` alone does not floor.
- The project-local file loads only for a trusted project, exactly as the project `config.json` does.
- `ConfigStore` reads the knobs and `commandEffects` from the same four files in the same order, through the one shared reader, re-read at the next read after an edit (K7).
- `global-local` and `project-local` are additive `RuleOrigin` values (operator decision); `commandEffects` declared in a local file are attributed `declared-global-local` / `declared-project-local`.
  No published value is renamed (K5).
- Each config file's validation issue names its file: `'<path>': Unrecognized config key 'foo'.` (operator decision).
- A modal toggle writes only the knob it changed (operator decision, [#1142]); `reset` still writes all three defaults.
- The modal's writes go to the global `config.local.json`; no `config.json` is machine-written.
- A write into the shared config parse, or into what `ConfigStore.current()` / `declaredCommandEffects()` hand out from it, fails to compile ([#1158]).
- Docs describe both files and recommend gitignoring the project one.
- **Non-breaking.**
  With no local file on disk, every rule, origin, knob, and floor resolves as before.
  The observable differences are additive: the `config.resolved` entry's `scopes` array grows from 4 to 6 entries (precedence order was made the array order in [#1134] for this reason), two new `origin` and two new `effectSource` values can appear once a local file exists, a config warning gains a path prefix, and a modal toggle writes a different file.

## Non-Goals

- Persisting an approval or a denial from the prompt into these files ([#1123]); this step creates the files' reading and the knob writer only.
- The write contract's remaining points (symlink refusal, restore on a failed reload, the replacement display); [#1102] landed points 1–4, and [#1123] is the writer that needs the rest.
- Channel detail beyond the origin ([#1124]): which setter of a runtime mode, which kind of session rule.
- Self-protection of the local files from an agent's write ([#1121]).
  Until it lands, the project `config.local.json` sits inside the cwd, so a `write` allow reaches it unprompted, the same exposure the project `config.json` has today.
- A shared ordered list of config files read by both `loadAndMergeConfigs` and `derivePolicyLoaderOptions`.
  The two lists differ (the policy list carries the agent scopes), and reshaping `PolicyLoaderOptions` touches about 70 test lines for no reduction in this change (Tidy-First assessor, rejected).
- Bundling `ConfigStoreDeps`' `agentDir` and `configFiles` ([#1028]'s retro asked to revisit it here): this change adds no field, since `save` derives the local path from `agentDir` as it derives the global path today.
- The `ConfigStore` project read under an empty cwd (`cwd ?? ""` resolves `.pi/extensions/…` relative to the process cwd when trusted with no cwd); preserved exactly, since changing it is a behavior change of its own.
- Migrating knob values an earlier modal wrote into the global `config.json`: they stay, and a later toggle's value in `config.local.json` overrides them.

## Background

- `src/config/policy-loader.ts`: `FilePolicyLoader.scopeSources` is one ordered array of `ConfigFileScopeSource` and `AgentFileScopeSource` entries ([#1134]).
  `loadScopes`, `getCacheStamp`, and `getResolvedPolicyPaths` each map over it, so a new entry joins the stamp, the `config.resolved` paths, and the fail-closed check (`PermissionManager.resolvePermissions` filters `floorsWhenInvalid && invalid`) with no other edit.
- `src/policy/scope-composition.ts` `composeScopes` expands sugar and normalizes each scope on its own and places a later scope's rules after an earlier scope's ([#1108]); it reads only `name` and `config`, so new scope names need no change there.
- `src/policy/rule.ts`: `RuleOrigin = ScopeName | "builtin" | "baseline" | "session" | "fail-closed"`, with `ScopeName = "global" | "project" | "agent" | "project-agent"`.
  The `origin` field on `permissions:decision` is typed `string | null` in `docs/cross-extension-api.md`.
- `src/policy/permission-manager.ts` `derivePolicyLoaderOptions(agentDir, cwd, configFiles)` sets `projectGlobalConfigPath` only when `cwd` is given; `PermissionSession.resetForNewSession` / `reload` withhold the cwd when the project is untrusted.
  So a project-local source derived from the project path is trust-gated with no new check.
- `src/config/config-loader.ts` `loadAndMergeConfigs(files, agentDir, cwd, { includeProjectScope })` reads the global then (when trusted) the project file by hand: two `files.read`, two `sources.push`, two issue pushes, one `mergeUnifiedConfigs`, and two nested `foldDeclaredCommandEffects`.
  `MergedConfigResult.global` / `.project` are read only by two assertions in `test/config/config-loader.test.ts`.
- `src/config/config-file-reader.ts` `ConfigFileReader.read(path)` caches `StampedConfigLoad` per path and stamp; `ConfigStore` and `FilePolicyLoader` share one instance from `index.ts` ([#1028]).
- `src/config/config-store.ts` `ConfigStore.save(knobs, ctx)` writes `runtimeKnobValues(knobs)` (all three knobs) to `getGlobalConfigPath(agentDir)` through `writeConfigValues` (`src/config/config-file-writer.ts`, ADR 0016 §4 points 1–4).
  `ConfigStore.ensureFresh` re-derives when any file in `mergeResult.sources` has a new stamp ([#1125]).
- `src/config/config-modal.ts` `applyChange` saves `applySetting(runtimeKnobValues(controller.config.current()), id, value)`: the merged knob values plus the toggled one, which is [#1142].
- `src/config/command-effects-config.ts` `DeclarationScope = "global" | "project"`, mapped to `EffectSource` (`src/access-intent/effect.ts`) by the exhaustive `DECLARED_SOURCES` record (`src/access-intent/bash/declared-command-effects.ts`); `provenanceClause` (`src/presentation/fact-vocabulary.ts`) renders it with an annotated return type, so a missing case is a compile error.
  `EFFECT_SOURCES` (`src/presentation/prompt-payload.ts`) is the forwarded-payload guard's list and only `satisfies readonly EffectSource[]`, so a missing member compiles and silently rejects a payload carrying it.
- The `pi-autoformat`/`writeConfigValues` path uses `jsonc-parser`'s `modify`, which **deletes** a key whose new value is `undefined` (Tidy-First assessor); a partial knob save must skip absent keys, not project them through `runtimeKnobValues`.
- AGENTS.md constraint: when the change targets a tool the workflow calls, restart Pi; not applicable here.
  The package skill's rule applies: keep `config-schema.ts`, the example config, `docs/configuration.md`, and `README.md` aligned when the config surface changes.

## Design Overview

### The scope list

```typescript
// src/policy/rule.ts — listed in precedence order (lowest first)
export type ScopeName =
  | "global"
  | "global-local"
  | "project"
  | "project-local"
  | "agent"
  | "project-agent";
```

A local file sits beside its scope's `config.json`.
`config-paths.ts` owns the filename once:

```typescript
const LOCAL_CONFIG_FILENAME = "config.local.json";

/** The machine-local file beside a scope's `config.json`. */
export function getLocalConfigPathBeside(configPath: string): string {
  return join(dirname(configPath), LOCAL_CONFIG_FILENAME);
}
export function getGlobalLocalConfigPath(agentDir: string): string {
  return getLocalConfigPathBeside(getGlobalConfigPath(agentDir));
}
export function getProjectLocalConfigPath(cwd: string): string {
  return getLocalConfigPathBeside(getProjectConfigPath(cwd));
}
```

`FilePolicyLoader` derives each local path from the scope path it already holds, so `PolicyLoaderOptions` gains no field and a test that passes only `globalConfigPath` gets an absent sibling, never the user's real file:

```typescript
const globalPath = options.globalConfigPath ?? defaultGlobalConfigPath();
const projectPath = options.projectGlobalConfigPath ?? null;
this.scopeSources = [
  new ConfigFileScopeSource("global", globalPath, false, configFiles),
  new ConfigFileScopeSource("global-local", getLocalConfigPathBeside(globalPath), true, configFiles),
  new ConfigFileScopeSource("project", projectPath, true, configFiles),
  new ConfigFileScopeSource("project-local", projectPath && getLocalConfigPathBeside(projectPath), true, configFiles),
  new AgentFileScopeSource("agent", agentsDir, true),
  new AgentFileScopeSource("project-agent", projectAgentsDir, true),
];
```

Edge cases, each with the step that tests it:

- An untrusted project: `projectPath` is null, so `project-local` is a plain empty scope with `path: null` (step 7).
- An absent local file is an empty, valid scope; a present one that fails to parse or validate marks the scope `invalid`, and both local scopes floor (step 7, the fail-closed table).
- A local file's universal `"*"` is the fallback when it is the last scope to set one (composition is unchanged; step 7's precedence test covers a local file overriding its scope's `config.json`).
- An edit to a local file is seen at the next check, since the stamp maps over the same array (step 7).

The fail-closed notice names the scope: `Invalid global-local configuration detected — …`.

### The settings view

`loadAndMergeConfigs` first becomes a fold over an ordered list (step 4), then gains the two local entries (step 8):

```typescript
const files: { scope: DeclarationScope; path: string }[] = [
  { scope: "global", path: getGlobalConfigPath(agentDir) },
  { scope: "global-local", path: getGlobalLocalConfigPath(agentDir) },
  ...(includeProjectScope
    ? [
        { scope: "project", path: getProjectConfigPath(cwd) },
        { scope: "project-local", path: getProjectLocalConfigPath(cwd) },
      ]
    : []),
];
```

Each entry reads its file through the shared reader, records `{ path, stamp }` in `sources`, pushes its issues prefixed with its path, merges its config over the result so far (`mergeUnifiedConfigs({}, g)` then `p` equals `mergeUnifiedConfigs(g, p)`), and folds its `commandEffects` stamped with its scope.
The project entries are gated on `includeProjectScope` exactly as today, not on `cwd` being non-empty.

`DeclarationScope` gains `global-local` and `project-local`; `EffectSource` gains `declared-global-local` and `declared-project-local`; the dialog reads `(declared in global-local commandEffects)`.
`DeclarationScope` stays its own type rather than a subset of `ScopeName`: agent frontmatter is deliberately not a `commandEffects` channel (ADR 0013 §7, ADR 0016 §10).

### Attributed issues

```text
'/home/u/.pi/agent/extensions/pi-permission-system/config.local.json': Unrecognized config key 'debugLo'.
'/repo/.pi/extensions/pi-permission-system/config.json': Failed to read config: Unexpected token } in JSON at position 12
```

The prefix is added in one place, the fold in `loadAndMergeConfigs`, for every issue a file read produced.
`unreadableConfig` drops its own `at '<path>'`, and the writer's read-failure message reuses it, so no message names its path twice: the writer's refusal notice already names the file in its lead (`Refusing to save …: '<path>' has problems …`).
The legacy-file notices and the cross-file detectors (`detectPermissiveBashFallback` and the others) read the merged config and are not prefixed.
Prefixing also stops `ConfigIssueReporter`'s per-string latch from collapsing the same typo in two files into one warning (step 9).

### Knob writes

```typescript
// src/config/config-store.ts
export interface CommandConfigStore extends ConfigReader {
  /** Persist the given runtime knobs, and only those; `true` when written. */
  save(knobs: Partial<RuntimeKnobValues>, ctx: ExtensionCommandContext): boolean;
}
```

`save` writes exactly the keys it is given, skipping an absent or `undefined` one (a projected `undefined` would make `jsonc-parser` delete the key).
The modal's `applyChange` saves `{ [id]: value === "on" }` for a knob row; `applySetting` loses its only caller and is removed.
`reset` saves `defaultKnobValues()`, all three.
The target becomes `getGlobalLocalConfigPath(agentDir)` (step 11); the file is created on the first save with mode `0600` by the existing write contract.

The `#1142` scenario after this change: a trusted project's `config.json` sets `debugLog: true`, the operator toggles *Double-press to confirm* off, and the global `config.local.json` gains `"doublePressToConfirm": false` and nothing else.

`/permission-system path` names both global files:

```text
permission-system config: ~/.pi/agent/extensions/pi-permission-system/config.json
settings saved to: ~/.pi/agent/extensions/pi-permission-system/config.local.json
```

The controller gains a `localConfigPath` beside `configPath`, computed in `index.ts` from `agentDir`.

### The read-only parse ([#1158])

```typescript
// src/types.ts
export type DeepReadonly<T> = T extends readonly (infer E)[]
  ? readonly DeepReadonly<E>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;
```

`StampedConfigLoad.config` / `.issues`, `UnifiedConfigLoadResult.config`, `MergedConfigResult.merged`, `mergeUnifiedConfigs`' parameters and result, `normalizePermissionSystemConfig`'s parameter, `ConfigReader.current()`'s result, `DeclaredCommandEffect.entry`, and `ScopeConfig.permission` become deeply read-only.
`PermissionSystemExtensionConfig`'s array fields become `readonly` arrays.

TypeScript lets a read-only object be assigned to a mutable type, so the guard covers writes *through* these types — which is #1158's stated goal — and not a value handed to a parameter typed mutable; only arrays surface at such boundaries.
A planning spike (reverted) measured the cascade: read-only `UnifiedConfigLoadResult`, `mergeUnifiedConfigs`, and `MergedConfigResult` produced errors in `config-loader.ts` (2, the `commandEffects` fold arguments), `config-store.ts` (1), and `test/config/config-pipeline.test.ts` (6); adding `current()` and `normalizePermissionSystemConfig` produced 3 in `extension-config.ts` and 1 in `src/session/permission-session.ts`.
Freezing at runtime stays declined (#1158: a throw inside a gate blocks the tool call).

### Import edges

No new cross-directory edge: `policy-loader.ts` already imports `./config-paths`, `config-loader.ts` already imports `./config-paths` and `#src/types`, and `pnpm --silent fallow guard packages/pi-permission-system/src/config/policy-loader.ts` lists `core` (the root `types.ts`) among its allowed zones (run at planning).

## Module-Level Changes

- `src/types.ts`: add `DeepReadonly<T>`; `ScopeConfig.permission` becomes `DeepReadonly<FlatPermissionConfig>`.
- `src/config/config-loader.ts`: read-only `UnifiedConfigLoadResult` / `StampedConfigLoad` / `MergedConfigResult.merged` / `mergeUnifiedConfigs`; drop `MergedConfigResult.global` / `.project`; `loadAndMergeConfigs` folds over an ordered `{ scope, path }` list that gains the two local entries; each file's issues get the path prefix; `unreadableConfig` drops its path and is exported for the writer.
- `src/config/config-file-reader.ts`: follows the read-only `StampedConfigLoad` (likely no source change beyond the type flowing through).
- `src/config/config-file-writer.ts`: the read-failure refusal reuses `unreadableConfig`.
- `src/config/config-paths.ts`: `getLocalConfigPathBeside`, `getGlobalLocalConfigPath`, `getProjectLocalConfigPath`.
- `src/policy/rule.ts`: `ScopeName` gains `global-local`, `project-local`; the `RuleOrigin` doc comment names them.
- `src/config/policy-loader.ts`: two `ConfigFileScopeSource` entries; the `ConfigFileScopeSource` doc comment covers a local file.
- `src/config/command-effects-config.ts`: `DeclarationScope` gains the two local scopes; `DeclaredCommandEffect.entry` read-only.
- `src/access-intent/effect.ts`: `EffectSource` gains `declared-global-local`, `declared-project-local`; doc comment.
- `src/access-intent/bash/declared-command-effects.ts`: `DECLARED_SOURCES` gains two rows.
- `src/presentation/fact-vocabulary.ts`: `provenanceClause` gains two arms.
- `src/presentation/prompt-payload.ts`: `EFFECT_SOURCES` derived exhaustively, then two members.
- `src/config/config-store.ts`: `ConfigReader.current()` read-only; `CommandConfigStore.save` takes `Partial<RuntimeKnobValues>`; `save` writes only given keys, to the global local file; doc comments.
- `src/config/config-modal.ts`: `applyChange` saves the one knob; `applySetting` removed; controller gains `localConfigPath`; `path` names both files; the `path` argument's description.
- `src/config/extension-config.ts`: `normalizePermissionSystemConfig` takes the read-only config; `PermissionSystemExtensionConfig` array fields read-only.
- `src/session/permission-session.ts`: the one read-only array site the spike found.
- `src/index.ts`: passes `localConfigPath` to `registerPermissionSystemCommand`.
- `src/config/config-schema.ts`: the root `markdownDescription` names `config.local.json` beside `config.json`; regenerate `schemas/permissions.schema.json` with `pnpm --filter @gotgenes/pi-permission-system run gen:schema`.
- `src/policy/permission-manager.ts`: predicted **unchanged**.
  `derivePolicyLoaderOptions` passes the scope paths the loader derives the local paths from, and the fail-closed notice reads scope names from the list.
- `src/policy/scope-composition.ts`: predicted **unchanged**: `composeScopes` reads only `name` and `config` per entry.
- `src/config/config-reporter.ts`: predicted **unchanged**: the entry is the loader's list.
- `config/config.example.json`: predicted **unchanged**: a local file uses the same schema, and the example documents a `config.json`.

Tests:

- `test/config/policy-loader.test.ts`: `makeLoader`'s project file moves to its own directory (step 6); the scope-list and resolved-path tables gain two rows; new local-file tests.
- `test/policy/permission-manager.test.ts`: `ConfigScope` (line ~1130) becomes `ScopeName`; the fail-closed `it.each` gains `global-local` and `project-local` rows; the `getResolvedPolicyPaths` expectations at lines ~3882 and ~4081–4107 gain two entries; a precedence test over real files.
- `test/config/config-reporter.test.ts`: the real-manager `scopes` expectation (line ~94) gains two entries; the fixture list at line ~22 stays.
- `test/config/config-loader.test.ts`: the `result.global` / `result.project` assertions (lines ~1248, ~1288) move to `merged`; characterization of `sources` and issue order; local-file merge, trust, `commandEffects`, and issue-prefix tests.
- `test/config/config-store.test.ts`: the `mergeResult` helper drops `global`/`project`; `save` tests target the local file and assert partial saves; the `makePolicyPathProvider` fixture list stays.
- `test/config/config-modal.test.ts`: the toggle assertion (line ~443) becomes the single-knob payload; `path` tests name both files.
- `test/config/config-pipeline.test.ts`: the six read-only array sites.
- `test/config/config-file-writer.test.ts`: the two `Failed to read config at` assertions (lines ~134, ~153).
- `test/config/config-paths.test.ts`: the three new path functions.
- `test/config-read-once.test.ts`: the global local file is read once across a session and re-read once after an edit.
- `test/access-intent/bash/declared-command-effects.test.ts`, `test/presentation/fact-vocabulary.test.ts`, the two new sources (no `prompt-payload` test file exists; step 2's compile-time check covers `EFFECT_SOURCES`).
- `test/composition-root.test.ts`: the one schema-issue assertion gains the prefix (grep `Unrecognized config key` / `Invalid config value at` at step 9).

Docs (step 12):

- `README.md`: the Configuration scope table gains two rows; the precedence sentence; a gitignore note.
- `docs/configuration.md`: Config File Locations table and the trust paragraph; Merge Precedence's numbered list (six entries) and its fail-closed paragraph (which scopes floor, and that the global `config.json` alone does not); the runtime-knobs save paragraph (line ~151: the modal saves to the global `config.local.json`, only the knob toggled); a short section on the local files with the `.gitignore` recommendation.
- `docs/glossary.md`: Origin and Scope entries list six scopes; a new `### Local config file` entry (ADR 0016 Consequences: "The glossary gains … the local files").
- `docs/cross-extension-api.md`: the `origin` row and the `DecidingPath` `effectSource` list (line ~447).
- `docs/troubleshooting.md`: the sample `config.resolved` `scopes` array (line ~36) gains two entries.
- `docs/architecture/architecture.md`: the inline `ScopeName` listing (line ~129); the composed-ruleset order sentence (line ~159) and the diagram text block (line ~210); the slot table and "#1122 adds …" sentence (lines ~685–697) become shipped; the fail-closed scope list (line ~775); the module entries for `config-paths.ts`, `policy-loader.ts`, `config-loader.ts`, `config-store.ts`, `config-modal.ts`, `config-file-reader.ts`; the Phase 16 step heading `✅`, its Mermaid node `✅`, and a `Landed:` note; the health-metrics row `config.local.json in config-paths.ts` recomputed (baseline 0 measured at planning, predicted ≥ 1).
  Read the Mermaid blocks in the authority-model and composed-ruleset sections for a scope list a node label carries.
- `docs/migration/0644-project-trust-gating.md`: predicted **unchanged** — it records a past migration.
- `.pi/skills/package-pi-permission-system/SKILL.md`: the Configuration bullets (global and project paths, "Merge precedence") gain the local files.

## Test Impact Analysis

1. New tests the change enables: the fail-closed table over real files gains the two local scopes; a six-scope precedence test pins each local file between its neighbours; `loadAndMergeConfigs` gains a characterization of `sources` and issue order it never had.
2. Redundant tests: `result.global` / `result.project` assertions duplicate the `merged` assertions beside them and are removed with the fields (step 3).
3. Tests that stay as-is: the `composeScopes` unit tests (composition is unchanged), the write-contract tests in `config-file-writer.test.ts` (only the read-failure message changes), and the `config.resolved` fixture lists that do not come from a real loader.

The read-only typing has a compile-time surface only: its tests are `@ts-expect-error` lines that `pnpm --filter @gotgenes/pi-permission-system run check` verifies, wrapped in a runtime `it` so Vitest finds a test.

## Invariants at risk

| Invariant (roadmap `Outcome:`/`Landed:`)                                                             | Constituency                               | Pinned by                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [#1134]: adding a scope is an entry in one list plus its literal                                     | maintainers                                | this change itself: step 7 edits only `scopeSources`, `ScopeName`, and `config-paths.ts` in `src/`                                          |
| [#1108]: a later scope's patterns are placed after an earlier scope's                                | operators with a catch-all in a later file | `permission-manager.test.ts` order tests (unchanged), plus step 7's six-scope precedence test                                               |
| [#1102]: a save refuses an invalid file, keeps comments and unrelated keys, writes atomically `0600` | operators editing the target by hand       | `config-store.test.ts` `save()` tests, re-pointed at the local file in step 11; `config-file-writer.test.ts` unchanged                      |
| [#1125]: a knob or `commandEffects` edit is in effect at the next read                               | operators editing mid-session              | `config-store.test.ts` freshness tests; step 8 adds a local-file edit; `config-read-once.test.ts` re-read after `advanceStamp`              |
| [#1028]: each config file is parsed once per change                                                  | performance, one view of a file            | `config-read-once.test.ts`, gaining the global local file in step 8                                                                         |
| [#644] / ADR 0001: an untrusted project contributes nothing                                          | operators in untrusted repos               | step 7 (`configureForCwd(undefined)` leaves `project-local` null) and step 8 (`includeProjectScope: false` reads no project-local file)     |
| #646: a non-global invalid scope floors; global does not                                             | least privilege                            | `permission-manager.test.ts` "over real files" table, gaining two rows in step 7; "neither floors nor reports an invalid global file" stays |

## TDD Order

1. **`refactor(pi-permission-system): type the shared config parse deeply read-only`** ([#1158]).
   Red: in `test/config/config-store.test.ts` and `test/config/config-file-reader.test.ts`, a `describe("read-only view")` whose `it` holds a never-called function with `@ts-expect-error` writes: `store.current().authorizerChain?.push("x")`, an assignment to a `store.current().shellTools` entry, an assignment to a key of `reader.read(path).config.permission`, and a write to a `declaredCommandEffects()` entry's `effects` (guard optional values with an `if`, not `!`, which Biome rejects).
   `pnpm --filter @gotgenes/pi-permission-system run check` fails with TS2578 (unused directive).
   Green: `DeepReadonly` in `src/types.ts` and the types in Design Overview § The read-only parse; fix the spike's sites (`config-loader.ts` fold arguments, `config-store.ts`, `extension-config.ts`, `permission-session.ts`, `config-pipeline.test.ts`).
   Killing mutation: make `DeepReadonly`'s object arm `T` (identity) — the directives go unused and `check` fails.
   Verify: `check`, full package suite (type-only, so the suite must stay green unchanged).
   Typed `refactor:` because no runtime behavior changes; the commit closes [#1158].

2. **`refactor(pi-permission-system): list effect sources exhaustively for the forwarded payload guard`**.
   Derive `EFFECT_SOURCES` in `src/presentation/prompt-payload.ts` from a `Record<EffectSource, true>` (or add a compile-time equality check) so omitting a member is a type error.
   Killing mutation: delete `"declared-project"` from the record — `check` fails.
   Prepares step 8, where the two new sources must reach this list.

3. **`refactor(pi-permission-system): drop the per-scope configs from the merge result`**.
   Remove `MergedConfigResult.global` / `.project`; move `config-loader.test.ts` line ~1248 to `result.merged.permission`, drop line ~1288 (the `merged` assertion beside it covers it); update `config-store.test.ts`'s `mergeResult` helper.
   No new test; `check` and the config tests stay green.
   Prepares step 5, whose fold has no natural place to capture per-scope configs.

4. **`test(pi-permission-system): pin the files and issue order a config merge reports`**.
   In `test/config/config-loader.test.ts` under `describe("loadAndMergeConfigs")`, a new `describe("what a merge read")`: trusted → `sources` paths are `[global, project]` in that order; untrusted → `[global]`; issues are legacy notice, then global, then project, then detectors.
   These pass on the current code (characterization).
   Killing mutations: push the project source before the global one (the order test goes red); push project issues before global issues (the issue-order test goes red).

5. **`refactor(pi-permission-system): fold the config merge over an ordered file list`**.
   `loadAndMergeConfigs` builds `[{ scope: "global", path }, …(includeProjectScope ? [{ scope: "project", path }] : [])]` and reduces over it (Design Overview § The settings view), keeping `includeProjectScope` as the gate.
   Re-read the moved code against `code-design` before committing.
   Killing mutation: reverse the list — step 4's tests go red.

6. **`test(pi-permission-system): give the loader test's project config its own directory`**.
   In `test/config/policy-loader.test.ts` `makeLoader`, write the project file at `baseDir/project/config.json`, as `managerWithInvalid` already does.
   Without this, the global and project local siblings both resolve to `baseDir/config.local.json` in step 7.
   No behavior change; the file stays green.

7. **`feat(pi-permission-system): read permission rules from a machine-local config.local.json at the global and project scopes`**.
   Red, in order:
   - `test/config/config-paths.test.ts`: `getGlobalLocalConfigPath(agentDir)` and `getProjectLocalConfigPath(cwd)` return the sibling of each `config.json`.
   - `test/config/policy-loader.test.ts`: `loadScopes` lists six scopes with `floorsWhenInvalid` `[false, true, true, true, true, true]`; `getResolvedPolicyPaths` lists six, `project-local` `{ path: null, exists: false }` with no project; a rejected global-local file marks that scope `invalid`; an edit to a local file changes `getCacheStamp`.
   - `test/policy/permission-manager.test.ts` "over real files": `managerWithInvalid` writes `config.local.json` beside each `config.json` when its scope is named (type `ScopeName`), and the `it.each` gains `{ invalid: ["global-local"], named: "global-local" }` and `{ invalid: ["project-local"], named: "project-local" }`.
   - A new six-scope precedence test over real files (`createManagerFromPaths`): global `bash: { "*": "allow" }`, global-local `bash: { "git *": "deny" }` → `git status` denies with `origin: "global-local"`; adding project `bash: { "git status": "allow" }` → allows with `origin: "project"`; adding project-local `bash: { "git status": "ask" }` → `ask`, `origin: "project-local"`; adding an agent `bash: { "git *": "deny" }` → `deny`, `origin: "agent"`.
   - Trust: `new PermissionManager({ agentDir })` with `configureForCwd(undefined)` and a project-local file on disk that denies `read` → the project-local rule does not apply and the resolved path is null.
   - Update the exact `getResolvedPolicyPaths` / `scopes` expectations (`policy-loader.test.ts` ~272, `permission-manager.test.ts` ~3882 and ~4081–4107, `config-reporter.test.ts` ~94) in this step, since they break here.
   Green: `config-paths.ts` functions, `ScopeName`, the two `scopeSources` entries.
   Killing mutations, one per class:
   - give `global-local` `floorsWhenInvalid: false` — the `global-local` fail-closed row goes red;
   - place `project-local` before `project` in `scopeSources` — the precedence test's project-local `ask` row goes red;
   - derive `project-local` from `getProjectLocalConfigPath(process.cwd())` instead of the project path — the untrusted test goes red;
   - delete the `global-local` entry — the precedence test's first row and the six-entry tables go red.
   Commit trailer (final paragraph, below `Refs #1122`), crediting the project-local slot PR [#692] introduced:

   ```text
   Co-authored-by: Adam Spiers <100738+aspiers@users.noreply.github.com>
   ```

8. **`feat(pi-permission-system): read runtime settings and commandEffects from config.local.json`**.
   Red:
   - `test/config/config-loader.test.ts`: a global-local `debugLog: true` over a global `debugLog: false` merges `true`; a project `debugLog: false` overrides a global-local `true`; a project-local `shellTools` entry merges over the project's; `sources` lists `[global, global-local, project, project-local]` trusted and `[global, global-local]` untrusted, and an untrusted project-local file is not read; a `commandEffects` entry in each local file is stamped `global-local` / `project-local`.
   - `test/access-intent/bash/declared-command-effects.test.ts`: a `global-local` declaration yields `source: "declared-global-local"` (and project-local likewise).
   - `test/presentation/fact-vocabulary.test.ts`: the two new clauses.
   - `test/config/config-store.test.ts`: an edit to the global local file is in effect at the next `current()` without a `refresh` (the [#1125] invariant).
   - `test/config-read-once.test.ts`: a global `config.local.json` holding `permission: { "*": "allow" }` and `debugLog: true` is read once across `session_start`, a prompt, and a tool call, and once more after `advanceStamp`.
   Green: the two list entries, `DeclarationScope`, `EffectSource`, `DECLARED_SOURCES`, `provenanceClause`, `EFFECT_SOURCES`.
   Killing mutations: drop the `global-local` list entry (the merge and read-once tests go red); stamp a project-local declaration `"project"` (the `commandEffects` scope test goes red); add the project-local entry outside the `includeProjectScope` gate (the untrusted `sources` test goes red).

9. **`feat(pi-permission-system): name the file in each config validation warning`**.
   Red: in `test/config/config-loader.test.ts`, a global-local file with an unknown key yields exactly `'<global-local path>': Unrecognized config key 'debugLo'.`; the same unknown key in the global and the global-local file yields two issues; a malformed file yields `'<path>': Failed to read config: …` (asserted with the path once).
   Update the assertions that break here: `config-file-writer.test.ts` ~134 and ~153, `config-store.test.ts`, `composition-root.test.ts` (grep `Unrecognized config key` and `Invalid config value at` across `test/`).
   Green: the prefix in the fold; `unreadableConfig` without `at '<path>'`, exported and reused by `config-file-writer.ts`.
   Killing mutation: push the file's issues unprefixed — the exact-string test and the two-issue test go red.

10. **`fix(pi-permission-system): save only the setting a /permission-system toggle changed`** ([#1142]).
    Red:
    - `test/config/config-modal.test.ts` (line ~443): `list.onChange("debugLog", "on")` calls `save` with exactly `{ debugLog: true }`; `reset` still calls it with `DEFAULT_EXTENSION_CONFIG`'s three knobs.
    - `test/config/config-store.test.ts`: a global file holding `permissionReviewLog: false`, then `save({ debugLog: true })` → the file holds `permissionReviewLog: false` and `debugLog: true` and no `doublePressToConfirm` (the `jsonc-parser` delete trap); the [#1142] scenario over real files: a trusted project `config.json` with `debugLog: true`, `refresh(cwd, true)`, `save({ doublePressToConfirm: false })` → the global file lacks `debugLog`.
    Green: `CommandConfigStore.save(knobs: Partial<RuntimeKnobValues>, …)` writes only defined keys; `applyChange` saves `{ [id]: value === "on" }` for a knob; `applySetting` removed.
    Killing mutations: make `applyChange` save `runtimeKnobValues(controller.config.current())` with the toggle applied (the modal payload test and the [#1142] scenario go red); make `save` write `runtimeKnobValues(knobs)` (the partial-save test goes red, the absent key deleted or written `undefined`).

11. **`feat(pi-permission-system): save /permission-system settings to the global config.local.json`**.
    Red: `config-store.test.ts`'s `readGlobalConfig` / `writeGlobalConfig` helpers move to `getGlobalLocalConfigPath`; a save writes the local file and leaves an existing global `config.json` byte-identical; the existing refusal, comment-preserving, and `0600` tests now run against the local file; `config-modal.test.ts` `path` names both files.
    Green: `save` targets `getGlobalLocalConfigPath(this.deps.agentDir)`; the controller's `localConfigPath` from `index.ts`; the `path` handler and its argument description.
    Killing mutation: write to `getGlobalConfigPath` again — the byte-identical test goes red.
    Depends on step 8: without the global local file in the settings view, the saved knob would not be read back.

12. **`docs(pi-permission-system): document the machine-local config files`**.
    Every doc in Module-Level Changes § Docs, plus the `config-schema.ts` `markdownDescription` and `pnpm --filter @gotgenes/pi-permission-system run gen:schema` (the parity test in `test/config-schema.test.ts` pins the regeneration).
    Verify: `pnpm exec rumdl check` on each edited markdown file; `grep -c 'config.local.json' packages/pi-permission-system/src/config/config-paths.ts` reads at least 1 for the metrics row.
    The `src/config/config-schema.ts` edit makes this a release-scope change typed `docs:`; it changes only a description string.

## Risks and Mitigations

- **A version-skewed parent rejects a new `effectSource`.**
  An older parent's `asPromptPayload` drops a forwarded payload whose `decidingPath.effectSource` is `declared-global-local`; the forwarded-request schema keeps the request and the prompt renders from the fields it carries (ADR 0011 §9), so the ask degrades rather than fails.
  Reachable only with a project-local or global-local `commandEffects` declaration and an out-of-process child running a newer package than its parent.
  Accepted; named in the release's changelog by the `feat:` subject.
- **A consumer matching `origin === "project"` misses a project-local rule.**
  Additive by K5's letter; the `docs/cross-extension-api.md` `origin` row lists the values so a consumer can see the new ones.
- **Test fixtures read the user's real local file.**
  The local path is derived from the scope path a test passes, never from `getAgentDir()` independently; step 6 separates the one fixture where two scopes share a directory.
- **`jsonc-parser` deletes a key given `undefined`.**
  Step 10's partial-save test pins it.
- **The read-only cascade is larger than the spike saw.**
  The spike stopped once the fold arguments and `current()` compiled; step 1 runs `check` over `src/` and `test/` and lands only when both are clean, and it precedes every behavior step so a surprise does not mix with feature work.
- **The modal's toggle in a trusted project still shows the project's value after a toggle.**
  Unchanged from [#1125]: project scopes outrank `global-local`.
  The configuration doc's save paragraph says so.

## Open Questions

- Whether `/permission-system show` should group its rules summary by file once six scopes can contribute; it already annotates each rule with its origin, so the new scopes appear without a change, and grouping waits for the rules view ([#1103]).

[#644]: https://github.com/gotgenes/pi-packages/issues/644
[#692]: https://github.com/gotgenes/pi-packages/pull/692
[#1028]: https://github.com/gotgenes/pi-packages/issues/1028
[#1102]: https://github.com/gotgenes/pi-packages/issues/1102
[#1103]: https://github.com/gotgenes/pi-packages/issues/1103
[#1108]: https://github.com/gotgenes/pi-packages/issues/1108
[#1121]: https://github.com/gotgenes/pi-packages/issues/1121
[#1123]: https://github.com/gotgenes/pi-packages/issues/1123
[#1124]: https://github.com/gotgenes/pi-packages/issues/1124
[#1125]: https://github.com/gotgenes/pi-packages/issues/1125
[#1134]: https://github.com/gotgenes/pi-packages/issues/1134
[#1142]: https://github.com/gotgenes/pi-packages/issues/1142
[#1158]: https://github.com/gotgenes/pi-packages/issues/1158
