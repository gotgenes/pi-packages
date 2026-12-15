---
issue: 1127
issue_title: "pi-permission-system: validate an agent's frontmatter permission block strictly"
---

# Validate an agent's frontmatter `permission:` block strictly

## Release Recommendation

**Release:** ship independently

This issue's Phase 16 roadmap step carries `Release: independent`, and it is in no release batch.
Steps 6, 7, and 8 are breaking (`fix!:`), so the release is a major.

## Problem Statement

An agent definition's `permission:` block is read tolerantly: `normalizeFlatPermissionValue` drops any entry whose action is not a permission state, reports nothing, and leaves the agent scope valid.
So `permission: { bash: { "git push *": "denny" } }` loses its deny, and the agent inherits whatever the global and project policy allow.
ADR 0016 K3 decides the block is validated against the config file's schema, and that a malformed block marks the agent scope invalid, which floors the composed policy `allow` → `ask` ([#646]).

Planning found that the parser under the block is part of the same defect.
`parseSimpleYamlMap` is a line splitter, not YAML, and it misreads frontmatter that real YAML (and pi-subagents, which reads the same files with Pi's `parseFrontmatter`) reads correctly.
Measured with both parsers over the same inputs (a disposable `node` probe against the real modules, since deleted):

| Frontmatter input                                                                   | `parseSimpleYamlMap` (today)                                                        | `parseFrontmatter` (real YAML)           |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------- |
| `docs/configuration.md`'s "locked" example, `"*": deny # any check no rule matches` | `"deny # any check no rule matches"`, dropped: the documented lock enforces nothing | `deny`                                   |
| a documented `mcp` pattern, `"exa:*": allow`                                        | `{ exa: '*": allow' }`                                                              | `{ "exa:*": "allow" }`                   |
| a flow map, `bash: { "git push *": deny }`                                          | the string `'{ "git push *": deny }'`                                               | a map                                    |
| an indentation slip: `permission:` then `bash: deny` at column 0                    | `permission: {}`, valid and empty; the deny is lost                                 | `permission: null`                       |
| an unquoted `*: deny`                                                               | `{ "*": "deny" }`                                                                   | a YAML error                             |
| `docs/configuration.md`'s `my-agent` example, which sets `mcp:` twice               | the last one wins                                                                   | a YAML error (`Map keys must be unique`) |

Strict validation over the line splitter would turn the first three rows into floors with a message about a value the author never wrote.

[#1147] is folded in (operator decision at [#1108]'s planning): the schema accepts a pattern map under the universal `"*"` key, and the policy then ignores it, so the fallback silently becomes `ask`.

## Goals

- Read agent frontmatter as YAML with Pi's `parseFrontmatter`, the parser pi-subagents reads the same file with (operator decision at this plan's gate).
- Validate the frontmatter's `permission` key, when present, against the config file's schema, with the same per-issue messages; the rest of the frontmatter document stays tolerant (its other keys are not read).
- A malformed block, or a frontmatter that fails to parse as YAML, marks the agent scope invalid, which floors the composed policy `allow` → `ask`, and each problem is reported as `'<agent file>': <issue>` ahead of the fail-closed notice.
- A pattern map under the universal `"*"` is rejected, in a config file and in frontmatter ([#1147]).
- Land the roadmap's ride-along: one scope source composed of a locator and a reader, replacing `ConfigFileScopeSource` and `AgentFileScopeSource`.
- **Breaking** (`fix!:` with a `BREAKING CHANGE:` footer on each of steps 6, 7, and 8):
  - an agent file whose frontmatter is not valid YAML (an unquoted `*` key, a duplicate key, an unquoted `:` in a value) now floors, where its other entries used to load;
  - an agent file with a malformed `permission:` block now floors, where the bad entries used to be dropped silently;
  - a config file or agent block with a pattern map under `"*"` is now rejected (a global file contributes nothing; any other scope floors), where the map was ignored and the fallback became `ask`.
  - Also changes on upgrade, in the user's favor: a comment-suffixed value, a flow map, and a quoted pattern containing `:` are now honored, so an entry such as `bash: allow # trusted` that was silently dropped now allows.

## Non-Goals

- pi-subagents' own handling of an agent file that fails to parse: its `loadCustomAgents` does not catch `parseFrontmatter`'s throw, so one bad file stops every custom agent from loading (measured).
  Filed as [#1191].
- The precision of zod's union message: a typo'd action deep in a pattern map is reported at its surface (`Invalid config value at 'permission.bash': Invalid input`, measured), not at the pattern.
  Config files get the same message today; improving it is a change to `formatConfigIssues` for both channels.
- Frontmatter keys other than `permission` (`commandEffects` stays closed, ADR 0016 §10); no other key is read or validated.
- `permission-merge.ts`'s generic `{ "*": baseVal, ...value }` branch, which can no longer run for the universal key after step 8 but stays correct for every other key.
- ADR 0016's "shipped channels" table and its `Sources:` line, which record the channels as traced at `80e11ad6`; a decision record is not rewritten when its decision lands.
- Merging `policy-loader.test.ts`'s two agent `describe` blocks ("agent scope", "agent frontmatter"); recorded as a deferred tidying.

## Background

- `src/config/policy-loader.ts` — `FilePolicyLoader` holds six scope sources in precedence order ([#1134]): four `ConfigFileScopeSource` (a fixed path, read through the shared `ConfigFileSource` so `ConfigStore` and the policy derive from one parse, [#1028]) and two `AgentFileScopeSource` (`<dir>/<agent>.md`, stat first, `extractFrontmatter` + `parseSimpleYamlMap` + `normalizeFlatPermissionValue`, a read failure → `{ invalid: true }` with no message).
  Their `scope()`, `stamp()`, `resolvedPath()`, and caches are duplicated, which the [#1134] reviewer flagged.
- `src/config/config-file-reader.ts` — `ConfigFileReader.read(path)` already does what `AgentFileScopeSource.load` does by hand: stamps before reading (`fileStamp`), caches per path, reads an absent file as `{ config: {}, issues: [] }`, and maps a read failure through `unreadableConfig` (via `loadUnifiedConfig`).
  Only its parser is fixed (`parseUnifiedConfigText`).
- `src/config/config-loader.ts` — `parseUnifiedConfigText(raw): UnifiedConfigLoadResult`, `validateUnifiedConfig(parsed)`, `unreadableConfig(error)`, `formatConfigIssues`; `normalizeFlatPermissionValue` is called only from `policy-loader.ts`.
- `src/types.ts` — `ScopeConfig { permission?, invalid? }`.
- `src/policy/permission-manager.ts` — `resolvePermissions` collects `failClosedScopes`; `getPolicyIssues(agentName)` lists the fail-closed notice and the MCP port notice.
  A config file's own schema errors are deliberately absent: `ConfigStore` reports them, and listing them here too showed each twice ([#953]).
  `PolicyIssueReporter` delivers `getPolicyIssues` at `session_start` and every `before_agent_start`, latched per string.
- `src/policy/scope-composition.ts` — `universalFallbackOf` maps a non-state `"*"` value to `ask`; that branch is the [#1147] defect.
- `src/config/config-schema.ts` — `permissionSchema`'s `"*"` property is `surfaceProperty(…)` (a state or a pattern map).
- Pi's `parseFrontmatter` (`packages/coding-agent/src/utils/frontmatter.ts`) — added in Pi `ce7e73b50` (2026-01-15), first released in v0.47.0, exported in 1.0.0 (checked in the installed 1.0.0 `index.d.ts`); this package's peer floor is `>=1.0.0`, so no floor bump.
  It strips a BOM, normalizes line endings, returns `{ frontmatter: parsed ?? {}, body }`, and throws on invalid YAML; a scalar or list root comes back as a non-object.
  The maintainer declined non-spec YAML in pi#4725, so the parser stays strict.
- Package skill: Config files are validated strictly and fail closed; this change ends the "Per-agent frontmatter stays tolerant" exception that skill states.

## Design Overview

### The scope source: a locator and a reader

```typescript
/** Which file holds a scope, for the running agent. */
interface ScopeFileLocator {
  /** The file to read, or `null` (no project configured, no agent running). */
  fileFor(agentName?: string): string | null;
  /** What the resolved-paths report names: the file, or the agents directory. */
  readonly location: string | null;
}
```

Two locators: a fixed path (its own location) and an agents directory (`<dir>/<agent>.md`, reporting the directory).
The reader is the existing `ConfigFileSource` port (`read(path): StampedConfigLoad`), not a new interface: config scopes get the shared `ConfigFileReader`, agent scopes a private `new ConfigFileReader(parseAgentFrontmatter)`.
One `ScopeSource` class owns the name, `floorsWhenInvalid`, a cache keyed by file path on the stamp `read()` returns (the [#1028] rule, now for both kinds), `stamp()` as `fileFor(agent) ? fileStamp(file) : "none"`, and `resolvedPath()` from `location`.
The stat-first path `AgentFileScopeSource` hand-rolled disappears into `ConfigFileReader`.

The one per-kind difference is whether a scope's issues are carried to the policy side: a config file's are withheld (`ConfigStore` reports the same parse, [#953]); an agent file's are carried, since nothing else reads that file.
The source takes that as a named constructor fact (for example `issuesReportedElsewhere: boolean`), not a `config | agent` mode.
The source maps a load to a `ScopeConfig`:

```typescript
// in ScopeSource, after reading `file`
const { config, issues } = this.reader.read(file);
return {
  permission: config.permission,
  ...(issues.length > 0 ? { invalid: true } : {}),
  ...(issues.length > 0 && !this.issuesReportedElsewhere ? { issues } : {}),
};
```

### `ScopeConfig.issues` and where they are reported

```typescript
export interface ScopeConfig {
  readonly permission?: DeepReadonly<FlatPermissionConfig>;
  invalid?: boolean;
  /**
   * What is wrong with the scope's file, each without the file's name, when no
   * other reporter delivers it. A config file's issues are left to
   * `ConfigStore`, which reports the same parse (#953).
   */
  readonly issues?: readonly string[];
}
```

`EmptyScopeConfig` in `policy-loader.ts` becomes `{ readonly [K in keyof ScopeConfig]?: undefined }`, so the union stays in step with `ScopeConfig` without restating each field.
`resolvePermissions` collects `'<scope.file>': <issue>` for every scope with a file into `ResolvedPermissions.scopeIssues`, and `getPolicyIssues` returns `[...scopeIssues, failClosedNotice?, mcpPortNotice?]`.
The prefix matches the one `loadAndMergeConfigs` gives a config file's issues; the issue itself does not name the file, and whoever reports it does.

### Parsing agent frontmatter

New pure module `src/config/agent-frontmatter.ts`, the frontmatter counterpart of `parseUnifiedConfigText`:

```typescript
/** An agent definition's `permission:` block, validated as a config file's is. */
export function parseAgentFrontmatter(markdown: string): UnifiedConfigLoadResult;
```

After step 7:

1. `parseFrontmatter(markdown)`; a throw → `unreadableConfig(error)` (`Failed to read config: <YAML message>`).
2. A non-object frontmatter, or one without an own `permission` key → `{ config: {}, issues: [] }`.
3. An own `permission` key, whatever its value (`null` included) → `validateUnifiedConfig({ permission: block })`, which applies the config file's `permissionSchema` and returns its messages verbatim.

Edge cases, each with the step that tests it:

| Input                                                                  | Result                                                                                   | Step |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---- |
| no frontmatter, or frontmatter without `permission`                    | valid, no rules                                                                          | 3, 6 |
| a YAML syntax error anywhere in the frontmatter                        | invalid, `Failed to read config: …`                                                      | 6    |
| a comment-suffixed value, a flow map, a quoted `exa:*` pattern         | read as written                                                                          | 6    |
| a scalar or list YAML root                                             | valid, no rules                                                                          | 6    |
| `"git push *": denny`                                                  | invalid, `Invalid config value at 'permission.bash': Invalid input` (measured)           | 7    |
| `permission: deny`                                                     | invalid, `… at 'permission': Invalid input: expected object, received string` (measured) | 7    |
| `permission:` with nothing beneath (YAML `null`, the indentation slip) | invalid, `… expected object, received null` (measured)                                   | 7    |
| `path_wrote: { "*": deny }`                                            | invalid, `Unknown directional surface key "path_wrote"…` (measured)                      | 7    |
| a deny-with-reason object under a pattern                              | valid                                                                                    | 7    |
| unknown frontmatter keys (`name`, `tools`, `max_turns: 5`, a list)     | ignored                                                                                  | 7    |
| `"*": { "*": deny }`                                                   | invalid, `… at 'permission.*': …` (message predicted, recorded at implementation)        | 8    |

Validating `{ permission: block }` through `validateUnifiedConfig` rather than the whole frontmatter is what keeps the rest of the document tolerant: the unified schema is a `strictObject`, and only the `permission` key is handed to it.

### The universal `"*"` ([#1147])

`permissionSchema`'s `"*"` property becomes `permissionStateSchema.optional()` with its existing `description`/`markdownDescription` meta.
`FlatPermissionConfig["*"]` narrows from `PermissionState | PermissionMap | undefined` to `PermissionState | undefined` (the declared property wins over the `.catchall` index signature; verified by the assessor with an in-memory `tsc` over the patched schema).
`universalFallbackOf` then takes a `PermissionState`: `composeScopes` reads `permission["*"]` once and guards `!== undefined` (`Object.hasOwn` does not narrow out `undefined`, which `tsc` reports at `scope-composition.ts:90`), and the `isPermissionState` import goes.
The same `tsc` run found no other `src/` reader of `permission["*"]` that breaks: `detectPermissiveBashFallback` compares `!== "allow"`, and `config-file-writer.ts` never writes the universal key.

### Import edges

All new edges are inside `config/` (`agent-frontmatter.ts` → `config-loader.ts`; `policy-loader.ts` → `agent-frontmatter.ts`; `config-file-reader.ts` → `config-loader.ts` already exists), plus the external `@earendil-works/pi-coding-agent` and `#src/value-guards` (`policy-loader.ts` already imports both).
`config-loader.ts` imports `permission-merge` (type-only), `types`, `command-effects-config`, `config-paths`, `config-schema`, and `dialog-keys`; none reaches `policy-loader.ts` or `agent-frontmatter.ts`, so no cycle.

## Module-Level Changes

- `src/config/config-loader.ts` — step 2: extract `loadConfigFile(path, parse)` from `loadUnifiedConfig`, which stays `path => loadConfigFile(path, parseUnifiedConfigText)` (so `config-file-writer.ts`'s `readBack` default is unchanged); step 7: remove `normalizeFlatPermissionValue` and any import it leaves unused (`isPermissionState`, `isDenyWithReason`, `PatternValue`, as `tsc`/Biome report).
- `src/config/config-file-reader.ts` — step 2: `ConfigFileReader` takes `parse = parseUnifiedConfigText` in its constructor and reads through `loadConfigFile(path, this.parse)`.
- `src/config/agent-frontmatter.ts` (new) — step 3: `parseAgentFrontmatter`, tolerant (today's body moved); step 6: `parseFrontmatter`; step 7: strict.
- `src/config/policy-loader.ts` — step 3: the agent source calls `parseAgentFrontmatter`; step 4: one `ScopeSource` over a locator and a `ConfigFileSource` reader, `ConfigFileScopeSource`/`AgentFileScopeSource` removed; step 5: `EmptyScopeConfig` mapped type and the carry-or-withhold fact; drops `readFileSync`, `extractFrontmatter`, `parseSimpleYamlMap`, `normalizeFlatPermissionValue` imports as they go.
- `src/config/yaml-frontmatter.ts` — removed in step 6 (sole importer `policy-loader.ts` stops importing it in step 3, so step 3 removes it if fallow reports it dead; otherwise step 6).
- `src/types.ts` — step 5: `ScopeConfig.issues`.
- `src/policy/permission-manager.ts` — step 5: `ResolvedPermissions.scopeIssues`, `getPolicyIssues` lists them first; its doc comment updated.
- `src/policy/scope-composition.ts` — step 8: `universalFallbackOf` takes a `PermissionState`; doc comment drops "a pattern map, which the schema admits".
- `src/config/config-schema.ts` — step 8: the `"*"` property; its `markdownDescription` gains that the value is a single action.
- `schemas/permissions.schema.json` — step 8: regenerated with `pnpm run gen:schema`.
- `test/policy/permission-manager.test.ts` — step 1: `managerWith`'s agent fixture; step 5: `managerWithInvalid` returns the agent file paths and the `agent`, `project-agent`, and `project, project-agent` rows expect the `'<file>': Failed to read config: …` issue; steps 5–7: new manager tests.
- `test/config/config-file-reader.test.ts` — step 2.
- `test/config/agent-frontmatter.test.ts` (new) — steps 3, 6, 7, 8.
- `test/config/yaml-frontmatter.test.ts` — removed with its module.
- `test/config/policy-loader.test.ts` — steps 4–7.
- `test/config/config-schema.test.ts` — step 8: `"*"` leaves the "accepts %s as a pattern map" table (its row would fail) and gets its own `describe` asserting a map is rejected.
- `test/config/config-loader.test.ts` — step 8: the `"*"` map message through `validateUnifiedConfig`.
- `test/policy/scope-composition.test.ts` — step 8: "falls back to ask, attributed to the scope, when that scope's value is not an action" is removed (its input no longer type-checks, and the schema now refuses it upstream).
- `docs/configuration.md` — step 9: "Frontmatter Limitations" rewritten (frontmatter is YAML, read as pi-subagents reads it; quote a key starting with `*`; the block is validated like a config file's `permission`); the `my-agent` example's duplicate `mcp:` merged; "Invalid higher-precedence scope fails closed" names a malformed `permission:` block and a frontmatter that is not valid YAML; the universal `"*"` takes a single action.
- `docs/guides/permission-frontmatter-for-subagent-extensions.md` — step 9: one sentence that the block is validated and a malformed one fails closed.
- `README.md` — step 9: `### The major after 52.x — an agent's permission: block is validated strictly` under `## Upgrading` (confirm the current major with `grep '"version"' packages/pi-permission-system/package.json` at implementation), listing the three breaking shapes and the loosening one.
- `docs/architecture/architecture.md` — step 9: the `policy-loader.ts` entry (one scope source, locator + reader, agent issues carried), `config-file-reader.ts` (takes its parser; also reads agent files), `config-loader.ts` (`loadConfigFile`), `yaml-frontmatter.ts` → `agent-frontmatter.ts`; this issue's step heading `✅`, its Mermaid node `S1127`, and a `Landed:` note; the health-metrics note that the `normalizeFlatPermissionValue` row reads 0 from step 3.
- `.pi/skills/package-pi-permission-system/SKILL.md` — step 9: the "Per-agent frontmatter stays tolerant" sentence becomes the strict rule.
- `docs/glossary.md` — predicted unchanged: its "policy file" and "scope" entries name the `permission:` block without saying how it is validated (lines 111, 137).
- `docs/architecture/architecture.md`'s overview flowchart (`AF["Agent frontmatter"] --> PL`) — predicted unchanged: it models where a scope's content comes from, not how it is validated.
- `docs/decisions/0016-policy-channels.md` — predicted unchanged (Non-Goals).
- `src/config/permission-merge.ts`, `src/config/config-file-writer.ts`, `detectPermissiveBashFallback` — predicted unchanged (Design Overview, the universal `"*"`).
- `test/config/policy-issue-reporter.test.ts`, `test/composition-root.test.ts` — predicted unchanged: the reporter latches whatever strings `getPolicyIssues` returns, and the composition root's wiring does not change.

## Test Impact Analysis

1. New tests the extraction enables: `parseAgentFrontmatter` is a pure `string → UnifiedConfigLoadResult`, so every row of the edge-case table is a value test with no filesystem; today those cases are reachable only through `FilePolicyLoader` over a temp tree.
2. Redundant: `yaml-frontmatter.test.ts` goes with its module.
   `policy-loader.test.ts`'s "agent frontmatter" pattern-map test becomes a duplicate of a value test; keep one loader-level case per behavior (a valid block loads, a malformed block marks invalid with issues, a parse failure marks invalid with issues) and move the rest down.
3. Stay as-is: the loader tests that pin locator facts (`getResolvedPolicyPaths` lists the agents directory, the cache stamp follows the running agent's file, mtime caching), and the manager's "over real files" table, which pins which scopes floor through the real `FilePolicyLoader`.

Fixtures audited for valid YAML and schema validity: the assessor read every frontmatter fixture in the package's tests (all in `permission-manager.test.ts` and `policy-loader.test.ts`); the one that breaks is `managerWith`'s, which writes `permission:\n  bash:\n` with no patterns when the row gives the agent none, so real YAML reads `bash: null` and step 7 would floor the four rows that use it (step 1 fixes it).

## Invariants at risk

| Invariant (owner)                                                                      | Pinned by                                                                                                                                                   | Holds because                                                                                                             |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| A config file's schema errors reach the operator once, from `ConfigStore` ([#953])     | `permission-manager.test.ts` › "policy issues" › "answers only the fail-closed notice for a rejected project file" (real files, `createManagerWithProject`) | config scopes are constructed with issues reported elsewhere; step 5's mutation B targets it                              |
| One parse per config file, shared by `ConfigStore` and the policy ([#1028])            | `policy-loader.test.ts` › "FilePolicyLoader reads config files through the given source"                                                                    | config scopes still read through the injected `ConfigFileSource`; agent scopes get their own reader, never the shared one |
| Six scopes, lowest precedence first, all but global flooring ([#1134])                 | `policy-loader.test.ts` › "lists the six scopes lowest precedence first, every one but global flooring"                                                     | step 4 builds the same six sources in the same order                                                                      |
| Every non-global scope floors when invalid, `project-agent` included ([#646], [#1134]) | `permission-manager.test.ts` › "an invalid non-global scope fails closed" › "over real files" `it.each`                                                     | unchanged mechanism; step 5 widens its expected issues                                                                    |
| A later scope's patterns follow an earlier scope's ([#1108])                           | `permission-manager.test.ts` › "precedence between scopes" › "over real files, machine-local files included"                                                | step 1 keeps the agent fixture valid under strict validation, so those rows keep testing order rather than a floor        |
| A scope's `ScopeConfig` is re-read only when its stamp changes                         | `policy-loader.test.ts` › "FilePolicyLoader mtime caching"                                                                                                  | one cache rule for both kinds (step 4)                                                                                    |

## TDD Order

1. **`test(pi-permission-system): write no empty bash key into the scope-order agent fixture`**.
   Prepares step 7: `managerWith` writes `permission:` (and `bash:`) only when the row gives the agent patterns, so the frontmatter stays valid YAML that passes the schema.
   Surface: `test/policy/permission-manager.test.ts` › "over real files, machine-local files included".
   No new assertion; all rows stay green.
   Killing mutation: none (fixture-only); verify by reading `managerWith` that a row with no agent patterns writes no `bash:` key.
2. **`refactor(pi-permission-system): let ConfigFileReader take its text parser`**.
   Prepares step 4: the agent scope becomes a `ConfigFileReader` over its own parser.
   Extract `loadConfigFile(path, parse)`; `ConfigFileReader` takes `parse = parseUnifiedConfigText`.
   Surface: `test/config/config-file-reader.test.ts`, a new `describe("a reader given its own parser")`: a file is parsed through the injected function, an absent file still reads as empty without calling it, and an unreadable file (a directory) still reads as `Failed to read config: …`.
   Killing mutation: make `ConfigFileReader.read` call `loadUnifiedConfig(path)` instead of `loadConfigFile(path, this.parse)`; the injected-parser test fails.
3. **`refactor(pi-permission-system): parse an agent's frontmatter in its own module`**.
   Prepares steps 6 and 7: each then changes only this function and its value tests.
   Move today's body (`extractFrontmatter` → `parseSimpleYamlMap` → `normalizeFlatPermissionValue`) into `src/config/agent-frontmatter.ts` as `parseAgentFrontmatter(markdown): UnifiedConfigLoadResult`, spreading `permission` only when defined; `AgentFileScopeSource` calls it.
   Characterization tests in `test/config/agent-frontmatter.test.ts`: a pattern map loads, no frontmatter and no `permission` key load as empty, a deny-with-reason object loads, a typo'd action is dropped (this one flips in step 7; name it for today's behavior).
   Re-read the moved code against `code-design` before committing.
   The roadmap's metric row (`normalizeFlatPermissionValue` in `policy-loader.ts`) reads 0 from this commit.
   Killing mutation: make `parseAgentFrontmatter` return `{ config: {}, issues: [] }` unconditionally; the pattern-map and deny-with-reason tests fail.
4. **`refactor(pi-permission-system): compose each scope source from a locator and a reader`**.
   The roadmap's ride-along.
   One `ScopeSource` over a `ScopeFileLocator` (fixed path; agents directory) and a `ConfigFileSource` reader (the shared one for config scopes; `new ConfigFileReader(parseAgentFrontmatter)` for agent scopes); both kinds withhold issues in this commit, so no behavior changes.
   Surface: existing `test/config/policy-loader.test.ts` (scope list, files named, resolved paths, cache stamp, mtime caching, agent frontmatter) and `permission-manager.test.ts`, unchanged and green.
   Killing mutations: make the agents-directory locator's `location` return `null`, and "lists each scope's path and existence, lowest precedence first" fails; make its `fileFor` return `null`, and "returns ScopeConfig from agent frontmatter" fails.
5. **`fix(pi-permission-system): name the agent file and its problem when an agent scope fails closed`**.
   `ScopeConfig.issues`; `EmptyScopeConfig` as the mapped type; agent scopes carry issues, config scopes withhold them; `resolvePermissions` collects `'<file>': <issue>` and `getPolicyIssues` lists them before the fail-closed notice.
   An unreadable agent file now reports `Failed to read config: EISDIR…` (match with `expect.stringMatching(/^Failed to read config: EISDIR/)`; the message is the platform's).
   Tests: `policy-loader.test.ts` "marks the scope invalid when an existing agent file cannot be read" also asserts its `issues`; a new in-memory manager test (an `agent` scope at `/in-memory/agent.md` with `{ invalid: true, issues: ["X"] }` → `["'/in-memory/agent.md': X", <notice naming agent>]`); `managerWithInvalid` returns the agent paths and the three agent rows expect the file-prefixed issue ahead of the notice.
   Killing mutations: (A) make `getPolicyIssues` omit `scopeIssues`, and the in-memory and over-real-files agent rows fail; (B) construct config scopes as carrying issues, and "answers only the fail-closed notice for a rejected project file" fails; (C) construct agent scopes as withholding, and the loader `issues` assertion fails.
6. **`fix(pi-permission-system)!: read an agent's frontmatter as YAML`**.
   `parseAgentFrontmatter` calls Pi's `parseFrontmatter`; a throw → `unreadableConfig(error)`; a non-object frontmatter → empty (guard with `toRecord` or a `typeof` check before `Object.hasOwn`).
   Still tolerant of the block itself (`normalizeFlatPermissionValue`).
   Remove `yaml-frontmatter.ts` and its test.
   Tests in `agent-frontmatter.test.ts`: the docs' "locked" example verbatim reads `{ "*": "deny", bash: { "*": "deny" } }`; `"exa:*": allow` under `mcp`; a flow map; a duplicate key gives `{ config: {}, issues: [stringMatching(/^Failed to read config: Map keys must be unique/)] }`; an unquoted `*:` key gives a `Failed to read config:` issue; a list root reads as empty.
   One manager test over a real file: global `read: allow`, an agent file with a duplicate key → `read` is `ask` with `ruleFloor: "fail-closed"`, and `getPolicyIssues("coder")` leads with `'<agent file>': Failed to read config: …`.
   Footer: `BREAKING CHANGE: an agent file whose frontmatter is not valid YAML (an unquoted "*" key, a duplicate key, an unquoted ": " in a value) now fails closed for that agent; comments, flow maps, and quoted patterns containing ":" are now read as written`.
   Killing mutations: (A) restore `extractFrontmatter` + `parseSimpleYamlMap`, and the comment, colon, and flow-map tests fail; (B) make the `catch` return `{ config: {}, issues: [] }`, and the duplicate-key and manager tests fail.
7. **`fix(pi-permission-system)!: fail closed on a malformed agent permission block`**.
   An own `permission` key (`null` included) → `validateUnifiedConfig({ permission: block })`; remove `normalizeFlatPermissionValue` and its now-unused imports.
   Flip step 3's typo test to the rejection.
   Tests in `agent-frontmatter.test.ts`: the typo, `permission: deny`, the indentation slip (`null`), `path_wrote`, each with its measured message; a deny-with-reason object still loads; a frontmatter with `name`, `description`, `tools: [a, b]`, `max_turns: 5` and a valid block loads only the block with no issues.
   Loader test: a malformed block marks the agent scope invalid and carries the issue.
   Manager test over real files (the issue's scenario): global `bash: { "*": "allow" }`, agent `bash: { "git push *": "denny" }` → `git push origin` is `ask` with `ruleFloor: "fail-closed"`, and `getPolicyIssues("coder")` is `["'<agent file>': Invalid config value at 'permission.bash': Invalid input", <notice naming agent>]`.
   Footer: `BREAKING CHANGE: an agent's frontmatter permission: block is validated as a config file's permission object is; a malformed block (an unknown action, a non-object value, an empty permission: key) now fails closed for that agent instead of dropping the bad entries`.
   Killing mutations: (A) call `normalizeFlatPermissionValue(block)` instead of validating, and the typo, scalar, null, `path_wrote`, and manager tests fail; (B) validate the whole frontmatter (`validateUnifiedConfig(frontmatter)`), and the unknown-keys test fails with `Unrecognized config key 'name'`; (C) replace the own-key check with `frontmatter.permission != null`, and the indentation-slip test fails.
8. **`fix(pi-permission-system)!: reject a pattern map under the universal "*" key`** ([#1147]).
   Narrow the `"*"` property; `universalFallbackOf` takes a `PermissionState` behind a `!== undefined` guard; `pnpm run gen:schema`.
   Tests: `config-schema.test.ts` moves `"*"` out of "accepts %s as a pattern map" into its own `describe` asserting `{ "*": { "*": "deny" } }` is rejected and a state is accepted; `config-loader.test.ts` asserts `validateUnifiedConfig`'s message for the map (record the real message here); `agent-frontmatter.test.ts` asserts the same block in frontmatter is rejected; remove the `scope-composition.test.ts` fallback-to-ask test.
   Footer: `BREAKING CHANGE: a pattern map under the universal "*" key is rejected; a global config file holding one contributes no rules, and any other scope fails closed. Give "*" a single action`.
   Killing mutation: revert the `"*"` property to `surfaceProperty(…)`; the schema, loader, and frontmatter rejection tests fail (and the schema parity test fails until `gen:schema` is re-run).
9. **`docs(pi-permission-system): document strict agent frontmatter`**.
   The `docs/`, `README.md`, architecture, and package-skill updates listed in Module-Level Changes, including this issue's roadmap step's `✅`, its Mermaid node, and its `Landed:` note.
   Verify: `pnpm exec rumdl check` on each edited file; `rg -n 'normalizeFlatPermissionValue|parseSimpleYamlMap|yaml-frontmatter' packages/pi-permission-system/src packages/pi-permission-system/docs/architecture/architecture.md .pi/skills` prints only roadmap and history prose.

## Risks and Mitigations

- **Agent files that loaded under the line splitter now floor** (an unquoted `*` key, duplicate keys, an unquoted `:` in a value).
  The floor is deny-preserving, the notice names the file and the YAML error with its line, and pi-subagents already cannot load such a file ([#1191]); the README upgrade note lists the shapes.
- **The `yaml` library writes a `YAMLWarning` to stderr for an ambiguous alias** (`*: deny`), as the probe showed.
  Pi's own skill and pi-subagents loads do the same for the same files; the parse error that follows is what the operator acts on.
- **A config-scope source accidentally carries its issues**, reporting each schema error twice.
  Step 5's mutation B pins it against the existing [#953] test.
- **The agent reader shares the config reader's cache by mistake**, mixing a frontmatter parse into the config parse a `ConfigStore` reads.
  Each agent source gets its own `ConfigFileReader(parseAgentFrontmatter)`; the [#1028] test keeps the config scopes on the injected instance.
- **A `"*"` map in a global config file now drops every rule in that file** (a rejected global file contributes nothing and does not floor).
  This is the existing contract for any invalid global file, stated in the README upgrade note and `docs/configuration.md`.

## Open Questions

None.

[#646]: https://github.com/gotgenes/pi-packages/issues/646
[#953]: https://github.com/gotgenes/pi-packages/issues/953
[#1028]: https://github.com/gotgenes/pi-packages/issues/1028
[#1108]: https://github.com/gotgenes/pi-packages/issues/1108
[#1134]: https://github.com/gotgenes/pi-packages/issues/1134
[#1147]: https://github.com/gotgenes/pi-packages/issues/1147
[#1191]: https://github.com/gotgenes/pi-packages/issues/1191
