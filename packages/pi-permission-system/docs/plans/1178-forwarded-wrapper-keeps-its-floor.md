---
issue: 1178
issue_title: "pi-permission-system: a forwarded wrapper unit the subagent asked about by rule carries no floor, so a parent allow approves it"
---

# A forwarded unit carries the floor its allow takes, whatever rule the child asked on

## Release Recommendation

**Release:** ship independently

This issue's Phase 16 roadmap step is tagged `Release: independent`, and the roadmap's `Release batches` subsection lists no batch: every step releases on its own, and each breaking step ships in its own release.

## Problem Statement

A subagent whose own policy asks about everything runs `sudo rm x`, and its gate forwards the ask to the parent.
The parent's policy is `bash: {"*": "allow"}`, so the parent's serving node auto-approves it, and nobody is prompted.
Had the parent run `sudo rm x` itself, its own gate would have floored the wrapper to `ask` (`<indirection-bash-wrapper>`).

The child raises a floor only on the branch where its own rule resolved `allow` (`resolveWrapperUnit`, `floorUnparsedUnit` in `src/handlers/gates/bash-command.ts`).
A unit it asked about by rule is forwarded with no `floor`, and `ResolverServingPolicy` (`src/policy/serving-policy.ts`) clamps a serving `allow` only when the unit carries one (`honorChildFloor`).
The serving node cannot compute the floor itself, because only the child's parse knows a unit is a wrapper or failed to parse.

The same gap holds for a unit the parse could only partly resolve (`<unparsed-bash-subtree>`), which the child also floors only on an `allow`.

## Goals

- Every asking unit the child forwards carries the floor its `allow` would take, decided by the parse alone: a wrapper unit the floor covers carries its wrapper sentinel, and otherwise a parse-unresolved unit carries `<unparsed-bash-subtree>`; a floor-exempt wrapper and an ordinary command carry none.
- So a forwarded unit is floored on the serving node exactly as the serving node's own gate floors it: under a parent `"*": "allow"`, a child's forwarded `sudo rm x`, `xargs rm`, `bash -c 'git status'`, `eval ls`, and a partly parsed command ask, whatever rule the child asked on.
- The field is the existing `AskingBashUnit.floor`, its meaning widened from "the floor that raised this ask" to "the floor this unit's `allow` takes wherever it is resolved" (operator decision).
  The value is unchanged wherever a floor raised the ask today, so the change only adds the field where it was missing, and an un-upgraded serving node, which already clamps on `unit.floor`, honors it at once.
- The local wrapper floor and the forwarded stamp read one predicate, so they cannot drift.
- The `forwarded_permission.prompted` review-log entry names the floor that clamped the serving node's `allow`, and only when one did (operator decision).
- A narrowed ask no longer carries a chain-level `floor` (operator decision): its units carry their own, and the chain-level field keeps meaning "a floor raised this ask".
- **Breaking** (`fix(pi-permission-system)!:` with a `BREAKING CHANGE:` footer): on upgrade, with no config edit, a forwarded wrapper or partly parsed unit that a parent `allow` approved now asks.

## Non-Goals

