---
issue: 1120
issue_title: "pi-permission-system: a config deny outranks the session layer, and session suggestions say when they cover one"
---

# Retro: #1120 — a config deny outranks the session layer, and session suggestions say when they cover one

## Stage: Planning (2026-12-09T03:57:41Z)

### Session summary

Planned the ADR 0016 §7 implementation in two parts.
Part 1 is a pure `evaluateWithSessionLayer` in `rule.ts` that makes a composed-rule `deny` final, wired into `PermissionManager.check` as a `fix!:`.
Part 2 is a deny-aware session suggestion on the `bash` surface: an exact-command fallback, with the label naming the covered deny.
Filed #1172 (path), #1173 (MCP), and #1174 (narrowed chain asks), and recorded their Phase 16 dispositions in a separate roadmap commit.

### Observations

- The issue's "a `check` test per resolver (`evaluate`, `evaluateAnyValue`)" predates the evaluator consolidation: every `check` branch now reaches `evaluateAnyValue` through `evaluateCheck`, so the plan pins one `check` test per intent kind (`tool`, `bash-command`, `path-values`).
- Measured: a precedence spike run against the full suite and reverted failed exactly 7 tests, all in `test/policy/permission-manager.test.ts`; they flip in the fix step.
  The probe table (`systemctl restart *` covers `systemctl restart trader`, and so on; `* --force *` missed) was measured through the real `suggestBashPattern`/`wildcardMatch`.
- Operator decisions:
  - until #1123's editor lands, a covering broad pattern is not offered (exact only, deny named);
  - the probe ships for `bash` only; MCP was dropped after the Tidy-First assessor found that `check.target` is the matched candidate, not the call's exact target, and that a one-value probe misses MCP spellings;
  - narrowed asks are a residual, made explicit with `NO_COVERED_DENIES`.
- A universal `"*": "deny"` counts as a config deny: the built-in default is `ask`, so a `default`-layer deny is always file-authored.
- #1119's roadmap `Target:` ("a final rule after the session layer") contradicts the new precedence; step 10 corrects it.
- Adopted tidyings: fold `buildCheckResult` into `evaluateCheck` so the fix becomes a one-closure swap; options bags for `ToolCallGatePipeline` and `describeToolGate` (about 11 edits instead of about 50); extract `exactBashCommand`; hoist the `rule.test.ts` builder; group the `tool.test.ts` session-option tests.
- `Co-authored-by: stanley <70442355+stanleytejakusuma@users.noreply.github.com>` goes on the `fix!:` commit, crediting comment 1 on #799 (the deny-before-scan mechanism and the per-resolver hazard).

#### Deferred tidyings

- `src/policy/rule.ts`: `evaluateMostRestrictive` has no `src/` caller (dead code; only `rule.test.ts` uses it).
- `src/handlers/gates/tool.ts`: `deriveSuggestionValue`'s parameter is named `toolName` but receives `gateSurface`.

## Stage: Implementation — TDD (2026-12-10T01:17:18Z)

### Session summary

All 10 planned TDD steps landed, followed by three fix-up commits from the pre-completion review.
The `fix!:` makes a composed `deny` final against every session rule through `evaluateWithSessionLayer`.
The `feat:` makes the bash session suggestion deny-aware end to end: `denyPatternsCoveredBy` in `rule.ts`, served by `PermissionResolver` as `DenyCoverage`, and wired in `index.ts`.
The `pi-permission-system` suite went from 6838 to 6879 tests (+41).

### Observations

- Deviations from the plan:
  - **`DenyCoverage` lives in `src/policy/permission-resolver.ts`**, not in `handlers/gates/tool.ts`.
    `fallow dead-code` flagged `PermissionResolver.denyPatternsCoveredBy` as unused because it is reached only structurally, so `PermissionResolver` declares the role with `implements`; `handlers/` may import from `policy/`.
  - **Step 2's helper is `shapeCheckResult(match, …)` and returns only the check result**, rather than `evaluateCheck` taking `{ rule, value }`.
    `matchedSpelling` now reads `match.value` in `check`.
  - **`RuleMatch` is one exported interface in `rule.ts`** (a reviewer warning).
  - **`suggestSessionPattern`'s `bash` arm was kept on purpose.**
    No `src/` caller reaches it any more, but removing it would send a bash value to the `*` default, a silent widening for any future caller.
  - **The `ToolCallGatePipelineOptions` interface is not exported**, since no consumer names it.
- Killing mutations behaved as the plan predicted:
  - step 3: skipping the deny check failed 12 tests; returning the composed result unconditionally failed 27; reverting the wiring failed 9 and left the `rule.test.ts` table green;
  - step 8: one mutation each for the single path, the chain path, and the label suffix, each failing its own class;
  - step 9: the reachability check, the home expansion, and the `index.ts` wiring each failed exactly the one test that pins it.
- Step 5 mutation slip: my first mutation of the relocated `describeToolGate` call matched nothing, because `pi-autoformat` had reflowed the options object across lines, so the run read as a surviving mutation.
  Rerun with a pattern that matched, it failed 4 tests.
- The composition-root test captures the select options as a full-array `toEqual` (`Yes`, the deny-naming session label, `No`, `No, provide reason`).
- Pre-completion reviewer:
  - **Round 1: FAIL.**
    I had written a semicolon into a sequence-diagram arrow message, which stopped every Mermaid block in `architecture.md` from rendering.
    I also replaced a `;` inside a flowchart node label, which the mermaid skill flags for GitHub.
    The round's warnings: the stale `## Composed ruleset` text diagram, stale `evaluateAnyValue` comments, a describe block named after the removed `customExtractors` parameter, the duplicated `RuleMatch` shape, and no test for the whitespace edge of the exact fallback.
    All of them are fixed in the three follow-up commits.
  - **Round 2 (on those three commits): WARN.**
    One optional note: `evaluateMostRestrictive` still spells `{ rule: Rule; value: string } | null` inline.
    It is left as is because the function has no `src/` caller and is already a deferred tidying.

