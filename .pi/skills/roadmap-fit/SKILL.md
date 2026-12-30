---
name: roadmap-fit
description: |
  Load at the moment a session files a GitHub issue: evaluate it against the package's open
  improvement phase and record the operator's disposition in the roadmap's sweep list.
---

# Skill: roadmap-fit

An issue spun off during an improvement phase is evaluated for roadmap fit **when it is filed**, not at phase close.
By phase close it is too late to fold anything in, and a phase-born issue the roadmap never named is archived out of the phase's history entirely.

Filing without scope-creeping stays the correct local move.
This skill carries the issue back up to the roadmap; it never pulls the work into the step under way.

## Before filing

Search for an existing issue or pull request first, open or closed, on this tracker or the upstream one: `gh issue list --state all --search "<terms>"`.
Add to an existing one instead of filing a duplicate.

Repo-level work — build, CI, tooling, cross-package docs — is labeled `scope:repo` rather than with every package's label.
That scope is always asserted (the forms' repo-wide option, or `gh issue create --label scope:repo`), never inferred from the absence of a package.

A gap in how pi-permission-system reads a **path** from bash text is filed only when ADR 0017's freeze admits it: an outside user reported it, or it lets through irreversible loss outside the working tree, spelled as a cooperative model ordinarily would, with the path written in the command itself.
Any other such gap gets an entry in `packages/pi-permission-system/docs/known-limits.md` instead of an issue, and is not added to the change under way.
Run the entry's example through the gate first.

## Step 1: Resolve the package and detect an open phase

Take the package from the new issue's `pkg:*` label.
With no label, use the package the session is working in (the plan's package).
An issue carrying two `pkg:*` labels gets a disposition in each package that has an open phase.

An open phase is the presence of its roadmap file, so check for one per resolved package:

```bash
grep -n '^# Phase' packages/<PKG>/docs/architecture/roadmap.md
```

No such file, or no resolvable package, means there is no open phase.
Stop here — record nothing and say nothing further.
Most sessions exit at this step.

## Step 2: Propose a disposition, then ask

Read the roadmap's steps, pick the disposition that fits, and state a one-sentence rationale.

| Disposition                               | When it applies                                                                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Folds into an existing step (name it)     | The same defect class as a step, that step's own residual, or it consumes something the step produces |
| Becomes a new step in this phase          | It is the foundation another step needs, or a peer-sized piece of the phase's spine                   |
| Deferred to a later phase, with rationale | Real roadmap work that does not fit this phase's budget or spine                                      |
| Out of scope for the roadmap              | A feature or bug unrelated to the phase's cause                                                       |

A step is identified by its issue number and the section order is the working sequence, so "becomes a new step" carries no ordinal to assign.
The decision is purely **where in the section order** the step goes — name the step it follows.

Put the proposal to the operator with `ask_user`: all four as options, yours marked `recommended: true` with the rationale in its description.
The sweep list is user-decided by convention, and two of the four change the phase's scope.
Do not skip the gate because "defer" looks obvious — a self-recorded defer is the failure this skill exists to prevent.

Recording a fold-in is not authorization to implement it now.
The work still happens under the filed issue, on its own schedule.

## Step 3: Record the disposition

Append a bullet to the `### Open-issue sweep dispositions` subsection of `roadmap.md`, inside `## Findings (planned <date>)`.
Create that subsection at the end of `## Findings` if the roadmap has none.
The list must stay in that file: `/finish-phase` moves the file wholesale to `history/phase-N-<slug>.md`, so a disposition recorded anywhere else is orphaned at archive time.

```markdown
- [#N] — filed by <[#M]'s planning | [#M]'s implementation | the #X retrospective>; <disposition>.
  <One or two sentences of rationale.>
```

Add the matching `[#N]:` reference definition at the end of `roadmap.md` — the file uses reference-style issue links, and a bare `[#N]` renders as literal text.

A fold-in also edits the named step: its heading gains the issue as a suffix (`### [#610] Title (with [#753])`), and its `Target:`/`Outcome:` gain the added scope.
The step keeps leading with its primary issue, which is what `/tdd-plan`'s `✅`-mark verification counts.
When the disposition narrows a step that has already **shipped**, edit that step's `Outcome:` to match what landed rather than reopening the step.

## Step 4: Commit it separately

```bash
git add packages/<PKG>/docs/architecture/roadmap.md
git commit -m "docs(<PKG>): disposition #N against Phase N"
```

Keep it out of the session's own commits — it is roadmap bookkeeping, not part of the change under way.
