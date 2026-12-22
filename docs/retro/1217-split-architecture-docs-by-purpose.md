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
