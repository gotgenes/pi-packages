---
issue: 1179
issue_title: "pi-subagents: child sessions bypass parent project trust"
---

# Retro: #1179 — pi-subagents: child sessions bypass parent project trust

## Stage: Planning (2026-12-12T01:33:12Z)

### Session summary

Planned a fix that captures the parent's `ctx.isProjectTrusted()` in `ParentSnapshot` and passes it to the child's `SdkSettingsManager.create`.
I reproduced the bypass by running third-party PR [#1180]'s integration test, unmodified, against `main` at `8561ae85`.
The 4 untrusted cases failed, the trusted control passed, and all 5 passed once the PR's `src/` diff was applied.
The plan is at `packages/pi-subagents/docs/plans/1179-child-project-trust.md`, and follow-up [#1184] is filed.

### Observations

- The issue and PR [#1180] are both third-party, from @wayfarer-rus.
  The operator chose to adopt the mechanism in-house and close the PR at ship.
  Steps 3 and 4 carry `Co-authored-by: Andrei Efimov <andrei.efimov@jetbrains.com>`, the author identity on the PR's commit.
- Two operator decisions differ from the PR:
  - The trust argument at `SessionFactoryIO.createSettingsManager` is **required** (a local `ChildSettingsOptions`), not the SDK's optional `SettingsManagerCreateOptions`.
  - The fix is `fix(pi-subagents)!:` with a `BREAKING CHANGE:` footer, matching the precedent of `a6c381ad`.
- The Tidy-First assessor caught two things:
  - "Required" only guards the caller.
    A two-parameter root lambda still satisfies the three-parameter type, so the composition-root forwarding test is the only guard on `index.ts`.
  - It recommended making `ResourceLoaderOptions.settingsManager` required too, to close the matching fail-open on the loader seam.
    Accepted as step 1.
- I did not adopt the PR's 329-line `test/project-trust.test.ts`, which would add a third copy of the `makePi` harness.
  Instead, step 4's composition-root tests chain the root's real `createSettingsManager` → `createLoaderSettingsManager` → `createResourceLoader` over temporary `.pi/` directories, with a trusted control so the untrusted case can't pass vacuously.
- Snapshot-at-spawn rather than a live read follows architecture principle 6, and inheriting rather than resolving per directory only ever moves a child from trusted to untrusted, so I did not put either to the operator.
- Related issue [#1104] is left open.
  After this fix, an untrusted parent's children evaluating only global config is the intended behavior, so this plan neither reproduces that report nor closes it.
- The package has no open improvement phase, so `roadmap-fit` exited at step 1 for [#1184].

#### Deferred tidyings

- `src/handlers/lifecycle.ts`: `handleSessionStart(_event, ctx: unknown)` casts to `SessionContext`, so `tsc` never checks Pi's context against the slice.
  It fails closed today.
- `test/composition-root.test.ts` and `test/print-mode.test.ts` carry two diverging copies of the `makePi` extension harness, a candidate for a shared `test/helpers/` harness.
- `test/runtime.test.ts`, `test/service/service-adapter.test.ts`, and `test/session/context.test.ts` each hand-build an identical typed `SessionContext` literal.

## Stage: Implementation — TDD (2026-12-12T04:49:13Z)

### Session summary

I completed all 5 plan steps, each as its own commit: three preparatory `refactor:` commits, the `fix(pi-subagents)!:` commit, and a `docs(pi-subagents):` commit.
The pi-subagents suite went from 2268 tests to 2277 (+9).
The root `test`, `check`, `lint`, and `fallow dead-code` gates are green, and so is `verify:public-types`.

### Observations

- Deviation from the plan: the composition-root exclusion-view test went **red** at Red, not green as the plan predicted.
  It builds its session settings through the root's `createSettingsManager`, which did not forward trust yet.
  The root-forwarding mutation therefore kills two tests (the untrusted-resources case and the exclusion case), and the exclusion-view mutation kills only the exclusion case.
- Every killing mutation reddened exactly the tests the plan named, plus the expected extra above.
  The factory-constant mutation leaves the trusted factory test green, which is expected because that test covers the other equivalence class.
- The loader in the composition-root tests is narrowed with `instanceof DefaultResourceLoader` rather than a cast, because `SessionFactoryIO.createResourceLoader` returns `ResourceLoaderLike`.
- The fix commit puts `BREAKING CHANGE:` before `Refs #1179` and `Co-authored-by:` last, following the most recent precedent in history that carries both a breaking footer and a co-author.
  `next-version.sh` reads it as a major.
- Live check through the real `pi` 1.10.0 CLI, `pi -p --no-session --no-extensions -e packages/pi-subagents`, in a scratch repo whose `.pi/extensions/trust-probe.ts` logs `session_start` with `ctx.isProjectTrusted()` and the session header's `parentSession`.
  It ran once per condition; each run was confirmed to spawn a child.
  - Post-fix `--approve`: the child logged `trusted=true` with a parent session id.
  - Post-fix `--no-approve`: nothing was logged.
  - Pre-fix control (`src/` swapped to `main` at `8561ae85`) with `--no-approve`: the child logged `trusted=true`, so the bypass reproduced through the real CLI.
  - A first attempt that logged without the parent-session marker could not tell parent from child under `--no-extensions`; adding the marker resolved that.
- Pre-completion reviewer: WARN.
  It confirmed independently that no child `SettingsManager`/`DefaultResourceLoader` construction path falls back to Pi's `projectTrusted ?? true`.
- Reviewer warnings:
  - `composition-root.test.ts` `carries an untrusted parent's decision into the spawn snapshot` asserts through `mock.calls[0]` rather than `toHaveBeenCalledWith`.
    I left it, matching the file's sibling `portablePrompt` snapshot tests.
  - The implementation-stage retro entry was still to be written; this entry is it.

## Stage: Sync (worktree) (2026-12-12T22:42:45Z)

### Session summary

Root `pnpm run lint` and `pnpm fallow dead-code` pass, and the branch rebases onto local `main`.
The plan's marker is `**Release:** ship independently`, and the fix commit is breaking, so pi-subagents cuts a major.
At land time, close issue #1179 and also close PR [#1180], whose mechanism shipped under a `Co-authored-by:` trailer; [#1184] is the filed follow-up.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1179--/2026-12-12T01-02-44-951Z_01a267c6-16d6-766b-a42a-97c3f2b50e02.jsonl`.
Read it with `read_session_file({ path: "<path>" })` for message-level verification at land or retro time.

### Observations

- The TDD entry's reviewer WARN (the `mock.calls[0]` assertion) is no longer open.
  At sync the operator chose to fix it, so `test(pi-subagents): assert the spawn snapshot's trust through toHaveBeenCalledWith` rewrites the assertion.
  The rewritten assertion still fails under the `projectTrusted: true` mutation in `buildParentSnapshot`.
- A delta pre-completion review of that commit and the TDD retro commit returned WARN.
  Its only finding was that the TDD entry still called the nit left in place; this entry records the reversal.

[#1104]: https://github.com/gotgenes/pi-packages/issues/1104
[#1180]: https://github.com/gotgenes/pi-packages/pull/1180
[#1184]: https://github.com/gotgenes/pi-packages/issues/1184
