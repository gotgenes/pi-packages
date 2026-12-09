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
