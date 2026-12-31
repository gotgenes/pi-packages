---
issue: 1238
issue_title: "Add /worktree-pr: review a PR in its own worktree, started from main"
---

# Retro: #1238 — Add /worktree-pr: review a PR in its own worktree, started from main

## Stage: Planning (2026-12-28T05:42:27Z)

### Session summary

Planned `/worktree-pr` as a `--pr` mode of `scripts/worktree-new.sh` plus a third command in `.pi/extensions/worktree.ts`, with matching edits to `/pr-review`, `/plan-issue`, `/ship`, the `worktrees` skill, and the docs.
The script change was prototyped and its cases and mutations were run before the plan was written; the prototype was deleted.

### Observations

- **Operator decision:** `/ship` lands a review-only branch by cherry-picking the note onto `main`.
  Merging a PR always moves `main`, so a fast-forward can never work after one.
  The rejected alternative was a root pull, then `/sync-worktree` in the peer, then `/ship`.
- **Stated to the operator, no objection:** `/ship` reads the note's decision first, releases and closes only for a taken PR, `--pr` mode refuses an existing `issue-<N>-*` branch, and extra words after a `/worktree` override become an error.
- **Found while prototyping:** with an explicit issue number the script never checked that the first number was a PR, so the plan always fetches the PR.
- **From the Tidy-First assessor:** the branch refusal has to sit beside the existing-worktree check, because the branch-reuse block runs after `mkdir -p` and the fetch.
  All three of its recommendations are steps 1, 4, and 5.
- **Not covered by any test:** the prompt edits, and `gh`'s `-q` filter (the stub prints URLs directly).
  Step 7 runs the filter live; the first real review through `/worktree-pr` is the end-to-end check.

## Stage: Implementation — TDD (2026-12-29T01:42:02Z)

### Session summary

All 11 plan steps are done: `--pr` mode in `scripts/worktree-new.sh`, the `/worktree-pr` command, and the matching changes to `/pr-review`, `/plan-issue`, `/ship`, the `worktrees` skill, and the docs.
Five more commits followed from the pre-completion review.
The root suite went from 412 to 460 tests.

### Observations

- **Deviation:** `/ship` compares a review-only branch with `origin/main`, not local `main` as planned.
  Local `main` can be behind the commit the worktree started from, and the planned comparison then listed upstream code as the branch's own.
- **Deviation:** `/ship` checks the files of every commit instead of the net change, and works on one recorded commit from the check to the branch deletion.
  The planned version let a rename or a reverted commit hide code, and `git branch -D` could delete a commit the peer made while CI ran.
- **Deviation:** the branch refusal ignores case and covers nested names, and `--pr` mode never reaches the branch-reuse code.
  On macOS, git opened `Issue-42-<slug>` under the lowercase name and checked it out.
