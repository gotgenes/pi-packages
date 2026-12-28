---
issue: 1238
issue_title: "Add /worktree-pr: review a PR in its own worktree, started from main"
---

# Add `/worktree-pr`: review a PR in its own worktree, started from `main`

## Release Recommendation

**Release:** ship independently

Every file this plan touches sits outside `packages/`, so `/ship` dispatches no release; the issue is in no package roadmap.

## Problem Statement

`/pr-review` runs only from the root checkout and pushes its decision note straight to `main`, so a review cannot run beside other work the way planning can.
The documented override does not help: `/worktree 1093 pr-review` submits a bare `/pr-review`, because `scripts/worktree-new.sh` uses its second argument as the whole command and never adds the number.
`/worktree 42 build-plan`, the example in `.pi/extensions/worktree.ts`, fails the same way.

## Goals

- `/worktree-pr <PR> [issue]` creates a worktree from our `main`, named after the issue the PR addresses, and opens a peer session running `/pr-review <PR>`.
- The PR's linked issue is used when there is exactly one; otherwise the command stops, creates nothing, and says how to name the issue.
- An overridden `/worktree` command receives the issue number.
- `/pr-review` works on an `issue-*` branch: it commits its note without pushing, and it reads the diff before running any of the PR's code.
- `/plan-issue` continues on an `issue-*` branch that already holds a review note.
- `/ship <issue>` lands a branch that holds only a review note, by copying the note onto `main`.

Not breaking for any package.
Two project-local behaviors change: an override now gets the number, and extra words after it are an error where they were silently dropped.

## Non-Goals

- **Reading `Refs #N` from the PR body.**
  A body often mentions several issues (#1136 names five), so only GitHub's closing links count and the operator supplies the rest.
- **Checking whether the PR is open.**
  A closed PR can still be worth reviewing.
- **A general cherry-pick lane in `/ship`.**
  The copy applies only when every changed file is under a `docs/retro/` directory; code still lands by fast-forward.
- **`/sync-worktree`, `scripts/worktree-open.sh`, and `scripts/worktree-rm.sh`.**
  Predicted unchanged: a review-only branch never syncs, and the other two take the issue number the new command already names things by.
- **Issue-mode branch reuse.**
  `/worktree` keeps reusing a branch with the exact name it would create; only `--pr` mode refuses.
- **Sharing `die` and number validation across the three `worktree-*.sh` scripts.**

## Background

- `scripts/worktree-new.sh` creates the branch, worktree, and peer session.
  The extension runs it with `/bin/bash`, which is 3.2 on macOS.
- `.pi/extensions/worktree.ts` registers `/worktree` and `/worktree-open`, and shows only the last line of a failed script's stderr.
  Fallow and ESLint ignore `.pi/**`, and no `typecheck` run covers it, so tests are its only gate.
- `/ship` finds a worktree through an `issue-<N>-*` branch and lands it with `git merge --ff-only`.
- The launcher trusts what it checks out (`pi --approve`, `mise trust`, `pnpm install`), which is why the worktree must never start on a contributor's branch.

## Design Overview

### Launcher

```text
worktree-new.sh <issue> [command]      peer runs /<command> <issue>   (default plan-issue)
worktree-new.sh <issue> ""             bare session
worktree-new.sh --pr <PR> [issue]      peer runs /pr-review <PR>, everything named issue-<issue>
```

In `--pr` mode the script always fetches the PR, so passing an issue number by mistake fails even when the second argument is given:

```bash
pr_urls="$(gh pr view "$pr" --json url,closingIssuesReferences \
  -q '.url, .closingIssuesReferences[].url' 2>/dev/null)" \
  || die "could not fetch PR #$pr via gh (is it a pull request?)"
issue="${3:-}"
[[ -n "$issue" ]] || issue="$(linked_issue "$pr" "$pr_urls")"
```

`linked_issue` keeps the issue URLs under the PR's own repository, because GitHub also lets a PR close an issue elsewhere, and dies unless exactly one remains.
Its message is one line, since the extension shows only the last one:

```text
error: PR #1143 links 0 issues, not one; name the issue: /worktree-pr 1143 <issue> (or /worktree-pr 1143 1143 when there is none)
```

`gh issue view 1143` returns the PR's title, so the PR number works as the issue number and gives a usable branch name.

Constraints the implementation has to respect:

- Run the PR fetch after the existing `command -v gh` and repo-root checks.
- The `issue-<N>-*` branch refusal goes beside the existing-worktree check, before `mkdir -p`, and after it, so an existing worktree still names `scripts/worktree-open.sh`.
- `die` inside `local x="$(f)"` does not stop the script; assign separately.
  Expanding an empty array under `set -u` aborts on bash 3.2, so read only its length until it is known to be non-empty.
- Any new status line needs a `SUMMARY_LINE_PATTERNS` entry in the extension, or it is dropped.
  This design adds none.

### Extension

One function runs a script and reports the outcome; the three handlers keep only their argument checks and opening notice:

```typescript
await runWorktreeScript(pi, ctx, {
  script: CREATE_SCRIPT,
  args: ["--pr", pr, ...(issue ? [issue] : [])],
  timeout: CREATE_TIMEOUT_MS,
  done: `Worktree created to review PR #${pr}.`,
});
```

The two existing handlers word failures differently.
Both take the prefixed form, `<script> failed (exit N): <last line>`, which still names the script when the last line comes from `git` or `pnpm`.

### What happens after the review

| Decision                       | In the peer session                                                           | Then                           |
| ------------------------------ | ----------------------------------------------------------------------------- | ------------------------------ |
| Build our own version          | Commit the note; `/plan-issue <issue>` in the same worktree                   | The normal steps               |
| Take the PR                    | Commit the note; push fixes to the contributor's branch; merge on GitHub      | `/ship <issue>` at the root    |
| Decline                        | Commit the note; close the PR with its comment                                | `/ship <issue>` at the root    |
| Defer, or ask the reporter     | Commit the note; comment on the PR and leave it open                          | `/ship <issue>` at the root    |

On trunk, `/pr-review` keeps pushing its note as it does today.

### `/ship` on a review-only branch

A taken PR always moves `main`, so a note-only branch can never fast-forward after one.
The operator chose copying the note at the root over sending the peer back through `/sync-worktree`.

Detection, run in the worktree lane at the end of step 1; the branch is review-only when the first command prints something and the second prints nothing:

```bash
git diff --name-only "main...$BRANCH"
git diff --name-only "main...$BRANCH" | grep -vE '(^|/)docs/retro/'
```

A new `## Review-only branch` section, placed before `## Constraints` so no numbered section moves (`/ship-no-issue` cites 7, 10, and 11 by number), replaces steps 2 to 12:

