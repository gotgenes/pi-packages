---
name: pre-completion
description: |
  Load at the end of `/tdd-plan` or `/build-plan`, after the last implementation step:
  how to dispatch the `pre-completion-reviewer` and act on its PASS / WARN / FAIL.
---

# Skill: pre-completion

Follow these steps in order before moving to "Summarize" and "Write stage notes."

## Step 1: Gather context

Run from the repo root:

```bash
BASE=$(git describe --tags --abbrev=0 2>/dev/null || git rev-list --max-parents=0 HEAD)
git diff --name-only $BASE..HEAD
```

When the last tag predates unrelated already-landed work (this repo batches releases — `refactor:`/`test:`/`build:` commits don't tag), `$BASE..HEAD` over-scopes to sibling issues' shipped files.
Scope to the issue's own commits instead — anchor on the plan commit (`docs: plan … (#N)`): `git diff --name-only <plan-commit>^..HEAD`.

Note:

- The list of modified files.
- The issue number (from the plan frontmatter `issue:` field or the plan filename pattern `NNNN-`).
- The plan file path (`docs/plans/NNNN-*.md` or `packages/*/docs/plans/NNNN-*.md` matching the issue number; may be absent for unplanned work).

Do not pass a base ref: the reviewer derives it from the issue number, so no SHA is copied by hand.

## Step 2: Dispatch the reviewer

Dispatch the `pre-completion-reviewer` subagent via the `subagent` tool:

- `subagent_type`: `"pre-completion-reviewer"`
- `description`: `"Pre-completion review for issue #N"`
- `prompt`: include the issue number, the modified-files list from Step 1, and the plan file path.

Example prompt to pass:

```text
Review issue #236.
Plan file: docs/plans/0236-pre-completion-reviewer.md
Modified files since last tag:
  .pi/agents/pre-completion-reviewer.md
  .pi/skills/pre-completion/SKILL.md
  .pi/prompts/tdd-plan.md
  .pi/prompts/build-plan.md
  AGENTS.md
```

When the change removes or narrows a guard, add a re-derivation mandate to the prompt: name the invariants to verify, and require the reviewer to enumerate its own candidate inputs rather than check the ones the tests already cover.

Wait for the reviewer to complete and return its report before continuing.

## Step 3: Handle the report

If you cannot read an explicit `Overall: PASS|WARN|FAIL` line, treat it as "report not captured" and re-dispatch per Step 2.
Do not proceed to "Summarize" on an uncaptured or banner-only result.

### Overall: PASS

Proceed to the "Summarize" step in the template.
Include the one-line verdict in the stage notes ("Pre-completion reviewer: PASS").

A PASS is scoped to the commit it reviewed.
If substantive commits land afterward — not just the stage-notes commit — re-dispatch before recommending `/ship`.

### Overall: WARN

Proceed to "Summarize."
Include the verdict and WARN findings in the stage notes under a "Reviewer warnings" line.
With a finding open, end the stage by asking the operator (`ask_user`) how to resolve each one, not by naming `/ship` or `/sync-worktree`; name the next command only once every finding is fixed or accepted.
Record each WARN finding as open in the stage notes; the operator settles it, not the implementing session.
When putting a finding to the operator, recommend fixing it if the fix is a single commit; recommending to keep it requires naming the cost.

When a WARN names stale references to a deleted symbol or module, grep the flagged file (and its sibling docs) exhaustively for every instance of that symbol before fixing — fixing only the named instances invites a second WARN round.
When a finding is an input the code mishandles, sweep that input's whole domain (every field or operator, against many values) and fix what turns up before re-dispatching; fixing only the reported example invites another round.
When a finding is a case missing from a list in the docs, replace the list with the property that decides membership, read from the code that decides it, plus examples; adding the named case invites another round.
When no short property is true, claim only the cases you ran.
After fixing WARN findings, re-dispatch scoped to the **delta** — name the new commits and the rounds already reviewed, as the FAIL path does.
A delta dispatch never states the dispatcher's own check results; a reviewer handed "green at <sha>" reports it instead of running its Step 1.

### Overall: FAIL

Stop — do not proceed to "Summarize" or "Write stage notes."
Report the reviewer's "Fix required" block to the user and ask how to proceed:

- **Fix and re-dispatch:** address the listed findings, commit, then repeat from Step 1 of this skill.
- **Skip and proceed:** note in the stage notes that the reviewer returned FAIL and the user chose to proceed anyway, then continue to "Summarize."

Do not proceed automatically — let the user decide.

A finding in code the change never touched is a defect in the **record**, not a regression: correct the ADR or issue text, file or widen the follow-up, and offer that as the fix option.
Scope the next dispatch to the delta — name the new commit and the rounds already reviewed.

## A non-blocking observation can still be the issue's own defect

The reviewer scopes findings against the plan, so "matches the plan's scoping, not a defect" is a claim about the plan, not about the issue.
Check each non-blocking observation against the issue's reported symptom before accepting it.
