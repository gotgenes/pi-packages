---
issue: 1124
issue_title: "pi-permission-system: attribute each decision to the channel that produced it"
---

# Retro: #1124 — pi-permission-system: attribute each decision to the channel that produced it

## Stage: Planning (2026-12-07T01:56:25Z)

### Session summary

Planned the structured rule origin at `docs/plans/1124-structured-rule-origin.md`: twelve steps, five preparatory (`DecisionSource` → `Decider`, origin-less normalized rule bodies, a named incidental-origin constant in the evaluator tests, `PolicyScope.file`, `buildDecisionEvent` taking the decider), three behavior steps that work on today's string origin (`setter` on the event, origin on every runner-run gate's review log, real origins for skill-read and the unparseable floor), then a behavior-neutral internal flip behind a temporary adapter, the `feat!:` publish, `grantedBy`, and docs.
The issue body's "additive field" is stale: ADR 0016 K5 as amended by #1165 replaces the published `origin` string, so the plan follows the amendment.

### Observations

- Operator decisions at the single design gate (all five as recommended):
  - the default rule's origin keeps the scope and file that set `"*"`, as a second `default` member, so both are present or neither is;
  - the fail-closed floor is published as a sibling `ruleFloor`, because `PermissionCheckResult.floor` is already the bash wrapper floor's sentinel;
  - no-rule results carry a real origin (the skill entry's check, the unparseable floor's whole-command check), not `{ layer: "default" }`;
  - the event gets a narrow `setter`, keeping the decider off the bus (ADR 0011 §6, #726);
  - the `Decider` rename lands here as step 1.
- The settled #1165 shape `{ layer: "default" }` would have dropped today's attribution of the universal `"*"`; that gap surfaced only by tracing `composeScopes`' `UniversalFallback`, and it went to the gate as Q1.
- `authority/` may not import `policy/` (`fallow guard`), so the decider's wire narrowing keeps its own scope and grant tables typed `satisfies Record<…, true>` for compile-time exhaustiveness.
- The tidy-first assessor's expand–contract split (step 9 behind `legacyOriginString`) makes `permission-manager.test.ts`'s ~40 string-origin assertions an unchanged oracle for the internal flip; step 10 is still the largest commit, since those assertions are genuine claims.
- The assessor corrected the design: `bash-path.ts` and `bash-external-directory.ts` build no decision-event facts, so only four sites do (`buildDecisionEvent`, `external-directory.ts`, `tool-call-boundary.ts`, `buildServedDecisionEvent`).
- Moving the review log's `origin` from the tool gate's formatter to the runner's shared `logContext` follows the "shared downstream point stamps per-call facts" heuristic and extends attribution to every runner-run gate.

#### Deferred tidyings

- `test/handlers/**` and `test/helpers/*`: the separate `makeCheckResult` / `makeCheck` copies with differing defaults (assessor: merging does not shrink this change).
- `src/handlers/gates/descriptor.ts`: `preResolved` is a partial check; replacing it with the skill entry's full check changes the skill-read event's `source` and `matchedPattern`, so it is a design question, not a tidying.
- `src/policy/rule.ts`: `evaluateMostRestrictive` has no `src/` callers (a test-only export).

## Stage: Implementation — TDD (2026-12-07T18:40:02Z)

### Session summary

All twelve plan steps landed as their own commits, then four more answered the pre-completion review: a type-only boundary declaration, two `fix:` commits closing `ruleFloor` gaps, and a `test:` pin plus a docs nit.
The published `origin` is now the structured rule origin (`feat!:` with a `BREAKING CHANGE:` footer), the decision event gained `setter` and `ruleFloor`, and a session rule's origin names `grantedBy`.
The `pi-permission-system` suite went from 6788 to 6838 tests.

### Observations

- Deviation, step 7: an ask's `waiting`/`approved`/`denied` entries are written by `PermissionPrompter` from `PromptPermissionDetails`, not from `GateRunner`'s `logContext`, which reaches only `blocked` and `session_approved`; the plan's premise was wrong.
  `PromptPermissionDetails` gained an optional `origin` (and later `ruleFloor`) that the runner passes on escalation.
- Deviation, step 10: `ruleFloor` reaches the review log through the escalation only, since a floored rule always resolves to `ask` and never reaches the runner's `blocked` or `session_approved` writes; the reviewer re-derived and confirmed the claim.
- Deviation, step 10: the planned `toStrictEqual` key-set pin in `permission-events.test.ts` was not written; the whole-literal `toEqual` on the real producers (`buildDecisionEvent` in `helpers.test.ts`, the served event in `forwarded-request-server.test.ts`) pins the bus shape, which the reviewer judged adequate.
- Deviation, step 9: "the manager suite passes unchanged" held for every `result.origin` assertion, but fixtures that build a `Rule` (the harness's `sessionRule`, a few test literals) and two tests asserting `getComposedConfigRules`' rule shape had to change in the refactor step.
- A scripted substitution (`origin: "<scope>"` to the structured literal, skipping the unrelated `inherited`/`local`/`top-level` registration origins) and a tsc-error-position script that appends an argument to each flagged call kept steps 10 and 11 tractable; both were checked by the full suite and `tsc`.
- The authority zone gained `allowTypeOnly: ["pi-permission-system/policy"]`: `fallow` traces `decider.ts`'s `import type … from "#src/types"` through the re-export into `policy/`, which the plan had assumed routing through `core` would avoid.
- An apparent suite hang mid-step 11 was host load from stuck background `vitest` runs, not a test; once they were killed the suite ran in 35 s.
- `pnpm run check` does not run ESLint; the pre-commit hook caught two `no-unnecessary-condition` findings (a test assertion the new `ConfigRule` type made vacuous, and an optional chain), so run ESLint on touched test files before committing.
- Pre-completion reviewer: WARN, WARN, then PASS.
  Round 1: an unrecorded authority-to-policy boundary edge, the skill-read gate dropping `ruleFloor`, an untested session origin on the unparseable floor, and a stale Phase 16 findings sentence.
  Round 2: the unparseable floor also dropping `ruleFloor`, plus two architecture-doc nits.
  Round 3: PASS.

## Stage: Final Retrospective (2026-12-09T02:02:35Z)

### Session summary

One trunk session ran all four stages: planning (a five-question design gate and a Tidy-First assessment), twelve TDD steps plus five review-driven commits, a ship that ran a live check in a restarted Pi session before closing #1124 and releasing `pi-permission-system-v47.0.0`, and this retro.
The published `origin` became a structured rule origin, the decision event gained `setter` and `ruleFloor`, and the suite went from 6788 to 6838 tests.

### Observations

#### What went well

- The expand–contract split the Tidy-First assessor proposed held: step 9 swapped the internal `RuleOrigin` behind a temporary `legacyOriginString` adapter, so the manager suite's ~40 `result.origin` assertions verified the refactor unchanged, and step 10 changed only what is published.
- Two throwaway scripts kept the type flip tractable: one rewrote `origin: "<scope>"` literals into the structured shape (skipping the unrelated `inherited`/`local`/`top-level` registration origins), and one read `tsc`'s `TS2554 Expected N arguments, but got N-1` positions and appended the new argument at each flagged call (27 sites in step 11).
  `tsc` and the full suite checked both.
- The live check at ship time exercised the deny, ask, and session-grant paths through the restarted session's own tool calls; no subprocess `pi -p` run was needed once the session itself ran the new code.

#### What caused friction

- `judgment` — the plan stamped the review log's `origin` in `GateRunner`'s shared `logContext` and assumed that reached an ask's entries; the `waiting`/`approved`/`denied` entries are written by `PermissionPrompter` from `PromptPermissionDetails`, an explicit field list.
  Planning named the shared downstream point but never opened what it writes.
  Self-identified at step 7's red.
  Impact: a deviation absorbed in the step (`PromptPermissionDetails` gained `origin`, later `ruleFloor`); no rework.
- `judgment` — the design listed where `origin` is stamped but not that every site building a check result by hand must also carry the new `ruleFloor`; the skill-read gate and the unparseable floor each dropped it.
  Reviewer-caught, one site per round.
  Impact: two `fix:` commits and two extra review rounds.
  No earlier retro records the same call, so no rule is proposed.
- `fact` — `fallow` traces an import through a re-export: `decider.ts` importing `RuleOrigin` from `#src/types` (which re-exports it from `policy/rule.ts`) counts as an `authority/` → `policy/` edge.
  Planning ran `fallow guard` on `decider.ts`, saw `policy/` forbidden, and routed the import through `core` on the assumption that this avoided the rule.
  Reviewer-caught (a `boundary-violation` warning in `fallow dead-code`, which exits 0).
  Impact: one `chore:` commit declaring `allowTypeOnly` and one review round.
- `other` (orphaned test processes) — a full `vitest` run hung past the 300 s bash timeout mid-step 11, and a retry under `timeout 600` hung again; `pkill -9 -f vitest` cleared it, after which the suite ran in 35 s and a single file showed ~200 ms per test until then.
  Self-identified.
  Impact: about 20 minutes of wall time; no rework.
- `slip` (mechanism fired) — the pre-commit ESLint hook rejected two commits on `@typescript-eslint/no-unnecessary-condition` (an assertion the new `ConfigRule` return type made vacuous, and an optional chain on a destructured array element); `pnpm run check` does not run ESLint.
  Impact: two re-commits, and the first finding replaced a vacuous assertion with a real one.
- `slip` (mechanism fired) — the ship's live-check `ask_user` was blocked for a message with no text block; the briefing had gone into reasoning.
  `docs/retro/1138-adopt-fallow-3-46-features.md`, `docs/retro/1137-refresh-tooling.md`, and `packages/pi-permission-system/docs/retro/1165-domain-vocabulary.md` record the same slip, each caught by the `ask-user-text-first.ts` guard.
  Impact: one retry as plain text.
- `slip` — during the live check the agent ran the second `pnpm add --help` immediately after the first without reading the log, so an "allow once" answer cost a second prompt before the miss was noticed.
  Impact: two extra prompts for the operator.

#### What the operator steered

- `steer:fact`: "I just restarted Pi dere.", after the agent had started a `pi -p` print-mode subprocess for the live check; the restarted session ran the new code, so the check moved into it.
- `steer:fact`: "Oh, I chose Yes, not Yes for this session.", after the agent asked whether the dialog had offered a session option at all.

Every gate answer (the five design questions, and the ship's live check) took the recommended option, so none is a `steer:choice`.

### Diagnostic details

- **Model-performance correlation** — every turn and all four subagent runs (one `tidy-first-assessor`, three `pre-completion-reviewer` rounds) ran on `anthropic/claude-opus-5-5`, read from each transcript's labels; all four were judgment-heavy reads of real code, so the model fits.
- **Escalation-delay tracking** — the vitest hang took three consecutive calls before `pkill`; no other stretch exceeded five calls on one error.
- **Feedback-loop gap analysis** — `pnpm run check` ran after every step and the full suite before every commit, but ESLint ran only through the pre-commit hook until step 11, which is where both lint rejections surfaced.

### Changes made

1. `.pi/skills/fallow/SKILL.md` § Architecture boundaries: a rule sees through re-exports, so routing an import through a `core` module that re-exports another zone's name does not avoid the rule.
