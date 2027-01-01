---
description: Execute a package docs/plans/ plan that has no TDD cycle (docs-only, config-only, or prose changes)
---

# Execute a plan (non-TDD)

Argument: `$1` is either a plan path, an issue number, or empty (use the most recently modified plan).

Use this template for plans whose "TDD Order" section says there are no tests to write (docs-only, config-only, or other non-code changes).
For plans with red→green test cycles, use `/tdd-plan` instead.

## Sync with remote (do this first)

Before locating or reading the plan, make sure the working tree is up to date with the remote:

1. Determine the branch: `git branch --show-current`.
2. **Worktree branch** (an `issue-*` branch): run `git fetch origin` and proceed.
   A diverged `origin/main` (a sibling peer landed first) is expected here — do **not** `git pull --ff-only` and stop; the worktree ship flow (`/sync-worktree`) owns rebasing onto `origin/main`.
3. **Trunk** (`main`): run `git pull --ff-only`.
   If it fails for **any** reason — uncommitted changes, divergent history, merge conflict, network error, detached HEAD — stop immediately and report the failure to the user.
   Do not attempt to stash, rebase, force, or otherwise resolve.
   Only proceed once the pull reports a clean fast-forward (or `Already up to date.`).

## Locate the plan

- If `$1` looks like a path, use it.
- If `$1` is a number, find `packages/*/docs/plans/NNNN-*.md` or `docs/plans/NNNN-*.md` matching that integer (issue number or plan number).
- Otherwise, use the newest file across all `packages/*/docs/plans/` and `docs/plans/` (by mtime).

If the plan lives under `packages/<PKG>/docs/plans/`, that determines the target package.
If the plan lives under `docs/plans/`, it is cross-package — load skills for each affected package listed in the plan.

Read the plan in full before doing anything else.
If the plan has a "TDD Order" section with red→green test cycles, stop and tell the user to run `/tdd-plan` instead.

Extract the issue number from the plan filename pattern `NNNN-` or from the plan's frontmatter `issue:` field.
Fetch the issue title via `gh issue view N --json title -q .title` if it is not in the frontmatter.
Call `set_session_name` with name `#N Build — <issue title>` to identify this session in the session selector.

## Load prior session context

Check whether prior sessions have already done work on this issue:

1. Extract the issue number from the plan filename (pattern `NNNN-`) or its frontmatter `issue:` field.
2. Search for an existing retro file: look for `packages/*/docs/retro/NNNN-*.md` and `docs/retro/NNNN-*.md` matching the issue number.
3. If a retro file exists, read it.
4. Use this context to inform your work — it may contain warnings about edge cases, decisions that were already debated, or friction points to avoid repeating.

## Load skills

Before executing the plan, load skills relevant to the change.
Skip any already in this session's context — the trunk flow runs planning, implementation, ship, and retro in one process — but re-load after a compaction, which drops the body while leaving the memory of having read it.

- Load the `package-<PKG>` skill (e.g., `package-pi-permission-system`) for package-specific architecture, priorities, and testing context.
- Load the `code-design` skill if the plan touches code.
- Load the `markdown-conventions` skill if the plan touches markdown or docs.
- Load the `pre-completion` skill — you will use it after the final step to dispatch the quality reviewer.
- Load the `git-workflow` skill before the first commit, and the `edit-tool` skill before a multi-entry `Edit`, a scripted substitution, or a block insertion.
- Load the `shell-traps` skill before the first bash call with a pipeline, loop, heredoc, or scratch directory.

## Verify green baseline

Before making any changes, confirm the starting state is clean:

1. The `typecheck` tool with no `package` — must pass (if the package has TypeScript sources).
2. `pnpm run lint` — must pass.

If any check fails, stop and report to the user.
Do not start from a broken baseline.

## Execute the plan steps

When the plan carries Tidy-First preparatory steps (`refactor:`/`test:` steps naming the friction they prepare), they are ordinary steps here.
Execute them in place, each as its own commit — `/plan-issue` already dispatched the assessor, so run no separate assessment.

For **each** numbered step in the plan's "TDD Order" (or equivalent execution section), in order:

1. **Implement** the change the step describes.
2. **Verify.**
   Run the linters to confirm the change is clean:
   - `pnpm run lint`.
     If it fails, run `pnpm exec biome check --write .` to auto-fix, then re-check.
     Fix all failures — including pre-existing ones unrelated to the current change.
