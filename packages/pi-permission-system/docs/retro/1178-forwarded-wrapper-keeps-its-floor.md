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

## Stage: Implementation — TDD (2026-12-11T05:35:52Z)

### Session summary

All seven planned steps landed as their own commits: the `wrapperAllowOf` extraction, the shared bash chain test helpers, the served check's `floor`, the prompted-log fix, the narrowed ask without a chain floor, the `fix!:` stamp with its cross-node parity table, and the docs (configuration, subagent integration, glossary, an ADR 0013 amendment, the architecture entries and roadmap `✅`, the package skill), plus a docs follow-up for two reviewer WARNs.
The `pi-permission-system` suite went from 6,984 to 7,038 passing tests (+54) and one expected-fail row, and every planned killing mutation reddened its predicted tests.

### Observations

- Deviation: step 2 also deleted a second, identical private `decide` inside `bash-command.test.ts`'s home-prefixed `describe`, which now uses the shared `decideBashChain` too.
- Deviation: step 5 added a fixture test (`prompt-details-fixtures.test.ts`, "takes the chain floor only from a unit whose floor raised its ask"), because the fixture's new derivation was otherwise unpinned: no existing test fed it a unit whose floor raised nothing.
- Step 4's "no access intent" row was green at Red, a pin of today's behavior (a request without an intent is never resolved, so no check carries a floor); no single-line mutation reaches it.
- Step 6's "floor every wrapper" mutation also turned the `test.fails` row for [#1182] into a pass, which confirms the residual is exactly the exemption's inner-rule hand-off.
- The parity table runs 36 rows (12 commands × 3 parents); the plan's matched-pattern comparison held on every row, including the partly parsed commands.
- Pre-completion reviewer: WARN, then PASS on the delta.
  Reviewer warnings fixed: the package skill's new sentence split "that command" from its referent and overstated that every unit names a floor; the `PermissionCheckResult.askingUnits` doc kept "each with its own floor".
  Reviewer warnings left as noted: the prompted entry's `floor` is that of the first asking unit `mostRestrictiveOf` picks, so in a chain it depends on unit order; `promptedEntryFor` reads `mock.calls` rather than `toHaveBeenCalledWith`, to assert a key's absence.
  The reviewer also noted that `PermissionsService.checkPermission` returns `askingUnits` with the widened `floor` meaning to cross-extension callers; `docs/cross-extension-api.md` does not document `askingUnits`, and no in-repo consumer reads it.

## Stage: Sync (worktree) (2026-12-11T05:41:19Z)

### Session summary

Root `pnpm run lint` and `pnpm fallow dead-code` pass before the rebase onto local `main`.
The plan's marker is `**Release:** ship independently`; the release vehicle is the `fix(pi-permission-system)!:` commit (a major bump), with a second `fix:` for the prompted review-log entry; follow-ups [#1182] and [#1183] are filed and deferred.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1178--/2026-12-11T04-27-21-263Z_01a2635b-0d2e-7013-b3bf-b58e816c8c6d.jsonl` — read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time.

### Observations

- One session ran planning, TDD, and this sync; the planning gate reopened the forwarding design itself (the operator's "the receiver should evaluate the facts" question), which became [#1183].
- The pre-completion reviewer's final verdict is PASS (round 1 WARN fixed in the docs follow-up commit); its two remaining notes were judged not to need a fix.

[#1182]: https://github.com/gotgenes/pi-packages/issues/1182
[#1183]: https://github.com/gotgenes/pi-packages/issues/1183
