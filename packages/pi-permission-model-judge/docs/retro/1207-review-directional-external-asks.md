---
issue: 1207
issue_title: "pi-permission-model-judge: proven reads and writes outside the working directory are never reviewed"
---

# Retro: #1207 — pi-permission-model-judge: proven reads and writes outside the working directory are never reviewed

## Stage: Planning (2026-12-22T04:23:55Z)

### Session summary

Confirmed the issue's diagnosis in `src/typo-reviewer.ts` and in the two `pi-permission-system` gates that pick the surface.
Settled the design with the operator, ran it as a disposable spike (96 of 96 tests, `tsc` clean, all five step 2 mutations killed), discarded the spike, and wrote a five-step plan.

### Observations

- Operator decisions: a local family rule in the judge, a plain `fix:`, and two extra docs changes (the `cross-extension-api.md` correction and the sibling-checkout note).
- Rejected: exporting `surfaceFamilyOf` (two ordered releases and a breaking peer-floor bump), three literal names (a new suffix would recreate this bug), and `payload.kind` (ADR 0011 limits the payload to presentation).
- The operator's log shows 16 directional asks with a matching path and no decision entry; the issue counted 18 with a different path extraction.
- The operator approved 13 of those 16, so the fix will also send legitimate reads to the model.
  Six of 56 past denials were for paths that exist on disk.
  The operator should exempt their sibling checkouts in their own `typoPatterns`; the plan does not edit that config.
- The featured dropped-prefix pattern matches the bare `development/pi/pi-packages` directory, although the docs call that path exempt.
  This is an open question in the plan, not part of the fix.
- The Tidy First assessor found that `log.review(DECISION_EVENT, record)` does not compile, because `DecisionBase` is an interface; the plan keeps the spread.
- The live check needs a fresh Pi session that loads the judge from this checkout.

## Stage: Implementation — TDD (2026-12-22T04:33:26Z)

### Session summary

Completed all five plan steps: the record refactor, the family rule with its tests, two judge docs commits, and the `cross-extension-api.md` correction.
The judge's suite went from 90 to 95 tests, and the root `check`, `lint`, `test`, and `fallow dead-code` gates pass.

### Observations

- No deviations from the plan; every planned mutation was killed by the tests it named.
- Live check: run with `pi -p --approve` from the repo root.
  A `read` of `~/development/pi/pi-nocd/README.md` was denied with the corrected path, and the review log gained a `model_judge.decision` entry with `surface: "external_directory_read"`.
- Pre-completion reviewer: WARN, with two findings that share one cause.
- Reviewer warnings (open):
  - `candidatePathsOf` tests a forwarded `bash` ask's `value`, which is the command string, as if it were a path, even when `accessIntent` is present.
    This predates the change, but the fix extends it to directional asks.
    Two of the 78 decisions in the operator's log hold a whole command in `path`; both deferred.
  - For the same reason, the new docs sentence saying a path that ends at an exempt directory is exempt does not hold for some forwarded `bash` asks.
