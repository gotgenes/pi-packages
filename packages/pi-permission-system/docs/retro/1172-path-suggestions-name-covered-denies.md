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