1. Read the note and the `docs(pr-review):` subjects in `main..$BRANCH` for the PR number and the decision.
   Stop when the decision is to build our own version: the next step is `/plan-issue $1` in the peer.
   For a taken PR, stop unless `gh api repos/gotgenes/pi-packages/pulls/<PR> --jq .merged` prints `true`.
   For a declined one, stop unless `.state` is `closed`.

2. Follow section 3.

3. `git cherry-pick "main..$BRANCH"`, then `git cherry main "$BRANCH"`: every line must start with `-`.
   On a conflict, `git cherry-pick --abort` and stop.

4. Follow sections 5, 6, and 7.

5. Only for a taken PR: close issue `$1` with section 9's comment rules if it is still open, citing the PR's commits on `main` and crediting its author.
   Then take the candidate packages from the PR's files, and follow section 10 from its second item and section 11:

   ```bash
   gh pr view <PR> --json files -q '.files[].path' | sed -n 's#^packages/\([^/]*\)/.*#\1#p' | sort -u
   ```

   Otherwise release nothing, and close the issue only when the note says to.

6. `scripts/worktree-rm.sh $1`, then `git branch -D "$BRANCH"`.
   `-d` refuses because the copy has a new SHA; item 3's `git cherry` is the proof nothing is lost, and the script without `--force` still refuses a worktree with uncommitted files.

7. Report the landed note, the PR and issue state, and any release.
   `/retro` is optional here.

### Reading the diff first

In `/pr-review`, `## Run the checks yourself` moves after `## Evaluate`, and opens with a gate.
Before checking the branch out, read the whole diff for anything that runs on install or check: `package.json` scripts, `pnpm-workspace.yaml` and the lockfile, `mise.toml`, `prek.toml`, tool and test configs, `scripts/`, `.github/`, and everything under `.pi/`.
If something there is not explained by the PR's purpose, do not run it; put it to the operator.
The Verify gate still comes first: it reproduces the defect with our own test on current `main` and runs nothing from the PR.
The section also gains the `pnpm install` its scratch worktree needs and never mentioned.

### Continuing on an `issue-*` branch

`/plan-issue` and `/pr-review` sync the same way on an `issue-*` branch: `git fetch origin`, then `git merge --ff-only origin/main`.
A fresh branch still moves up to current `main`, as `git pull --ff-only` does today.
When the merge is refused because the branch has its own commits, list what it is missing (`git log --oneline HEAD..origin/main`) and continue; `/sync-worktree` owns the rebase.
Trunk keeps today's stop on any failure.

