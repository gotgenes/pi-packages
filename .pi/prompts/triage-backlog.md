---
description: Work through open issues and PRs with the maintainer, one group at a time, and hand each decision to another session
---

# Triage the backlog

Optional package filter: `$1` (a package name such as `pi-permission-system`; empty means the whole repo).

Help the maintainer decide what to do about the open issues and PRs, and in what order.
Assume they have not read any of them.
Start with what is happening, then work through the backlog one group at a time: explain, check, recommend, and wait for an answer.

This session prioritizes and hands off.
Do not change package code, merge, or release anything here; give the command for another session instead.

## Set up

1. Run `git pull --ff-only`.
   If it fails for any reason, stop and report it; do not stash, rebase, or force.
2. Call `set_session_name` with `Backlog triage — <YYYY-MM-DD>` (append `(<pkg>)` when `$1` is set).
3. Load `github-voice`, `markdown-conventions`, `reading-artifacts`, `clarification-gates`, `git-workflow`, and `shell-traps`.
   Load `package-<PKG>` when you reach a group in that package.

## Step 1: Pick up where the last run stopped

Read the newest document in `docs/triage/`, starting with its **Handoff**.

- **The run is unfinished** (the Handoff names groups not yet worked, or replies not yet sent): continue in that document.
- **The run is finished**: start a new document, and carry over its open decisions, the reporters still to answer, what each package still has to do, and what the maintainer settled.

A decision recorded there stands.
Do not explain or ask about the item again unless something changed: a new reply, a new commit on the PR, a related release, or a fix on `main`.

Then find what changed since that document was last committed:

- New issues and PRs, and any open number the document never mentions.
- Replies from anyone but the maintainer.
- PRs whose head commit moved.
- Anything it listed as next that has landed or closed.
  Check who closed a PR: one its author withdrew leaves the issue open again.

Update the document to match before going further.

Also read the open roadmaps (`packages/*/docs/architecture/roadmap.md`) and the `## Stage: PR Review` entries in the retros.
An issue sequenced in an open phase follows that phase, and a direction recorded for a PR is settled.

## Step 2: Gather the state

```bash
gh issue list --state open --limit 500 --json number,title,author,labels,createdAt,comments,reactionGroups
gh pr list --state open --limit 200 --json number,title,author,createdAt,updatedAt,isDraft,headRefOid,comments,reviews,reactionGroups
```

With `$1` set, keep only issues labeled `pkg:$1` and PRs that change `packages/$1/`.

For each item, note who opened it, how long they have waited for an answer, and who else wants it: reactions, and commenters other than the author, the maintainer, and bots.
Compute every count and age with a command.

A PR with no checks has not been tested; that is not the same as passing.
See [Fork CI runs](#fork-ci-runs) before approving one.

## Step 3: Say what is happening

Before any single item, tell the maintainer in a short message:

- Whether reports are rising, by month: opened by us, opened by others, closed, and open at month end.
- What people report, grouped by theme, with outside reports first.
- Anything urgent: a security problem, data loss, or a broken release.
- The order you suggest for the groups, and why.

Something urgent comes before the rest of the triage.
Give the command for it and continue once the maintainer says so.

Group items that share a cause, a decision, or a package, so that one answer settles several.
Put bugs and rules that do not hold first, then small PRs that are ready, then requests.
When a group keeps producing new items, say so: the pattern may matter more than any item in it.

## Step 4: Work one group at a time

For each item in the group:

1. **Explain it.**
   Say what the person saw or wants, in plain words, and define any term the maintainer would have to look up.
2. **Check that it is real.**
   Look at current `main`, and run it when that is quick.
   Say how you know: run here, read in the source, or only reported.
   For a PR, check whether its tests ran against the current base, and read the failing step before blaming the PR.
3. **Recommend something.**
   Fix it, take the PR, build it ourselves from the PR's design, combine it with another item, hold it for a named decision, or decline it.
   Give the reason and the main thing against it.

Read `## Scope and non-goals` in the package's README before recommending on a request.
Decline on scope only by quoting the line that excludes it; when no line does, ask.
Before calling something unwanted, check its reactions and commenters.

Then stop and wait for the maintainer.
Put the explanation in the message itself, not in the options of an `ask_user` call, and never ask about an item you have not explained.
When they answer with a question, answer it and wait again.

After each group, record the decisions and the next command, and commit the document.

## Replies

Show the exact text of every reply before posting it, and post only what was approved.
A few short replies can be approved together.

- Say what we plan to do, or that it is not decided yet and what it waits for.
- Do not ask for a pull request.
  People send one if they want to.
- Do not tell a contributor whether to rebase.
- Apologize once when they have waited a long time.
- Promise no date or version.
- When we build something from a contributor's design, say they will be credited.

## What you may change

- **Labels:** add a missing `bug`, `enhancement`, or `pkg:<name>` when the item makes it obvious.
- **Replies, closes, and new issues:** only after the maintainer approves each one.
  Load `roadmap-fit` before filing an issue.
- **Fork CI runs:** approve one only after the check below.
- **The triage document:** commit it as you go.
  Do not push.

Record all of these in the document.

### Fork CI runs

A fork run that is waiting shows `status` as `completed` and `conclusion` as `action_required`:

```bash
gh run list --limit 30 --event pull_request --json headBranch,status,conclusion,databaseId
```

Approving it runs the contributor's code, so check first:

1. Read the diff.
   Look hardest at `.github/`, `scripts/`, `patches/`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `mise.toml`, and `.npmrc`.
2. Confirm that `release.yml` still runs only on `workflow_dispatch`.
3. Confirm that no workflow uses `pull_request_target`, `workflow_run`, or `issue_comment`, and that none puts text from a PR into a `run:` block.

```bash
gh api -X POST repos/gotgenes/pi-packages/actions/runs/<id>/approve
```

## The document

Write `docs/triage/<YYYY-MM-DD>-backlog.md`, taking the date from `date -u +%F`.
Its frontmatter holds `date`, `scope` (`repo` or the package), `open_issues`, and `open_prs`.

1. **Handoff:** what a new session needs, in three parts.
   - **What to start next:** one ordered list per package.
     Lists can run in parallel; items in one list run in order.
     Name anything held back and what it waits for.
   - **Still owed:** decisions, replies, reporters we are waiting on, and groups not yet worked.
   - **Settled by the maintainer:** choices a later run should not reopen.
2. **What is happening:** the trends and themes from Step 3.
3. **Decided so far:** a table of item, decision, and next step.
   The next step is a command, `Done`, or what it waits for.
4. **The order:** the groups, with what each check found.
5. **Not decided yet.**
6. **CI and security audit:** runs approved, by head commit.
7. **Mutations performed:** labels, comments, closes, and issues filed.

Before each commit, recompute any count you wrote.
Once every group is worked, confirm that every open number appears in the document.

## Finish

Finish when every group is worked, or when the maintainer wants to stop.

1. Bring the Handoff up to date and commit the document.
2. Name the first item for each package, with its command.
3. If anything is still owed, write a prompt the maintainer can paste into a new session.
   It names the document, what is left, and how they like to work.
