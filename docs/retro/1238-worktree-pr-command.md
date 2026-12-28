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
