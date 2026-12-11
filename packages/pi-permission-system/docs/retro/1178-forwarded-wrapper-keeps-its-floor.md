---
issue: 1178
issue_title: "pi-permission-system: a forwarded wrapper unit the subagent asked about by rule carries no floor, so a parent allow approves it"
---

# Retro: #1178 — pi-permission-system: a forwarded wrapper unit the subagent asked about by rule carries no floor, so a parent allow approves it

## Stage: Planning (2026-12-11T05:13:50Z)

### Session summary

Reproduced the issue through a disposable spike (the child's real gate → its `askingUnits` → a real `ResolverServingPolicy`, with the parent's own gate as the control) and prototyped a child-only stamp of the floor a unit's `allow` takes, which removed every floor mismatch with no serving-side change.
The operator chose to reuse `AskingBashUnit.floor`, to log on `forwarded_permission.prompted` only the floor that clamped the serving node's `allow`, and to drop the chain-level floor from narrowed asks.
The plan has seven steps: extract `wrapperAllowOf`, share the bash chain test helpers, stamp `floor` on the served check, fix the prompted log, drop the narrowed chain floor, the `fix!:` stamp with a cross-node parity table, and docs.

### Observations

- The issue's headline `sudo ls` row does not reproduce: `sudo ls` is floor-exempt (core reader), so the parent's own gate allows it too; `sudo rm x` is the reproducing case, and the roadmap `Outcome:` example gets corrected in the docs step.
- The same gap holds for parse-unresolved units (`<unparsed-bash-subtree>`), measured; folded in, since the cause is identical (the floor is stamped only on the `allow` branch).
- Reusing `floor` was chosen over a new field because the would-apply value equals the raised value wherever a floor raised the ask (traced branch by branch, confirmed by the tidy-first assessor), so the change is child-only and an un-upgraded serving node honors it at once.
- The operator questioned the design class itself: every forwarded-bash bug since #1019 is a child-fixed fact whose absence reads permissive.
  Filed [#1183] to revisit ADR 0008 §3 for bash (whether the serving node should re-derive a forwarded command's structure), carrying the operator's doubt that the receiver can reliably ascertain the facts as its central question; per principle 6, this issue lands small first.
- Filed [#1182] for the residual the floor fix leaves: a floor-exempt wrapper (`time rm x`) under a parent `rm *: ask` is served `allow` where the parent's own gate asks.
  Both [#1182] and [#1183] were deferred to a later phase by operator decision, recorded in the Phase 16 sweep list.
- The tidy-first assessor recommended extracting the wrapper-allow decision (step 1) and sharing the bash chain test helpers (step 2), and found the narrowing gap: `narrowedAccessFacts` copies a unit's floor into the chain-level floor, which would stop meaning "raised"; the operator chose to drop it.
- Reach: the operator's review log holds 74 forwarded bash asks auto-approved by rule, none of them a wrapper the child asked about by rule (measured); the gap needs nodes with differing composed policies.

#### Deferred tidyings

- `src/access-intent/bash/command-enumeration.ts` lines 66-70: the `floorExemption` doc says the exemption is only present alongside `executedUnit`, which `no-command` contradicts; the change does not touch the file.
- Optional, not taken: moving `floorToAsk` into `policy/` so `honorChildFloor` reuses it; step 3 adds `floor` to `honorChildFloor`'s literal instead.

[#1182]: https://github.com/gotgenes/pi-packages/issues/1182
[#1183]: https://github.com/gotgenes/pi-packages/issues/1183