3. **Commit.**
   Use the commit message the plan suggests, or a Conventional Commits message that matches:
   - `docs:` for documentation changes.
   - `feat:` for new behavior.
   - `feat!:` for breaking changes the plan calls out (include a `BREAKING CHANGE:` footer).
   - `fix:` for bug fixes.
   - `style:` for lint/format fixups.

One logical change per commit.
Do not bundle unrelated steps into one commit.

If a step uncovers a problem the plan didn't anticipate, fix it as part of the same commit and note the deviation in the commit body.
If the deviation is large, stop and ask.

Before a decision record narrows or replaces a published contract (an event payload, a wire format, a service method), list that contract's current fields and their stability guarantees.
A field the record never mentions is a field an implementer drops.
When a decision record answers, widens, or reverses an earlier ADR, add a dated entry to that ADR's Status in the same commit, in the pattern it already uses.
Before a decision record's final gate, list the package's issues and pull requests filed since the plan commit; a new report can invalidate a premise every gate assumed.

## Filing an issue mid-implementation

When a step surfaces adjacent work, fold it in as its own commit when it is related and small, and file it when it would widen the change a lot.
Before filing, load the `roadmap-fit` skill and follow it: its duplicate search comes first, and an issue spun off while its package has an open improvement phase gets a recorded disposition at filing time, not at phase close, which is too late to fold anything in.
The skill exits at its first step when no phase is open, and recording a disposition never authorizes implementing the work now.

## After the last step

1. If any `src/` or `test/` files were touched (even tangentially), run the full suite: `pnpm run test`.
   Must be all green.
2. If any `.ts` files were touched, run the type check: the `typecheck` tool with no `package`.
   Must succeed.
3. Run the linter one final time: `pnpm run lint`.
   Commit any fixup as `style:` if you haven't pushed yet.
4. If the issue completes a step in `packages/<PKG>/docs/architecture/roadmap.md`, prefix `✅` on both the step heading and its Mermaid diagram node — a `Landed:` detail line is not a substitute for the `✅`; commit as `docs:`.
   Confirm both landed before committing: `grep -cE '✅.*#<N>\b' packages/<PKG>/docs/architecture/roadmap.md` must report 2 — no lint gate sees a missing `✅`.
   Key it on the issue number, not the step's ordinal: the heading and the node both carry `#<N>` whether the phase identifies its steps by ordinal or by issue.
5. **Do not edit `CHANGELOG.md`** — the release workflow owns it and will generate entries from your Conventional Commit messages on the next release.

## Pre-completion review

Load the `pre-completion` skill and follow the dispatch protocol.
Proceed to "Summarize" only after the reviewer returns PASS or WARN.

## Summarize

Print:

- `git log --oneline <N>` for the commits you just made (N = number of steps).
- One-line summary of what changed.
- Any deviations from the plan.
- Pre-completion reviewer verdict (PASS / WARN / FAIL with one-line summary).

## Write stage notes

Before stopping, persist implementation observations for cross-session continuity:

1. Determine the retro file path: same location as the plan file (single-package → `packages/<PKG>/docs/retro/`; cross-package → `docs/retro/`).
   Use the same `NNNN-<slug>` as the plan file.
   Create the directory if needed.

2. If the retro file does not exist, create it with YAML frontmatter:

   ```yaml
   ---
   issue: N
   issue_title: "<exact title from issue>"
   ---
   ```

   Followed by `# Retro: #N — <issue title>`.

3. Append a stage entry:

   ```markdown
   ## Stage: Implementation — Build (<ISO 8601 timestamp>)

   ### Session summary

   2–3 sentences: what was implemented, how many steps completed, what changed.

   ### Observations

   Note deviations from the plan, unexpected issues, and any decisions made during implementation.
   Include the pre-completion reviewer's verdict (PASS / WARN / FAIL) and any WARN findings.
   If the session was cut short (not all steps completed), note which steps remain.
   ```

4. Commit: `git add <retro-file> && git commit -m "docs(retro): add build stage notes for issue #N"`.

Wrap code identifiers, filenames, and text containing underscores in backticks in the retro file.
Append with the `Edit` tool (or `Write` for a new file), not a shell heredoc.
When appending a new stage to an existing retro, anchor the `Edit` on the file's last line or use `Write` with the full content — the repeated `### Observations` / `### Session summary` headers make header-anchored edits ambiguous.

Stop.
With every reviewer WARN settled, the next step is `/ship <N>` on trunk, or `/sync-worktree <N>` (peer session) then `/ship <N>` at the root on an `issue-<N>-*` branch; with one open, ask the operator how to resolve it instead.