- **Deviation:** issue and PR numbers with a leading zero are refused.
- **Vacuous test caught by its mutation:** the third-argument case for `/worktree-pr` used a word, so the number check rejected it and the length check was never tested.
- **Edits batched with a commit:** two prompt edits sent in the same message as a `git add -u` landed in the script's commit, which had to be split.
- **Not fixed:** when a worktree directory was deleted by hand but git still has it registered, `git worktree add` fails with git's own message and leaves a new `issue-<N>-*` branch behind.
- **Pre-completion reviewer:** four rounds: FAIL, FAIL on the first fix, WARN, WARN.
- **Reviewer warnings from round 3 (fixed, operator's choice):** both were in the copy step of `/ship`'s `## Review-only branch`.
  - An unfinished multi-commit cherry-pick in the root checkout made the new one refuse to start, and the `--abort` that followed cancelled the old one, which could drop one of its commits from local `main`.
  - A file added with `git add -N` passed the staged-changes check, and the failed copy left git's cherry-pick state behind.
- **Reviewer warning from round 4 (fixed, operator's choice; wording only, so not reviewed again):** the last `STOP` in that step said `main does not have the commits above`, although the cherry-pick had succeeded.
  It happens when `main` changed a line next to the note's edit, so git merges cleanly but the copied change is no longer identical.
  The copy is then an unpushed commit on local `main`, which the message now says.
- **Live check, done:** `scripts/worktree-new.sh --pr 1093` created and removed a real worktree for issue 1059 at `origin/main`, and `/worktree-pr 1143` in a fresh Pi session showed the refusal.
- **Live check, not run:** a whole review through `/worktree-pr`, and a `/ship` of a review-only branch.
  The bash blocks in `/ship` were run in scratch repositories only.

## Stage: Sync (worktree) (2026-12-30T20:41:35Z)

### Session summary

Root lint and `pnpm fallow dead-code` passed before the rebase onto local `main`.
The plan's marker is `**Release:** ship independently`, but no file under `packages/` changed, so there is nothing to release.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1238--/2026-12-28T07-38-41-495Z_01a2bb96-55d6-7011-bdb8-130c37ffe610.jsonl` — read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time.

### Observations

- All reviewer warnings are settled.
- Two live checks have not run: a whole review through `/worktree-pr`, and a `/ship` of a review-only branch.
  Both need a real PR, so the suggestion to the operator was to ship first and use the next PR review as the test.
- Restart Pi or run `/reload` at the root before the first `/worktree-pr`.

## Stage: Final Retrospective (2026-12-31T04:21:48Z)

### Session summary

Planning, TDD, and sync ran in the peer worktree; the root landed the branch by fast-forward, closed the issue, and removed the worktree.
Nothing was released, because no file under `packages/` changed.
The ship waited on CI for most of its length: the run sat in GitHub's queue from 20:54 to 23:41 UTC during an Actions incident, then passed in about two and a half minutes.

### Observations

#### What went well

- The TDD session tested a prompt's shell by reading the fenced blocks out of `.pi/prompts/ship.md` and running them against scratch repositories, so it tested the text an agent will actually paste.
  The reviewer did the same in rounds 2 to 4.
- The planning session prototyped the script and measured its mutations before writing the plan.
  The script had one round of review findings, and none after the fix.

#### What caused friction

- `judgment` (reviewer-caught): the plan put git logic that can delete work into bash blocks inside `/ship`'s prompt, where no test can be committed for it.
  Every finding about behavior in review rounds 2 to 4 was in the block that copies the note.
  The script half of the same change got 48 committed tests, counting those for the extension, and had no findings after round 1.
  The harnesses that exercised the blocks were written four times in the TDD session and again by the reviewer, and none was kept.
  Impact: four review rounds, four follow-up `docs(prompts):` commits, and a next edit to those blocks that starts with no tests.
- `rule-ignored` (self-identified): a `git add -u` and commit went out in the same message as two prompt edits, so the edits landed in the script's commit.
  `AGENTS.md` says never to batch an edit with a call that reads the same file.
  `packages/pi-permission-system/docs/retro/1083-fold-home-prefixed-cd-target.md` and `packages/pi-permission-system/docs/retro/1127-strict-frontmatter-permission-block.md` record the same batching.
  Impact: one reset and re-commit.
- `rule-ignored` (mechanism fired): `ask_user` was blocked once in TDD and once in this ship because the briefing had gone into a thinking block.
  Impact: two blocked calls; both gates went out as chat text.
- `fact` (self-identified): no typecheck covers `.pi/extensions/*.ts`, which the plan said, but nothing says how to check one by hand.
  Impact: three attempts at a temporary `tsconfig.json`; the commit that extracted `runWorktreeScript` landed after the first had failed with `Command "tsc" not found`.
- `other`: GitHub's runner incident held CI for 2 h 47 min, and the network dropped during the wait.
  The agent checked GitHub's status page after the first 10-minute timeout, then watched for another 30 minutes although the incident gave no finish time.
  Impact: about 160 identical `queued` lines, and the operator had to restart the ship twice.

#### What the operator steered

Nothing.
Every gate answer ("A", "Fix both.", "A", and "A" at the ship) took the recommended option, and "Try again." and "We got disconnected again." only resumed the ship.

### Diagnostic details

- **Model-performance correlation:** every assistant turn in the three sessions, the `tidy-first-assessor`, and all four reviewer rounds ran on `anthropic/claude-opus-5-6`.
  The reviewer's findings needed that level of reasoning.
- **Feedback-loop gap analysis:** the gates ran after each step.
  The gap was the prompt's shell: the planning and TDD dry runs covered the expected sequence, and hostile inputs (a rename, a revert, staged files, an unfinished cherry-pick) first came from the reviewer.

### Changes made

1. Filed [#1246]: move the three review-only bash blocks in `.pi/prompts/ship.md` into a script with committed tests.
   It is repo-level work, so no roadmap disposition applies.

[#1246]: https://github.com/gotgenes/pi-packages/issues/1246
