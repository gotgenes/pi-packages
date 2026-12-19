---
issue: 1119
issue_title: "pi-permission-system: an unrestricted mode that allows everything while staying engaged"
---

# Retro: #1119 — pi-permission-system: an unrestricted mode that allows everything while staying engaged

## Stage: Planning (2026-12-19T19:41:56Z)

### Session summary

Planned unrestricted mode as an override in `GateRunner.runDescriptor`, the one site every gate's check passes through, instead of the issue's final allow rule, which [#1120]'s deny pre-check makes unable to override a deny.
The plan has eleven steps: four preparatory refactors from the Tidy-First assessor, two value steps (decider, mode state), two wiring refactors (runner, exposure), two `feat:` steps (flag and command; in-process inheritance), and docs, including a dated ADR 0016 §6 amendment.
Filed [#1197] for the deferred out-of-process clause and recorded it as deferred to a later phase in the Phase 16 sweep list.

### Observations

- Operator decisions at the gate: the runner override (over a fifth manager layer plus a runner grant), and deferring the out-of-process clause (no adopter: `@gotgenes/pi-subagents` is in-process, and neither listed subprocess implementation sets `PI_SUBAGENT_PARENT_SESSION`).
- Attribution choice: only a check resolving `deny`/`ask` is decided by unrestricted, so an allowed rule or session grant keeps its decider; the review entry carries `resolvedAction` (the glossary term) and the overridden rule's origin.
- Queries on `PermissionsService`, `ServingPolicy`, and forwarded asks are deliberately untouched; unrestricted is not policy, and the glossary's open question 7 resolves to "neither layer nor rewrite".
- Measured: `runDescriptor` is cyclomatic 18 / cognitive 14 / 152 lines (fallow HIGH), so step 1 splits it before the new branch lands; `new GateRunner(` has 4 sites; `registerFlag` in `src/index.ts` is 1 today, predicted 2.
- Assessor corrections folded in: copy `service.ts`'s compare-and-delete publication (not `ServingSessionRegistry`'s `Set`), withdraw the registry entry outside the `if (ctx)` shutdown guard, and move `AncestorNodes` out of `inherited-registrations.ts` so that module's "no authority crosses nodes" promise stays true.
- The roadmap step's `Target:` names `src/policy/permission-manager.ts` and the deleted `src/config/status.ts`; step 11 corrects it.
- The `ask_user` tool rejected gate calls whose briefing preceded another tool call in the same message; both gates were answered in chat instead.

#### Deferred tidyings

- `src/authority/auto-approve-command.ts`, `src/config/config-modal.ts`, and the new `unrestricted-command.ts`: three copies of `getArgumentCompletions` (assessor: optional).

## Stage: Implementation — TDD (2026-12-19T21:17:51Z)

### Session summary

All eleven plan steps landed as eleven commits: four preparatory refactors, four value or wiring refactors, two `feat:` steps (the flag and command; in-process inheritance), and the docs.
The package suite went from 7347 to 7433 passing tests (+86), with 2 expected failures unchanged, and four new test files.
The pre-completion reviewer returned WARN with two documentation findings, both still open.

### Observations

- Deviation in step 1: `applyGate` and `escalate` were extracted as well as the two session helpers the plan named, so the escalation's conditional spreads left `runDescriptor`.
  `fallow` put `runDescriptor` at cyclomatic 18 / cognitive 14 / 152 lines before, 7 / 5 / 76 after step 1, and 9 / 7 / 86 after step 7.
  It is still flagged for size (over 60 lines), but no longer for complexity.
- Deviation in step 6: the scopes are passed as kind strings (`enable("own", …)`, `disable("spawned")`), not as the plan's `{ kind }` objects, because neither scope carries a parameter.
- Deviation in step 7: `NO_UNRESTRICTED_GRANT` lives in `test/helpers/decision-fixtures.ts`, not `gate-fixtures.ts`.
  `handler-fixtures.ts` importing from `gate-fixtures.ts` would have created a cycle, and all three runner fixtures already import `decision-fixtures.ts`.
- Deviation in step 8: the skill-denying helper in `before-agent-start.test.ts` moved to module scope, where the catalogue tests and the new tests share it.
- Deviation in step 10: `UnrestrictedMode` and `registerUnrestrictedCommand` moved below `serviceLifecycle` in `index.ts`, because the ancestor walk needs `serviceLifecycle` as its `NodeIdentity`.
  `SpawnedCoverage` and `UnrestrictedPublication` live in `unrestricted-registry.ts`, so the mode imports the registry's types and there is no type cycle.
- Mutation findings:
  - Step 7's "drop the state filter" mutation killed only the rule-allow case.
    The session-allow case sits behind the session fast path, which runs first, so it was pinned with its own mutation.
  - Step 10's "setter" mutation survived at first, because the spawned-grant probe used `"flag"`, the same value the mutant hard-coded.
    The probe now uses `"command"`.
  - Two composition-root regression pins assert a block, so they stayed green under the flag mutation: `off`, and the same-cwd session switch.
    Each was pinned separately, the second by mutating the mode to process-global state.
- Step 6's and step 10's unit tests were written before Green but first run after it, so they had no Red.
  Every one was pinned by a mutation instead.
- Pre-completion reviewer: WARN.
  Open findings, for the operator to settle:
  1. The `decision-resolution.ts` module-tree entry in `docs/architecture/architecture.md` still says `setterOf` reads only auto-approve's `setter`.
  2. `docs/configuration.md` § Unrestricted does not say that what the command turns on ends at `/new`, `/resume`, and `/reload`, while the flag's scopes return at every `session_start`.
     Under `pi --unrestricted`, `off` followed by `/reload` turns the mode back on.
- Reviewer residual, outside this package: a third-party extension that calls `sendUserMessage(…, { expandPromptTemplates: true })` from a model-driven tool could dispatch the command.
  Nothing in this repo does.
- Live check: not run during TDD; run at `/ship` (operator decision), and it passed.
  In a throwaway project whose `config.local.json` denies `touch *`, `pi -ne -e <checkout>/src/index.ts --approve -p … --unrestricted` ran `touch marker.txt` and logged `permission_request.unrestricted` with `resolvedAction: "deny"` and `decidedBy: { kind: "unrestricted", setter: "flag", scope: "own" }`; the same run without the flag was blocked by the rule.
- Both WARNs resolved (operator: fix both) in the commit "say how long unrestricted mode lasts, and that setterOf covers it".
  Two delta reviews confirmed both against the source; they found `/fork`, `/clone`, and `/import` missing from the lifetime sentence, so it now names its commands as examples of any session start.

[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1197]: https://github.com/gotgenes/pi-packages/issues/1197
