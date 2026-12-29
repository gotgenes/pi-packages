---
issue: 1231
issue_title: "pi-subagents: children get the parent's skills list twice since pi added the <model> prompt section"
---

# Retro: #1231 — pi-subagents: children get the parent's skills list twice since pi added the `<model>` prompt section

## Stage: Planning (2026-12-28T07:42:47Z)

### Session summary

Planned a non-breaking fix that steps over Pi's `<model>` section before looking for `<skills>`, in `packages/pi-subagents/src/session/prompts.ts`.
The defect was reproduced on real transcripts and in a live run with only this extension loaded.
The plan is at `packages/pi-subagents/docs/plans/1231-model-section-tail-anchor.md`, and follow-up [#1239] is filed.

### Observations

- The issue is third-party, from @Nithin745, and the maintainer had already confirmed the direction on it.
  The plan adopts the reporter's mechanism, so step 2 carries a `Co-authored-by:` line.
- The issue misses a second effect: a child in another directory also inherits the parent's `<project_context>`, which is the [#918] defect again.
  The same change fixes it.
- Operator decision: the small fix now, with selecting sections by name filed as [#1239].
  On 380 real parent prompts, selecting by name gave the same inherited text as the prototype.
- The planning gate said the parent and child models matched in every recorded child.
  The live run then showed that a built-in `Explore` child, which runs on Haiku, is told two different models under a Sonnet parent.
- The pinned Pi 1.0.0 renders no `<model>`, so a green suite says nothing about the real section.
  The plan's step 4 is the check that does.
- The planned tests and mutations were run on a prototype, then reverted.
  The tree holds no source change.
- The Tidy-First assessor recommended one extraction, `lastNonBlankLineAbove`, which is step 1.
  It also found that `<model>` directly above `<cwd>` is not conclusive on a Pi older than 1.9.1; the plan accepts that case and asks the doc comment to say so.

## Stage: Implementation — TDD (2026-12-28T08:16:23Z)

### Session summary

Implemented both code steps and the docs step: the shared blank-line walk, the step over `<model>`, and the guide, ADR, and skill updates.
The suite gained 6 tests: the 5 planned and 1 regression test from the review.
Every planned mutation killed the tests the plan named.

### Observations

- Deviation from the plan: `<model>` is not in `SECTIONS_BELOW_RULES`.
  The plan called for the entry and said it changed no output.
  It did: a tool guideline holding a whole `<model>` line ended the search for `<tools>` and `<rules>` early, so the child inherited both.
  The constant's comment now says why `<model>` stays out, and a test fails if it is added back.
- The plan's 324 recorded control prompts showed no difference; the reviewer found this case by generating prompts that quote Pi's sections in every position.
- Pre-completion reviewer: FAIL in round 1 for that entry, then WARN in round 2.
  The operator chose to fold the fix into the existing unpushed commits.
- Reviewer warnings from round 2, both fixed at the operator's request, in the `fix:` commit's comment and message:
  - The `modelSectionStart` comment understated its false positive.
    When a Pi-shaped `<skills>` section sits directly above the custom prompt's `<model>`, the loss starts at `<skills>`, and for a relocated child it can start at `<project_context>`.
  - The body of the `fix:` commit said a prompt without the section gives the same child prompt as before, and omitted that false positive.
- Outside this issue and left unfixed: `buildAgentPrompt` never returns when the parent prompt's first line is a `<cwd>` naming another directory.
  The same happens for a relocated child when the first line is a `<project_context>` without Pi's lead-in sentence that closes directly above the cut.
  The loops in `cwdSectionStart` and `projectContextStart` pass `-1` to `lastIndexOf`, which counts it from the end of the array and finds line 0 again.
  Both shapes were reproduced with a control that returned; the loops predate this issue.
- Live check: run on Pi 1.12.0 with only this extension loaded, on the final code.
  An `Explore` child under a Sonnet 5.6 parent had one `<available_skills>`, one `<model>` naming Haiku 5.5, and no `<tools>` or `<rules>`.

## Stage: Sync (worktree) (2026-12-29T19:28:10Z)

### Session summary

Root `pnpm run lint` and `pnpm fallow dead-code` passed before the rebase.
The plan's marker is `**Release:** ship independently`, so `pi-subagents` can be released at land time.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1231--/2026-12-28T07-49-33-646Z_01a2bba0-494e-73fd-a9fc-a4408c534135.jsonl` — read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time.

### Observations

- No reviewer finding is open.
- The hang described in the TDD stage does not block landing.
  The operator called it obscure and did not ask for a fix.
  The agent offered to describe it in a comment on [#1239], which would rewrite most of that search code; the operator has not answered, and nothing was posted or filed.
- The issue came from @Nithin745, whose mechanism shipped; the `fix:` commit carries the `Co-authored-by:` line.

[#918]: https://github.com/gotgenes/pi-packages/issues/918
[#1239]: https://github.com/gotgenes/pi-packages/issues/1239