## Module-Level Changes

- `scripts/worktree-new.sh`: argument parsing, `--pr` mode, `linked_issue`, the branch refusal, and the header comment.
- `.pi/extensions/worktree.ts`: `runWorktreeScript` below the default export, `/worktree-pr`, renamed `CREATE_*` constants, and the header comment.
- `test/worktree/worktree-new.test.mjs` (new): runs the real script against a temporary repo.
- `test/worktree/worktree-commands.test.mjs` (new): drives the handlers with a fake `pi`.
- `.pi/prompts/pr-review.md`: sync section, moved checks section with the diff gate, note keyed to the branch's issue number, and the hand-off per decision without a push on an `issue-*` branch.
  Its Gather-context pointer to checks "per the Verify gate below" names the wrong section; fix it with the move.
- `.pi/prompts/plan-issue.md`: sync section.
- `.pi/prompts/ship.md`: the lane summary at the top, step 0's advice for a peer (a review-only branch goes straight to the root), step 1's detection, and the new section.
- `.pi/skills/worktrees/SKILL.md`: the description's trigger list, the launcher, the override rule, the review flow, and that a peer may merge a PR on GitHub although it never pushes `main`.
- `README.md`: the parallel worktree section and its stage table.
- `AGENTS.md`: the index row for `worktrees`.
- Predicted unchanged: `.pi/prompts/ship-no-issue.md`, because no numbered section of `ship.md` moves.

## Test Impact Analysis

Nothing tests the launcher or the extension today.
The script test uses real `git` in a temporary repo and stub `gh`, `pnpm`, `wezterm`, and `mise` first on `PATH`.
The `gh` stub prints URLs in place of applying `-q`, so the filter itself is covered only by the live run below.

Set `WORKTREE_PARENT`, `WEZTERM_PANE`, and `GIT_CONFIG_GLOBAL=/dev/null` explicitly, and give the repo its own identity: the first two are inherited from a real session, and CI sets no git user.

Measured at planning time:

- A prototype of the script passed 14 cases under `/bin/bash` 3.2; the first launch took 0.4 s.
- Importing `.pi/extensions/worktree.ts` from a root Vitest test works, and `pnpm fallow dead-code` stays green with it.
- The live query prints one issue URL for #1093 and #1222, and none for #1136 and #1143.
- In a scratch repo where `main` had moved, the detection printed nothing for a note-only branch, the fast-forward was impossible, the cherry-pick landed the note, `git cherry` printed one `-` line, and `git branch -d` refused.
- For merged PR #1220, `.merged` is `true` and the package command prints `pi-autoformat`; for declined PR #693, `.merged` is `false` and `.state` is `closed`.

## Invariants at risk

| Invariant                                                     | Pinned by                                             |
| ------------------------------------------------------------- | ----------------------------------------------------- |
| `/worktree <N>` runs `/plan-issue <N>`; `""` opens a bare one | Step 1                                                |
| Creation refuses an existing worktree and names the reopener  | Step 1                                                |
| `/worktree` reuses a branch with the exact name               | Step 1                                                |
| `/worktree` and `/worktree-open` pass the same argv, timeout  | Step 4                                                |
| Code lands only by fast-forward                               | Prose: the detection excludes any non-retro path      |

## TDD Order

1. **Pin the launcher's surviving behavior.**
   Add `test/worktree/worktree-new.test.mjs` with the harness and cases for the default command, the bare session, the existing-worktree refusal, and reuse of an existing branch (give it an extra commit and assert the worktree has it).
   This prepares steps 2 and 3, which both edit an untested script.
   Mutations (predicted): `raw_cmd="plan-issue $issue"` to `raw_cmd="plan-issue"` kills the default case; `$# -ge 2` to `$# -ge 3` kills the bare one; making the `-e "$worktree"` test false kills the refusal; making the `show-ref` test false kills the reuse.
   Commit: `test: pin what worktree-new.sh does today (#1238)`

2. **Give an overridden command its number.**
   Cases: `build-plan`, `/build-plan`, a command with a space, and a third argument.
   Mutations (measured on the prototype):

   | Mutation                             | Kills                                  |
   | ------------------------------------ | -------------------------------------- |
   | Drop `$issue` from the prompt        | default, `build-plan`, `/build-plan`   |
   | Drop the argument-count check        | third argument                         |
   | Drop the whitespace check            | command with a space                   |

   Commit: `fix: pass the issue number to an overridden /worktree command (#1238)`

