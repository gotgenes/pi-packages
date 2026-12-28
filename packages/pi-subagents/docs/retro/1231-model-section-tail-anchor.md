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

[#918]: https://github.com/gotgenes/pi-packages/issues/918
[#1239]: https://github.com/gotgenes/pi-packages/issues/1239
