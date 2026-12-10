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
