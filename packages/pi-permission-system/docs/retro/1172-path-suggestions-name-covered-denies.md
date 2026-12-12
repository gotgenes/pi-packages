---
issue: 1172
issue_title: "pi-permission-system: path-family session suggestions say when they cover a config deny"
---

# Retro: #1172 — pi-permission-system: path-family session suggestions say when they cover a config deny

## Stage: Planning (2026-12-12T01:21:12Z)

### Session summary

Planned the path-family half of ADR 0016 §7's deny-aware suggestions in seven steps.
The policy probe takes a session pattern's spellings, adding a cwd-relative spelling, and folds a bare family; a new `PathSessionSuggester` feeds the four path gates and the per-tool path branch; the authorizer suffixes the labels it builds from a local `coveredDenies` fact.
No follow-up issues were filed.

### Observations

- Measured with a disposable spike through `createInMemoryGlobalManager`: the #1120 probe catches absolute, `~`, external-directory, and per-tool denies.
  It misses a cwd-relative deny (`src/secrets/*`), which really denies the absolute access through `PermissionResolver.resolve`, and every wildcard-led deny (`*.env`, the shape `docs/configuration.md` uses).
  It also returns nothing for a bare-family query, because sugar expansion leaves no bare rule.
- Operator decisions:
  - probe reach is option B (add the grant's cwd-relative spelling; a relative spelling probes only relative deny values, judged after home expansion); the glob-intersection option C was declined, leaving `*.env` under a subdirectory grant as the accepted residual;
  - the both-directions row (#813) names the family denies and keeps the proven row's patterns (`widenGrant`'s "surface, never pattern").
- Classified as not breaking (`feat:`): only the offered session option narrows, matching #1120's bash half and the roadmap's `Commit type`.
  This classification was not put to the operator at the gate; raise it before `/tdd-plan` if it is wrong.
- The forwarded wire carries no `sessionLabel`, so bash's suggestion label already does not reach a serving dialog; the path half keeps that residual rather than adding a wire field.
- Adopted tidyings from the assessor:
  - the `spellings` signature move as its own step;
  - an options bag for `describePathGate`/`describeExternalDirectoryGate` (4 edits);
  - the suggester seam landed first with no coverage;
  - `bash-path.ts` swaps its `normalizer` (used only for `approvalPatternsFor`) for a required suggester;
  - a shared `makeDenyCoverage` fixture.
- The assessor also caught that `cwdRelativePolicyValues` resolves a relative value against `process.cwd()`; `approvalPatternSpellings` guards on `isAbsolute`.
- `docs/architecture/architecture.md`'s `### Release batches` list is missing #1172 and #1174; step 7 adds #1172.

#### Deferred tidyings

- `src/policy/permission-resolver.ts`: `resolve` and `denyPatternsCoveredBy` each fold a bare family with different combiners; a shared helper was rejected as the wrong abstraction for two uses.

## Stage: Implementation — TDD (2026-12-12T19:48:31Z)

### Session summary

All 7 planned steps landed: four `refactor:` preparations (the `spellings` signature, the extractors options bag, the `PathSessionSuggester` seam, the policy spelling filter and family fold, and the label builders), the `feat:` wiring, and the docs, plus one docs fix-up from the reviewer.
A path session suggestion that would cover a config deny now grants the exact path, and the dialog names the deny on each width's row.
The `pi-permission-system` suite went from 7038 to 7082 passing tests (+44).

### Observations

- Deviations from the plan:
  - `ToolPathAccess` keeps `approvalPatterns` and gains an optional `coveredDenies` (the proven list) rather than carrying the whole suggestion, so the existing `pathAccessFor` fixtures stayed valid.
  - The pipeline test also asserts the per-tool descriptor's label: no planned test pinned the pipeline handing `coveredDenies` to the per-tool gate, and the mutation that drops it would otherwise have survived.
  - `makeDenyCoverage`'s table type had to be `Partial<Record<…>>`; ESLint's `no-unnecessary-condition` rejected `?.`/`??` on a plain `Record` index.
- Step 6's implementation went in before its tests, so the Red step never ran for them; a nine-mutation battery (plus one for `tool.ts`) killed every predicted class.
  `family = proven` also killed the gate tests asserting `family: []`, which was stronger than predicted.
- Every step 1–5 mutation killed exactly its predicted test.
- A peer worktree session (`issue-1179`) wrote the shared `/tmp/test.log` during the baseline, so the first baseline log showed that worktree's paths; all later runs used `/tmp/t1172-*` names.
- The live check is the composition-root test, which boots the real extension and drives the `select` fallback with a relative deny; a TUI trial in a fresh Pi session was not run.
- Pre-completion reviewer: round 1 WARN, then PASS on the delta.
  - Round 1 found a stale "Path … suggestions are not checked yet" sentence and a both-directions example whose config could not raise the read ask (no `path_read` rule, so `path.ts` returns `null`); both were fixed in the docs fix-up.
  - It also re-derived a label-only false positive: a deny that a later rule shadows only under the other spelling (absolute versus cwd-relative) is still reported, which narrows the grant needlessly.
    It is documented as a residual in `docs/session-approvals.md` rather than filed.
  - Further misses it enumerated, none widening a grant: a `./`-led relative deny, and a `../`-led relative deny under a grant outside the cwd.