## Stage: Final Retrospective (2026-12-10T03:51:37Z)

### Session summary

One trunk session ran all four stages: planning, a 10-step TDD run, a ship, and this retro.
The ship released `pi-permission-system` 48.0.0, in which a config `deny` outranks the session layer and a bash session suggestion that would cover one names it and grants the exact command.
Three follow-ups were filed and dispositioned at planning time: #1172 and #1174 as new Phase 16 steps, and #1173 deferred with the MCP call-identity group.

### Observations

#### What went well

- **The planning-time spike paid off.**
  Before writing the plan, I applied the precedence change, ran the full suite, and reverted it.
  It predicted exactly the 7 tests the fix commit flipped, and no other file broke.
  The plan's "which tests break" claim was therefore a measurement, and the TDD step needed no improvisation.
- **The Tidy-First assessor changed a decision the operator had already made at a gate.**
  It traced `check.target` to the matched candidate (`evaluateCheck`'s MCP rewrite) and found that a single-value probe misses MCP spellings.
  The MCP half was therefore unsound as offered.
  The operator narrowed the scope to `bash` at a second gate, before any plan was written.
  This is the assessor's "a contradiction is a correction to the design" clause working as intended.
- **Every killing mutation produced the red count the plan predicted.**
  Step 3 had three mutation classes, step 8 had three, and step 9 had three, including a wiring deletion that failed only the composition-root test.
  The measured probe table moved straight into a `test.each` in `rule.test.ts`.

#### What caused friction

- `rule-ignored` — the documentation step (TDD step 10) edited two Mermaid blocks in `architecture.md` without loading the `mermaid` skill, which the `AGENTS.md` index names for exactly that moment.
  The skill's first pitfall is a semicolon inside an arrow message, and that is what I wrote: `(composed rules did not deny; matched session rule)`.
  I also put a `;` inside a flowchart node label.
  Impact: the pre-completion reviewer returned FAIL (its `mmdc` check), costing one fix commit and a delta review round of about 2.5 minutes.
  The reviewer caught it before shipping, not me.
- `slip` — the plan's Module-Level Changes listed the `## Composed ruleset` text diagram's footer for update, and step 10 skipped it.
  Impact: a reviewer warning, fixed in the same follow-up commits.
  The reviewer caught it.
- `rule-ignored` (mechanism fired) — `ask_user` was blocked three times for a message with no text block.
  The three gates were the MCP-scope gate after the assessor's report, the Phase 16 disposition gate, and the review-FAIL gate; each time the briefing had gone into reasoning.
  The `.pi/extensions/ask-user-text-first.ts` guard redirected each one to a plain-text question.
  Impact: one wasted turn per block, and the operator answered in chat instead of a form.
  The guard caught all three.
- `slip` — in step 5, the first mutation of the relocated `describeToolGate` call matched nothing, because `pi-autoformat` had reflowed `{ pathAccess, shell }` across lines.
  A green run then read as "mutation survived".
  Impact: two extra runs.
  I caught it myself: a `grep` showed the mutated text was absent.
- `slip` — the new `serving-policy.test.ts` case passed `{ bash: { … } }` to a file-local `servingPolicyOver` that already wraps its argument in `bash`.
  Impact: one extra red run.
  I caught it myself.
- `judgment` — the first planning gate offered "bash + mcp" as the recommended surface scope without checking what `check.target` holds for an MCP ask.
  Impact: a second operator gate.
  No rule would have changed the call, because the assessor exists to catch exactly this, and it did.
- `judgment` — the plan put `DenyCoverage` in `handlers/gates/tool.ts`, but fallow cannot trace a method reached only structurally.
  Impact: the interface moved to `permission-resolver.ts` so `PermissionResolver` could `implements` it; the commit body records the deviation.
  I caught it myself, at the step's fallow gate.

#### What the operator steered

None.
At every gate the operator chose the recommended option: exact-only presentation, the `bash` + `mcp` scope (later narrowed to `bash` on the assessor's finding, again as recommended), narrowed asks as a residual, "As recommended" for the three dispositions, and "Fix the blocker and warnings".

### Diagnostic details

- **Model-performance correlation:**
  - All four stages and all three subagents (the Tidy-First assessor and both pre-completion reviewer rounds) ran on `anthropic/claude-opus-5-5`, per the subagent transcripts.
  - The first reviewer round took 1552 s.
    That is long, but the round did judgment work: it re-derived four invariants with its own candidate inputs and ran `mmdc`, so the model fit the task.
- **Feedback-loop gap analysis:**
  - `pnpm run check`, `vitest`, and `fallow dead-code` ran inside every TDD step.
  - The Mermaid render check ran only at the end, inside the reviewer, because no local gate runs `mmdc`.
    `rumdl`, `pnpm run lint`, and the pre-commit hooks all passed the broken diagram.

### Changes made

None.
The retro proposes no change, for these reasons:

- **The Mermaid semicolon.**
  The only mechanism candidate is reviving the `mmdc` lint gate, #451, which was closed as not planned at the 2026-11-19 triage.
  Its closing reason was "no outside demand", and this is the first recurrence any retro records.
  The existing pre-completion reviewer caught it before shipping, at a cost of one delta round.
- **The `ask_user` text-first blocks.**
  The guard already enforces the rule.
  Earlier retros (`packages/pi-permission-system/docs/retro/1165-domain-vocabulary.md`, `packages/pi-permission-system/docs/retro/1124-structured-rule-origin.md`) record the same block firing with no further change.
