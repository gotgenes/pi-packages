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

## Stage: Final Retrospective (2026-12-23T04:16:20Z)

### Session summary

Issue #1217 was filed and planned in one session, then implemented, reviewed twice, shipped, and reviewed here in a second.
`architecture.md` is down to the intended design and a one-line-per-file tree, and the 115 labelled passages it held are in source comments, `constraints.md`, or a ledger row saying why not.
The operator went on to this stage without asking for a release, which was the agent's recommendation.

### Observations

#### What went well

- Each batch agent supplied a killing mutation for every test it said enforced a rule.
  The main session ran all 551 in throwaway copies of the package, in under six minutes, instead of trusting 551 claims made from reading.
  549 held, and the two that did not became "nothing yet".
- Checking prose against code, rule by rule, found defects no test or user had reported: #1218 and #1219.
  Both sat behind a sentence in the module tree that said the opposite.
- The code-token digest settled "comments only" across 194 files for every batch, and the reviewer reached the same answer by its own method.

#### What caused friction

- `rule-unloaded` — two `docs:` commits carried a file inside a package's release scope: a comment in `src/presentation/dialog-renderer.ts` ("docs: account for every module-tree constraint") and a table cell in the `pi-subagents` README ("docs: index completed phases in history/README.md").
  The rule that `docs:` cuts a patch is in `ship.md`, `retro.md`, and the `releasing` skill, none of which `/tdd-plan` loads, and its changelog preview greps only `^(feat|fix)`, so it printed neither.
  The plan had also said nothing would release while listing that README edit.
  Impact: both packages now have a patch pending with nothing in it for a user, found only after the push, and the operator got an extra release question.
- `slip` (self-identified) — a commit was sent in the same message as the formatter it depended on, and the hooks rejected it on the half-formatted files.
  Earlier retros record the same shape with `cp` and `Edit` (`packages/pi-subagents/docs/retro/0912-record-resume-refusal.md`, `packages/pi-permission-system/docs/retro/0609-redirect-target-by-role.md`).
  Impact: one repeated commit.
- `rule-ignored` (mechanism fired) — six bash calls were denied for a package path bound to a variable, a `cd` into a package, or text that only looked like one of those, two of the six in this stage.
  Impact: six repeated calls, no rework.
- `rule-ignored` (mechanism fired) — `ask_user` was blocked for a message whose briefing was only in reasoning.
  Impact: the three questions went out as text instead, and were answered in one line.
- `judgment` — the archive recipe was dry-run on a copy of `roadmap.md` while the original stayed in place, so the package README's link to it never broke.
  The reviewer found the lint failure by running the recipe as written.
  Impact: part of a second review round.
- `judgment` — the plan predicted `tdd-plan.md` and `build-plan.md` unchanged because their roadmap lines name a directory.
  Their `✅` check named an unspecified `<arch-doc>`, which the move left pointing at the wrong file.
  Impact: part of the same review round.
- `judgment` — whole ledgers and roadmap greps were printed into the main session, at up to 50 KB a call, when counts and samples were enough.
  Impact: added friction but no rework.

#### What the operator steered

- `steer:choice`: "Find a better location for this script..", denying a scratch script under `~/.cache/issue-1217/`.
  Its reach was left unstated, and no earlier `steer:choice` records it.

All three gate answers ("1A, 2A, 3A") took the recommendation, so none is a `steer:choice`.

### Diagnostic details

- **Model-performance correlation** — the main session, all five batch agents, and both reviews ran on `anthropic/claude-opus-5-6`.
  The batches needed it: they had to judge whether a comment and a tree entry said the same thing, and they reported 22 contradictions.
- **Feedback-loop gap analysis** — lint, typecheck, and tests ran during the steps.
  What ran too late was `./scripts/release/next-version.sh`, first run after the push.

### Changes made

1. `.pi/skills/git-workflow/SKILL.md`: a comment-only edit under a package's `src/` is `refactor:`, never part of a `docs:` commit.
2. `.pi/prompts/tdd-plan.md`: the changelog preview lists every commit type that releases, scoped to the files that ship.
3. `.pi/prompts/retro.md`: dropped the rationale the `git-workflow` skill now carries.
