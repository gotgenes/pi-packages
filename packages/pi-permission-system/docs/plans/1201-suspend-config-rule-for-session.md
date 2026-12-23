---
issue: 1201
issue_title: "pi-permission-system: suspend a config rule for the session from the rules view"
---

# Suspend a config rule for the session

## Release Recommendation

**Release:** ship independently

The roadmap step for this issue is tagged `Release: independent`, and Phase 16 has no batch.
[#1204] and [#1202] follow it and do not need to ship with it.

## Problem Statement

A config `deny` outranks the session layer, and a denied call never prompts, so the only way past one mid-session is to edit a policy file and undo the edit later.
`/permission-system:rules` shows the rule and offers nothing but `Back`.
The issue asked for a deny to be suspended for the session from that view.
Planning widened it to any config rule: an `allow` never prompts either, so the view cannot act on one today.

## Goals

- From `/permission-system:rules`, a config rule of any action can be suspended for this session and restored again, in memory.
- A suspended rule behaves as if its entry were deleted from its policy file: the remaining rules decide, and a rule it had redefined comes back.
- A suspension names one rule, by policy file, surface, pattern, and action.
  It is kept for the session: a rule deleted from its file and put back unchanged is still suspended.
- Whether a listed rule is suspended is always stated (`suspended: boolean`, required), never read from a missing field.
- While any suspension is active, each tool call and each served forwarded ask writes one review-log entry listing the suspended rules that would have decided one of its checks, an empty list included.
- Every suspend and restore writes a review-log entry with its before and after.
- A suspension applies to every question this session's policy answers, the forwarded asks it serves included.
- Not breaking (`feat:`): nothing changes until a human suspends a rule.

## Non-Goals

- **The universal `"*"` default, the MCP baseline, and session rules** cannot be suspended.
  The first two are not config rules, and a session rule already has **Remove**.
- **Lifting a rule in a subagent's own gate.**
  A subagent composes its own policy, so a deny it reads itself still blocks there without being forwarded.
  Reaching into a child's policy crosses the node boundary ADR 0012 decision 1 reserves.
- **Creating a session `ask` or `deny` from a config row.**
  See Open Questions.
- **Recording set-aside rules for a typed `/skill:name`, the exposure pass, or a service query.**
  The first is the human's own input, and the other two decide no tool call.
  `docs/session-approvals.md` says which decisions are recorded.
- **A new permission state.**
  `allow`, `ask`, and `deny` stay the only three; `suspended` is a fact about a rule.
- **Persisting a suspension**, or one that expires.
- **A session grant that overrides an earlier session deny**: [#1204].
- **`evaluateWithSessionLayer`** is predicted unchanged: the suspension acts on the ruleset it is handed.

## Background

- `composeScopes` (`src/policy/scope-composition.ts`) expands, normalizes, and stamps each scope's rules, then `redefine` drops an earlier scope's rule that a later scope redefines.
- `PermissionManager.resolvePermissions` caches the composed rules by the loader's stamp, floors them when a scope is invalid, and feeds `check`, `isToolFullyDenied`, `getToolPermission`, `denyPatternsCoveredBy`, and `rulesInEffect`.
- `PermissionResolver` folds a bare path family over its two directions.
  The gates, the service, and `ResolverServingPolicy` all resolve through it.
- `rules-view.ts` is the view's text; `rules-command.ts` is the component and the command.
- Constraints that apply:
  - ADR 0016 §7–§8 gave the view one config action, suspending a `deny`.
    This plan widens it, so the ADR gets a dated amendment.
  - `src/policy/` may import `src/session/` for types only, and `src/session/` may not import `src/logging/`, so stores and logs are reached through narrow local interfaces.
  - ADR 0013 §4's merge order (shorthand entries first, explicit directional entries after) is normative.

## Design Overview

### Where the suspension acts

In composition, not at evaluation.
Measured with disposable tests over the real `PermissionManager`, since deleted.
The suspended state was emulated by editing the config, so the feature's own path is still to be tested:

| Config, with the `deny` suspended                                                       | As if its line were deleted | Dropping the composed rule only |
| --------------------------------------------------------------------------------------- | --------------------------- | ------------------------------- |
| `bash`: `*` allow, `rm *` deny                                                          | allow                       | allow                           |
| global `git push *` ask, project `git push *` deny, `*` allow                           | ask (the global rule)       | allow                           |
| one file: `path` `*` allow and `/x/*` ask, `path_write` `/x/*` deny; a write to `/x/a`  | ask (the `path` entry)      | **allow**                       |

The first-column result in the last two rows is measured.
The second column is measured for the last row and read from `redefine` for the second.
So a suspended rule must not redefine anything, within one file as well as across scopes.

Alternatives the operator declined: skipping only the deny-is-final check (a deny never prompts, so no grant could exist to use it), and turning the rule into an `ask` (a rule no file holds).

### Identity

```typescript
// src/policy/rule-suspension.ts
export type ConfigRule = Rule & {
  origin: Extract<RuleOrigin, { layer: "config" }>;
};

/** Which config rules are suspended for the session. */
export interface RuleSuspension {
  isSuspended(rule: Rule): boolean;
  /** Whether anything is suspended. */
  isActive(): boolean;
  /** Changes whenever an answer of `isSuspended` can; part of the policy cache's stamp. */
  readonly revision: number;
}

export function isConfigRule(rule: Rule): rule is ConfigRule;
export function configRuleIdentity(rule: ConfigRule): string;
export const NO_SUSPENSION: RuleSuspension;
```

`configRuleIdentity` serializes the file, the surface, the pattern, and the action **as written**, with two normalizations:

- A rule the fail-closed floor rewrote reads `ask` but was written `allow`, so a floored rule's identity uses `allow`.
  Otherwise suspending it from the view would name a rule that composition never sees.
- A top-level `mcp__…` key's rule and its copy on the `mcp` surface are one line, so both share the copy's identity (`mcp`, with the key as the pattern).
  Suspending either row suspends both.
  An `mcp` entry in the same file with the same key and action says the same thing and shares it too.

Two entries in one file that state the same rule therefore share an identity, a `path` entry and a `path_write` entry denying the same pattern included, and suspending one suspends both.
That is wider than deleting one of the two lines, and it is accepted: the view would otherwise show a suspended row beside an identical active one.
Step 6 pins it.

The action is in the identity because a suspended `allow` later edited to `deny` is a new deny, which ADR 0016 §7 says is never pre-empted.
Editing only a deny's `reason` keeps the suspension.

### The store

`SuspendedRules` (`src/session/suspended-rules.ts`) implements `RuleSuspension` over a private set of identities, with one mutable lifecycle: `suspend(rule: ConfigRule)` adds and `restore(rule: ConfigRule)` deletes, each returning whether it changed anything; `clear()` empties it at session shutdown; `isSuspended` and `isActive` read it.
Each change increments `revision`.
One instance is built per factory run, like `SessionRules`.

### Composition

`expandDirectionalSugar` returns ordered surface entries instead of an object, so a shorthand entry and the explicit entry that redefines it both reach composition, in today's order:

```typescript
type SurfaceEntry = readonly [surface: string, value: SurfaceValue];
```

The textual order across surfaces must not change.
Measured: `{"path_*": {"*": "allow"}, "path": {"*": "ask"}}` resolves a write to `ask`, and the reverse key order to `allow`, so splitting the shorthand into a layer of its own would loosen the first config.

`composeScopes(scopes, suspension)` works on entries:

```typescript
export interface ComposedRule {
  rule: Rule;
  suspended: boolean;
}
```

- Only an active rule redefines an earlier one with the same surface and pattern.
  A suspended rule stays listed in its place.
- An active later rule still drops an earlier one, suspended or not.
- The MCP copies are made from every written rule, so the relocation notice does not come and go with a suspension; shared identity marks the copy suspended with its original.
- `rules` and `writtenRules` hold active rules only; `entries` holds both kinds.

`PermissionManager` takes `suspension?: RuleSuspension`, defaulting to `NO_SUSPENSION`, and its cache stamp gains `revision`.
`ResolvedPermissions` holds the active composed rules, the entries, and the rules **as written** (the same composition under `NO_SUSPENSION`).
The fail-closed floor applies to all three.

### Listing

`RuleInEffect` gains a required `suspended: boolean`.
`listRulesInEffect` takes the entries, numbers session rows after all of them, and computes `shadowingDenies` against active rules only, so a suspended deny shadows nothing.

### What a suspension set aside

A call that runs because of a suspension is decided by whatever rule was left, and that rule's record cannot say a suspension was involved.
A field on the check result would not carry it either: the path gate returns nothing when only the default matched, and a bash chain and a path family keep one winner of several checks.
So the record is written once per request, by whoever collects its checks:

```typescript
// PermissionResolver
suspendedRuleDeciding(intent): Rule | null; // the rule deciding this check as written, when it is suspended
```

The manager answers the intent against the as-written rules, session layer included, and the resolver folds a bare family by the most restrictive answer, as `resolve` does.

`SuspensionAudit` (`src/policy/suspension-audit.ts`) hands out a per-request `SuspensionWitness`, a `ScopedPermissionResolver` that delegates `resolve` and notes each distinct suspended rule.
The pipeline's call site:

```typescript
const witness = this.options.suspensions.witness(this.resolver);
// …every gate producer resolves through `witness`…
witness.report({ source: "tool_call", toolCallId, toolName, agentName });
```

`report` writes nothing while no suspension is active, and otherwise one entry, before any gate runs:

```json
{
  "event": "config_rule.suspensions_checked",
  "source": "tool_call",
  "toolCallId": "…",
  "suspendedRules": [
    { "surface": "bash", "pattern": "rm *", "action": "deny", "origin": { "layer": "config", "scope": "global", "file": "…" } }
  ]
}
```

An empty `suspendedRules` means the call was checked and no suspension mattered.
`toolCallId` ties the entry to the gates' own.
`resolve` does not change its answer, and with no active suspension the witness makes no second evaluation.

`ResolverServingPolicy` does the same for a served ask, with `source: "forwarded_request"`, the request id, and the requester's agent name and session id.
`ServingPolicy.resolve` takes the request id as a second argument, since the intent does not carry it.

### The view

A config row's dialog offers **Suspend for this session** or **Restore**, plus **Back**; every other non-session row keeps **Back** alone.
A suspended row keeps its place and is marked `suspended`, which the search matches.
The detail's closing line for a config rule:

- active: `Suspending it acts as if its line were deleted from its file, for this session only: the remaining rules decide, and may allow without asking. The file is not changed.`
- suspended: `Suspended for this session: the remaining rules decide. The file is not changed.`

Each change writes `config_rule.suspended` or `config_rule.restored` with `surface`, `pattern`, `action`, `origin`, `before: { suspended }`, and `after: { suspended }`, notifies, and reopens the view with the same query and order.
A rule whose suspension state did not change writes and notifies nothing.

### Edge cases

| Case                                                              | Behavior                                                                                  | Step |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---- |
| Same pattern denied in two scopes, the later suspended            | the earlier deny returns and decides                                                      | 6    |
| A suspended rule moved to another file                            | the moved rule is active                                                                  | 5    |
| A suspended `allow` edited to `deny`                              | the deny is active                                                                        | 5    |
| A `path` entry                                                    | two rows, each suspended on its own                                                       | 6    |
| A whole-surface `deny` that hid a tool, suspended                 | `isToolFullyDenied` is false; the tool returns at the next prompt                         | 7    |
| A suspended deny and a session suggestion                         | the suggestion no longer avoids it; once restored, the deny outranks the grant again      | 7    |
| A suspended rule not in the composed policy now                   | not listed (gone from its file, another agent's file, or redefined); suspended on return  | 7    |

The last row is a limit the docs state: the view cannot restore a suspension whose rule it does not list, and the review log still shows it.

## Module-Level Changes

New:

- `src/policy/rule-suspension.ts`: the port, `isConfigRule`, `configRuleIdentity`, `NO_SUSPENSION`.
- `src/policy/suspension-audit.ts`: `SuspensionAudit`, `SuspensionWitness`.
- `src/session/suspended-rules.ts`: `SuspendedRules`.
- `test/policy/rule-suspension.test.ts`, `test/policy/suspension-audit.test.ts`, `test/session/suspended-rules.test.ts`.

Changed in `src/`:

- `policy/normalize.ts`: `expandDirectionalSugar` returns entries without merging the maps; `normalizeFlatConfig` reads entries; `appendExplicitEntries` goes.
- `policy/scope-composition.ts`: entries, the `suspension` parameter, redefinition within a scope and across scopes.
- `policy/permission-manager.ts`: the option, the stamp, the as-written rules, the as-written check, `rulesInEffect`; `ScopedPermissionManager` gains the as-written check.
- `policy/rules-in-effect.ts`: `suspended`, and the entries as input.
- `policy/permission-resolver.ts`: `suspendedRuleDeciding`.
- `policy/serving-policy.ts` and `authority/forwarded-request-server.ts`: the witness, and the request id argument.
- `handlers/gates/tool-call-gate-pipeline.ts`: `suspensions` in its options, and the witness in place of the resolver for every producer and for `resolvePerToolCheck`.
- `session/permission-session.ts`: parameter 4 becomes the stores to clear.
- `session/rules-view.ts`, `session/rules-command.ts`: the marker, the detail lines, the third choice branch, `suspendedRules` on the controller.
- `index.ts`: one `SuspendedRules`, wired to the manager, the audit, the session, and the command.

Changed in `test/`:

- `policy/normalize.test.ts` (the sugar and `normalizeFlatConfig` tests), `policy/scope-composition.test.ts`, `policy/permission-manager.test.ts`, `policy/rules-in-effect.test.ts`, `policy/permission-resolver.test.ts`, `policy/serving-policy.test.ts`.
- `authority/forwarded-request-server.test.ts`: three `toHaveBeenCalledWith(accessIntent)` assertions (lines 307, 366, 530) gain the request id.
- `session/rules-view.test.ts`, `session/rules-command.test.ts`, `session/permission-session.test.ts`, `composition-root.test.ts`.
- `helpers/session-fixtures.ts`: `makeFakePermissionManager` gains the as-written check, and `makeRealSession` passes the stores.
- Every `RuleInEffect` literal gains `suspended: false` (36 lines name `shadowingDenies` in `test/`).

Predicted unchanged:

- `policy/rule.ts`: evaluation is handed a different ruleset, not a different rule.
- `handlers/gates/runner.ts` and the gate descriptors: the runner's own `resolver.resolve` fallback runs only without a `preCheck`, and every production producer sets one.
- `test/handlers/gates/tool-call-gate-pipeline.test.ts` constructions: `suspensions` is optional and defaults to an audit that observes nothing.
- `service/permission-events.ts`: the decision event gains no field.

Docs:

- `docs/session-approvals.md`: Managing Session Rules (suspend, restore, what the remaining rules do, the subagent limit, the unlisted-suspension limit) and Review Log Entries.
- `docs/glossary.md`: a `Suspended rule` entry; the Rules view entry, whose "a config rule is shown, not edited" goes stale; the Composed policy entry if it lists what shapes the policy.
- `docs/decisions/0016-policy-channels.md`: a dated amendment under §8, and the `amended:` date.
  It records any config rule rather than a `deny`, as if deleted, the identity, that it is kept, and the audit entry.
- `docs/architecture/architecture.md`: the composition paragraphs (lines ~255–259), the composition Mermaid flowchart, the `rules-in-effect.ts` and `rules-command.ts` tree entries, and three new tree entries.
- `docs/architecture/constraints.md`: "A suspended rule redefines nothing", held by the expansion and the composition together.
- `README.md` lines 24 and 80.
  Line 178 is a historical upgrade note and stays.
- `docs/architecture/roadmap.md`: the `✅`, the `Landed:` note, and the Mermaid node.
- `.pi/skills/package-pi-permission-system/SKILL.md`: the sugar bullet names `expandDirectionalSugar` and stays true; re-read it after step 2.

## Test Impact Analysis

1. New unit tests: identity, the store, and the audit are values or small objects with literal inputs, and suspended composition needs no manager.
2. Made redundant: the four `intra-surface merge order` tests in `normalize.test.ts` assert a merged map that no longer exists.
   Their claims move to `scope-composition.test.ts` as rule order, in the same step.
   "Does not share a pattern map" goes, because nothing merges into one.
3. Must stay: the `rules in effect` tests in `permission-manager.test.ts`, the resolver's family-fold tests, and the composition-root rules-view edit test.

## Invariants at risk

| Invariant (from)                                                        | Pinned by                                                                                  |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A config `deny` is final over any session rule ([#1120])                | `rule.test.ts` > `evaluateWithSessionLayer`; step 7 adds it after a restore                |
| A later scope's patterns land after an earlier scope's ([#1108])        | `scope-composition.test.ts` > `rule placement`                                             |
| Explicit directional entries decide over shorthand, in either key order | `normalize.test.ts` today; step 2 moves it to `scope-composition.test.ts`                  |
| Wildcard-surface keys keep their textual order against shorthand        | nothing today; step 2 pins both orders measured above                                      |
| No rule sits on a bare path family                                      | `normalize.test.ts` > "leaves the bare surfaces empty"                                     |
| An invalid non-global scope floors `allow` to `ask`                     | `permission-manager.test.ts` > "lists the floored rules…"; step 7 adds the suspended case  |
| Session state does not leak across same-cwd sessions                    | `composition-root.test.ts` > "starts the next same-cwd session…"; step 9 adds a suspension |
| Gate production has no side effects                                     | the entry is written after every producer returns, before the first gate runs              |

The as-written rules cost one extra composition per cache miss, and a second evaluation per check only while a suspension is active.

## TDD Order

Steps 1–4 are preparatory.

1. **`test:` read-only rows use the default row.**
   `rules-command.test.ts` > "shows a config row's detail in a dialog that waits…" asserts a `Back`-only dialog on a config deny, which gains an action in step 9.
   Point it at the default row, whose dialog stays `Back`-only.
   Killing mutation: offer `[REMOVE, BACK]` in that branch.
   Commit: `test(pi-permission-system): pin the rules view's read-only dialog on the default row`
2. **`refactor:` compose a shorthand and its explicit entry as separate rules.**
   Prepares composition to bring a shorthand rule back.
   Write the two wildcard-surface order tests first and see them pass on today's code, then change `expandDirectionalSugar`, `normalizeFlatConfig`, and `composeScopes` together, moving the merge-order tests.
   Killing mutations: skip redefinition within a scope (the "listed once, at the explicit entry's position" test goes red); emit shorthand entries ahead of all others (the wildcard-order test goes red).
   Commit: `refactor(pi-permission-system): merge a path shorthand with its explicit entries during composition`
3. **`refactor:` `PermissionSession` clears the stores it is given.**
   Its `sessionRules` is used only for `clear()`; parameter 4 becomes `readonly { clear(): void }[]`, which avoids an eighth parameter.
   Both construction sites change.
   Killing mutation: drop the loop in `shutdown()`.
   Commit: `refactor(pi-permission-system): hand PermissionSession the stores it clears`
4. **`refactor:` extract the closing line of `ruleDetailText`.**
   Gives step 9 one place to add its two cases.
   Existing tests stay green.
   Commit: `refactor(pi-permission-system): name the rules view's closing detail line`
5. **`refactor:` the suspended-rule identity and store.**
   `rule-suspension.test.ts`: same rule, different file, different action, changed reason, floored rule, MCP key and its copy.
   `suspended-rules.test.ts`: suspend, restore, clear, `isActive`, no-op returns, and `revision` moving only on a change.
   Killing mutations: drop the action from the identity; drop the floor normalization; drop the MCP normalization; return `true` from `suspend` unconditionally.
   Commit: `refactor(pi-permission-system): add a session store of suspended config rules`
6. **`refactor:` composition honors a suspension.**
   `scope-composition.test.ts`: an earlier scope's rule returns, a shorthand entry in the same file returns, two scopes' identical denies, a suspended row keeps its place, one direction of a `path` entry, an active later rule drops a suspended earlier one, an MCP key and its copy, and the relocated keys unchanged.
   Killing mutations: let a suspended rule redefine; put suspended entries in `rules`; compute the relocated keys from active rules only.
   Commit: `refactor(pi-permission-system): compose the policy without suspended rules`
7. **`refactor:` the manager and the listing.**
   Manager tests, built with a real `SuspendedRules`: `check` under each row of the measured table, `isToolFullyDenied`, `denyPatternsCoveredBy`, a suspension taking effect without a file change, the deny final again after a restore, a floored rule suspended from its listed row, and a rule gone and back.
   Listing tests: `suspended` on every row, session numbering, no shadowing by a suspended deny.
   Update every `RuleInEffect` literal in this commit, then run `typecheck`.
   Killing mutations: leave `revision` out of the stamp; number session rows from the active count; compute shadowing from the entries.
   Commit: `refactor(pi-permission-system): answer every policy query without suspended rules`
8. **`refactor:` record what a suspension set aside.**
   The as-written check, `suspendedRuleDeciding` with its family fold, the audit, and both call sites.
   Tests: a suspended deny under a broad allow; a suspended `allow` that a session rule would have decided anyway (not listed); a bash chain listing two units' rules once each; a `path` deny whose gate returns nothing once it is suspended; an empty list; no entry with no suspension; the entry written when a later gate blocks; a served ask with its request id.
   Killing mutations: skip the entry when the list is empty; pass `this.resolver` to the path producer; fold a family by its first member; drop the `isActive` guard.
   Fallow may flag a resolver member with no production caller, so land the member and its callers in this one commit.
   Commit: `refactor(pi-permission-system): log the suspended rules that would have decided a call`
9. **`feat:` suspend and restore from the rules view.**
   Start with a composition-root test, after hoisting the key-driven `custom` fake out of the existing rules-edit test: under `*: allow` with `demo: deny`, a call is blocked; suspend the row; the call runs and its entry names the rule; restore; the call is blocked; and a new same-cwd session starts with nothing suspended.
   Then the marker, the detail lines, the dialog choices, both log entries, `Back` and dismissal changing nothing, and the view reopening with its query and order.
   Wire `index.ts` here.
   Killing mutations: build the manager without the suspension; leave the store out of the session's stores and share it across factory runs; swap the two event names; drop the marker.
   Commit: `feat(pi-permission-system): suspend a config rule for the session from the rules view`
10. **`docs:` everything under Docs above.**
    Commit: `docs(pi-permission-system): document suspended config rules`

Before `/ship`, try the view in a real session in a detached `tmux` (the `testing` skill): suspend a `deny`, watch the call run, read the entry, restore, watch it block.

## Risks and Mitigations

- **Suspending loosens policy silently under a broad `allow`.**
  The dialog says the remaining rules may allow without asking, the row is marked, and every affected call is logged.
  Only a human can run the command.
- **The step-2 refactor changes evaluation order.**
  The wildcard-surface tests are written against today's code first, and the whole suite runs before the commit.
- **A stale cache keeps a restored deny lifted.**
  `revision` is in the stamp, and step 7's restore test runs with an unchanged file stamp.
- **One extra log entry per tool call while a suspension is active.**
  Accepted: an empty list is the explicit "checked, none applied" the operator asked about.
- **A producer resolves outside the witness.**
  Step 8 tests the path producer and the bash chain, and the pipeline names the bare resolver only to build the witness.

## Open Questions

- **Tightening a config rule for one session.**
  Suspending an `allow` tightens only when the remaining rules are stricter.
  The precise tool is a session `ask` or `deny` made from the config row, which already outranks a config `allow`.
  It was put to the operator, who has not asked for it, so no issue is filed.
- **Listing suspensions whose rule is not in the composed policy now**: deferred until someone needs to restore one.

[#1108]: https://github.com/gotgenes/pi-packages/issues/1108
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1202]: https://github.com/gotgenes/pi-packages/issues/1202
[#1204]: https://github.com/gotgenes/pi-packages/issues/1204
