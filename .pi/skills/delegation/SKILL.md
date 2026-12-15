---
name: delegation
description: |
  Load before dispatching a subagent, editing a `.pi/agents/*.md` definition,
  or reading a subagent's report.
---

# Delegation

## Scope bounds

When delegating lint-fix or refactoring work to a background agent:

- Do not change function semantics (removing comparisons, altering control flow, removing defensive checks).
- Include `pnpm -r run test` as a verification step before reporting completion.

A read-only agent needs a scope bound too — `find /` is read-only and still walks every mounted volume, trips the external-directory permission gate, and can read a stale copy of a dependency.
Bound its searches to the repo, and require fixing a failed pattern before widening its root.

## Reading the report

Check a multi-question report against itself first, and check that each answer cites the implementation rather than a test fixture.
A **count** the report supplies — call sites, occurrences, files matched — is re-derived before it lands in a plan, an ADR, or an issue body.
The report's conclusion can be right while its arithmetic is wrong, and the artifact outlives the dispatch.

When a change creates N artifacts that cross-reference each other, enumerate the edges rather than sampling them.
The same holds for a measurement: hand a reviewer the raw source and a mandate to re-derive, not your tables.
A measurement is also scoped to the commit it was taken at: re-run it after any behavior change rather than defending it, and never re-use a cached baseline whose result depends on filesystem state.

## Project subagents

### Pre-completion reviewer

The `pre-completion-reviewer`'s `model:` frontmatter must use the `provider/id` alias form the Pi CLI/UI accepts (e.g. `anthropic/claude-sonnet-4-6`); an ID absent from the model registry silently falls back to the parent session's model.

### Craftsmanship subagents

`tidy-first-assessor` and `craftsmanship-scout` use the same `provider/id` model-alias rule as the reviewer above.

### Reading Pi's source

A multi-hop trace through the Pi checkout is an `Explore` dispatch with a non-default model; the `code-design` skill's "Reading Pi's own source" section says which model, when to keep the trace inline, and how to cite what it finds.
