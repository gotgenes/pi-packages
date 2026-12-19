---
issue: 1194
issue_title: "pi-permission-system: an agent file whose frontmatter has no closing --- loads no rules and reports nothing"
---

# Retro: #1194 — pi-permission-system: an agent file whose frontmatter has no closing --- loads no rules and reports nothing

## Stage: Planning (2026-12-19T17:30:29Z)

### Session summary

Planned the Phase 16 step that makes an agent file whose frontmatter opens with `---` and never closes fail closed with `Failed to read config: the frontmatter opened with '---' has no closing '---'`.
The plan is a `refactor:` (delimit once, three-outcome `delimitFrontmatter`), a `test:` hoist of `failClosedNotice`, the `fix(pi-permission-system)!:` branch with unit and acceptance tests, and two docs commits.
Filed [#1196] for pi-subagents' reading of the same file.

### Observations

- Operator decisions: the opener test is Pi's own `startsWith("---")` (option A), not a first-line-exactly-`---` test, accepting that a no-frontmatter body opening with a thematic break now floors; file a pi-subagents follow-up ([#1196]) rather than widen [#1191].
- Measured: Pi 1.6.1's compiled `extractFrontmatter` matches the `../pi` checkout; 0 of 465 local agent-directory Markdown files are unclosed or open with anything but exactly `---`; a spike inserting the check left the package suite green (7337 passed, 2 expected fail).
- Prior art read from published tarballs: `gray-matter` opens on `---` but not `----` and parses an unclosed block to end of file; `front-matter` requires a first line of exactly `---` and treats unclosed as none.
  Reading to end of file was rejected because it draws rules from what pi-subagents uses as the prompt.
- The Tidy-First assessor recommended the delimit-once refactor (verified the `none` early return is equivalent to Pi's `{}`), offered the `failClosedNotice` hoist (accepted), and rejected swapping the notice's other inline copies and replacing Pi's parse with `yaml.parse`.
- [#1196] carries `pkg:pi-subagents`, which has no open improvement phase, so `roadmap-fit` recorded no disposition.

#### Deferred tidyings

- `packages/pi-permission-system/test/policy/permission-manager.test.ts`: the fail-closed notice is still pasted inline in the `"policy issues"` block and the in-memory fail-closed tests.

## Stage: Implementation — TDD (2026-12-19T18:39:04Z)

### Session summary

Implemented all five plan steps as five commits, plus one docs fix for a reviewer finding: the delimit-once `refactor:`, the `failClosedNotice` hoist, the `fix(pi-permission-system)!:` that fails closed on an unclosed agent frontmatter, user docs, and the roadmap `✅`/`Landed:` marks.
The package suite went from 7337 to 7347 passing (+10: nine unit cases and one acceptance test), 2 expected fail unchanged.

### Observations

- No deviations from the plan's design or test list; the plan's `UNCLOSED_FRONTMATTER` constant was written inline, since the message has one use.
- Every named killing mutation killed exactly the predicted tests: the branch (7 unit + the acceptance test), the opener (`----` and `--- title` only), the BOM strip (the BOM + CRLF case), the closer (`----`-closed), and the closer's offset (closed-empty).
  The two closing-side pins stayed green during Red, as planned, and the mutations proved them.
- The step-2 hoist was checked by mutating the notice's producer in `permission-manager.ts`, which killed both rewired tests.
- Pre-completion reviewer: round 1 WARN, with two minor findings: the roadmap step's `Target:` line still named `frontmatterText` (fixed by the operator's choice in `docs(pi-permission-system): name delimitFrontmatter in the #1194 step's target`), and the deferred notice-string test cleanup had no issue (kept as a retro-only deferral by the operator's choice).
  Round 2 (delta) PASS.
  The reviewer's differential fuzz of `delimitFrontmatter` against Pi 1.6.1's compiled `extractFrontmatter` (about 2M random strings plus every short string) found 0 mismatches.
- Live check: not run.

## Stage: Final Retrospective (2026-12-19T19:12:00Z)

### Session summary

One trunk session took the issue from plan to release: planning (with [#1196] filed against pi-subagents), five TDD steps plus one reviewer-driven docs fix, two pre-completion rounds (WARN, then PASS), and the ship of `pi-permission-system` 54.0.0, closing this issue.
The source change is one branch in `parseAgentFrontmatter`, prepared by a delimit-once refactor, and the package suite grew by 10 tests.

### Observations

#### What went well

- The planning gate was grounded before it was asked.
  The opener choice came with a measured shape table from the pinned `parseFrontmatter`, a scan of the 465 local agent files, and the open/close rules read from the published `gray-matter` and `front-matter` tarballs; the operator answered without a follow-up question.
- A planning spike inserted the check and ran the full suite (7337 green) before the plan was written, so the plan could state "no fixture relies on the unclosed reading" as a measurement, and implementation hit no surprise breakage.
- Every killing mutation the plan named killed exactly the predicted tests on the first run, including the two closing-side pins that stayed green during Red.
- The pre-completion reviewer, asked to re-derive the delimiter's parity with Pi rather than check the tests' cases, ran a 2M-input differential fuzz against Pi 1.6.1's compiled `extractFrontmatter` (0 mismatches): stronger evidence than any hand-picked case list.

#### What caused friction

- `other` (a template contradicts a deny rule) — `/ship` step 13 prescribes `With A=packages/<pkg>/docs/architecture/architecture.md, grep … "$A"`, and the `*=packages/*` bash deny that [#1127]'s retro added refuses exactly that binding.
  Following the template verbatim was denied once at ship time, and the call was rewritten with the path inline.
  Impact: one denied call, no rework; self-identified from the deny reason.
- `rule-ignored` (mechanism fired) — a package path was bound to a shell variable twice against `AGENTS.md` (`f=packages/…` for the docs lint at the end of TDD, `f=…` in the retro file's lint), and once a search pattern containing `=packages/` tripped the same rule as its known false positive.
  Impact: three denied calls, each rewritten at once; no rework.
- `rule-ignored` (mechanism fired) — `ask_user` was blocked twice for a message with no text block (the TDD reviewer-WARN gate and the ship's live-check gate); both times the briefing had gone into reasoning, and the gate went out as plain chat text instead.
  This is the recurrence earlier retros record (`packages/pi-permission-system/docs/retro/1128-wrapper-inner-command-spellings.md`, `packages/pi-permission-system/docs/retro/1165-domain-vocabulary.md`); the guard works as designed.
  Impact: no rework; the operator answered in chat.
- `rule-ignored` (self-identified) — the first plan draft defined `[#1194]`, the doc's own issue, as a reference link, which `markdown-conventions` forbids; caught on re-read before lint or commit.
  Impact: one corrective `Edit`.

#### What the operator steered

- `steer:choice`: "pi-subagents: File a follow-up issue", at the planning gate, choosing between filing an issue, commenting on [#1191], and a Non-Goals note only (the agent marked no recommendation); reach unstated.
  The same choice is recorded in `packages/pi-permission-system/docs/retro/1127-strict-frontmatter-permission-block.md` ("File an issue against pi-subagents then continue.", over a Non-Goals note).
  It contrasts with this session's "2. retro only" for a test-only tidying: the operator files a defect found in a sibling package, and keeps a tidying as a retro deferral.
- The other gate answers matched the agent's recommendation: "Opener: A: Pi's startsWith("---")", "1.
  Fix, 2. retro only", and "Skip" for the live check.

### Diagnostic details

- **Model-performance correlation** — the main session and all three subagents (the `tidy-first-assessor` and two `pre-completion-reviewer` rounds) ran on `anthropic/claude-opus-5-5`, attributed from their task transcripts.
  That fits the assessor and the first review round; the round-2 delta review checked a single prose line, so a lighter model would have done, but the reviewer's model is fixed in its definition and this is a cost note, not a quality gap.

### Changes made

1. `.pi/prompts/ship.md`: step 13's phase-completion check writes the architecture-doc path inline in both `grep` commands instead of binding it to `A=packages/…`, which the `*=packages/*` bash deny refuses.

Proposed and declined: a `plan-issue` line preferring to file a sibling package's defect over a Non-Goals note; the operator called the two recorded choices (here and [#1127]) particular to those cases.

[#1127]: https://github.com/gotgenes/pi-packages/issues/1127
[#1191]: https://github.com/gotgenes/pi-packages/issues/1191
[#1196]: https://github.com/gotgenes/pi-packages/issues/1196
