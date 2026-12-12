---
issue: 1179
issue_title: "pi-subagents: child sessions bypass parent project trust"
---

# Children inherit the parent's project-trust decision

## Release Recommendation

**Release:** ship independently

No roadmap step in `docs/architecture/architecture.md` references this issue, and the package has no open improvement phase, so it carries no `Release:` batch tag.
The change is breaking (see Goals), so it cuts a major.

## Problem Statement

A user opens Pi in a repository holding `.pi/extensions/`, `.pi/skills/`, or `.pi/settings.json` and declines the trust prompt (or runs headless, where an undecided project resolves untrusted).
The parent session correctly ignores those project resources.
The agent then calls `subagent`, and the child session imports and runs the project's `.pi/extensions/*.ts`, loads its skills and settings, and answers `ctx.isProjectTrusted() === true` to every extension inside it.
So pi-permission-system, pi-permission-model-judge, and pi-anthropic-auth running in the child all load project-scoped config the parent refused.

The cause is one omitted argument: the composition root builds each child's settings with `SdkSettingsManager.create(cwd, dir)`, and Pi defaults `projectTrusted` to `true` when the option is absent.
The issue was reported by @wayfarer-rus, who also opened PR [#1180] with the mechanism this plan adopts.

## Goals

- A child session's `SettingsManager` and resource loader carry the parent's project-trust decision, captured when the agent is spawned.
- When the parent is untrusted, the child loads no project settings, project extensions, or project skills (`.pi/skills/`, project and ancestor `.agents/skills/`), and reports `ctx.isProjectTrusted() === false` to its extensions.
  This holds for every spawn door (the `subagent` tool, `SubagentsService.spawn`, queued spawns), for a child a `WorkspaceProvider` relocated, and for a resumed child, which keeps the session created at spawn.
- When the parent is trusted, children behave exactly as today.
- The trust argument is **required** at the factory's IO seam, so a caller cannot fail open by omitting it (operator decision at the planning gate).
- **Breaking:** on upgrade, an untrusted project's children stop loading its extensions, skills, and settings with no user edit.
  The fix lands as `fix(pi-subagents)!:` with a `BREAKING CHANGE:` footer, following the precedent of `a6c381ad fix(pi-permission-model-judge)!: ignore an untrusted project's model-judge config` (operator decision at the planning gate).

## Non-Goals

- Gating pi-subagents' own reads of `<cwd>/.pi/agents/*.md` (`loadCustomAgents`) and `<cwd>/.pi/subagents.json` (`SettingsManager.load`) on trust.
  Neither executes code, Pi itself does not list `.pi/agents/` as trust-requiring, and both run at extension load before any trust context exists; filed as [#1184] for a decision.
- Resolving trust per child directory (Pi's `ProjectTrustStore` lookup for a relocated `cwd`).
  Inheriting the parent's decision can only flip a child from trusted to untrusted relative to today, never the reverse, so it is the conservative choice; a per-directory resolver would be new policy in a core that only observes trust.
- Re-reading trust live at session creation instead of at spawn.
  Architecture principle 6 ("Snapshot, don't capture") already settles this for every other parent fact.
- Typing `SessionLifecycleHandler.handleSessionStart`'s `ctx` parameter as `SessionContext` (it is `unknown` and cast today).
  A context missing `isProjectTrusted` throws at the first spawn, so it fails closed.
- [#1104] (project-agent children "never resolve project trust").
  After this change an untrusted parent's children evaluate only global config, which is the intended behavior; under a trusted parent nothing changes, so this plan neither reproduces nor closes that report.

## Background

- `src/index.ts` is the composition root.
  Its `subagentSessionDeps.io.createSettingsManager` is `(cwd, dir) => SdkSettingsManager.create(cwd, dir)`.
  Its `createLoaderSettingsManager(parent)` returns `parent` when no packages are excluded, and otherwise a `SdkSettingsManager.fromStorage(…, { projectTrusted: parent.isProjectTrusted() })` view, so the loader view already copies whatever trust the session settings carry.
- `src/lifecycle/create-subagent-session.ts` builds the child: `sessionSettings = io.createSettingsManager(cfg.effectiveCwd, agentDir)`, `loaderSettings = io.createLoaderSettingsManager(sessionSettings)`, then a `DefaultResourceLoader` over `loaderSettings` and `createAgentSession({ settingsManager: sessionSettings, … })`.
  The factory stays policy-free: every policy reaches it from the composition root.
- `src/lifecycle/parent-snapshot.ts` defines `ParentSnapshot`, frozen once per spawn by `buildParentSnapshot(ctx, …)` from `SubagentRuntime.buildSnapshot`, which reads the `session_start` context.
  `SessionContext` in `src/types.ts` is the narrow slice of Pi's `ExtensionContext` it reads.
- `ResourceLoaderOptions.settingsManager` is optional (`?`), documented as "defaults to the ambient ones when absent" — copied from the SDK's option shape in f847ebfe, with no stated reason.

### Pi facts the design rests on

Read from the pinned `@earendil-works/pi-coding-agent@1.0.0` compiled `dist/`, and confirmed unchanged in the `../../pi` checkout (1.9.0):

- `SettingsManager.fromStorageWithPaths` sets `projectTrusted = options.projectTrusted ?? true`, and `loadFromStorage` returns no project settings when `scope === "project" && !projectTrusted` (`core/settings-manager.js`).
- `DefaultResourceLoader.reload(options)` calls `settingsManager.setProjectTrusted(…)` only when `options.resolveProjectTrust` is supplied; otherwise "reload() preserves SettingsManager.projectTrusted" (`core/resource-loader.js`).
  The child's `loader.reload()` passes no options, so the trust the settings manager was built with is final.
- `package-manager.js` gates project packages and project/ancestor `.agents/skills` on `settingsManager.isProjectTrusted()`.
- An extension's `ctx.isProjectTrusted()` is `() => this.settingsManager.isProjectTrusted()` on the session (`core/agent-session.js`), so the child's extensions read `sessionSettings`.
- `ExtensionContext.isProjectTrusted(): boolean` and `SettingsManager.create(cwd, agentDir, { projectTrusted })` are public in 1.0.0, the package's peer floor, so no floor bump is needed.
- `pi --approve` / `-a` trusts project-local files for a run, and `--no-approve` ignores them (`cli/args.js` help text); this is the remediation the `BREAKING CHANGE:` note names.

### Evidence

The defect was reproduced through the real code path, not a hand-built imitation.
PR [#1180]'s `test/project-trust.test.ts` was copied into this worktree, unmodified, and run against `main` at `8561ae85`.
It drives `subagentsExtension(pi)` through `session_start` and a `subagent` tool call, with the real `SettingsManager` and `DefaultResourceLoader` over real temporary `.pi/settings.json`, `.pi/extensions/*.ts`, and skill directories; only `createAgentSession`, `ModelRuntime`, and `getAgentDir` are mocked.
Measured: the 4 untrusted-parent cases failed (`settingsManager.isProjectTrusted()` was `true`), and the trusted-parent control passed.
With the PR's `src/` diff applied, all 5 passed.
The path is deterministic, so one run per condition is a result.
The probe file was then deleted; this plan does not add it (see Test Impact Analysis).

## Design Overview

Trust is a parent fact like `cwd` or `model`, so it travels the way they do: captured into `ParentSnapshot` at spawn, read by the factory, forwarded by the composition root to the SDK.

```typescript
// src/types.ts
export interface SessionContext {
  // …existing fields
  isProjectTrusted(): boolean;
}

// src/lifecycle/parent-snapshot.ts
export interface ParentSnapshot {
  // …existing fields
  /** Whether the parent session trusts its project directory, as Pi resolved it. */
  projectTrusted: boolean;
}

// src/lifecycle/create-subagent-session.ts
/** What a child's settings manager is built with; every field is required so none fails open. */
export interface ChildSettingsOptions {
  readonly projectTrusted: boolean;
}

export interface SessionFactoryIO {
  createSettingsManager: (cwd: string, agentDir: string, options: ChildSettingsOptions) => SettingsManager;
  // …
}
```

The factory's call site:

```typescript
const sessionSettings = deps.io.createSettingsManager(cfg.effectiveCwd, agentDir, {
  projectTrusted: snapshot.projectTrusted,
});
const loaderSettings = deps.io.createLoaderSettingsManager(sessionSettings);
```

The composition root: `createSettingsManager: (cwd, dir, options) => SdkSettingsManager.create(cwd, dir, options)`.
`ChildSettingsOptions` is a local type rather than the SDK's `SettingsManagerCreateOptions`, whose `projectTrusted` is optional and would defeat the required-argument decision.
A required-field object is assignable to the SDK's options, so the root forwards it unchanged.

**What "required" does and does not buy.**
It makes the factory's call fail `tsc` without the argument.
It does not protect the implementation side: TypeScript lets a function with fewer parameters satisfy a type with more, so the current root `(cwd, dir) => SdkSettingsManager.create(cwd, dir)` still compiles against the new signature and silently drops trust.
The composition-root test in TDD step 4 is therefore the only guard on the `index.ts` edit, and it is that step's Red for the root.

**Closing the sibling fail-open.**
`ResourceLoaderOptions.settingsManager` becomes required too (TDD step 1).
If it were ever omitted, `DefaultResourceLoader` would build its own default settings manager, trusted by default — and the loader is where project extensions and skills actually load.

### Behavior by scenario

| Parent trust                        | Child directory     | Child `isProjectTrusted()` today | After                   |
| ----------------------------------- | ------------------- | -------------------------------- | ----------------------- |
| trusted                             | parent's `cwd`      | `true`                           | `true` (unchanged)      |
| trusted                             | relocated workspace | `true`                           | `true` (unchanged)      |
| untrusted                           | parent's `cwd`      | `true`                           | `false`                 |
| untrusted                           | relocated workspace | `true`                           | `false`                 |
| untrusted, then trusted mid-session | —                   | `true`                           | the value at each spawn |

A queued spawn keeps the value from its spawn request, and a resume reuses the session built at spawn, so neither re-reads trust.
The `excludedExtensionPackages` view keeps the session's value, because `createLoaderSettingsManager` already copies it.

### Edge cases

- Relocated `cwd` keeps the snapshot's value, not a per-directory decision — tested in step 4 (`createSubagentSession — project trust`, relocated case).
- The exclusion view preserves trust — pinned in step 4 (composition root, exclusion case).
- A parent whose project has no trust-requiring resources is reported trusted by Pi, so its children stay trusted — no new behavior, covered by the trusted cases.

## Module-Level Changes

| File                                                                                           | Change                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lifecycle/create-subagent-session.ts`                                                     | `ResourceLoaderOptions.settingsManager` required (step 1); `ChildSettingsOptions` added; `SessionFactoryIO.createSettingsManager` takes required `options`; `createSubagentSession` passes `{ projectTrusted: snapshot.projectTrusted }` (step 4) |
| `src/types.ts`                                                                                 | `SessionContext.isProjectTrusted()` added; the orphaned duplicate "Narrow shell-exec callback" JSDoc above `SessionContext` deleted (step 2)                                                                                                      |
| `src/lifecycle/parent-snapshot.ts`                                                             | `ParentSnapshot.projectTrusted` added; `buildParentSnapshot` sets it from `ctx.isProjectTrusted()` (step 3)                                                                                                                                       |
| `src/index.ts`                                                                                 | `createSettingsManager` forwards `options` to `SdkSettingsManager.create` (step 4)                                                                                                                                                                |
| `test/runtime.test.ts`, `test/service/service-adapter.test.ts`, `test/session/context.test.ts` | typed `SessionContext` literals gain `isProjectTrusted: () => true` (step 2)                                                                                                                                                                      |
| `test/composition-root.test.ts`                                                                | `makeSessionStartCtx` gains `isProjectTrusted: vi.fn(() => true)` (step 2); new `describe("composition root: child project trust")` (steps 3 and 4)                                                                                               |
| `test/print-mode.test.ts`                                                                      | `makeHeadlessCtx` gains `isProjectTrusted: vi.fn(() => true)` (step 2)                                                                                                                                                                            |
| `test/helpers/stub-ctx.ts`                                                                     | `STUB_SNAPSHOT` gains `projectTrusted: true` (step 3)                                                                                                                                                                                             |
| `test/lifecycle/parent-snapshot.test.ts`                                                       | `makeCtx` gains `isProjectTrusted: () => true`; trust-capture tests (step 3)                                                                                                                                                                      |
| `test/lifecycle/create-subagent-session.test.ts`                                               | the exact `toHaveBeenCalledWith("/tmp/worktree", "/mock/agent-dir")` assertion (line ~104) gains `{ projectTrusted: true }`; new `describe("createSubagentSession — project trust")` (step 4)                                                     |
| `docs/configuration.md`                                                                        | new section on project trust in child sessions (step 5)                                                                                                                                                                                           |
| `README.md`                                                                                    | the "Children inherit the parent's skills and extensions" sentence (line ~308) gains the trust qualifier and a link to the configuration section (step 5)                                                                                         |
| `docs/architecture/architecture.md`                                                            | `ParentSnapshot` class-diagram box gains `+projectTrusted: boolean` and the missing `+portablePrompt?: string` (step 5)                                                                                                                           |
| `.pi/skills/package-pi-subagents/SKILL.md`                                                     | new `## Upstream assumptions` row for the trust mechanism (step 5)                                                                                                                                                                                |

Predicted **unchanged**, each a falsifiable claim:

- `src/runtime.ts` — `buildSnapshot` hands `currentCtx` to `buildParentSnapshot` already.
- `src/handlers/lifecycle.ts` and `test/handlers/lifecycle.test.ts` — the handler casts `ctx` and the test mocks the runtime.
- `test/helpers/subagent-session-io.ts` — its untyped `vi.fn().mockReturnValue({})` satisfies the three-argument signature.
- `src/session/package-exclusions.ts` and its test — the view's trust is set by the root, not by the storage.
- `src/service/service.ts` and the published `dist/public.d.ts` — neither `ParentSnapshot` nor `SessionContext` is on the public surface (`rg ParentSnapshot src/service/service.ts` matches nothing), so `@gotgenes/pi-subagents-worktrees` is unaffected.
- No new import edges: every touched file already imports what it needs, so `fallow guard` is not engaged.

The fixture list rests on `rg -n "SessionContext" packages/pi-subagents/{src,test}` (5 `src` consumers, 3 typed test literals) and `rg -ln getSystemPrompt packages/pi-subagents/test` (6 files, the 3 typed literals plus the `as any` contexts in `composition-root`, `print-mode`, and `parent-snapshot` tests), cross-checked by the Tidy-First assessor's `fallow dead-code --symbol-impact` run.
`STUB_SNAPSHOT` is the only `ParentSnapshot` object literal; the spreads of it inherit the field.

## Test Impact Analysis

1. New tests the change enables: unit tests of trust capture (`parent-snapshot.test.ts`) and of the factory forwarding it (`create-subagent-session.test.ts`), plus composition-root tests that compose the root's real `createSettingsManager`, `createLoaderSettingsManager`, and `createResourceLoader` over real temporary `.pi/` directories, which observe the effect (no project extension or skill loaded), not only the flag.
2. No existing test becomes redundant.
3. Existing tests that stay as they are: `package-exclusions.test.ts` (`omits project settings when the project is untrusted`) pins the storage half; the factory's `gives the resource loader the derived settings view` and `creates the session's settings manager exactly once` tests keep pinning the #696 wiring this change threads through.

PR [#1180]'s 329-line `test/project-trust.test.ts` is not adopted as a file.
It adds a third copy of the `makePi` extension harness and drives the real factory end to end; the composition-root tests below observe the same effects through the root's own IO with the existing harness, and the factory unit tests cover the spawn doors and the relocated `cwd`.
Its exclusion and mid-session cases map onto step 4's exclusion pin and the snapshot design (each spawn builds a fresh snapshot).

## Invariants at risk

| Invariant                                                                                                | Constituency                                   | Pinned by                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The assembly factory stays policy-free; exclusion policy reaches it as a ready-made settings view (#696) | maintainers; `excludedExtensionPackages` users | `create-subagent-session.test.ts` `gives the resource loader the derived settings view, not the session's own` (stub IO, asserts identity of the views) |
| Children of a trusted parent inherit project extensions, skills, and settings as before                  | every trusted-project user                     | step 4's trusted composition-root case (real SDK objects) and the trusted factory case                                                                  |
| Mutable parent state is frozen at spawn (principle 6)                                                    | queued and resumed children                    | step 3's `buildParentSnapshot` tests; the snapshot is built per spawn in `SubagentRuntime.buildSnapshot`                                                |
| The exclusion view never forwards writes to the user's settings                                          | everyone                                       | `package-exclusions.test.ts` `discards writes…` (unchanged)                                                                                             |

## TDD Order

Every step ends with `pnpm --filter @gotgenes/pi-subagents exec vitest run && pnpm --filter @gotgenes/pi-subagents run check`.
Load `code-design` and `testing` before step 1.

1. **`refactor(pi-subagents): require the child resource loader's settings manager`.**
   Make `ResourceLoaderOptions.settingsManager` required and replace its "defaults to the ambient ones when absent" doc with what it is ("Settings the loader resolves packages from — the child's derived view").
   This prepares the fail-open the trust fix would otherwise leave on the loader seam (Tidy-First assessor, Recommended).
   Type-only: no new test.
   Verify by mutation: delete `settingsManager: loaderSettings` from the `createResourceLoader` call in `createSubagentSession`; `pnpm run check` must fail; restore.

2. **`refactor(pi-subagents): expose the parent's project trust on SessionContext`.**
   Add `isProjectTrusted(): boolean` to `SessionContext` and delete the orphaned duplicate JSDoc directly above it.
   Add `isProjectTrusted: () => true` to the typed literals in `test/runtime.test.ts`, `test/service/service-adapter.test.ts`, and `test/session/context.test.ts` (missing-property errors without them), and `isProjectTrusted: vi.fn(() => true)` to `makeSessionStartCtx` in `test/composition-root.test.ts` and `makeHeadlessCtx` in `test/print-mode.test.ts` (`as any`, so tsc is silent, but step 3's spawns call the method).
   No consumer reads the member yet: type-only, no new test, verified by `pnpm run check`.

3. **`refactor(pi-subagents): capture the parent's project trust in the spawn snapshot`.**
   Add `projectTrusted: boolean` to `ParentSnapshot` and set it in `buildParentSnapshot` from `ctx.isProjectTrusted()`; add `projectTrusted: true` to `STUB_SNAPSHOT`.
   In `test/lifecycle/parent-snapshot.test.ts`, give `makeCtx` `isProjectTrusted: () => true` (it casts to `ExtensionContext`, so tsc will not flag it, but every `buildParentSnapshot` test throws without it) and add a `describe("project trust")` with one test per value: a `true` context yields `projectTrusted: true`, a `false` context yields `false`.
   In `test/composition-root.test.ts`, open `describe("composition root: child project trust")` with a test that fires `session_start` with a context whose `isProjectTrusted` is reassigned to `() => false` (the fixture is `as any`; this replaces the Tidy-First Optional of an options-object `makeSessionStartCtx`), spawns, and asserts the captured `params.snapshot.projectTrusted` is `false`.
   No code reads the field yet, so it is `refactor:`, not `fix:`.
   Killing mutation: make `buildParentSnapshot` set `projectTrusted: true` unconditionally; the `false` unit test and the composition-root test must fail.
   Trailer (final paragraph): `Co-authored-by: Andrei Efimov <andrei.efimov@jetbrains.com>`.

4. **`fix(pi-subagents)!: keep an untrusted project's extensions, skills, and settings out of child sessions`.**
   Add `ChildSettingsOptions`, change `SessionFactoryIO.createSettingsManager` to `(cwd, agentDir, options: ChildSettingsOptions)`, pass `{ projectTrusted: snapshot.projectTrusted }` from `createSubagentSession`, and forward `options` in `src/index.ts`.
   Tests, written red first:
   - `create-subagent-session.test.ts`: update the exact assertion at line ~104 to `("/tmp/worktree", "/mock/agent-dir", { projectTrusted: true })`.
     Add `describe("createSubagentSession — project trust")` using the file's `defaultDeps()`: an untrusted snapshot passes `{ projectTrusted: false }`; a trusted one passes `{ projectTrusted: true }`; an untrusted snapshot with `cwd: "/tmp/worktree"` passes `("/tmp/worktree", "/mock/agent-dir", { projectTrusted: false })`.
   - `composition-root.test.ts`, in the step-3 describe, with real temporary directories (`test/helpers/tmp-settings-dirs.ts`'s `createSettingsDirs` fits the global/project pair): the project holds `.pi/settings.json` (`{ "theme": "dark" }`), `.pi/extensions/project-ext.ts` (`export default function () {}`), `.pi/skills/project-pi-skill/SKILL.md`, and `.agents/skills/project-agents-skill/SKILL.md`; the agent dir holds `settings.json` (`{ "theme": "solarized" }`) and `skills/global-skill/SKILL.md`.
     Capture the root's `deps` (as `captureSessionFactoryIO` does), then compose `deps.io.createSettingsManager(projectDir, agentDir, { projectTrusted })` → `deps.io.createLoaderSettingsManager(…)` → `deps.io.createResourceLoader({ cwd: projectDir, agentDir, settingsManager })` → `await loader.reload()`.
     (a) Untrusted: `isProjectTrusted()` is `false`, `getProjectSettings()` equals `{}`, no loaded extension path ends in `project-ext.ts`, and neither project skill name is loaded.
     (b) Trusted control: `getProjectSettings()` equals `{ theme: "dark" }`, `project-ext.ts` is loaded, and both project skills are loaded — this proves the fixture is well formed, so (a) cannot pass vacuously.
     Skill assertions use `not.toContain`/`toContain` with a comment: the host's user-level `~/.agents/skills` also loads and varies by machine.
     (c) Exclusion view (an invariant pin, green at Red): with `process.cwd()` spied to a temporary dir whose `.pi/subagents.json` sets `excludedExtensionPackages: ["npm:excluded-pkg"]` (the pattern of the existing `the session factory's inheritance resolver` describe), `createLoaderSettingsManager` over an untrusted session settings returns a different object whose `isProjectTrusted()` is `false`.
   Killing mutations, one per class:
   - factory: pass `{ projectTrusted: true }` instead of the snapshot's value — kills the untrusted and relocated factory tests.
   - root forwarding: revert `index.ts` to `(cwd, dir) => SdkSettingsManager.create(cwd, dir)` (it still compiles) — kills composition-root (a).
   - exclusion view: drop `projectTrusted: parent.isProjectTrusted()` from the root's `fromStorage` options — kills composition-root (c).
   Commit body explains the bypass; final paragraphs:

   ```text
   Refs #1179

   BREAKING CHANGE: In a project the parent session does not trust, child
   sessions no longer load the project's .pi/settings.json, .pi/extensions,
   or project skills (.pi/skills, .agents/skills), and report
   isProjectTrusted() === false to their extensions. Trust the project
   (accept Pi's trust prompt, or launch with --approve) to load them.

   Co-authored-by: Andrei Efimov <andrei.efimov@jetbrains.com>
   ```

   Do not write `Fixes`/`Closes` anywhere in the message; `/ship` closes the issue and PR [#1180].
   Verify the trailer with `git interpret-trailers --parse`.
   Run `pnpm --filter @gotgenes/pi-subagents run verify:public-types` once to confirm the public bundle is untouched.

5. **`docs(pi-subagents): document that children inherit the parent's project trust`.**
   Load `markdown-conventions` (and `mermaid` for the class diagram).
   - `docs/configuration.md`: a `## Project trust in child sessions` section beside `## Model providers in child sessions`, stating the scenario table above in prose, that a relocated workspace inherits the parent's decision rather than resolving its own, and that `.pi/agents/` and `.pi/subagents.json` are read regardless (linking [#1184]).
   - `README.md`: qualify the "Children inherit the parent's skills and extensions" sentence with the parent's project trust and link the new section.
   - `docs/architecture/architecture.md`: the `ParentSnapshot` class box gains `+projectTrusted: boolean` and `+portablePrompt?: string`.
   - `.pi/skills/package-pi-subagents/SKILL.md` `## Upstream assumptions`: a row "A child's `loader.reload()` with no `resolveProjectTrust` keeps the trust its `SettingsManager` was built with, and `SettingsManager.create` defaults it to `true` when omitted" → `packages/coding-agent/src/core/resource-loader.ts` (`reload`); `packages/coding-agent/src/core/settings-manager.ts` (`fromStorageWithPaths`) → "Behavioral-silent: an untrusted parent's children load project extensions again, or every child is untrusted".
   Verify with `pnpm exec rumdl check` on each edited markdown file.
   Before the step, grep `packages/pi-subagents/docs` and `.pi/skills/` for `inherit` near `extension`/`skill` to catch any other sentence the trust qualifier makes stale.

Then dispatch the `pre-completion-reviewer` per the `pre-completion` skill.
Before `/ship`, try the change once for real: in a scratch repo with a `.pi/extensions/` logger, run `pi --no-approve` with this worktree's `packages/pi-subagents` loaded, spawn a subagent, and confirm the extension does not load in the child; repeat with `--approve` as the control.

## Risks and Mitigations

- **Root forwarding silently dropped.**
  `(cwd, dir) => …` still satisfies the three-argument type.
  Mitigation: composition-root case (a) and its named killing mutation.
- **Fixture with malformed project resources makes the untrusted assertions vacuous.**
  Mitigation: the trusted control (b) runs over the same fixture and must load everything.
- **An untrusted parent's child loses a project permission policy that was stricter than global.**
  This is intended: the parent already ignores it, and ADR 0001 (pi-permission-system) loads project content only for a trusted project; the `BREAKING CHANGE:` note names the remediation.
- **Headless runs (`pi -p`) in a project with no saved trust decision resolve untrusted, so their children lose project extensions on upgrade.**
  Mitigation: same note; `--approve` restores them for the run.
- **Host-dependent skills in the composition-root test** (`~/.agents/skills`).
  Mitigation: membership assertions with a comment, per the `testing` skill's weak-assertion rule.

## Open Questions

- Whether `.pi/agents/` and `.pi/subagents.json` are trust boundaries at all: [#1184].

[#1104]: https://github.com/gotgenes/pi-packages/issues/1104
[#1180]: https://github.com/gotgenes/pi-packages/pull/1180
[#1184]: https://github.com/gotgenes/pi-packages/issues/1184
