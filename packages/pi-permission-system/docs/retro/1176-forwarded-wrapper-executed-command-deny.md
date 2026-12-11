---
issue: 1176
issue_title: "pi-permission-system: a serving node's deny on a forwarded wrapper unit's executed command does not deny it"
---

# Retro: #1176 — pi-permission-system: a serving node's deny on a forwarded wrapper unit's executed command does not deny it

## Stage: Planning (2026-12-11T01:17:07Z)

### Session summary

Reproduced the issue through a disposable spike (child `resolveBashCommandCheck` → its `askingUnits` → a real `ResolverServingPolicy`) and prototyped the serving-side deny check, which flipped every headline row to `deny` and left the controls unchanged.
The operator chose the nested wire shape (mirroring `executedCommandUnits`, toward ADR 0013 §10's verdict tree), `fix!:`, and filing the rule-asked floor gap as [#1178], placed as the Phase 16 step after this one.
The plan has six steps: the shared `firstExecutedCommandDeny` extraction, a serving-policy test-helper hoist, the wire reader, the child's stamping, the `fix!:`, and docs.

### Observations

- The first gate recommended a flat list; the operator asked whether a planned move to recursive units and decisions changed that.
  No such issue exists: the direction is ADR 0013 §10's verdict tree, a proposal in the ADR, which the operator wants to pursue, so the nested shape won as the first relation of that tree.
  A gate that offers a smaller wire contract should ask first whether a larger structure it would become legacy to is on the table.
- Reach: for an in-process same-cwd child the serving node composes the child's own rules (agent-scoped), so [#1164] already denies on the child before forwarding; the fix matters only where the nodes' composed policies differ.
  The review log holds 79 forwarded wrapper asks (71 distinct executed commands) since 2026-05-03, none matching the operator's bash denies (measured, regex approximation).
- The wire reader is a bounded constructor over `MAX_UNWRAP_DEPTH` rather than `z.lazy`, so a forged deep nesting cannot recurse past four levels and the reader's bound is the enumerator's constant.
  The spike's deepest real chain was three levels; the naive unquote garbles a fourth.
- The tidy-first assessor recommended extracting the deny walk first (so child and parent share one algorithm) and hoisting `WRAPPER`/`unitsIntent`/`sessionGranting` in `serving-policy.test.ts`; both are steps 1 and 2.
  It also argued for a required `ResolvedUnit.executedCommands` over a spread in `floorUnparsedUnit`, so a site rebuilding the pair must state it; adopted.
  It flagged that `executedCommandsOf` must omit empty lists, or the reader's `.min(1)` escalates every forwarded wrapper ask; it is a named risk with pinning tests.
- Side findings, not filed: the argument speller spells `bash -c 'cd /tmp && rm x'`'s quoted payload as a relative path (`bash -c /…/cd /tmp && rm x`), a bogus but only-additive spelling; and `eval eval eval eval eval rm x` enumerates its executed command as `eval`, which suggests the `eval` peel reads only the first argument (unverified against a deny).

#### Deferred tidyings

- `test/handlers/gates/bash-command.test.ts`: `resolverByCommand` is defined twice, identically (lines ~452 and ~636); not needed by this plan's tests.
- `test/composition-root.test.ts`: the four parent/child forwarding setups repeat about 20 lines each.

[#1164]: https://github.com/gotgenes/pi-packages/issues/1164
[#1178]: https://github.com/gotgenes/pi-packages/issues/1178