3. **Add `--pr` mode to the script.**
   Cases: one linked issue, an explicit issue over a linked one, the PR number as the issue, no link, two links, a link in another repository, a number that is not a PR (with an issue given), a non-numeric PR, a non-numeric issue, and an existing `issue-<N>-*` branch under another slug.
   Every refusal also asserts that no worktree and no new branch exist.
   Mutations (measured on the prototype):

   | Mutation                                     | Kills                                  |
   | -------------------------------------------- | -------------------------------------- |
   | `-eq 1` to `-ge 1` in `linked_issue`         | two links                              |
   | `"$repo"/issues/*` to `*/issues/*`           | link in another repository             |
   | `/pr-review $pr` to `/pr-review $issue`      | one link, explicit issue               |
   | Always call `linked_issue`                   | explicit issue, PR number as the issue |
   | Skip the branch refusal                      | existing branch                        |
   | `\|\| die "could not fetch…"` to `\|\| true` | not a PR                               |

   Commit: `feat: let worktree-new.sh start a PR review from main (#1238)`

4. **Pin the extension's two handlers.**
   Add `test/worktree/worktree-commands.test.mjs`: usage warning, argv and timeout, summary lines, the fallback when there are none, and the last stderr line on failure.
   This prepares step 5, which rewrites both handlers.
   Mutation (predicted): drop `...tokens.slice(1)` and the `/worktree 42 build-plan` argv case fails.
   Commit: `test: pin the /worktree and /worktree-open handlers (#1238)`

5. **Extract `runWorktreeScript`.**
   A third handler would be a third copy of the run-and-report code.
   Rename `SCRIPT_REL_PATH` and `TIMEOUT_MS` to `CREATE_*`, and say in the commit body that `/worktree-open` failures now carry the script name.
   Update that one assertion here.
   Commit: `refactor: share one run-and-report function between the worktree commands (#1238)`

6. **Register `/worktree-pr`.**
   Cases: argv with and without an issue, and the usage warning for no argument, a non-numeric argument, and a third argument.
   Mutations (predicted): drop `"--pr"` from the argv and both argv cases fail; drop the length check and the third-argument case fails.
   Commit: `feat: add /worktree-pr to review a PR in its own worktree (#1238)`

7. **Run it for real.**
   No commit.
   `scripts/worktree-new.sh --pr 1143` must refuse.
   With `WEZTERM_PANE` unset and `WORKTREE_PARENT` at a temporary directory, `--pr 1093` must create `issue-1059-*` at `origin/main`'s commit and print the manual start command with `/pr-review 1093`; remove it with `scripts/worktree-rm.sh 1059 --delete-branch` under the same `WORKTREE_PARENT`.
   Pick another PR if #1059 has a branch by then.

8. **Update `/pr-review`.**
   Commit: `docs(prompts): read a PR's diff before running it, and keep the note on a worktree branch (#1238)`

9. **Update `/plan-issue`.**
   Verify in a scratch repo: `git merge --ff-only` moves a fresh branch up, reports nothing to do when only ahead, and refuses when diverged.
   Commit: `docs(prompts): let /plan-issue continue on a branch that holds a review note (#1238)`

10. **Update `/ship`.**
    Re-run the scratch-repo sequence from Test Impact Analysis against the final wording, and check that `ship-no-issue.md`'s section numbers still resolve.
    Commit: `docs(prompts): let /ship land a branch that holds only a review note (#1238)`

11. **Update the `worktrees` skill, `README.md`, and `AGENTS.md`.**
    Commit: `docs: describe reviewing a PR in its own worktree (#1238)`

## Risks and Mitigations

- **A contributor's branch gets checked out as trusted.**
  `gh pr checkout` creates a local branch with the contributor's name, and PR #1136's is `issue-1135-restore-settled-children`.
  The refusal of any existing `issue-<N>-*` branch in `--pr` mode closes this.
- **`/ship` mistakes real work for a review-only branch.**
  One changed file outside `docs/retro/` sends it down the normal lane, and an empty diff does too.
- **`/ship` runs before planning on a "build our own" branch.**
  The section reads the decision first and stops.
- **A running session does not have the new command.**
  Restart Pi or `/reload` at the root before the first `/worktree-pr`.
- **The prompt edits have no automated test.**
  Steps 9 and 10 dry-run the commands they prescribe; the first real `/worktree-pr` review is the end-to-end check, and the Implementation stage note should say it is still owed.

## Open Questions

None.
