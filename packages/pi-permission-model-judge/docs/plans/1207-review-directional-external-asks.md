---
issue: 1207
issue_title: "pi-permission-model-judge: proven reads and writes outside the working directory are never reviewed"
---

# Review proven reads and writes outside the working directory

## Release Recommendation

**Release:** ship independently

This package has no architecture roadmap and no release-batch membership.
One commit is a one-sentence `docs(pi-permission-system):` correction; it does not need a release of that package to go with this one.

## Problem Statement

The judge reviews an ask only when its surface is exactly `external_directory`.
Since `pi-permission-system` 27.1.0, an ask whose direction is proven arrives as `external_directory_read` or `external_directory_write`, and the bare name means "direction unproven".
The judge therefore defers every proven read and write before it tests `typoPatterns`.
A non-reviewed surface is not logged, so nothing shows the skip.

The operator sees a mistyped `read` path raise the ordinary prompt, while the same path in a `perl` command is denied with the corrected location.

## Goals

- Review asks on the whole `external_directory` surface family: the bare name and its directional members.
- Record the ask's actual surface in the `surface` field of `model_judge.decision`.
- Bring the README, `docs/configuration.md`, and source comments in line with the family.
- Warn in the `typoPatterns` docs that the dropped-prefix pattern also matches real sibling `pi-*` checkouts.
- Correct the sentence in `pi-permission-system`'s `docs/cross-extension-api.md` that says an outside `read` gates on `external_directory`.

This change is **not breaking**, by operator decision.
Some asks that prompted will now be denied without a config edit, and the `surface` field takes three values where the docs promised one.
Both restore the documented contract, and #630 shipped the same kind of widening as a plain `fix:`.

## Non-Goals

- Exporting `surfaceFamilyOf` from `pi-permission-system`.
  The operator chose a local rule: the export would need two ordered releases and a breaking peer-floor bump for a one-line rule.
- Recognizing the ask by `payload.kind`.
  `packages/pi-permission-system/docs/decisions/0011-prompt-presentation-contract.md` says the payload decides presentation only, never policy.
- Reviewing the `path` family, or adding a configurable list of reviewed surfaces.
- Logging asks on surfaces the judge does not review.
- Changing the featured `typoPatterns` in the README, `docs/configuration.md`, and `config/config.example.json`.
- Teaching the judge whether a path exists on disk.
- Bumping the `@gotgenes/pi-permission-system` dev pin or peer floor.
  The rule compares strings and works at the current floor, 27.0.0, which raises only the bare name.

## Background

- `src/typo-reviewer.ts` holds the whole decision.
  `surfaceOf` reads `accessIntent.surface`, then the display `surface`; the callback compares the result to `REVIEWED_SURFACE`; `writeDecision` stamps the same constant on each record.
- `pi-permission-system` picks the surface in two gates.
  `external-directory.ts` uses the tool's identity: `read`, `find`, `grep`, and `ls` prove a read, `write` proves a write, and `edit` proves neither.
  `bash-external-directory.ts` uses the effect of the worst uncovered path.
- A forwarded ask carries the child's tool name as its display `surface` and the gate surface in `accessIntent.surface`, so the two differ.
- `packages/pi-permission-system/docs/decisions/0013-permission-policy-model.md` §4 defines the family, and says a suffix added later is a member by construction.
- The link still returns only `deny` or `defer`, so no `allow` can result from this change.

### Measured effect on the operator's review log

These counts come from a script over the local review log on 2026-12-22, matching each ask's `path`, `decidingPath`, and `externalPaths` against the operator's `typoPatterns`.
The issue counts 18 where this script counts 16; the difference is in how paths were extracted.

| Measure                                                      | Count |
| ------------------------------------------------------------ | ----- |
| Directional asks with a matching path                        | 16    |
| Of those, with a `model_judge.decision` entry                | 0     |
| Of those, eventually approved by the operator                | 13    |
| Of those, denied by the operator with a reason               | 2     |
| Of those, denied because no confirmation was available       | 1     |
| All past judge decisions                                     | 77    |
| Past judge denials                                           | 56    |
| Past judge denials whose path exists on disk at planning     | 6     |

## Design Overview

The reviewed surface becomes a family name, and a private predicate decides membership:

```typescript
/** The surface family this link reviews: the bare name and its directional members. */
const REVIEWED_FAMILY = "external_directory";

function isReviewedSurface(surface: string | undefined): surface is string {
  return (
    surface === REVIEWED_FAMILY ||
    surface?.startsWith(`${REVIEWED_FAMILY}_`) === true
  );
}
```

The callback reads the surface once, guards on it, and puts it on the record it already builds:

```typescript
const surface = surfaceOf(details);
if (!isReviewedSurface(surface)) {
  return { kind: "defer" };
}
// …
const base: DecisionBase = { surface, requestId, path, matchedPattern, modelId };
```

