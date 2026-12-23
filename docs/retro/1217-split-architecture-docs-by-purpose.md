---
issue: 1217
issue_title: "Split the architecture docs by purpose, and stop burying constraints in the module tree"
---

# Retro: #1217 — Split the architecture docs by purpose, and stop burying constraints in the module tree

## Stage: Planning (2026-12-22T17:39:08Z)

### Session summary

Filed the issue out of a design conversation with the operator and planned it in two parts: the roadmap and phase tables move to their own files, then the `pi-permission-system` module tree shrinks to one line per file while its rules move to source comments or `constraints.md`.
The roadmap move was prototyped on a copy and reproduces today's checker report exactly.

### Observations

- No `ask_user` gate: the issue is operator-authored and its shape was settled in conversation (one issue rather than two or three, subagents for the per-module work).
- Issue #942 is why the tree holds rules: it moved mechanism prose out of the package skill into tree entries.
  Twelve skill lines still point at those entries and have to move with the content.
- `./scripts/roadmap-check.mjs` already exits 1, for five landed steps with no scores.
  The plan reads the issue's "passes" as "the same report before and after".
- The Tidy-First assessor found two holes in the design.
  Link definitions at the end of `roadmap.md` would silence the release-batch warning (confirmed on the prototype), and a malformed `roadmap.md` would have read as no open phase.
- The first run of that confirmation was invalid: through the `/tmp` symlink the script's main guard never fires, so it printed nothing and `grep -c` said 0.
  Run a copied script through `/private/tmp`.
- `rumdl` cannot enforce the entry length: `code-block-line-length` does nothing while `line-length = 0`, and a nested `.rumdl.toml` is ignored.
  Hence a small script.
- The pilot on `logging/` found all ten labelled rules already in source, and mutating one (mask before cap) failed its test.
  One directory is not evidence for the other eleven.
- Batches are sized by source bytes, not by tree text, so there are five rather than the four discussed before planning.
- Commit nothing while a subagent is editing: the pre-commit hooks stash unstaged changes.

#### Deferred tidyings

- `scripts/roadmap/parse-roadmap.mjs`, `scripts/roadmap/validate-roadmap.mjs`, `scripts/roadmap/step-references.mjs`: support for ordinal step headings is reachable from no live document.

## Stage: Implementation — TDD (2026-12-23T04:07:30Z)

### Session summary

All ten plan steps landed: the roadmap and phase tables have their own files, the `pi-permission-system` module tree is one line per file, and its rules live in source comments or `constraints.md`.
`architecture.md` went from 394,017 to 125,189 bytes.
Tests grew by 17 in `pi-permission-system` (7,758 to 7,775) and 15 at the repo root.

### Observations

- All 115 labelled passages have a row in the ledger.
  The ledger holds 765 rows, because one passage often held several rules and the agents also gave unlabelled rules a row.
  That put about 700 `Constraint:` labels in source, far more than the 115 the plan pictured; whether that many dilutes the label is a question for the retro.
- The brief asked each agent for a killing mutation per claimed test, which let the main session prove 551 of them in throwaway copies of the package.
  549 were killed; the two survivors became "nothing yet".
  The pilot in the plan had mutated one rule of ten in `logging/`, and more of those turned out to have no test.
- Checking unenforced rules against the full suite corrected three "nothing yet" claims made from reading alone.
- 22 rules in the old tree were contradicted by the code.
  Two are defects, filed as #1218 (a `skill` deny does not gate a `read` of the skill's files) and #1219 (an unrecognized self-protection value can be auto-approved); both were reproduced through the real extension.
  A few source comments the agents found inaccurate are still uncorrected, such as the claim in `token-collection.ts` that no collector emits a flag; the ledger's "contradicted" rows name them.
- Deviations from the plan: the ledger has a `README.md`; `constraints.md` and the ADR notes landed ahead of the batches, and the tree itself after them, rather than batch by batch; the append rule is enforced by ESLint rather than a test.
- Parallel tool calls raced twice: a commit ran beside the formatter it depended on, and a `git status` beside an edit.
- An operator denial moved scratch scripts off `~/.cache`; they ran from stdin or `$TMPDIR` instead.
  An empty `~/.cache/issue-1217` directory is left over.
- Live check: `./scripts/roadmap-check.mjs`, the module-tree check, and the archive recipe were each run against the real documents.
  No package behavior changed, so no Pi session was run.
- Pre-completion reviewer: WARN, twice, with no blocking failures.
  Round 1 found seven documentation and lint-guard gaps, all addressed; round 2 confirmed five and asked for two more edits.
  Those two landed in "docs: stage every archive edit before the phase-close commit (#1217)", which has not been reviewed.
