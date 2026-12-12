---
issue: 1174
issue_title: "pi-permission-system: a narrowed bash chain ask keeps the gate's deny-aware session patterns"
---

# A narrowed bash chain ask keeps the gate's deny-aware session patterns

## Release Recommendation

**Release:** ship independently

This issue's roadmap step carries `Release: independent`, and the package's Release batches section states there is no batch.
The change is two `fix:` commits, each a release vehicle on its own.

## Problem Statement

[#1120] made the per-tool gate's bash session suggestion deny-aware.
When a unit's arity pattern (`systemctl restart *`) would cover a config `deny` (`systemctl restart trader`), the gate offers the exact command instead, and the label names the deny.

When an authorizer link returns `allow_units`, `narrowAsk` (`src/authority/ask-narrowing.ts`) rebuilds the remaining units' session option from their command text with `NO_COVERED_DENIES`.
It runs on the adjudicating node, which for a forwarded ask is the serving node and holds none of the child's rules, so the narrowed option goes back to the broad arity pattern and names no deny.
A config `deny` still outranks the session layer, so nothing is allowed that should not be.
But a human who answers the narrowed prompt "for this session" records the broad pattern, and a later non-denied command under it (`systemctl restart foo`) then runs without a prompt.

The narrowed option is also one the original ask never offered, which contradicts ADR 0007 §9 ("narrowing only ever shrinks what the human is asked to grant") and the package rule that a narrowing refuses "an option the original ask never offered".

## Goals

- A narrowed bash chain ask grants, for each remaining unit, the pattern the gate chose for it, on a local ask and on a forwarded one alike.
- A narrowed local ask's label still names the config denies its remaining units' arity patterns would cover.
- A narrowed ask offers a session option only when every pattern it would grant is one the original ask offered.
- Not breaking: a narrowed prompt now offers what the un-narrowed prompt already offered, and the forwarding wire gains one optional field.
  Two `fix:` commits, as the roadmap step records.

## Non-Goals

- **The label on a forwarded ask.**
  A forwarded request carries no `sessionLabel` ([#1172]'s Non-Goal), so a narrowed forwarded ask still gains none, and the serving dialog keeps the label it builds from the grants.
  The covered denies travel for the grant's pattern, not for a label.
- **A serving node labelling or choosing by its own denies.**
  A subagent-scoped grant is matched against the child's rules, so the child's choice is the right one to keep; the serving node's denies still outrank a whole-session grant recorded there.
- **A separate wire type for asking units.**
  `AskingBashUnit` already carries facts only the gate stamps (`matchedPattern` for narrowing); after this change it carries one more that `PermissionCheckResult.askingUnits` never sets.
  Splitting the check's unit type from the wire's touches eight consumers and is recorded as a deferred tidying.
- **A per-unit fallback in the subset guard.**
  The guard is all-or-nothing: a narrowed ask with any unit whose pattern was not offered offers no session option at all, rather than a partial grant or an inferred one.
- **[#1131]** (the serving node narrows a forwarded ask by its own rules) will call the same `narrowAsk` and inherits both the per-unit facts and the guard; it is not built here.
- **[#1175]** (a stable id and source span per asking unit) adds fields to the same type and schema; whichever lands second rebases.
- **[#1181]** (bash as ADR 0013 §10's verdict tree) may reshape the wire's unit list later; this change adds a flat optional field in the existing shape.
- **Single-unit asks.**
  A narrowing needs at least one unit settled and one left, so an ask with one asking unit is never narrowed, and the gate's single-unit arm (`suggestBashSessionPattern`) is unchanged.

## Background

- `describeToolGate` (`src/handlers/gates/tool.ts`) builds a bash ask's session option in `valueSessionOption`.
  A chain with several asking units calls `suggestBashChainSessionPatterns(commands, coveredDenies)`, where `coveredDenies` is the `DenyCoverage` role bound to the `bash` surface and the call's agent (`NO_COVERED_DENIES` when the pipeline has none).
  The access facts carry `check.askingUnits` verbatim through `askingUnitsFact(check)`.
- `src/presentation/pattern-suggest.ts`: the private `denyAwareBashPattern(command, coveredDenies)` both looks up the denies the arity pattern covers and chooses the exact command when there are any; `suggestBashSessionPattern` and `suggestBashChainSessionPatterns` route through it.
- `narrowAsk` / `narrowedDetails` (`src/authority/ask-narrowing.ts`) is pure over data and serves a local ask and a serving node's rebuilt one alike.
  It calls `suggestBashChainSessionPatterns(remainingCommands, NO_COVERED_DENIES)`, offers a grant only when the original carried `sessionApproval` (presence, not content), and sets a label only when the original carried `sessionLabel`.
- `AskingBashUnit` (`src/types.ts`) is both the check's unit (`PermissionCheckResult.askingUnits`, built by `bash-command.ts`) and the wire's (`ForwardedAccessFacts.askingUnits`).
  Its optional facts (`spellings`, `executedCommands`) are absent when empty, never `[]`.
- The forwarded request is read by one Zod schema (`src/authority/forwarded-request-schema.ts`); unknown keys are stripped at every level, and a malformed `askingUnits` entry drops the whole access intent.
  `toAccessFacts` (`forwarded-request-server.ts`) passes `askingUnits` through whole, and `ParentAuthorizer` writes `details.accessIntent` through unchanged.
- On a forwarded ask the narrowed grants reach the child as `narrowedGrants` (a subagent-scoped answer) or the serving node's `SessionRules` (`applyGrantScope`, a whole-session answer); both read `narrowed.sessionApproval`.
- Zones: `handlers/` and `authority/` already import `presentation/pattern-suggest.ts`, and `presentation/` already imports `#src/types`.
  No new cross-directory edge.
- Package skill: "A change that relieves or narrows an ask … lists in its plan the inputs it must refuse … an option the original ask never offered" — the subset guard below.

## Design Overview

### How the defect was reproduced

A disposable spike (deleted) reused `gateWithAssignmentLink` from `test/handlers/gates/bash-chain-session-approval.test.ts`: the real `BashProgram` parse, a real `PermissionResolver` over an in-memory global policy passed as the pipeline's `denyCoverage`, the real `AuthorizerSelection` chain with the assignment link, and the real runner and `SessionRules`.
The policy was synthetic (`{"*": "allow", "bash": {"*": "ask", "systemctl restart trader": "deny"}}`), the code path real; n=1 per condition, since nothing in the path is stochastic or cached.
The control is the same run with an empty authorizer chain, so the ask reaches the dialog un-narrowed.

| Condition          | Dialog session label (measured)                                                                                             | Session rules recorded (measured)                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Control: no link   | `Yes, allow bash "F=x", "systemctl restart nginx", "npm test*" for this session (config denies "systemctl restart trader")` | `bash:F=x`, `bash:systemctl restart nginx`, `bash:npm test*` |
| Link settles `F=x` | `Yes, allow bash "systemctl restart *", "npm test*" for this session`                                                       | `bash:systemctl restart *`, `bash:npm test*`                 |

The forwarded half is code-traced, not spiked: the serving node runs the same `narrowAsk`, and both `narrowedGrants` and `applyGrantScope` read its `sessionApproval`.

### Decision (operator)

Each asking unit carries its covered denies as a child-fixed fact (shape (a) at the gate), and narrowing refuses a grant the original never offered (the subset guard).
Rejected: filtering the original grants by inference (no field, but the label loses its deny note, and a unit's exact text can equal another unit's arity pattern, as `ls *` beside `ls foo`), and handing `narrowAsk` the adjudicating node's coverage (the wrong rules for a subagent-scoped grant).

### The per-unit fact

```typescript
export interface AskingBashUnit {
  command: string;
  matchedPattern?: string;
  spellings?: readonly string[];
  floor?: string;
  executedCommands?: readonly ExecutedBashCommand[];
  /**
   * The config denies on the requesting node that this unit's arity session
   * pattern would cover, which is why its session pattern is the exact
   * command. Child-fixed: only the requesting node's policy knows them, and a
   * narrowed ask keeps the gate's choice by reading them. Absent when none;
   * never an empty list.
   */
  coveredDenies?: readonly string[];
}
```

One field serves both needs: a non-empty list chooses the exact command, and its entries are the label's deny note.
The name matches `ToolPathAccess.coveredDenies` (`readonly string[]`) in the same gate.

### The suggestion builders

```typescript
/** A bash unit as its session suggestion reads it: its denies already decided. */
export interface BashSessionUnit {
  readonly command: string;
  readonly coveredDenies?: readonly string[];
}

/** The config denies the command's arity pattern would cover; empty when it suggests none. */
export function bashCoveredDenies(command: string, coveredDenies: CoveredDenies): readonly string[];

export function suggestBashChainSessionPatterns(units: readonly BashSessionUnit[]): SessionPatternsSuggestion;

// unchanged signature, routed through bashCoveredDenies and the private choice
export function suggestBashSessionPattern(command: string, coveredDenies: CoveredDenies): SessionApprovalSuggestion;
```

The private `denyAwareBashPattern(command, denies)` becomes a choice over an already-computed list: non-empty → `exactBashCommand(command)`, else `suggestBashPattern(command)`.
`AskingBashUnit` satisfies `BashSessionUnit` structurally (ISP: the builder reads only `command` and `coveredDenies`).

### The gate stamps once

```typescript
// describeToolGate
const stamped = withCoveredDenies(check, coveredDenies); // check itself when it lists no asking units
const sessionOption = pathAccess
  ? pathSessionOption(gateSurface, pathAccess)
  : valueSessionOption(tcc.toolName, gateSurface, stamped, coveredDenies);
// …
...askingUnitsFact(stamped),
```

The chain option and the wire's asking units are built from the same stamped list, so the gate's offer and the facts a narrowing reads cannot disagree.
A unit whose list is empty keeps no key, which the schema's `.min(1)` requires and which keeps every existing strict-equality fixture (none configures a deny) unchanged.
A check with no `askingUnits` is returned as is, so the lookup is never consulted for an MCP or plain tool ask (pinned by `tool.test.ts`'s "does not consult the deny coverage" MCP case).

### Narrowing reads the facts and refuses an unoffered grant

```typescript
function narrowedSessionOption(
  offered: ForwardedSessionApproval | undefined,
  sessionLabel: string | undefined,
  remaining: readonly AskingBashUnit[],
): Pick<PromptPermissionDetails, "sessionApproval" | "sessionLabel"> {
  const suggestion = suggestBashChainSessionPatterns(remaining);
  const grantable =
    suggestion.patterns.length > 0 &&
    suggestion.patterns.every((pattern) => wasOffered(offered, suggestion.surface, pattern));
  // …sessionApproval when grantable; sessionLabel when grantable and the original carried one
}
```

`wasOffered` compares surface and pattern against `offered?.grants ?? []`, so an ask that offered none still gains none (the existing rule, now subsumed).

| Input                                                            | Narrowed session option                                  | Test (step)                            |
| ---------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------- |
| Current child, a remaining unit stamped with denies              | its exact command, label names the denies (local)        | 6                                      |
| Current child, forwarded                                         | its exact command, no label                              | 6                                      |
| Pre-[#1120] child: arity grants, no facts                        | arity patterns (offered)                                 | existing `ask-narrowing.test.ts` cases |
| [#1120]-era child: exact grant offered, no facts                 | none: the re-derived arity pattern was not offered       | 7                                      |
| Forged `coveredDenies` on a unit the original granted by arity   | none: its exact command was not offered                  | 7                                      |
| Malformed `coveredDenies` on the wire (`[]`, a string, a number) | the whole access intent is dropped, so the ask escalates | 6                                      |
| Older serving node (no schema field)                             | strips the key and narrows to arity, today's behavior    | not testable here (accepted skew)      |

Every narrowed grant is now a member of the original offer, which is itself child-supplied, so a forged child gains nothing it could not already forge in `sessionApproval`.

## Module-Level Changes

- `src/presentation/pattern-suggest.ts`: export `bashCoveredDenies` and `BashSessionUnit`; `suggestBashChainSessionPatterns(units)`; `denyAwareBashPattern` takes a deny list (steps 1–2).
- `src/types.ts`: `AskingBashUnit.coveredDenies?` with the doc above; the interface's lead comment names it (step 3).
- `src/handlers/gates/tool.ts`: `describeToolGate` stamps once (`withCoveredDenies`, a private helper below it) and hands the stamped check to `valueSessionOption` (step 3) and to `askingUnitsFact` (step 6); the chain arm passes `check.askingUnits` straight to the builder; doc comments on `valueSessionOption` and `askingUnitsFact` updated.
- `src/authority/forwarded-request-schema.ts`: `askingUnitSchema` gains `coveredDenies: z.array(z.string()).min(1).optional()`; its doc comment names it beside `spellings` (step 6).
- `src/authority/permission-forwarding.ts`: the `ForwardedAccessFacts.askingUnits` doc comment lists the covered denies (step 6; comment only).
- `src/authority/ask-narrowing.ts`: `narrowedSessionOption` extracted (step 4); passes `remaining` and drops the `NO_COVERED_DENIES` import (step 2); the subset guard (step 7); the `narrowAsk` doc comment and the `#1174` code comment rewritten to describe the facts and the guard (steps 6–7).
- Predicted unchanged, in the blast radius:
  - `src/authority/forwarded-request-server.ts`: `toAccessFacts` passes `askingUnits` whole, and `applyGrantScope` reads `narrowedGrants` already.
  - `src/authority/approval-escalator.ts`: writes `details.accessIntent` through unchanged.
  - `src/policy/serving-policy.ts`: judges `command`, `spellings`, `floor`, and `executedCommands` only.
  - `src/presentation/tool-ask-payload.ts`: `narrowBashAskPayload` and `buildToolAskPayload` read only `unit.command`.
  - `src/authority/authorizer-chain.ts`: calls `narrowAsk` and stamps `narrowedGrants` from its result.
- Tests: `test/presentation/pattern-suggest.test.ts`, `test/handlers/gates/tool.test.ts`, `test/authority/ask-narrowing.test.ts`, `test/helpers/prompt-details-fixtures.ts` and its `.test.ts`, `test/authority/authorizer-chain.test.ts` (the `askFor` wrapper's type only), `test/authority/forwarding-io.test.ts` (`describe("askingUnits")`), `test/authority/forwarded-request-server.test.ts`, `test/handlers/gates/bash-chain-session-approval.test.ts`, `test/composition-root.test.ts`.
  The three existing composition-root strict-equality assertions on forwarded `askingUnits` (configs with no bash deny) are predicted green.
- Docs (step 8):
  - `docs/session-approvals.md`: the `allow_units` paragraph's "Those patterns are the arity patterns…" sentence is now false; replace it with the kept choice and the no-option skew case.
  - `docs/subagent-integration.md` § Permission Forwarding: one sentence that each forwarded command also carries the denies its suggested pattern covers in the child.
  - `docs/glossary.md` § Asking unit: the session option after an `allow_units` keeps each unit's pattern as the gate chose it.
  - `docs/decisions/0007-model-judge-authorizer-chain-adr.md` §9 **Narrowing**: each unit keeps the gate's pattern, and a narrowed ask offers only patterns the original offered; plus a dated amendment bullet (date from `date -u +%Y-%m-%d`).
  - `docs/architecture/architecture.md`: the module-tree entries for `ask-narrowing.ts` (drop the `NO_COVERED_DENIES` / regains-the-arity-pattern clause; add the facts and the subset constraint), `pattern-suggest.ts` (the chain builder takes units with decided denies; `bashCoveredDenies`), `tool.ts` (stamps once; the option and the wire facts share the stamped units), and `forwarded-request-schema.ts` (`coveredDenies` in the asking-unit list); the roadmap heading `#### ✅ [#1174] …` with a `Landed:` line; the Mermaid node `S1174["✅ #1174<br/>…"]`; and ``[#1174] (`fix:`)`` in the Release batches' independently-releasable list, where it is missing today.

## Test Impact Analysis

1. New tests the change enables: `bashCoveredDenies` alone (step 1); the gate's wire facts carrying each unit's denies (step 6); a deny-aware narrowing oracle, `narrowAsk(askFor(units, { denyCoverage }), settled)` against `askFor(remaining, { denyCoverage })`, local and forwarded (step 6); the guard's refusals (step 7).
2. Redundant tests: the nested `describe("suggestBashChainSessionPatterns")` under "deny-aware bash session suggestions" in `pattern-suggest.test.ts` folds into the top-level one once units carry their own denies and no `covering()` lookup is needed (step 2).
3. Tests that stay as they are because they exercise the layer: `tool.test.ts`'s "grants the exact command only for the chain unit whose pattern covers it" (the gate's own option, through the real `describeToolGate` with a `DenyCoverage` role double), the existing `ask-narrowing.test.ts` oracle cases, and `bash-chain-session-approval.test.ts`'s "a link that allows part of a chain" cases.
   Adding `{ denyCoverage: resolver }` to `gateWithAssignmentLink` is predicted to leave them green, since their policy holds no bash deny.

## Invariants at risk

| Invariant (source)                                                                     | Pinned by                                                                                 | Constituency                             |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------- |
| The gate's chain suggestion falls back to the exact command per unit ([#1120] Outcome) | `tool.test.ts` "grants the exact command only for the chain unit whose pattern covers it" | the local human at an un-narrowed prompt |
| A forwarded ask gains no `sessionLabel` ([#1172] Non-Goal)                             | `ask-narrowing.test.ts` "replaces the display value and gains no session label"           | the serving human                        |
| An ask that offered no session grant gains none (ADR 0007 §9)                          | `ask-narrowing.test.ts` "gains none when it is narrowed"                                  | every narrowed prompt                    |
| A malformed `askingUnits` entry drops the whole intent (ADR 0008 §4, [#1067])          | `forwarding-io.test.ts` malformed-unit table, extended in step 6                          | the serving node's recorded authority    |
| A link settles only units the ask listed (ADR 0007 §9)                                 | `ask-narrowing.test.ts` "is unchanged when no named unit is asking"                       | link authors                             |

No quantitative invariant is involved.

## TDD Order

1. **Split the bash deny lookup from the session pattern choice.**

   - Red: `pattern-suggest.test.ts` new `describe("bashCoveredDenies")`: reports the lookup's denies for the arity pattern (`systemctl restart nginx` under a lookup covering `systemctl restart *` → `["systemctl restart trader"]`); empty when the lookup reports none; and for a comment-only command (`# note`) returns `[]` without consulting the lookup (`vi.fn` not called).
   - Green: export `bashCoveredDenies`; `denyAwareBashPattern(command, denies)` takes a list; both builders keep their signatures and route through the two.
   - Killing mutations: make `bashCoveredDenies` look up `exactBashCommand(command)` instead of the arity pattern (kills the first test); drop its empty-arity-pattern guard (kills the not-consulted test).
   - Commit: `refactor(pi-permission-system): split the bash deny lookup from the session pattern choice`.

2. **Build a chain's suggestion from units whose denies are decided.**

   - `suggestBashChainSessionPatterns(units: readonly BashSessionUnit[])`.
     `tool.ts`'s chain arm maps `check.askingUnits` to `{ command, coveredDenies: bashCoveredDenies(command, coveredDenies) }` locally.
     `ask-narrowing.ts` passes `remaining` and drops `NO_COVERED_DENIES`; behavior is unchanged because no unit carries the field yet.
   - Rewrite the five call sites in `pattern-suggest.test.ts` and fold the nested chain `describe` into the top-level one (units with `coveredDenies` replace the `covering()` lookup).
   - Killing mutation: make the builder choose on `[]` instead of `unit.coveredDenies` (kills the "falls back to the exact command only for the unit whose pattern covers a deny" case and `tool.test.ts`'s chain case).
   - Commit: `refactor(pi-permission-system): build a bash chain's session suggestion from units whose covered denies are decided`.

3. **Stamp each asking unit's covered denies once in the per-tool gate.**

   - Add `AskingBashUnit.coveredDenies?` (`src/types.ts`).
     `describeToolGate` builds the stamped check with `withCoveredDenies` (returns the check itself without `askingUnits`; omits the key for an empty list) and passes it to `valueSessionOption`, whose chain arm now hands `check.askingUnits` to the builder.
     `askingUnitsFact` still reads the unstamped `check`, so the wire is unchanged in this commit.
   - No new test: the relocation is pinned by `tool.test.ts`'s chain case and by the MCP "does not consult the deny coverage" case.
   - Killing mutation: pass the original `check` to `valueSessionOption` (kills the chain case: its grant becomes `systemctl restart *`).
   - Commit: `refactor(pi-permission-system): stamp each asking unit's covered denies once in the per-tool gate`.

4. **Extract the narrowed ask's session option.**

   - `narrowedSessionOption(offered, sessionLabel, remaining)` in `ask-narrowing.ts`, returning the `{ sessionApproval?, sessionLabel? }` fragment `narrowedDetails` spreads.
   - No new test; pinned by the existing "offers no session grant when no unit left suggests a pattern", "gains none when it is narrowed", and forwarded "gains no session label" cases.
   - Killing mutation: drop the helper's `sessionLabel !== undefined` condition (kills the forwarded case).
   - Commit: `refactor(pi-permission-system): extract the narrowed ask's session option`.

5. **Build a deny-aware bash chain ask in the prompt-details fixture.**

   - `test/helpers/prompt-details-fixtures.ts`: export `BashChainAskOptions { command?; forwarded?; denyCoverage?: DenyCoverage }` and pass `{ denyCoverage }` to `describeToolGate`.
     The fixture takes the role by type only; callers build it with `makeDenyCoverage` from `gate-fixtures.ts`, which already imports this module, so the fixture must not import it back.
     The `askFor` wrappers in `ask-narrowing.test.ts` and `authorizer-chain.test.ts` take `BashChainAskOptions`.
   - `prompt-details-fixtures.test.ts`: with a coverage reporting `systemctl restart trader` for `systemctl restart *`, the details offer `systemctl restart nginx` exactly and the label names the deny.
   - Killing mutation: drop `denyCoverage` from the fixture's `describeToolGate` options (kills the new fixture test).
   - Commit: `test(pi-permission-system): build a deny-aware bash chain ask in the prompt-details fixture`.

6. **A narrowed ask keeps the gate's deny-aware patterns, locally and forwarded.**

   - Red, outermost first: `bash-chain-session-approval.test.ts`, a nested `describe` under "a link that allows part of a chain" for a unit whose pattern would cover a config deny.
     `gateWithAssignmentLink` passes `{ denyCoverage: resolver }` to `ToolCallGatePipeline`, as `index.ts` does.
     Policy `{"*": "allow", "bash": {"*": "ask", "systemctl restart trader": "deny"}}`, command `F=x && systemctl restart nginx && npm test`.
     Assert the dialog's `sessionLabel` is `Yes, allow bash "systemctl restart nginx", "npm test*" for this session (config denies "systemctl restart trader")` and the recorded rules are `["bash:systemctl restart nginx", "bash:npm test*"]` (the spike measured `systemctl restart *` here pre-change).
   - Red, inner:
     - `tool.test.ts`, deny-aware describe: a chain's `promptDetails.accessIntent.askingUnits` strict-equal `[{ command: "npm test" }, { command: "systemctl restart nginx", coveredDenies: ["systemctl restart trader"] }]`.
     - `ask-narrowing.test.ts`, new `describe("a unit whose pattern would cover a config deny")`: `narrowAsk(askFor([assignment, restart, tests], { denyCoverage }), [assignment.command])` strict-equals the narrowed result with `askFor([restart, tests], { denyCoverage })`, once local and once `forwarded: true`.
     - `forwarding-io.test.ts` `describe("askingUnits")`: the round-trip case includes `coveredDenies`; the malformed table gains `coveredDenies: []`, `coveredDenies: "x"`, and `coveredDenies: [42]`, each dropping the intent.
     - `forwarded-request-server.test.ts`: beside "a link that allows part of a forwarded chain…", a request whose second unit carries `coveredDenies: ["systemctl restart trader"]` with grants `F="a *"` and `systemctl restart nginx`; a whole-session answer records `bash:systemctl restart nginx`.
     - `composition-root.test.ts`, beside "forwards each asking unit…": a child under `bash: {"*": "ask", "systemctl restart trader": "deny"}` running `ls && systemctl restart nginx` writes `askingUnits` with `coveredDenies` on the second unit only, which proves `index.ts`'s `denyCoverage` wiring reaches the stamp.
   - Green: `askingUnitsFact(stamped)` in `describeToolGate`; `askingUnitSchema` gains `coveredDenies`; doc comments in `types.ts`, `permission-forwarding.ts`, `forwarded-request-schema.ts`, `tool.ts`, and `ask-narrowing.ts` describe the fact.
   - Killing mutations, one per class:
     - `askingUnitsFact(check)` (unstamped) kills the `tool.test.ts`, composition-root, `ask-narrowing.test.ts`, and acceptance cases.
     - In `narrowedSessionOption`, pass `remaining.map(({ command }) => ({ command }))` to the builder; this kills the `ask-narrowing.test.ts` deny cases and the acceptance case.
     - Delete the schema's `coveredDenies` line; this kills the round-trip case (the key is stripped) and the serving-node case.
     - Drop its `.min(1)`; this kills the `[]` row.
   - Commit: `fix(pi-permission-system): a narrowed bash chain ask keeps the gate's deny-aware session patterns`.

7. **A narrowed ask never offers a grant the original did not.**

   - Red: `ask-narrowing.test.ts` new `describe("a grant the original ask never offered")`:
     - a deny-aware original whose `accessIntent.askingUnits` have `coveredDenies` stripped (the [#1120]-era child) narrows to details with no `sessionApproval` and no `sessionLabel`, its payload still naming `systemctl restart nginx`;
     - an original without denies whose remaining unit carries a forged `coveredDenies` narrows to details with no `sessionApproval`.
   - Green: the subset guard in `narrowedSessionOption`.
   - Killing mutation: make `grantable` `offered !== undefined && suggestion.patterns.length > 0` (kills both new cases).
   - Commit: `fix(pi-permission-system): a narrowed bash chain ask never offers a session grant the original ask did not`.

8. **Docs.**

   - The files and passages listed under Module-Level Changes → Docs, including the roadmap `✅`, its `Landed:` line, the Mermaid node, and the Release batches entry.
   - Verify: `pnpm exec rumdl check` on each edited file; `grep -n "NO_COVERED_DENIES\|regains the arity" packages/pi-permission-system/docs` prints nothing.
   - Commit: `docs(pi-permission-system): document narrowed asks keeping the gate's deny-aware patterns`.

## Risks and Mitigations

- **The child's deny patterns travel on the wire.**
  They reach the mode-restricted request file and, through `accessIntent.askingUnits`, any link on the serving node.
  Accepted: they are config patterns, not values, and the child's `matchedPattern` already travels the same way; ADR 0011 §10 bounds disclosure toward the child, not from it.
- **Version skew.**
  An older serving node strips the key and narrows to arity patterns, today's behavior.
  A newer serving node reading an [#1120]-era child's request offers no session option, by the guard; approve-once still works.
  A pre-[#1120] child's arity grants pass the guard.
- **A strict-equality fixture breaks because the gate now stamps every unit.**
  The stamp omits an empty list, and the configs in `tool.test.ts` line 301 and the three composition-root cases hold no bash deny; the Tidy-First assessor checked each.
- **The guard refuses a legitimate narrowing.**
  Only if the stamped facts and the gate's own option disagree, which step 3 rules out by building both from one stamped list; step 6's oracle tests compare narrowing against the gate itself.
- **An exact command holding `*` or `?` is still a glob.**
  Unchanged from [#1120]'s accepted residual; the deny stays final.

## Open Questions

- None blocking.
  Whether the check's unit type and the wire's should split is the deferred tidying in the Planning stage note.

[#1067]: https://github.com/gotgenes/pi-packages/issues/1067
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1131]: https://github.com/gotgenes/pi-packages/issues/1131
[#1172]: https://github.com/gotgenes/pi-packages/issues/1172
[#1175]: https://github.com/gotgenes/pi-packages/issues/1175
[#1181]: https://github.com/gotgenes/pi-packages/issues/1181