`DecisionBase` gains `surface: string`, and `writeDecision` stops adding it.
`writeDecision` passes `{ ...record }`, not `record`: `AuthorizerLog.review` takes `Record<string, unknown>`, and `DecisionBase` is an interface, so it has no implicit index signature.

### Edge cases

- **Forwarded ask.**
  Display `surface` is `"read"` and `accessIntent.surface` is `external_directory_read`; the gate surface wins and the ask is reviewed (step 2 test).
- **Other families.**
  `path`, `path_read`, and `bash` still defer without a log entry (step 2 test).
- **Lookalike without the separator.**
  `external_directoryish` defers (step 2 test).
- **Lookalike with the separator.**
  An extension tool literally named `external_directory_foo` would be treated as a member.
  This is accepted: its ask is still denied only when a path matches the operator's pattern and the model confirms the typo.
- **Surface undetermined.**
  Neither field is set, so the ask defers as it does today.

## Module-Level Changes

- `packages/pi-permission-model-judge/src/typo-reviewer.ts`
  - `REVIEWED_SURFACE` becomes `REVIEWED_FAMILY`; add `isReviewedSurface` below `writeDecision`, next to `surfaceOf`.
  - `DecisionBase` gains `surface`; the callback and `writeDecision` change as above.
  - Comments: the module header (item 1 and the closing sentence), `writeDecision`'s "or spell the surface differently" clause, and `candidatePathsOf`'s mention of `external_directory` asks, which stays correct as a family name.
- `packages/pi-permission-model-judge/test/typo-reviewer.test.ts`: new cases, and the non-reviewed-surface test becomes an `it.each`.
- `packages/pi-permission-model-judge/README.md`
  - "How it works" item 1 and the "not logged" sentence name the family.
  - The decision-record table gains the missing `surface` row.
  - The intro and "Why" use `external_directory` as the family's name and stay as they are.
- `packages/pi-permission-model-judge/docs/configuration.md`
  - The fail-safe list, the `surface` row ("Always `external_directory`"), and the "not logged at all" sentence name the family.
  - The `typoPatterns` section gains the sibling-checkout note.
- `packages/pi-permission-system/docs/cross-extension-api.md`: in the paragraph under `PromptRequestFacts`, the outside `read` example gates on `"external_directory_read"`.

Predicted unchanged, both confirmed by the Tidy First assessor's read and by a green spike:

- `packages/pi-permission-model-judge/test/fixtures/permission-details.ts`: its overrides already accept `surface` and `accessIntent`, and its default stays in the family.
- `packages/pi-permission-model-judge/test/extension.test.ts`: its `authorize` calls use the default surface, and none asserts on the decision record.

`createTypoReviewer`'s signature does not change, so `src/extension.ts` needs no edit.
The other changed symbols are not exported.

### Sibling-checkout note

The featured dropped-prefix pattern matches every `pi-*` directory under the prefix, so a real sibling checkout reaches the model and can be denied by mistake.
The note says to list those siblings in the lookahead, with this example:

```json
"development/pi/(?!(?:pi-packages|pi-ask)(?:/|$))pi-[^/]+(/|$)"
```

The lookahead ends in `(?:/|$)` rather than `/` so that a path ending at an exempt directory is exempt too.
Checked at planning time:

| Path                                               | Featured pattern | Example pattern |
| -------------------------------------------------- | ---------------- | --------------- |
| `development/pi/pi-nocd/README.md`                 | match            | match           |
| `development/pi/pi-ask/src/a.ts`                   | match            | no match        |
| `development/pi/pi-ask`                            | match            | no match        |
| `development/pi/pi-packages`                       | match            | no match        |
| `development/pi/pi-packages/packages/pi-nocd/a.ts` | no match         | no match        |
| `development/pi/pi-packages-worktrees/issue-1`     | match            | match           |

## Test Impact Analysis

1. The new cases exercise surfaces the suite never built; nothing new becomes testable structurally.
2. The existing "defers a non-external_directory surface" test becomes one row of the `it.each`.
   Its current ask has no path, so a wrongly admitted surface is caught there only by the `no-path` debug entry; each row should carry `TYPO_PATH`.
3. Every other test stays: they pin the bare surface, the candidate order, and the defer reasons.

The flat test list is not reorganized; the assessor judged that a larger diff than the fix.

## Invariants at risk

- **The link never emits `allow`, and every failure defers.**
  Pinned by `records an auth-failed defer without a model call`, `records a model-unresolved defer…`, and `records a defer with the model's defer reason`.
- **Every pattern-matched ask leaves one `model_judge.decision` record.**
  Pinned for the bare surface by `consults the model on a matched path…`; step 2 pins it for both directional surfaces with whole-record assertions.
