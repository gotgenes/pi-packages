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

[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1197]: https://github.com/gotgenes/pi-packages/issues/1197
