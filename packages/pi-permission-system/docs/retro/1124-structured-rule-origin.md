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
