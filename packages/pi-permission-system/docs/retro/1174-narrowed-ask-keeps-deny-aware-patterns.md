---
issue: 1174
issue_title: "pi-permission-system: a narrowed bash chain ask keeps the gate's deny-aware session patterns"
---

# Retro: #1174 — pi-permission-system: a narrowed bash chain ask keeps the gate's deny-aware session patterns

## Stage: Planning (2026-12-12T23:38:45Z)

### Session summary

I reproduced the regression with a disposable spike through the real parse, resolver, authorizer chain, and runner.
With a link narrowing the ask, the session option offered `systemctl restart *`, with no deny note.
The un-narrowed control offered `systemctl restart nginx (config denies "systemctl restart trader")`.
The plan has eight steps: four preparatory `refactor:`/`test:` steps from the Tidy-First assessor, two `fix:` steps (keep the per-unit choice; the subset guard), and docs.

### Observations

- The operator chose shape (a): an optional `coveredDenies` on `AskingBashUnit`, stamped once by `describeToolGate`, carried on the wire, and read by `narrowAsk`.
  One field serves both the pattern choice (exact when non-empty) and the local label.
  Rejected: filtering the original grants by inference (loses the deny note; `ls *` beside `ls foo` mis-infers), and giving `narrowAsk` the adjudicating node's coverage (wrong rules for a subagent-scoped grant).
- The operator also chose the subset guard: a narrowed ask offers a session option only if every pattern was in the original offer.
  Today's re-derived arity pattern is an option the original never offered, so it contradicts ADR 0007 §9's "only ever shrinks" claim and the package skill's narrowing rule.
- The forwarded label is untouched.
  A forwarded request carries no `sessionLabel`, so the regression is grant-only there; #1120's plan said the label "travels … forwarded asks included", which #1172 corrected.
- The assessor found a second caller of `suggestBashChainSessionPatterns` (`tool.ts`), so the signature change must update the gate in the same commit.
  It also flagged that emitting `coveredDenies` on the wire belongs in the fix commit, not a refactor.
- `#1174` is missing from the roadmap's Release batches independently-releasable list; step 8 adds it.
- Sibling issues #1175 (unit id/span) and #1131 (serving narrows by its own rules) touch the same type and function; noted as Non-Goals, with no conflict in mechanism.

#### Deferred tidyings

- `src/types.ts` `AskingBashUnit`: the check's unit type and the wire's unit type are one interface, so it carries gate-stamped facts (`matchedPattern`, now `coveredDenies`) that `PermissionCheckResult.askingUnits` never sets; splitting them touches eight consumers.