- **An ask the judge does not review leaves no log entry.**
  Pinned by the `it.each` in step 2, which asserts neither log method is called.
- **No model call without a pattern match.**
  Pinned by `debug-logs a pattern-miss short-circuit…`; the pattern check still follows the surface check.

## TDD Order

The design was run as a disposable spike: 96 of 96 tests passed, `tsc` was clean, and each step 2 mutation gave the result stated.
Step 1's mutation was not run.

1. **`refactor:` carry the ask's surface on the decision record.**
   This is the assessor's preparatory step; it separates the record plumbing from the one behavior change.
   Bind `const surface = surfaceOf(details)`, keep the equality guard, add `surface` to `DecisionBase` and its literal, and make `writeDecision` pass `{ ...record }`.
   Reword `writeDecision`'s doc comment in the same commit.
   No test edits: the existing whole-record assertions pin the field on both the model-called and `auth-failed` records.
   Killing mutation: drop `surface` from the object `writeDecision` logs; the whole-record tests go red.
   Verify with `pnpm --filter @gotgenes/pi-permission-model-judge exec vitest run && pnpm --filter @gotgenes/pi-permission-model-judge run check`.
   Commit: `refactor(pi-permission-model-judge): carry the ask's surface on the decision record`.

2. **`fix:` review the whole family.**
   Red, in `test/typo-reviewer.test.ts`:
   - `it.each` over `external_directory_read` and `external_directory_write`, in the forwarded shape (display `surface: "read"` or `"write"`, gate surface in `accessIntent`).
     Assert the deny verdict, one model call, and the whole `model_judge.decision` record with the actual surface.
   - Turn the non-reviewed-surface test into an `it.each` over `bash`, `path`, `path_read`, and `external_directoryish`, each with `TYPO_PATH`.
     Assert a defer, no model call, and no log entry.
     These rows pass before the fix; they are pins, proven by mutation.

   Green: add `REVIEWED_FAMILY` and `isReviewedSurface`, swap the guard, and reword the module header.
   Killing mutations:

   | Mutation                                                             | Tests it must kill                 |
   | -------------------------------------------------------------------- | ---------------------------------- |
   | Replace the `startsWith` arm with `false`                            | Both directional cases             |
   | Drop the underscore: `startsWith(REVIEWED_FAMILY)`                   | `external_directoryish`            |
   | Guard on `surface === undefined` only                                | All four non-reviewed rows         |
   | Log `{ ...record, surface: REVIEWED_FAMILY }`                        | Both directional cases             |
   | In `surfaceOf`, prefer `details.surface` over `accessIntent.surface` | Both directional cases             |

   Commit: `fix(pi-permission-model-judge): review mistyped paths in proven reads and writes outside the working directory (#1207)`.

3. **`docs:` name the reviewed family in the judge's docs.**
   Update the README and `docs/configuration.md` passages listed above, except the sibling note.
   Commit: `docs(pi-permission-model-judge): name the directional surfaces the judge reviews (#1207)`.

4. **`docs:` add the sibling-checkout note.**
   Commit: `docs(pi-permission-model-judge): show how to exempt sibling checkouts from the dropped-prefix pattern (#1207)`.

5. **`docs:` correct the `pi-permission-system` example.**
   Commit: `docs(pi-permission-system): correct the gate surface of a read outside the working directory (#1207)`.

After step 5, run `pnpm --filter @gotgenes/pi-permission-model-judge run lint` and `pnpm --filter @gotgenes/pi-permission-system run lint:md`.
Then try it live in a fresh Pi session started from the repo root: `read` a mistyped path such as `~/development/pi/pi-nocd/README.md`.
Expect a denial naming the corrected path, and a `model_judge.decision` entry with `surface: "external_directory_read"`.
First confirm that the session loads the judge from this checkout; an installed published copy would show the old behavior.

## Risks and Mitigations

- **More legitimate reads get denied.**
  Most of the newly matched asks in the measured log were ones the operator approved, and the model has denied real paths before.
  Mitigation: the sibling-checkout note, and a denial that carries a reason the agent can act on.
  The operator should also exempt their own siblings in their global config, which this plan does not edit.
- **More model calls in front of prompts.**
  Only pattern-matched asks reach the model; past calls had a median latency of 1,261 ms.
- **The local rule drifts from `pi-permission-system`'s.**
  A new suffix is covered by the prefix.
  A renamed family would make the judge silently defer again, which is the safe direction but the same symptom as this issue.

## Open Questions

- Should the featured dropped-prefix pattern itself use `(?:/|$)` in its lookahead?
  Today it matches the bare `development/pi/pi-packages` directory, although the docs say that path is exempt.
  Left alone here because it changes the recommended config in three files.