- **A forwarded floor-exempt wrapper the child asked about by rule** ([#1182], filed by this planning, deferred to a later phase with [#1183] by operator decision).
  Under a parent `{"*": "allow", "rm *": "ask"}`, a forwarded `time rm x` is still served `allow` where the parent's own gate asks on `rm *`, because an exemption replaces the wrapper's `allow` with the inner command's verdict and the wire carries neither the exemption nor the inner command.
  Step 6's parity table pins it as a `test.fails` row.
- **Whether the serving node should re-derive a forwarded command's structure instead of trusting child-projected facts** ([#1183], filed by this planning, deferred to a later phase beside [#1181] by operator decision).
  This change is one more child-fixed fact under ADR 0008 as it stands; [#1183] questions that principle for bash, and the operator chose to land this small fix first (AGENTS.md principle 6).
- **ADR 0008** is unchanged; [#1183] owns any amendment.
- **The chain-level `floor`** (`PermissionCheckResult.floor`, `ForwardedAccessFacts.floor`, set by `withChainFloor`) keeps meaning "a floor raised this ask"; only the per-unit field widens.
  Its one decision reader is `ResolverServingPolicy.resolveValue`, which runs only for a request without units (an unparseable command, an older child).
- **Version skew in the other direction.**
  An older child still forwards a rule-asked wrapper unit with no floor, and no serving-side change can recover what only the child's parse knows; for an in-process child both nodes load the same package.
- **The issue's `sudo ls` row**: it does not reproduce.
  `sudo ls` is floor-exempt (`ls` is a proven pure reader), so the parent's own gate allows it too; `sudo rm x` is the reproducing case, and step 7 corrects the roadmap's `Outcome:` example.
- No `Co-authored-by:` trailer: the issue is the operator's own.

## Background

- `src/handlers/gates/bash-command.ts`:
  - `resolveCommandUnit` resolves a unit's own rule, then `firstExecutedCommandDeny` (a deny on a command a wrapper runs), then `resolveWrapperUnit`, then `floorUnparsedUnit`, and returns the module-private `ResolvedUnit { check, spellings, executedCommands }`.
  - `resolveWrapperUnit` acts only on a wrapper whose own rule resolved a non-session `allow`: a `no-command` exemption keeps its own rule, any other exemption with an `executedUnit` resolves by the inner command's rule, and everything else (including the defensive "exemption without `executedUnit`" pair, pinned by `bash-command.test.ts` "floors an exemption that names no inner command", line 555) is floored by `floorToAsk(base, WRAPPER_SENTINEL[wrapperKind])`.
  - `floorUnparsedUnit` floors a `parseUnresolved` unit whose decided check is a non-session `allow`, naming the whole command.
  - `withAskingUnits` projects every asking unit as `{ command, spellings?, matchedPattern?, floor?, executedCommands? }`, with `floor` read off the unit's check, so it is set only when a floor raised the ask.
  - `withChainFloor` carries the first raised floor onto an asking winner; `floorFact` (`handlers/gates/tool.ts`) forwards it as the chain-level `floor`.
- `src/policy/serving-policy.ts`: `resolveUnit` resolves the unit's own rule, then its executed commands for a deny, then `honorChildFloor(check, unit.floor)`, which clamps a non-session `allow` to `ask` with `matchedPattern: floor`.
- `src/authority/forwarded-request-server.ts` `resolveDecision` logs `request.accessIntent?.floor` on `forwarded_permission.prompted` whenever the served check is `ask`, whether the floor or the serving node's own rule asked.
- `src/authority/ask-narrowing.ts` `narrowedAccessFacts` copies the first remaining unit's `floor` into the narrowed ask's chain-level `floor`.
  Narrowing runs only on an adjudicating node (a relaying node runs no links), and a narrowed ask keeps at least one unit, so nothing that decides reads that value.
- `src/authority/forwarded-request-schema.ts` already reads `floor` on an asking unit (`askingUnitSchema`), so no reader change is needed.
- AGENTS.md constraints: pnpm only; package work runs from the repo root; no workflow tool changes, so no Pi restart before `/ship`.

### How the evidence was produced

- **Reproduction:** a disposable Vitest spike (deleted before this commit) on `main` at `707c170a`.
  The child half ran the real tree-sitter parser (`BashProgram.parse`) and `resolveBashCommandCheck` over a real `PermissionResolver` on `createInMemoryGlobalManager({ permission: { bash: { "*": "ask" } } })`; its `askingUnits` (and chain `floor`) were handed to a real `ResolverServingPolicy` over three in-memory parent policies.
  The control is the parent's own gate: the same parse and `resolveBashCommandCheck` over the parent's policy.
  n = 1 per row; the path is deterministic and uncached.
- **Prototype:** the same spike with `resolveCommandUnit` computing the would-apply floor from the `BashCommand` and `withAskingUnits` stamping `check.floor ?? allowFloor`, serving code unchanged (reverted before this commit).
  Every floor mismatch against the control disappeared; the only mismatch left was the [#1182] row.
  The full package suite under the prototype failed two tests, both exact-equality `askingUnits` assertions on rule-asked wrapper units (`bash-command.test.ts` "nested where a command it runs is a wrapper in turn" and "only on the wrapper unit of a chain").
- **Reach:** the operator's review log holds 74 forwarded bash asks auto-approved by rule: 72 whose child-side `permission_request.waiting` entry named a wrapper floor, 2 with no executed unit, and none naming a wrapper the child asked about by rule (measured, joined on `requestId`).
  An in-process child in the same cwd composes the same rules the serving node resolves agent-scoped to it, so it asks by the same rule; the gap needs nodes whose composed policies differ (another project cwd, an out-of-process child, a mid-run config edit, a relay hop) (by construction).

## Design Overview

### Measured predicted effect

| Child runs (child `{"*": "ask"}`)                                  | Parent `{"*": "allow"}` today → after | Parent's own gate     |
| ------------------------------------------------------------------ | ------------------------------------- | --------------------- |
| `sudo rm x`, `xargs rm`                                            | allow → ask (`<indirection-…>`)       | ask `<indirection-…>` |
| `bash -c 'git status'`, `eval ls`                                  | allow → ask (`<opaque-…>`)            | ask `<opaque-…>`      |
| `git commit -F - <<'MSG' 2>&1 \| tail -4` (partly parsed)          | allow → ask (`<unparsed-…>`)          | ask `<unparsed-…>`    |
| `cat <<EOF ; rm -rf /tmp/x` (partly parsed)                        | allow → ask (`<unparsed-…>`)          | ask `<unparsed-…>`    |
| `sudo ls`, `xargs grep -l foo`, `time rm x`, `env`, `ls`           | allow → allow                         | allow                 |
| `time rm x` under parent `{"*": "allow", "rm *": "ask"}` ([#1182]) | allow → allow                         | ask `rm *`            |

All rows measured through the spike and prototype; `…` abbreviates the sentinel.
Under a parent `{"*": "ask"}` every row asks on `*` before and after.
A child under `{"*": "allow"}` already forwards the raised floor; those rows are unchanged.

### One predicate for "what a wrapper's allow becomes"

`resolveWrapperUnit` decides three outcomes for a wrapper whose own rule allowed: floored, kept on its own rule (`no-command`), or resolved by the inner command.
The stamp needs the first answer without a resolved check, so the decision moves into a value function both read:

```typescript
/** What a wrapper unit's `allow` becomes, decided by the parse alone. */
type WrapperAllow =
  | { kind: "floored"; sentinel: string }
  | { kind: "own-rule" } // a `no-command` exemption
  | { kind: "inner-rule"; exemption: FloorExemption; inner: string };

/** Undefined for a unit that is not a wrapper. */
function wrapperAllowOf(cmd: BashCommand): WrapperAllow | undefined;
```

`resolveWrapperUnit` keeps its guard (`!wrapperKind || base.state !== "allow" || isSessionGrant(base)` returns `base`) and switches on `wrapperAllowOf(cmd)`, so the `inner` text arrives narrowed and no unreachable `undefined` guard is needed.
The defensive pair (an exemption with no `executedUnit`) maps to `floored`, as today.

The floor a unit's `allow` takes, for the stamp:

```typescript
/** The floor this unit's `allow` takes, wherever it is resolved. */
function allowFloorOf(cmd: BashCommand): string | undefined {
  const wrapper = wrapperAllowOf(cmd);
  if (wrapper?.kind === "floored") return wrapper.sentinel;
  return cmd.parseUnresolved ? UNPARSED_SUBTREE_SENTINEL : undefined;
}
```

Why the value equals today's wherever a floor raised the ask (traced by the tidy-first assessor and by hand):

- The wrapper sentinel is raised only for a wrapper whose rule allowed and which no exemption covers, which is exactly `floored`.
- The unparsed sentinel is raised only for a `parseUnresolved` unit whose decided check is a non-session `allow`, which a `floored` wrapper never is, so `allowFloorOf` also answers the unparsed sentinel there.
- Only `bash-command.ts` sets `floor` (`floorToAsk` and the unparseable-command literal), and the executed-command deny never asks.

So `withAskingUnits` stamps `allowFloorOf` alone, never `check.floor ?? …`.

### The child's asking units

`ResolvedUnit` gains a **required** `allowFloor: string | undefined`, set in `resolveCommandUnit` from `allowFloorOf(cmd)` and restated by `floorUnparsedUnit`'s rebuild, as [#1176] made `executedCommands` required so a rebuilding site must state it.
`withAskingUnits` stamps `floor: allowFloor` on each asking unit when it is defined, and nothing when it is not: an empty or absent floor keeps every non-wrapper unit's shape exactly.

```typescript
.map(({ check, spellings, executedCommands, allowFloor }) => ({
  command: check.command ?? "",
  ...(spellings.length === 0 ? {} : { spellings: [...spellings] }),
  ...(check.matchedPattern === undefined ? {} : { matchedPattern: check.matchedPattern }),
  ...(allowFloor === undefined ? {} : { floor: allowFloor }),
  ...(executedCommands.length === 0 ? {} : { executedCommands: [...executedCommands] }),
}))
```

### The serving node

`honorChildFloor` keeps its logic and also stamps `floor` on the check it clamps, as `floorToAsk` does locally:

```typescript
return { ...check, state: "ask", matchedPattern: floor, floor };
```

`ForwardedRequestServer.resolveDecision` then logs `check?.floor` on `forwarded_permission.prompted` in place of `request.accessIntent?.floor`.
So the entry names a floor exactly when the floor clamped this node's `allow`, which covers the new case (a rule-asked unit's floor) and stops naming a floor when the parent asked by its own rule.

### Narrowing

`narrowedAccessFacts` drops the chain-level `floor` and keeps the remaining units, each with its own.
The test oracle `makeBashChainPromptDetails` (`test/helpers/prompt-details-fixtures.ts`) derives its chain floor the way the gate does: from a unit whose floor raised its ask (`unit.floor !== undefined && unit.matchedPattern === unit.floor`), since after this change a unit can carry a floor that raised nothing.

### Edge cases stated as behavior

| Case                                                               | Result                                                   | Step                                                                                        |
| ------------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Rule-asked non-exempt wrapper (`sudo rm x`, `xargs rm`) forwarded  | carries its wrapper sentinel; parent `allow` asks        | 6                                                                                           |
| Rule-asked opaque payload (`bash -c 'git status'`, `eval ls`)      | carries `<opaque-bash-wrapper>`                          | 6                                                                                           |
| Rule-asked partly parsed unit                                      | carries `<unparsed-bash-subtree>`                        | 6                                                                                           |
| Floor-exempt wrapper (`xargs grep -l foo`, `sudo ls`, `time rm x`) | carries none                                             | 6                                                                                           |
| A wrapper that names no command (`env`)                            | carries none                                             | 6                                                                                           |
| A non-exempt wrapper that is also parse-unresolved                 | the wrapper sentinel                                     | 6                                                                                           |
| An exempt wrapper that is also parse-unresolved                    | `<unparsed-bash-subtree>`                                | 6                                                                                           |
| A floor raised by the child's `allow`                              | the same value as today                                  | 6                                                                                           |
| Parent session grant on the forwarded unit                         | allow (unchanged)                                        | existing: `serving-policy.test.ts` "approves a command the serving session already granted" |
| Parent deny on the unit or a command it runs                       | deny (unchanged)                                         | 6                                                                                           |
| Exemption without `executedUnit` (defensive)                       | floored, locally and in the stamp                        | 1                                                                                           |
| Floor clamps a serving `allow`                                     | served check carries `floor`; prompted entry names it    | 3, 4                                                                                        |
| Parent asks by its own rule on a floored unit                      | prompted entry carries no `floor`                        | 4                                                                                           |
| Request with no access intent                                      | prompted entry carries no `floor`                        | 4                                                                                           |
| A link narrows a chain whose remaining unit carries a floor        | narrowed facts carry no chain `floor`; the unit keeps it | 5                                                                                           |
| Forwarded `time rm x` under parent `{"*":"allow","rm *":"ask"}`    | allow (known residual, [#1182])                          | 6                                                                                           |

### Design review

- **Dependency width:** `wrapperAllowOf` and `allowFloorOf` read `wrapperKind`, `floorExemption`, `executedUnit`, and `parseUnresolved` off `BashCommand`, all parse facts; no new parameter crosses a module.
- **Connascence of algorithm:** removed rather than added: the local floor and the stamp read `wrapperAllowOf`, which step 1 extracts before step 6 needs it.
- **Import edges:** none added in `src/`; `serving-policy.ts`, `forwarded-request-server.ts`, and `ask-narrowing.ts` keep their imports.
  Step 2's shared test helper imports `#src/access-intent/bash/program`, `#src/path/*`, and `#src/handlers/gates/bash-command` into `test/helpers/gate-fixtures.ts`, which none of them import back.
- **Tell-Don't-Ask:** the serving node still asks nothing of the wire object beyond the fact it judges with; `honorChildFloor` stays the one clamp.

## Module-Level Changes

- `src/handlers/gates/bash-command.ts`
  - Step 1: `WrapperAllow`, `wrapperAllowOf` (placed below `resolveWrapperUnit`, stepdown rule); `resolveWrapperUnit` switches on it; its doc.
  - Step 6: `allowFloorOf`; `ResolvedUnit.allowFloor` (required) and its doc; `resolveCommandUnit` sets it; `floorUnparsedUnit` restates it; `withAskingUnits` stamps it, and its doc ("each with its own floor" → the floor its `allow` takes).
- `src/policy/serving-policy.ts`
  - Step 3: `honorChildFloor` stamps `floor`; its doc.
  - Step 6: the class doc ("with the floor the child raised honored" → each unit's floor, whatever rule the child asked on).
- `src/authority/forwarded-request-server.ts` (step 4): `resolveDecision` logs the served check's `floor`; the class doc line naming `intent.floor` and the comment above the log call.
- `src/authority/ask-narrowing.ts` (step 5): `narrowedAccessFacts` drops the chain `floor`; its doc.
- `src/types.ts` (step 6): `AskingBashUnit` doc and a doc on `floor`; `PermissionCheckResult.floor` doc unchanged (still "raised").
- `src/authority/permission-forwarding.ts` (step 6): `ForwardedAccessFacts.askingUnits` doc ("each with its own floor" → the floor its `allow` takes); `floor` doc unchanged.
- Tests:
  - `test/handlers/gates/bash-command.test.ts`: step 2 imports the moved helpers; step 6 updates the two prototype-broken assertions (lines 1459 and 1472, re-locate with `rg -n 'only on the wrapper unit of a chain|nested where a command it runs' <file>`) to add `floor: "<opaque-bash-wrapper>"` and `floor: "<indirection-bash-wrapper>"`, and adds the stamp `describe`.
  - `test/helpers/gate-fixtures.ts` (step 2): the moved `resolverOver`/`decide`/`commandsOf`, exported under bash-specific names (`bashResolverOver`, `decideBashChain`, `bashCommandsOf`); `bash-command.test.ts` imports them with aliases so its 78 call sites do not change.
  - `test/policy/serving-policy.test.ts`: step 3 adds `floor` assertions; step 6 adds the parity table.
  - `test/authority/forwarded-request-server.test.ts` (step 4): "records the child's floor on the prompted entry of an ask it escalates" (line 127) gets a policy stub returning a floored check and is renamed for what it now pins; two new rows.
  - `test/authority/ask-narrowing.test.ts` (step 5): "carries the floor of a unit still asking" (line 120) and "drops the floor of the unit settled" (line 132) compare against the oracle without a chain `floor`.
  - `test/helpers/prompt-details-fixtures.ts` (step 5): the chain-floor derivation; `test/helpers/prompt-details-fixtures.test.ts` if it pins that derivation.
- Docs (step 7):
  - `docs/configuration.md` § Fail-closed behavior, the paragraph opening "A subagent's floored ask keeps its floor": a forwarded wrapper or partly parsed command keeps the floor whatever the subagent's own rule asked on, with the `sudo rm x` example; the chain paragraph's "forwarded with its floor".
  - `docs/subagent-integration.md` § Permission Forwarding, the "exception is a bash ask the child raised through a synthetic floor" sentence: the floor rides every forwarded wrapper or partly parsed command, not only one the floor raised.
  - `docs/glossary.md` § Wrapper unit: a forwarded wrapper unit carries the floor its `allow` takes, so the serving node floors it too.
  - `docs/decisions/0013-permission-policy-model.md`: an amendment dated at implementation (`date -u +%Y-%m-%d`) recording that a forwarded unit carries the floor its `allow` takes, decided by the parse, and that the serving node's order is the unit's own deny, a deny on a command it runs, then that floor; the frontmatter `amended:` date and the status line's "as amended through" date.
  - `docs/architecture/architecture.md`: the `bash-command.ts` entry (`wrapperAllowOf`, `allowFloorOf`, `withAskingUnits`'s `floor?` meaning), the `serving-policy.ts` entry (`honorChildFloor` stamps `floor`; "the child's bash `floor`" wording), the `forwarded-request-server.ts` entry ("records the child's `floor` on the `forwarded_permission.prompted` entry" → the floor that clamped this node's `allow`), the `ask-narrowing.ts` entry (the narrowed facts no longer carry `floor`), line 788's "a child's forwarded floor"; this issue's roadmap step `✅` (heading and the `S1178` Mermaid node) with a `Landed:` note, and its `Outcome:` example `sudo ls` → `sudo rm x`.
  - `.pi/skills/package-pi-permission-system/SKILL.md` § Debugging, after "A forwarded wrapper unit carries those executed commands child-fixed": it also carries the floor its `allow` takes.
  - Before editing, grep `packages/pi-permission-system/docs/`, `.pi/skills/`, and the package's `src/` and `test/` comments for "floor the child raised", "floor that raised", "child's floor", "forwarded floor", and "with its floor" to catch prose this list misses.
- Predicted unchanged:
  - `src/authority/forwarded-request-schema.ts`: `askingUnitSchema` already reads `floor`.
  - `src/handlers/gates/tool.ts` (`floorFact`, `askingUnitsFact`): the chain floor stays "raised", and units pass whole.
  - `src/authority/approval-escalator.ts`: the relay spreads the facts.
  - `src/access-intent/bash/*`: every fact the stamp reads is already produced.
  - `test/composition-root.test.ts` "forwards the floor that raised a child's bash ask" (line 357): a raised floor's value is unchanged; it stayed green under the prototype.
  - `test/authority/forwarded-request-server.test.ts` "carries the floor that raised a bash ask onto the escalated ask details" (line 645): the projection is unchanged.
  - `test/handlers/gates/bash-command-metamorphic.test.ts`, `test/service/bash-advisory-check.test.ts`: the local decision is unchanged.
  - `README.md` (no forwarding floor prose), `docs/cross-extension-api.md` (no `PromptRequestFacts` field changes), `docs/domain-model.md`.

## Test Impact Analysis

1. **New tests the change enables:** a cross-node parity table (the real child gate → a real serving policy, compared with the parent's own gate over the same parse), which pins the goal itself rather than the stamp's shape; step 2's shared helpers make it a few lines per row.
2. **Redundant tests:** none removed.
   `serving-policy.test.ts` § "ResolverServingPolicy honors the floor the child raised" stays: it pins `honorChildFloor`'s guards (deny, ask, session grant), which the parity table only samples.
3. **Tests that stay as they are:** every `serving-policy.test.ts` chain, spelling, and executed-command test (units with no floor keep today's result); the composition-root forwarded-floor test; the wrapper-floor and transparency suites in `bash-command.test.ts` (lines 289–620), which pin step 1's refactor.

## Invariants at risk

| Invariant (source)                                                                                | Constituency                               | Pinned by                                                                                                  |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| A forwarded floor clamps a serving `allow`; a deny, an ask, and a session grant pass ([#1029])    | serving nodes under a permissive catch-all | `serving-policy.test.ts` "honors the floor the child raised" `describe`; composition-root line 357         |
| A raised floor's forwarded value is unchanged                                                     | un-upgraded serving nodes                  | composition-root line 357 (`sudo rm x` under child allow); step 6's "a floor the child's allow raised" row |
| Each asking unit is judged, most restrictive wins ([#1030])                                       | forwarded chains                           | `serving-policy.test.ts` "judges every unit the child left asking"; step 6's `ls && sudo rm x` parity row  |
| An executed-command deny decides ahead of the floor ([#1176])                                     | parents denying a wrapped command          | `serving-policy.test.ts` "denies a unit whose executed command its rules deny" (the floored-unit row)      |
| A session grant is never floored locally ([#1033])                                                | local session-grant holders                | `bash-command.test.ts` session-grant tests; step 1 keeps `resolveWrapperUnit`'s guard                      |
| An exemption decides only on an `allow`, so it never weakens a deny or ask (ADR 0013 §11, [#803]) | every local policy                         | the transparency suites (lines 289–620); step 1 keeps the guard ahead of the switch                        |
| A malformed `floor` drops the intent rather than reading wider (ADR 0008 §4)                      | serving nodes                              | `forwarding-io.test.ts` malformed rows (unchanged reader)                                                  |

No quantitative invariant applies: the stamp adds one optional string to some forwarded units, and the serving node does no new resolution.

## TDD Order

1. **`refactor(pi-permission-system): decide what a wrapper's allow becomes in one place`.**
   Extract `WrapperAllow` and `wrapperAllowOf(cmd)` from `resolveWrapperUnit` in `bash-command.ts`, per Design Overview; `resolveWrapperUnit` keeps its guard and switches on the result.
   Prepares step 6: the stamp reads the same predicate the local floor does, so the two cannot drift.
   Behavior-neutral, so no new tests; the existing wrapper suites pin it.
   Killing mutations (applied and reverted to confirm the suites pin the extraction): map an exemption with no `executedUnit` to `own-rule` (kills "floors an exemption that names no inner command", line 555); map `no-command` to `floored` (kills the `env` "resolves by its own rule" tests).
   Verify: `bash-command.test.ts`, `bash-command-metamorphic.test.ts`, `bash-advisory-check.test.ts`, `check`.
   An extraction is a copy: re-read the moved branches against the `code-design` skill before committing.

2. **`test(pi-permission-system): share the bash chain test helpers`.**
   Move `resolverOver`, `decide`, `commandsOf`, and their `normalizer` from the bottom of `bash-command.test.ts` (around line 2030) to `test/helpers/gate-fixtures.ts`, exported as `bashResolverOver`, `decideBashChain`, `bashCommandsOf`; `bash-command.test.ts` imports them aliased to the old names.
   Prepares step 6's parity table, which needs the child's decision and the parent's own gate over one parse.
   Mechanical, no new tests, so no killing mutation.
   Verify: `bash-command.test.ts` green with an unchanged test count; `check`; `pnpm fallow dead-code`.

3. **`refactor(pi-permission-system): a serving node's floored check names the floor that clamped it`.**
   `honorChildFloor` returns `{ ...check, state: "ask", matchedPattern: floor, floor }`.
   Typed `refactor:`: nothing reads the served check's `floor` until step 4.
   `serving-policy.test.ts`: "clamps an allow rule to an ask naming the floor" asserts `result.floor` is `WRAPPER`; "leaves an ask rule's own pattern" asserts `result.floor` is `undefined`; one per-unit row (a `unitsIntent` unit with `floor: WRAPPER` under `{"*": "allow"}`) asserts the same.
   Killing mutation: drop `floor` from `honorChildFloor`'s return (the two clamped assertions, red).
   Verify: the file, `check`.

4. **`fix(pi-permission-system): a forwarded ask's review entry names a floor only when it decided`.**
   `resolveDecision` logs `check?.floor` on `forwarded_permission.prompted`; the doc and comment.
   `forwarded-request-server.test.ts`, under `describe("processInbox — recorded-authority resolution")`:
   - the existing line-127 test gets `policy: { resolve: () => makeCheckResult({ state: "ask", matchedPattern: WRAPPER, floor: WRAPPER }) }` and asserts the entry's `floor` (renamed to name the floor that clamped this node's allow);
   - a request carrying `floor: WRAPPER` whose policy asks by its own rule (`makeCheckResult({ state: "ask", matchedPattern: "*" })`) logs an entry with no `floor` key (assert on the captured call with `not.toHaveProperty("floor")`);
   - a request whose units carry the floor and whose chain `floor` is absent, with a policy returning the floored check, logs `floor`;
   - a request with no `accessIntent` (escalated without consulting the policy) logs an entry with no `floor` key.

   Killing mutations: read `request.accessIntent?.floor` again (the own-rule row and the unit-floor row, red); log nothing (the line-127 test, red).
   Verify: the file, `check`.

5. **`refactor(pi-permission-system): a narrowed ask leaves each floor on its unit`.**
   `narrowedAccessFacts` drops the chain-level `floor` and keeps `[...remaining]`; its doc.
   `prompt-details-fixtures.ts`: the chain floor comes from a unit whose floor raised its ask (`unit.floor !== undefined && unit.matchedPattern === unit.floor`), as `withChainFloor` derives it.
   Typed `refactor:`: no decision or log reads a narrowed ask's chain floor (Background).
   `ask-narrowing.test.ts`: "carries the floor of a unit still asking" asserts the narrowed `accessIntent` has no `floor` and its `askingUnits` keep the wrapper's; "drops the floor of the unit settled" stays an oracle comparison over the floor-free oracle.
   Killing mutation: restore the copy of the first remaining unit's `floor` (the first test, red).
   Verify: `ask-narrowing.test.ts`, `prompt-details-fixtures.test.ts`, `authorizer-chain*.test.ts`, the full suite, `check`.

6. **`fix(pi-permission-system)!: a parent's allow no longer approves a subagent's forwarded wrapper its own gate would prompt for`.**
   `allowFloorOf`, `ResolvedUnit.allowFloor`, the stamp in `withAskingUnits`, and the docs in `bash-command.ts`, `serving-policy.ts`, `types.ts`, `permission-forwarding.ts`.
   Update in the same commit the two `toStrictEqual` assertions the prototype broke.
   New `describe("each asking unit carries the floor its allow takes")` in `bash-command.test.ts` beside "each wrapper unit carries the commands it runs", with `decide({ "*": "ask" }, …)` and exact `askingUnits` values written by hand:
   - `sudo rm x` → `floor: "<indirection-bash-wrapper>"`; `bash -c 'git status'` and `eval ls` → `floor: "<opaque-bash-wrapper>"`;
   - `git commit -F - <<'MSG' 2>&1 | tail -4\nmsg\nMSG` → every unit carries `floor: "<unparsed-bash-subtree>"`;
   - `xargs grep -l foo`, `time rm x`, `env`, `ls` → no `floor` key;
   - a hand-built non-exempt wrapper that is also `parseUnresolved` → the wrapper sentinel; a hand-built exempt one → the unparsed sentinel;
   - a floor the child's `allow` raised (`decide({ "*": "allow" }, "sudo rm x")`) → the same unit as before this change.

   New `describe("a forwarded unit is floored as the serving node's own gate floors it")` in `serving-policy.test.ts`, a parity table over the shared helpers: the child decides under `{"*": "ask"}`, its `askingUnits` go to `servingPolicyOver(parent)` through `unitsIntent`, and the served `state` and `matchedPattern` equal `decideBashChain(parent, command)`'s.
   Rows: the Design Overview table's commands under parents `{"*": "allow"}` and `{"*": "ask"}`, plus `ls && sudo rm x` and `{"*": "allow", "sudo *": "deny"}` on `sudo rm x`; the [#1182] row (`time rm x` under `{"*": "allow", "rm *": "ask"}`) as `test.fails`, its comment naming the residual.

   Killing mutations, one per class:
   - stamp `check.floor` (today's projection) instead of `allowFloor` (the rule-asked stamp rows and every new parity `allow`-parent row, red);
   - drop the `parseUnresolved` half of `allowFloorOf` (the unparsed rows, red);
   - floor every wrapper, ignoring the exemption (the exempt stamp rows and their parity rows, red, since the parent's own gate allows);
   - stamp the floor on every unit, wrapper or not (the `ls` row, red).

   Commit body ends with:

   ```text
   BREAKING CHANGE: a subagent's forwarded wrapper command (sudo, xargs,
   find -exec, env, bash -c, eval, ...) or partly parsed command is now
   floored to a prompt by the parent even when the subagent's own policy
   asked about it by rule, so a parent "*": "allow" no longer approves it.
   Allow it for the session, or let auto-approve answer it, as for the
   parent's own wrapper prompts.
   ```

   Verify: `bash-command.test.ts`, `serving-policy.test.ts`, the full suite, `check`, `lint`, `pnpm fallow dead-code`.

7. **`docs(pi-permission-system): a forwarded wrapper keeps its floor whatever rule the subagent asked on`.**
   Every doc in Module-Level Changes' step-7 list, the ADR 0013 amendment dated from `date -u +%Y-%m-%d`, and the roadmap `✅` plus `Landed:` note and `Outcome:` correction; run the listed grep first, including `src/` comments.
   Verify: `pnpm exec rumdl check` on each edited file.

## Risks and Mitigations

- **The stamp and the local floor drift.**
  A new exemption added to `resolveWrapperUnit` but not to the stamp would floor on the serving node what the child's gate exempts (over-asking) or the reverse.
  Mitigation: both read `wrapperAllowOf` (step 1); step 6's parity table compares against the parent's own gate, which reads the same function.
- **A unit gains a floor that its raised value would contradict.**
  Mitigation: the branch-by-branch equality in Design Overview, and step 6's raised-floor row plus composition-root line 357.
- **Over-asking on the parent.**
  Every newly floored ask is one the parent's own gate would floor for the same command; the exempt rows of the parity table pin that no exempt wrapper gains a floor.
  The reach is bounded to nodes with differing composed policies (measured: none in the operator's log).
- **The review log loses a field some reader relied on.**
  `forwarded_permission.prompted` stops naming a floor when the parent asked by its own rule; no code reads the review log, and the entry now states what decided.
- **The test oracle masks a narrowing mismatch.**
  Mitigation: step 5 changes the fixture's derivation to the gate's (raised floors only) in the same commit that drops the narrowed chain floor.

## Open Questions

- Whether [#1183] supersedes the per-fact wire this change extends; deferred to its own planning.

[#803]: https://github.com/gotgenes/pi-packages/issues/803
[#1029]: https://github.com/gotgenes/pi-packages/issues/1029
[#1030]: https://github.com/gotgenes/pi-packages/issues/1030
[#1033]: https://github.com/gotgenes/pi-packages/issues/1033
[#1176]: https://github.com/gotgenes/pi-packages/issues/1176
[#1181]: https://github.com/gotgenes/pi-packages/issues/1181
[#1182]: https://github.com/gotgenes/pi-packages/issues/1182
[#1183]: https://github.com/gotgenes/pi-packages/issues/1183
