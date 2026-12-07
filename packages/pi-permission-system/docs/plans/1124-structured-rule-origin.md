---
issue: 1124
issue_title: "pi-permission-system: attribute each decision to the channel that produced it"
---

# Each decision names the policy source that produced it

## Release Recommendation

**Release:** ship independently

This issue's roadmap step (Phase 16) is tagged `Release: independent`, and its commit type is `feat!:`: the published `origin` changes from a string to a structured rule origin, so it ships in its own major.

## Problem Statement

A decision's `origin` names a scope (`global`, `project-local`) and nothing finer.
In [#799]'s second comment, 217 auto-approvals across 12 sessions all read `origin: "yolo"`, and the log could not say which session's toggle caused them.
`session` covers a grant made at this node's prompt, a forwarded grant, and a grant made while serving a subagent alike; `fail-closed` overwrites the scope a floored rule came from; and the review log names a rule's origin only on the tool gate's records.

The issue body asked for an additive channel-detail field beside a frozen `origin`.
[#1165] settled the package's vocabulary and amended ADR 0016 K5: the `origin` string answered three questions in one value (a config rule's scope, a layer no file wrote, and a rewrite), so it is **replaced** by a structured rule origin rather than kept beside a second name for the same fact.
This plan implements the amended K5.

## Goals

- A rule carries a structured rule origin naming its layer and, for a config rule, its scope and policy file, or, for a session rule, how it was granted.
- `Rule.layer` folds into the rule origin's `layer`; the `builtin` and `fail-closed` origin strings disappear.
- The fail-closed floor becomes a marker on the rule (`floor: "fail-closed"`), so a floored rule keeps its origin; consumers see it as a sibling `ruleFloor` field.
- The default rule records the policy file that set the universal `"*"`, when one did.
- The four published places change together: the `permissions:decision` event's `origin`, `PermissionCheckResult.origin` on the service API, the review log's top-level `origin`, and a `rule` decider's `origin` in `decidedBy` (which crosses the forwarding wire).
- Every gate the `GateRunner` runs stamps the asking rule's origin on its review-log records, not only the tool gate.
- The `permissions:decision` event reports what turned on the runtime mode that decided (`setter`), without putting the decider on the bus.
- The skill-read gate and the unparseable-bash floor report the origin of a real rule instead of `builtin`.
- `DecisionSource` is renamed `Decider`, as [#1165] settled.
- **Breaking:** a consumer matching an `origin` string no longer matches; `PermissionCheckResult.origin` is an object; an older requesting node reading a newer serving node's `decidedBy` drops the decider (never the decision).
  The step that publishes the shape is `feat(pi-permission-system)!:` with a `BREAKING CHANGE:` footer.

## Non-Goals

- A human edit as a session grant (`grantedBy: "edit"`): the rules view that makes one is [#1103], which adds its own member when it lands.
- Unrestricted's setter and origin: [#1119] widens `setter` beyond auto-approve when it lands.
- A persisted rule's channel: [#1123] writes into the local files, which this plan already attributes by file.
- Naming the session that wrote a review-log record: [#1166].
- Putting the whole decider on the decision event: ADR 0011 §6 and [#726] keep it off the bus, and the operator chose the narrow `setter` field.
- A `ruleFloor` on the `rule` decider: a floored rule resolves to `ask`, and only `allow` and `deny` arms record a `rule` decider, so a rule decider is never floored.
- The `session_approval` decider gaining `grantedBy`: the review-log record of a session hit carries the matched session rule's origin through the runner's shared log context (step 7), so the decider need not repeat it.
- The bash path gates' session-grant bypass records (`bash-path.ts`, `bash-external-directory.ts`): they are written from the gate's own `log` details, never through `runDescriptor`'s `logContext`, and they already name the session decider with its surface and pattern.
- The wrapper floor's origin: `floorToAsk` keeps the origin of the rule it overrode, which this plan leaves as is (and step 8 follows for the unparseable floor).
- Replacing the skill-read gate's `preResolved` with the skill entry's full check: it would change the event's `source` from `"tool"` to `"skill"` and add a `matchedPattern`, which is behavior, not attribution.
- Moving `ScopeName` to `config/`: the decider's narrowing keeps a compile-time-exhaustive table in `authority/` instead.
- Historical plans, retros, and `docs/architecture/history/` keep the old names (`DecisionSource`, `builtin`, `fail-closed` origin).

## Background

- `src/policy/rule.ts` holds `RuleOrigin` (a string union of the six `ScopeName`s plus `builtin`, `baseline`, `session`, `fail-closed`), `Rule` (`layer?` plus `origin`), `floorAllowsToAsk` (rewrites `origin` to `fail-closed`), and `evaluate()`, whose no-match fallback returns `origin: "builtin"` with no layer.
- `src/policy/normalize.ts` emits placeholder `origin: "builtin"` rules; `scopeRules` in `src/policy/scope-composition.ts` overwrites them with `layer: "config", origin: <scope name>`.
  `composeScopes` also records the scope that set `"*"` as `UniversalFallback.origin`.
- `src/config/policy-loader.ts`: `PolicyScope` is `{ name, config, floorsWhenInvalid }`; the file path lives privately in `ConfigFileScopeSource.path` and `AgentFileScopeSource.dir` (`join(dir, agent + ".md")`, computed twice).
- `src/policy/synthesize.ts`: `synthesizeDefaults(action, origin = "builtin")` (layer `default`) and `synthesizeBaseline` (layer and origin `baseline`).
- `src/policy/permission-manager.ts`: `evaluateCheck` reports `matchedPattern` only for a `config` or `session` layer rule and derives `source` from `rule.layer` (`deriveSource`); `getComposedConfigRules` filters `layer === "config"` for `/permission-system show` (`src/config/config-modal.ts`, which filters again).
- `src/session/session-rules.ts`: `approve(surface, pattern)` stores `layer: "session", origin: "session"`; the two writers are `GateRunner.runDescriptor` (`runner.ts`, after a human or forwarded answer) and `ForwardedRequestServer.applyGrantScope` (a grant made while serving).
- `src/authority/decision-source.ts`: `DecisionSource`, whose `rule` variant carries `origin: string | null`; `asDecisionSource` narrows it off the forwarding wire, all-or-nothing.
  The `authority/` fallow zone may not import `policy/` (it may import `core`, i.e. `src/types.ts`, which re-exports `RuleOrigin`), verified with `pnpm --silent fallow guard`.
- `src/authority/decision-resolution.ts`: `resolutionFor(decidedBy, outcome)` maps the effective decider to the event's `resolution`.
- `src/handlers/gates/helpers.ts`: `buildDecisionEvent(decision, check, agentName, result, resolution)`; four places build decision-event facts: it, `external-directory.ts` (infrastructure bypass), `tool-call-boundary.ts` (gate error), and `forwarded-request-server.ts` (`buildServedDecisionEvent`).
- The review log's top-level `origin` comes only from the tool gate's `getPermissionLogContext` (`src/tool-input/tool-preview-formatter.ts`).
- Gate-built results: the bash gate's unparseable floor (`bash-command.ts`, `origin: "builtin"`, beside a `whole` check already resolved) and `preResolvedCheckOf` for the skill-read gate (`descriptor.ts`, `origin: "builtin"`), whose state comes from a `SkillPromptEntry` that `skill-prompt-sanitizer.ts` resolved with `checkPermission(...).state`.
- AGENTS.md / package skill constraints: `docs/architecture/architecture.md` inline-copies `Rule` and `RuleOrigin`, so a field change updates that listing; `docs/cross-extension-api.md` tables every published field; the decider is stamped at the site that decides, never inferred.

Prior art, checked at the design gate: Cedar's authorization response lists the determining policies by id (`Diagnostics::reason`), and XACML 3.0's `<Result>` may carry a `PolicyIdentifierList`.
Both name the deciding policy and keep its provenance apart from its effect, and neither models a rewrite of a rule's effect, so the floor marker has no prior art to follow.

## Design Overview

### Decisions taken at the gate (operator)

1. The default rule's origin records the policy file that set `"*"`: `{ layer: "default", scope, file }` when a file set it, `{ layer: "default" }` otherwise.
2. The fail-closed floor is published as a sibling field `ruleFloor: "fail-closed"`, never inside `origin`.
3. Results no rule decided carry a real origin: the skill entry keeps its check's origin, and the unparseable floor keeps the whole-command check's.
4. The decision event gains a narrow `setter` field; the decider stays off the bus.
5. `DecisionSource` → `Decider` lands first, as its own `refactor:` step.

### Data shapes

```typescript
// src/policy/rule.ts
export type ScopeName =
  | "global" | "global-local" | "project" | "project-local" | "agent" | "project-agent";

/** Where a policy file sits: the scope it fills and its path. */
export interface ScopedPolicyFile {
  scope: ScopeName;
  file: string;
}

/** How a session rule was granted (glossary: Session rule). */
export type SessionGrantedBy = "prompt" | "forwarded" | "serving";

export type RuleOrigin =
  | { layer: "default" }
  | ({ layer: "default" } & ScopedPolicyFile)
  | { layer: "baseline" }
  | ({ layer: "config" } & ScopedPolicyFile)
  | { layer: "session"; grantedBy: SessionGrantedBy };

export type RuleFloor = "fail-closed";

export interface Rule {
  surface: string;
  pattern: string;
  action: PermissionState;
  reason?: string;
  origin: RuleOrigin;
  /** Set when a floor rewrote this rule's action; the origin is kept. */
  floor?: RuleFloor;
}
```

The two `default` members make scope and file present together or not at all, which an optional pair would not.

`PermissionCheckResult` gains `ruleFloor?: RuleFloor` beside `origin: RuleOrigin`; the name `floor` is already the bash wrapper floor's sentinel pattern, which a serving node clamps with.

`PermissionDecisionEvent`:

```typescript
origin: RuleOrigin | null;        // was string | null
ruleFloor: RuleFloor | null;      // new
setter: AutoApproveSetter | null; // new: what turned on the runtime mode that decided
```

`PolicyScope` names its file, as a union that guarantees one whenever the scope can hold rules:

```typescript
export type PolicyScope = { readonly name: ScopeName; readonly floorsWhenInvalid: boolean } & (
  | { readonly file: string; readonly config: ScopeConfig }
  | { readonly file: null; readonly config: { permission?: undefined; invalid?: undefined } }
);
```

`composeScopes` skips a `file: null` scope, which by construction holds nothing; no `permission` block can meet a null file.

JSON on the wire and in the log, for a global rule floored by an invalid project file:

```jsonc
{ "origin": { "layer": "config", "scope": "global", "file": "/home/u/.pi/agent/extensions/pi-permission-system/config.json" },
  "ruleFloor": "fail-closed" }
```

### Where each fact is stamped

- **Config file:** `composeScopes` stamps `{ layer: "config", scope: name, file }` per scope, and the universal `"*"` it records becomes the default rule's `{ layer: "default", scope, file }`.
  `PermissionManager.resolvePermissions` falls back to `{ layer: "default" }` when no scope set `"*"`.
- **Floor:** `floorAllowsToAsk` sets `floor: "fail-closed"` on each `allow` it turns to `ask` and keeps `origin`; `evaluateCheck` copies it to `ruleFloor`.
  The session layer is still appended after the floor, so a session rule is never floored.
- **Session grant:** `SessionRules.approve(surface, pattern, grantedBy)` and `SessionApprovalRecorder.recordSessionApproval(approval, grantedBy)`.
  The runner passes `gateResult.decidedBy.kind === "forwarded" ? "forwarded" : "prompt"`, the decider stamped at the site that decided; only a human answer carries a session grant, at this node's dialog (`user`) or at another node's (`forwarded`).
  `ForwardedRequestServer.applyGrantScope` passes `"serving"`.
- **Setter:** a pure `setterOf(decider)` beside `resolutionFor` returns the effective decider's `setter` when it is `auto_approve`, else `null`.
  `buildDecisionEvent` takes the decider (step 5) and derives both `resolution` and `setter` from it, so they cannot disagree.
- **Review log:** `GateRunner.runDescriptor`'s shared `logContext` gains `origin` and, when set, `ruleFloor`, from the check, so every resolution of every runner-run gate records the asking rule's origin; `getPermissionLogContext` drops its `origin`.
- **Gate-built results:** the unparseable floor takes `origin: whole.origin`; `SkillPromptEntry` gains `origin: PermissionCheckResult["origin"]` (its resolution cache holds `{ state, origin }`), the skill-read descriptor's `preResolved` carries it, and `preResolvedCheckOf` reports it.

Call-site sketch for the runner after step 5:

```typescript
const event = buildDecisionEvent(descriptor.decision, check, agentName, gateResult.decidedBy, {
  approved: gateResult.action === "allow",
  forSession: sessionGrant !== undefined,
});
// inside: result, resolution = resolutionFor(decidedBy, outcome), setter = setterOf(decidedBy),
//         origin = check.origin ?? null, ruleFloor = check.ruleFloor ?? null
```

### Wire narrowing

`narrowRule` in `decider.ts` narrows `origin` with a private `narrowRuleOrigin`: `layer` must be one of the four, a `config` origin needs a known scope and a string file, a `default` origin has both or neither, and a `session` origin needs a known `grantedBy`.
The scope names and grant kinds are tables typed `satisfies Record<ScopeName, true>` / `Record<SessionGrantedBy, true>`, which fail to compile when a member is added or removed, because `authority/` may not import a runtime table from `policy/`.
A legacy string origin from an older serving node is rejected with the rest of the record, so the requesting node records the answer with `decision: null`, the mirror of what ADR 0016's amendment accepts for an older requester.

### `/permission-system show`

`getComposedConfigRules` returns config-origin rules through an `isConfigRule` type guard, so `config-modal.ts` drops its second filter and renders `key=action (scope)`, or `key=action (scope, fail-closed)` for a floored rule.
Today a floored rule prints `(fail-closed)` and every other rule `(scope)`.

### Edge cases and the step that tests each

| Edge case                              | Behavior                                                                                                                  | Test step                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| No scope sets `"*"`                    | default origin `{ layer: "default" }`                                                                                     | 9                              |
| A scope sets `"*"`                     | default origin names that scope and file; `matchedPattern` stays absent, `source` stays `"default"` for an extension tool | 9                              |
| Floored rule                           | keeps its config origin; `ruleFloor: "fail-closed"` on the result, event, and log                                         | 9 (rule level), 10 (published) |
| Session rule under a floor             | not floored, no `ruleFloor`                                                                                               | 10                             |
| Agent scope                            | `file` is `<agents dir>/<agent>.md`                                                                                       | 4                              |
| Scope with no location                 | `file: null`, contributes no rules                                                                                        | 4                              |
| Legacy string origin on the wire       | decider rejected, decision kept                                                                                           | 10                             |
| Forwarded session grant                | `grantedBy: "forwarded"`                                                                                                  | 11                             |
| Grant while serving                    | `grantedBy: "serving"`                                                                                                    | 11                             |
| Auto-approve answering a forwarded ask | the requesting node's event reports the serving node's `setter`                                                           | 6                              |
| `evaluate()` no-match fallback         | `{ layer: "default" }` (unreachable through the manager, whose `* *` default always matches)                              | 9                              |

## Module-Level Changes

### Source

- `src/authority/decision-source.ts` → `src/authority/decider.ts` (step 1): `DecisionSource` → `Decider`, `asDecisionSource` → `asDecider`, `MAX_DECISION_SOURCE_DEPTH` → `MAX_DECIDER_DEPTH`; every importer in `src/` (14 files measured) updated.
  Step 10: the `rule` variant's `origin: RuleOrigin | null`, `narrowRuleOrigin`; step 11 extends it to `grantedBy`.
- `src/authority/decision-resolution.ts`: `setterOf` (step 6).
- `src/policy/normalize.ts`: returns `Omit<Rule, "origin" | "layer">[]` (step 2); `expandDirectionalSugar`'s doc comment loses "collapsing to `builtin`".
- `src/policy/rule.ts`: the shapes above (step 9); `floorAllowsToAsk` sets `floor`; `evaluate()` fallback; a temporary `legacyOriginString(rule)` adapter (step 9, deleted in step 10); `SessionGrantedBy` gains its member use in step 11.
- `src/policy/scope-composition.ts`: stamps scope and file, skips `file: null` (steps 4 and 9).
- `src/policy/synthesize.ts`: `synthesizeDefaults(action, origin)` takes a default-layer origin; baseline `{ layer: "baseline" }` (step 9).
- `src/policy/permission-manager.ts`: `rule.origin.layer` in `deriveSource` and the `matchedPattern` condition, `{ layer: "default" }` fallback (step 9); `ruleFloor`, `isConfigRule`, adapter removed (step 10).
- `src/config/policy-loader.ts`: `PolicyScope` union, `AgentFileScopeSource.fileFor(agentName)` (step 4).
- `src/session/session-rules.ts`, `src/session/session-approval-recorder.ts`: `grantedBy` (step 11); session origin `{ layer: "session" }` in step 9.
- `src/handlers/gates/runner.ts`: shared decider const on the session-hit path (step 5), `origin` in `logContext` (step 7), `ruleFloor` in `logContext` (step 10), `grantedBy` (step 11).
- `src/handlers/gates/helpers.ts`: `buildDecisionEvent` takes the decider (step 5), adds `setter` (step 6) and `ruleFloor` (step 10).
- `src/handlers/gates/descriptor.ts`: `DecisionEventFacts` gains `setter` (6) and `ruleFloor` (10); `preResolved` carries `origin` (8).
- `src/handlers/gates/external-directory.ts`, `src/handlers/tool-call-boundary.ts`: hand-built facts gain `setter: null` (6) and `ruleFloor: null` (10).
- `src/handlers/gates/bash-command.ts`: unparseable floor takes `whole.origin` (step 8).
- `src/handlers/gates/skill-read.ts`, `src/exposure/skill-prompt-sanitizer.ts`: the skill entry's origin (step 8).
- `src/authority/forwarded-request-server.ts`: served event `setter` (6) and `ruleFloor: null` (10); `"serving"` grant (11).
- `src/service/permission-events.ts`: event fields (6, 10).
- `src/types.ts`: `PermissionCheckResult.origin: RuleOrigin`, `ruleFloor?` (step 10); during step 9 it holds the old string union under the name `LegacyRuleOrigin` (prose comment, no `@deprecated`).
- `src/tool-input/tool-preview-formatter.ts`: `getPermissionLogContext` drops `origin` (step 7).
- `src/config/config-modal.ts`: show rendering (step 9 through the adapter, unchanged output; step 10 new format).
- `src/service.ts`: named type exports `RuleOrigin`, `ScopedPolicyFile`, `ScopeName`, `RuleFloor` (step 10), `SessionGrantedBy` (step 11), following the existing re-export block.

### Tests

- `test/authority/decision-source.test.ts` → `decider.test.ts`, `test/helpers/decision-fixtures.ts` (step 1).
- `test/policy/normalize.test.ts`: 28 placeholder `origin: "builtin"` lines removed (step 2); the relocation block's two `origin: "project"` assertions stay.
- `test/policy/rule.test.ts`, `test/policy/synthesize.test.ts`: a named incidental-origin constant (step 3); origin assertions rewritten in step 9 (rule.test lines ~210–265, ~339–360, the `floorAllowsToAsk` describe ~650–741; synthesize.test's `.layer`/`.origin` reads).
- `test/helpers/manager-harness.ts`: `InMemoryScope` declared on its own with `file?: string`, defaulted from `name` (step 4); the 52 `floorsWhenInvalid` literals in `permission-manager.test.ts` stay as written.
- `test/config/policy-loader.test.ts`: a `loadScopes` file test (step 4).
- `test/handlers/gates/helpers.test.ts`, `test/handlers/gates/runner.test.ts` (step 5, 6, 7, 10, 11), `test/authority/decision-resolution.test.ts` (6), `test/authority/forwarded-request-server.test.ts` (6, 10, 11).
- `test/tool-input/tool-preview-formatter.test.ts` (7); a grep of `test/handlers/` for exact `writeReviewLog` assertions (`toHaveBeenCalledWith` / `toEqual`) the added `origin` breaks (7).
- `test/handlers/gates/bash-command.test.ts`, `test/handlers/gates/skill-read.test.ts`, `test/handlers/gates/descriptor.test.ts`, `skill-prompt-sanitizer.test.ts` (literals near lines ~209 and ~276), `test/handlers/tool-call.test.ts:136,163`, and the three `SkillPromptEntry` builders (step 8; these fail `tsc`, not only `toEqual`).
- `test/policy/scope-composition.test.ts`: all 19 expected rules rewritten with the full shape (step 9).
- `test/session/session-rules.test.ts`: origin literals (9), 22 `approve()` calls (11).
- `test/policy/permission-manager.test.ts` (~40 `result.origin` assertions), `test/policy/permission-resolver.test.ts`, the `makeCheckResult` defaults in `session-fixtures.ts`, `handler-fixtures.ts`, `gate-fixtures.ts`, `presentation-fixtures.ts`, and the local copies in `tool.test.ts`, `bash-external-directory.test.ts`, `external-directory-policy.test.ts`, `helpers.test.ts`, plus `test/service/permission-events.test.ts`, `test/config/config-modal.test.ts`, `test/handlers/tool-call-boundary.test.ts:228` (full event literal) (step 10).
- `test/helpers/gate-fixtures.ts` (recorder fake ~159–192), `test/helpers/forwarding-fixtures.ts:131`, `bash-chain-session-approval.test.ts` (two adapters), `test/composition-root.test.ts` (step 11).

### Docs (step 12)

- `docs/cross-extension-api.md`: the decision event table's `origin` row (type `RuleOrigin \| null`, shape), new `ruleFloor` and `setter` rows, the `checkPermission` paragraph (line ~125), the `auto_approved` resolution row's wording.
- `docs/glossary.md`: Rule origin (structured shape, no `builtin`/`fail-closed`), Layer (drops `Rule.layer`), Fail-closed floor (marker, origin kept), Default and baseline (the default's origin names the file that set `"*"`), Matched rule and Check result (`ruleFloor`), Session rule (`grantedBy`), Decider (`Decider`, step 1).
- `docs/domain-model.md`: the worked example's "Rule origin reported" column, the `rm build` sentence, and "With a floor".
- `docs/architecture/architecture.md`: the Core data model's inline `Rule` / `RuleOrigin` listing, the Composed ruleset diagram text (`layer: … origin: "global"`), the composition prose (line ~243), the fail-closed section (lines ~782 and ~790), the auto-approve sentence (line ~769), module entries for `decision-source.ts` (step 1), `permission-manager.ts`, `normalize.ts`, and `policy-loader.ts`, the roadmap's `#### [#1124]` heading `✅` with a `Landed:` note, and the `S1124` Mermaid node `✅`.
- `docs/configuration.md` lines ~46 (local files' origin) and ~480 (auto-approve: `setter` on the event); `docs/troubleshooting.md` line ~25 (`origin.scope`); `docs/subagent-integration.md` § Upgrading (the decider version skew).
- `README.md` § Upgrading: a new section headed for the major after the current one (read the major from `package.json` at implementation time, the existing headings' pattern), naming the shape change, `ruleFloor`, `setter`, and the decider skew.
- `.pi/skills/package-pi-permission-system/SKILL.md`: `DecisionSource` / `decision-source.ts` (step 1).

Predicted unchanged:

- `docs/decisions/0016-policy-channels.md`: its amendment already records this change and names this issue.
- `src/policy/restrictiveness.ts`: its comment names `origin` as a field the winner carries, which stays true.
- The forwarded request file: no `PermissionCheckResult.origin` crosses it (`AskingBashUnit` carries no origin), so only the response's `decidedBy` changes.

## Test Impact Analysis

1. New tests the change enables: `narrowRuleOrigin` over every variant, the legacy string, and malformed shapes (both-or-neither on `default`); `setterOf` as a value test over every decider kind; `PolicyScope.file` per source; the session grant kind per writer.
2. Redundant tests: the `rule.test.ts` test asserting `RuleOrigin` "covers all seven" string members (~339–360) and the `origin: "fail-closed"` assignability probe (~739) assert the old union and are deleted in step 9, replaced by the narrowing table's compile-time exhaustiveness and the floor-marker tests.
3. Tests that stay because they exercise the layer: `scope-composition.test.ts` (stamping is `composeScopes`' job), the `permission-manager.test.ts` origin assertions (scope precedence end to end), and `composition-root.test.ts` (the wiring of the recorder and the decision event).

Step 9 is the measurement that keeps the flip honest: it is behavior-neutral through the adapter, so `permission-manager.test.ts`'s ~40 string-origin assertions must stay green **unchanged** across it.

## Invariants at risk

| Invariant (prior step)                                                                             | Constituency                         | Pinned by                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A later scope's patterns follow an earlier scope's ([#1108])                                       | everyone with more than one scope    | `scope-composition.test.ts`, rewritten in step 9 with the same orderings                                                                                                               |
| Local files are attributed as their own scopes ([#1122])                                           | operators using `config.local.json`  | `permission-manager.test.ts` origin assertions for `global-local` / `project-local`, which become `scope` in step 10                                                                   |
| An auto-approved decision reports the asking rule's origin, `decidedBy` names the setter ([#1118]) | review-log readers, bus consumers    | `runner.test.ts` auto-approve cases; step 6 adds `setter` beside the existing origin assertion                                                                                         |
| Fail-closed floors `allow` only, never `deny`, never the session layer ([#646])                    | operators with a broken project file | `permission-manager.test.ts` fail-closed block (~1067–1313), whose `origin` asserts become `ruleFloor` plus the kept scope in step 10, and a session-rule-under-floor case added there |
| The decider is stamped where it decides, required on every resolution                              | audits of forwarded asks             | `decider.test.ts`, `forwarded-request-server.test.ts`                                                                                                                                  |
| The bus carries request facts and verdicts only (ADR 0011 §6)                                      | unnamed bus observers                | step 6's `permission-events.test.ts` asserts the event's key set with `toStrictEqual` (no `decidedBy`)                                                                                 |

Quantitative: each review-log record of a runner-run gate grows by one `origin` object, a scope name and a file path (estimated under 150 bytes); no record is width-capped by it, since `reviewLogFieldMaxWidth` is 1000.

## TDD Order

1. **refactor: rename `DecisionSource` to `Decider`.**
   Rename the type, `asDecisionSource` → `asDecider`, `MAX_DECISION_SOURCE_DEPTH` → `MAX_DECIDER_DEPTH`, the module to `src/authority/decider.ts`, its test to `test/authority/decider.test.ts`; update every importer in `src/` and `test/` (`grep -rn 'DecisionSource\|decision-source' packages/pi-permission-system/src packages/pi-permission-system/test` reads empty after), and the living docs: `glossary.md` (Decider entry), `architecture.md`'s module entry, the package skill.
   No behavior change: the full suite stays green.
   Commit: `refactor(pi-permission-system): rename DecisionSource to Decider`.
2. **refactor: `normalizeFlatConfig` returns rules without an origin.**
   Return `Omit<Rule, "origin" | "layer">[]`; `scopeRules` stamps both (it already overwrote them).
   Delete the 28 placeholder `origin: "builtin"` lines from `normalize.test.ts`; keep the relocation block's `origin: "project"` assertions; fix `expandDirectionalSugar`'s comment.
   Commit: `refactor(pi-permission-system): normalize rule bodies without a placeholder origin`.
3. **test: name the incidental rule origin in `rule.test.ts` and `synthesize.test.ts`.**
   One local constant per file (e.g. `const ANY_CONFIG_ORIGIN = { layer: "config", origin: "global" } as const satisfies Pick<Rule, "layer" | "origin">`) spread into every fixture rule whose test asserts action or pattern only; `surface`, `pattern`, and `action` stay literal; the origin assertions are left alone.
   No assertion changes: the suite stays green.
   Commit: `test(pi-permission-system): name the incidental rule origin in the evaluator tests`.
4. **refactor: `PolicyScope` names the file it was read from.**
   The union type above; `ConfigFileScopeSource.scope()` returns the `file: null` arm when it has no path; `AgentFileScopeSource.fileFor(agentName)` replaces the two inline `join`s; `composeScopes` keeps `Pick<"name" | "config">` until step 9.
   `InMemoryScope` is declared on its own with `file?: string`, defaulted from `name` (`/in-memory/<name>.json`).
   Tests (`policy-loader.test.ts`): a config scope's `file` is its path; an agent scope's is `<dir>/<agent>.md`; a scope with no location is `file: null`.
   Killing mutation: in `AgentFileScopeSource.scope`, return `file: this.dir` instead of `this.fileFor(agentName)`, which turns the agent-scope test red.
   Commit: `refactor(pi-permission-system): a policy scope names its file`.
5. **refactor: `buildDecisionEvent` derives result and resolution from the decider.**
   Signature `(decision, check, agentName, decidedBy, outcome)`, calling `resolutionFor` inside; the session-hit path lifts its inline decider into a `const` shared by its log write and its event.
   Update the 5 `helpers.test.ts` calls and both runner call sites; the suite stays green.
   Commit: `refactor(pi-permission-system): derive a decision event's resolution from its decider`.
6. **feat: the decision event reports what turned on auto-approve.**
   `setterOf(decider)` in `decision-resolution.ts` (value tests over every decider kind, a `forwarded` frame wrapping `auto_approve`, and `forwarded` with `decision: null`); `setter` on `PermissionDecisionEvent` and `DecisionEventFacts`; `buildDecisionEvent` sets it; the three hand-built facts set `null`, except `buildServedDecisionEvent`, which takes `setterOf(decision.decidedBy)`.
   Tests: `decision-resolution.test.ts`; `helpers.test.ts` (an `auto_approve` decider yields `setter: "flag"`); `runner.test.ts` (an auto-approved ask's event carries the terminal's setter); `forwarded-request-server.test.ts` (a served auto-approval); `permission-events.test.ts` pins the event key set with `toStrictEqual`; `tool-call-boundary.test.ts:228` gains `setter: null`.
   Killing mutations: make `setterOf` return `null` unconditionally (kills the value, helpers, runner, and served tests); make it return `decider.setter` without `effectiveDecider` (kills the forwarded-frame value test).
   Commit: `feat(pi-permission-system): the decision event names what turned on auto-approve`.
7. **feat: every gate's review-log record names the asking rule's origin.**
   `runDescriptor`'s `logContext` gains `origin: check.origin`; `getPermissionLogContext` drops `origin` and its test assertion.
   First grep `test/handlers/` for exact `writeReviewLog` assertions the added key breaks and fold them in.
   Tests (`runner.test.ts`): a bash-surface descriptor's `waiting` and terminal records both carry the check's origin; a session hit's `session_approved` record carries the session rule's origin.
   Killing mutation: delete `origin: check.origin` from the runner's `logContext`, which turns both runner tests red (the tool gate's formatter no longer supplies it).
   Commit: `feat(pi-permission-system): every gate's review-log record names the asking rule's origin`.
8. **fix: the skill-read gate and the unparseable-bash floor report a real rule origin.**
   Unparseable: `origin: whole.origin`.
   Skill-read: `SkillPromptEntry.origin: PermissionCheckResult["origin"]`, the sanitizer's cache holds `{ state, origin }` (still shared with `withoutDeniedSkills`), `preResolved: { state, origin }`, and `preResolvedCheckOf` reports it.
   Fix the `SkillPromptEntry` literals and builders listed above in the same commit.
   Tests: `bash-command.test.ts` (a resolver whose whole-command check reports `"project"` yields an unparseable `ask` reporting `"project"`); `skill-read.test.ts` / `descriptor.test.ts` (a skill entry resolved from a `project` rule reports `"project"`); `skill-prompt-sanitizer.test.ts` (entries carry the check's origin).
   Killing mutations: restore `origin: "builtin"` in the unparseable literal (kills the bash test); restore `origin: "builtin"` in `preResolvedCheckOf` (kills the skill-read and descriptor tests).
   Commit: `fix(pi-permission-system): skill reads and unparseable commands report the rule they resolved`.
9. **refactor: rules carry a structured origin.**
   The `RuleOrigin` union, `ScopedPolicyFile`, `RuleFloor`, `Rule.floor`; `Rule.layer` removed; `floorAllowsToAsk` sets `floor`; `evaluate()` fallback; `composeScopes` stamps scope and file and skips `file: null`; the universal fallback's origin; `synthesizeDefaults` / `synthesizeBaseline`; `deriveSource` and `matchedPattern` read `origin.layer`; `SessionRules.approve` stores `{ layer: "session" }`.
   The old string union is renamed `LegacyRuleOrigin` and stays on `PermissionCheckResult.origin`; a temporary `legacyOriginString(rule)` in `rule.ts` (config → scope, default with a file → scope, default → `builtin`, baseline, session, a floored rule → `fail-closed`) feeds `evaluateCheck` and `config-modal.ts`, so nothing published changes.
   Tests rewritten here: rule.test's origin assertions (the ~11 named above; delete the string-union probes) and its step-3 constant, synthesize.test's assertions and constant, scope-composition.test's 19 expected rules, session-rules.test's origin literals; new: `floorAllowsToAsk` keeps origin and sets `floor`; a default rule set by a scope carries its scope and file; `composeScopes` stamps `file`.
   Verify: `permission-manager.test.ts`, the handler suites, and `config-modal.test.ts` pass **unchanged**.
   Killing mutations: in `composeScopes` stamp `file: ""` (kills the scope-composition file tests); make `floorAllowsToAsk` drop `floor` (kills the floor-marker test, and through the adapter the manager's fail-closed tests).
   Commit: `refactor(pi-permission-system): rules carry a structured origin`.
10. **feat!: the published origin is a structured rule origin.**
    `PermissionCheckResult.origin: RuleOrigin`, `ruleFloor?`; `evaluateCheck` sets `ruleFloor` from `rule.floor`; the event's `origin: RuleOrigin | null` and `ruleFloor`; the runner's `logContext` gains `ruleFloor` when set; the three hand-built facts set `ruleFloor: null`; the decider's `rule` variant and `narrowRuleOrigin`; `isConfigRule` and the show rendering; `service.ts` type exports; delete `legacyOriginString` and `LegacyRuleOrigin`.
    Fold in every fixture and assertion listed for step 10 above.
    Tests: `permission-manager.test.ts` origin assertions as objects, and its fail-closed block asserts the kept scope plus `ruleFloor`, plus a session rule under a floor carrying no `ruleFloor`; `decider.test.ts` narrows each variant, rejects a legacy string origin (whole record `undefined`), a `default` origin with a scope and no file, and an unknown scope; `helpers.test.ts` (`ruleFloor` from the check); `runner.test.ts` (a floored ask's records carry `ruleFloor`); `config-modal.test.ts` (`(global)` and `(global, fail-closed)`); `permission-events.test.ts` key set.
    Killing mutations: make `narrowRuleOrigin` accept any string (kills the legacy-string test); drop `ruleFloor` in `evaluateCheck` (kills the manager fail-closed and runner floor tests); render `(scope)` for a floored rule (kills the show test).
    Commit: `feat(pi-permission-system)!: a decision's origin names its layer, scope, and policy file`, with a body naming the four published places and a footer `BREAKING CHANGE: the permissions:decision event's origin, PermissionCheckResult.origin, the review log's origin, and a rule decider's origin are a structured rule origin instead of a string; a floored rule reports its scope plus ruleFloor: "fail-closed"; the builtin and fail-closed origin strings are gone; an older requesting node drops a newer serving node's rule decider.`
11. **feat: a session rule's origin names how it was granted.**
    `SessionGrantedBy`; `approve(surface, pattern, grantedBy)`; `recordSessionApproval(approval, grantedBy)`; the runner passes `"forwarded"` for a `forwarded` decider and `"prompt"` otherwise; `applyGrantScope` passes `"serving"`; `narrowRuleOrigin` requires a known `grantedBy`; `service.ts` exports `SessionGrantedBy`.
    Fold in the 22 `approve()` calls, the 7 `recordSessionApproval` assertions in `runner.test.ts`, `forwarded-request-server.test.ts:1076`, the recorder fakes, and the two adapters.
    Tests: `runner.test.ts` (a dialog grant records `"prompt"`, a forwarded grant `"forwarded"`); `forwarded-request-server.test.ts` (a whole-serving-session grant records `"serving"`); `session-rules.test.ts` (the stored origin); `decider.test.ts` (an unknown `grantedBy` rejected); `composition-root.test.ts` (after a "for this session" answer, the next identical call's decision event reports `{ layer: "session", grantedBy: "prompt" }`).
    Killing mutations: pass `"prompt"` unconditionally in the runner (kills the forwarded-grant test); pass `"prompt"` in `applyGrantScope` (kills the serving test); accept any `grantedBy` string in the narrowing (kills the decider test).
    Commit: `feat(pi-permission-system): a session rule's origin names how it was granted`.
12. **docs: describe the structured rule origin.**
    Every doc listed under Docs (step 12), the roadmap `✅`, `Landed:` note, and Mermaid node.
    Verify: `grep -rn '"builtin"\|origin: "fail-closed"\|origin: "global"' packages/pi-permission-system/docs --include=*.md` finds hits only under `plans/`, `retro/`, `history/`, and ADR text describing the past; `pnpm exec rumdl check` on each edited file.
    Commit: `docs(pi-permission-system): describe the structured rule origin`.

No third-party mechanism is adopted ([#799]'s comments supplied the motivating data, not the design), so no `Co-authored-by:` trailer applies.

## Risks and Mitigations

- **The flip breaks every fixture at once.**
  Steps 2–4 remove the placeholder and incidental literals first, step 9 keeps the published shape through an adapter so the manager suite is an unchanged oracle, and step 10 changes only what is published.
- **A field added to the event breaks an exact assertion `tsc` cannot see** (`tool-call-boundary.test.ts:228`, `helpers.test.ts:75`): named in steps 6 and 10.
- **A new scope or grant kind silently drops the decider on the wire:** the narrowing tables are `satisfies Record<…, true>`, so adding a member without a row fails to compile.
- **Version skew drops attribution:** accepted by ADR 0016's amendment; the decision is unaffected in both directions, and `docs/subagent-integration.md` § Upgrading says so.
- **A file path on the bus:** the event now carries an absolute config path; ADR 0016 K5 asks for the file, and the review log already holds paths under its owner-only mode.
- **The setter misattributes a forwarded auto-approval:** `setterOf` reads the effective decider, pinned by the forwarded-frame value test.

## Open Questions

- Whether [#1119]'s unrestricted mode reuses `setter` with a widened type or adds its own field: decided when [#1119] is planned.

[#646]: https://github.com/gotgenes/pi-packages/issues/646
[#726]: https://github.com/gotgenes/pi-packages/issues/726
[#799]: https://github.com/gotgenes/pi-packages/issues/799
[#1103]: https://github.com/gotgenes/pi-packages/issues/1103
[#1108]: https://github.com/gotgenes/pi-packages/issues/1108
[#1118]: https://github.com/gotgenes/pi-packages/issues/1118
[#1119]: https://github.com/gotgenes/pi-packages/issues/1119
[#1122]: https://github.com/gotgenes/pi-packages/issues/1122
[#1123]: https://github.com/gotgenes/pi-packages/issues/1123
[#1165]: https://github.com/gotgenes/pi-packages/issues/1165
[#1166]: https://github.com/gotgenes/pi-packages/issues/1166
