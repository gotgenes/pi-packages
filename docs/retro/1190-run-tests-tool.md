---
issue: 1190
issue_title: "Add a project-local tool that runs one Vitest file and reports a compact, unpiped result"
---

# Retro: #1190 — Add a project-local tool that runs one Vitest file and reports a compact, unpiped result

## Stage: Planning (2026-12-22T06:53:20Z)

### Session summary

Planned two project-local tools, `run_tests` and `typecheck`, and a move of `mutate` onto the same reading of a Vitest run.
The operator chose a small custom Vitest reporter shared with `mutate` over the built-in JSON report the issue proposed, and a separate `typecheck` tool over a flag on `run_tests`.
The plan is `docs/plans/1190-run-tests-tool.md`: 12 steps, of which three are Tidy-First moves.

### Observations

- The issue's "one Vitest file" is too narrow: 252 of 557 `vitest run` commands since 2026-12-01 named several files and 121 named none, so `test_paths` is an optional list.
- Reusing `classifyRun` as the issue suggested would have hidden failures.
  In a multi-file run it reports `killed` and never mentions a file that failed to load, and for a hook failure or an unhandled error its reason is `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL`.
  The second case affects `mutate` today, and Step 7 fixes it.
- Three runs exit 0 without testing what was asked: a mistyped package, one mistyped path among good ones, and a `-t` that matches nothing.
  The plan makes each an error.
- Replaying the `mutate` calls recorded in session transcripts was a cheap source of real failures: 292 of 371 still applied to the current tree.
  They were all killed mutations, so they say nothing about the other verdicts.
- The tidy-first assessor recommended moving `vitestInvocation` and changing it to `testPaths` before the switch; both are Steps 1 and 2.
  It also warned that the fixtures must not end in `.test.mjs`, and that a kill must be decided on the failed-test count.
- Rejected: a deny rule on `vitest run` in bash, because spikes and coverage need it.
  The plan's Open Questions say to repeat the survey about a month after landing.
- The prototypes and probe files were removed; the tree held only the plan before the commit.
- No follow-up issues filed.

## Stage: Implementation — TDD (2026-12-22T07:49:33Z)

### Session summary

All 12 plan steps landed, then seven `fix:` commits from five rounds of pre-completion review.
The repo root's own suite went from 334 tests (the plan's measurement) to 397; no package's code or tests changed.
`run_tests` and `typecheck` work in a fresh Pi session, and `mutate` reads its runs through the same code.

### Observations

- Pre-completion reviewer: FAIL, then WARN four times.
  Round 1 found two ways `run_tests` could pass without testing what was asked (a mistyped directory with a trailing slash, and the test name `0`) and one false `killed` when the mutation target is the reporter itself.
  The operator chose to fix everything.
- My fix for the name `0` opened a new false pass: wrapping the name in a group made the invalid pattern `zz)|(` match every test.
  Changing where the group went left another form of it, and only refusing an invalid pattern before the run closed the class.
  Validate first, then transform.
- Rounds 3 to 5 each found another thrown-object field that could crash the reporter, because each fix covered only the reported example.
  A sweep of every field against many value types (522 errors, then 484 varying the stack frame) replaced that loop, and should have come first.
- The last commit, a one-line guard on a stack frame's line number, landed after round 5 and was checked by that sweep and the gates, not by a reviewer.
- Reviewer warning, accepted by the operator: `throw { message: new Error("inner") }` prints the whole inspected error, up to 40 lines.
  Nothing is lost from the report, and the case is rare.
- A `mutate` call made inside `codemode` does not put the outer message in order.
  A `git add` sent beside one staged a live mutation, and only an unrelated hook failure stopped the commit.
  `AGENTS.md` now says so.
- Several Red runs proved nothing because the edit that turned them green was sent in the same message.
  The mutations covered those steps, and one of them showed that dropping `testName` from the `mutate` request was untested.
- Deviations from the plan: `clipLines` stayed private in `run-tests.mjs`, since nothing else uses it, and `count` is shared from `scripts/lib/text.mjs` instead.
  `typecheck` skips pnpm's `$ tsc --noEmit` echo when it looks for a reason.
  Three more skill lines now name the `typecheck` tool.
- Replaying 24 recorded `mutate` calls through the old and the new core gave the same text for 23.
  The other is a crashed worker, which only the new text names.
- Live check: run, through `pi -p` with the real tools.
  It covered passing, failing, and mistyped `run_tests` calls, clean, failing, and unknown-package `typecheck` calls, both tools in one message, and one `mutate` kill.
