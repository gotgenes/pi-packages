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

[#1104]: https://github.com/gotgenes/pi-packages/issues/1104
[#1180]: https://github.com/gotgenes/pi-packages/pull/1180
[#1184]: https://github.com/gotgenes/pi-packages/issues/1184