- This session's own `mutate` was the old version throughout, so restart Pi before relying on the new one.

## Stage: Sync (worktree) (2026-12-22T09:19:52Z)

### Session summary

Root lint and `pnpm fallow dead-code` passed before the rebase, and no review finding is open.
The plan's marker is `**Release:** ship independently`, but every changed file is outside `packages/`, so there is no release to dispatch.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1190--/2026-12-22T06-54-57-906Z_01a29c88-2571-7053-af49-288bc999b038.jsonl` (read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time).

### Observations

- Run `/ship 1190` and the final `/retro` in a Pi session started after the merge, so that it loads `run_tests`, `typecheck`, the new `mutate`, and the edited prompts.
- The live check is recorded in the TDD stage entry.
- The plan's Open Questions ask for the piped-`vitest run` survey to be repeated about a month after landing; no issue tracks it.

## Stage: Final Retrospective (2026-12-22T09:29:52Z)

### Session summary

The root ship fast-forward-merged the 24-commit branch, passed lint, dead-code, and CI, closed the issue, and tore down the worktree; nothing was released.
Across the stages, `run_tests` and `typecheck` were planned, built, and landed, and `mutate` moved onto the same reading of a run.
The cost sat in the TDD stage: five pre-completion rounds took 36 minutes, 07:11 to 07:47 UTC.

### Observations

#### What went well

- Planning used the `mutate` calls recorded in session transcripts as its test corpus.
  Replaying them compared the old and new readings on real failures, and TDD reused the same replay to check the switch.
- The first call to each tool in this retro was also a check of the loaded code, and it found that `mutate` was stale after a reload (below).

#### What caused friction

- `fact` (self-identified) — an in-process reload leaves part of the tooling stale.
  This Pi process started before the merge and gained `run_tests` and `typecheck` without a restart, but its `mutate` still gave the old core's wording for a mistyped test path.
  A probe with Pi's own `jiti` settings showed why: a reload re-reads `.ts` files, while an `.mjs` file the process already imported stays cached.
  `AGENTS.md` says to restart but does not say that a reload is not enough.
  Impact: no rework, but a session in this state looks updated and runs the old `mutate`.
- `judgment` (reviewer-caught) — rounds 3, 4, and 5 each found one more thrown-object field that lost the report, because each fix covered the reported example and nothing else.
  The sweep over every field and many value types ran only after round 4.
  Earlier retros record the same call: `packages/pi-permission-system/docs/retro/0979-heredoc-tail-hoisted.md`, `packages/pi-permission-system/docs/retro/1127-strict-frontmatter-permission-block.md`, `packages/pi-permission-system/docs/retro/1128-wrapper-inner-command-spellings.md`, and `packages/pi-permission-system/docs/retro/1165-domain-vocabulary.md`.
  Impact: three of the seven `fix:` commits and about two extra review rounds.
- `rule-ignored` (self-identified) — in steps 2, 6, and 8 the source edit went out in the same message as the Red run, so no failure was seen before Green.
  Impact: no rework; the mutations covered those steps, and one found an untested `testName`.
  `run_tests` makes Pi run its message in order, so the same message now gives a real Red.
- `rule-ignored` — 23 of the 43 `vitest run` command lines in the TDD session were piped to a filter (a regex count), with the "run Vitest bare" rule loaded.
  Impact: none seen; replacing that rule with a tool is what this issue did.
- `rule-ignored` (caught by the `ask_user` guard) — the gate on the reviewer's FAIL was called with no visible text, right after `clarification-gates` was read.
  Impact: one blocked call, then the briefing went out as text.
- `slip` (self-identified) — two scripted substitutions over several files stopped partway on a pattern that did not match, leaving some files written.
  Impact: one repair script and one rerun.

#### What the operator steered

- Nothing against a recommendation: the planning gate took both recommended options, and the two TDD answers ("A" and "I think that's fine, yes.") accepted what was proposed.

### Diagnostic details

- **Escalation-delay tracking** — review rounds 3 to 5 stayed on one defect class before the approach changed from fixing examples to sweeping the input.

### Changes made

1. `AGENTS.md` (`### Stale in-process extension code`): the old tool runs until a reload or a restart, and a changed `.mjs` file behind `mutate`, `run_tests`, or `typecheck` needs a restart.
2. `.pi/skills/pre-completion/SKILL.md`: a finding about a mishandled input is swept across that input's whole domain before the next review round.
   The operator had declined a related rule in `packages/pi-permission-system/docs/retro/1127-strict-frontmatter-permission-block.md`.
