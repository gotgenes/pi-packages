---
issue: 1119
issue_title: "pi-permission-system: an unrestricted mode that allows everything while staying engaged"
---

# Unrestricted mode: allow everything at the gate, attributed and loud

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap tags this issue's step `Release: independent`, and its `Release batches` subsection says there is no batch.
It is a `feat:` release: the mode is opt-in, nothing changes until a human sets it, and the `permissions:decision` event only gains a `resolution` value.
The preparatory `refactor:` steps cut no release.

## Problem Statement

ADR 0016 §6 decided a separately named mode that allows everything, denies included, while the package keeps checking, logging, and attributing every decision.
Today there is no such mode: auto-approve answers only asks that reach the terminal, so a config `deny`, a deny on a wrapper's executed command, and a self-protection ask (when [#1121] lands) all still block.
The only way to run an agent completely unfettered is to launch Pi without this extension, which also turns off the review log.

The issue's mechanism, a final `* * allow` rule after the session layer, no longer works: since [#1120], `evaluateWithSessionLayer` keeps a composed `deny` final before any session rule is read, so a rule appended after the session layer never overrides a deny (the roadmap step's `Constraint:` records this).

## Goals

- `pi --unrestricted` or `/permission-system:unrestricted on` allows every tool call and `/skill:` invocation that a check resolves to `deny` or `ask`: a config deny, an executed-command deny, the wrapper floor, the unparseable-command sentinels, and every other ask synthesized after resolution.
  No prompt is shown and no authorizer link runs.
- The override happens at one site, `GateRunner.runDescriptor`, the place every gate's check passes through (operator decision over a fifth layer in the manager).
  A check that already resolves `allow` (a rule, a session grant) keeps its own decider, so `decidedBy.kind == "unrestricted"` names exactly what ran only because of the mode.
- Attribution: the review log writes `permission_request.unrestricted` with `resolution: "unrestricted"`, `resolvedAction` (`deny` or `ask`, what the check resolved to), the asking rule's `origin`, and `decidedBy: { kind: "unrestricted", setter: "flag" | "command", scope: "own" | "spawned" }`; the decision event reports `result: "allow"`, `resolution: "unrestricted"`, and the same `setter`.
- Loud: a footer indicator `unrestricted` under its own status key, beside auto-approve's; the command warns on enabling that config denies no longer hold.
- Tools and skills hidden by a full deny return at the next prompt while the mode covers the node.
- Scopes: `own` (this node's tool calls), `spawned` (every in-process descendant), `both` (the default).
  An in-process subagent inherits live: the parent publishes its mode object in a process-global registry keyed by session id, and a child walks its parent links to the first ancestor whose mode covers `spawned`.
- Setters, both in memory: `--unrestricted` (a boolean launch flag read at `session_start`, turning on `both`), and `/permission-system:unrestricted on|off [own|spawned|both] | status | help`; a bare command reports status and never toggles.
- Not breaking: no default changes and no field is removed or renamed.
  The `permissions:decision` event's `resolution` gains the value `unrestricted`, which a consumer that switches exhaustively over the documented values will see as new.

## Non-Goals

- The out-of-process clause (operator decision): no implementation would call it, because `@gotgenes/pi-subagents` runs in-process and neither subprocess implementation in `docs/subagent-integration.md`'s conformance table sets `PI_SUBAGENT_PARENT_SESSION`.
  Filed as [#1197], deferred to a later phase (recorded in the roadmap's sweep list); the docs say out-of-process children stay restricted.
- A fifth layer in `PermissionManager`, a rewrite of the composed policy, or any change to `PermissionResolver`, `ServingPolicy`, or `ForwardedRequestServer` (operator decision).
  `PermissionsService` queries keep reporting the composed policy: unrestricted is not policy.
- Answering a child's forwarded asks: a child the mode covers never forwards, and one it does not cover (an `own`-only parent, an out-of-process child) is answered by the serving node exactly as today.
- Overriding what is not a policy decision: a gate that throws still blocks (`gate_error`, `createFailClosedToolCall`), and a missing or unregistered tool name still blocks (`validateRequestedTool`).
- A row in the `/permission-system` modal or a line in `/permission-system show`; the command's `status` is the read-out.
- A child-side indicator: an in-process child has no footer of its own, and its records name `scope: "spawned"`.
- Self-protection, including making an agent's bash launch of `pi --unrestricted` an `ask` ([#1121]); its protected-write ask, synthesized at the gate, is overridden here with no extra code, as ADR 0016 §9 requires.
- Persisting the mode across `/new`, `/resume`, or `/reload`: the command's state lives in the factory closure; the flag is re-read at every `session_start`.

## Background

- **The gate runner.**
  Every gate a tool call or `/skill:` input produces runs through `GateRunner.run` → `runDescriptor` (`src/handlers/gates/runner.ts`).
  `runDescriptor` takes the check the descriptor already carries (`preResolvedCheckOf`) or resolves one, builds `logContext`, then: a session-grant fast path, `applyPermissionGate` (deny blocks, ask escalates, allow passes), the decision event, and the session-grant recording.
  Every synthesized ask arrives already in the check's state: the bash gates stamp `preCheck` (wrapper floor, `<unparseable-bash-command>`, `<unparsed-bash-subtree>`, the executed-command deny from `firstExecutedCommandDeny`), and the path and external-directory gates stamp theirs.
  `orderDenyFirst` only reorders gates; no other code path blocks on policy (checked: the only other `block` producers are `validateRequestedTool` and the fail-closed boundary).
- **Complexity (measured, `pnpm fallow health`):** `runDescriptor` is cyclomatic 18 (threshold 20), cognitive 14 (threshold 15), 152 lines (unit-size limit 60), CRAP 88, flagged HIGH.
  The pre-commit hook runs `fallow audit --staged`, so a branch added there in place breaches a threshold.
- **Construction sites (measured, grep):** `new GateRunner(` appears 4 times: `src/index.ts`, `test/helpers/gate-fixtures.ts` (`makeGateRunner`, 88 call sites, all through the factory), `test/helpers/handler-fixtures.ts`, and `test/helpers/external-directory-fixtures.ts`.
- **Auto-approve (#1118), the plumbing this mirrors.**
  `AutoApproval` (`src/authority/auto-approval.ts`) holds per-factory scopes with setters, reads `pi.getFlag("auto-approve")` through a thunk at `session_start` (`applyLaunchFlag`), and owns the `EXTENSION_ID` status key; `auto-approve-command.ts` holds a pure parser, a handler, and the registration.
  `SessionLifecycleHandler` takes it as its eighth collaborator (`AutoApproveLifecycle`).
- **Setter type.**
  `AutoApproveSetter` (`decider.ts`) types `PermissionDecisionEvent.setter`, whose doc already says "the runtime mode that decided"; `service.ts` does not export the type by name, so renaming it is internal.
- **In-process inheritance.**
  `SubagentSessionRegistry` maps a child's session id to its `parentSessionId`.
  `AncestorNodes.findFirst` (`src/authority/inherited-registrations.ts`) walks that chain with a `visited` guard, stepping over hops that published nothing, but it is typed to resolve each ancestor's `PermissionsService`, and its module promises that the lookups it serves "carry no authority".
  `service.ts`'s session-services map is the publication model to copy: `unpublishPermissionsService` deletes only when the entry still holds the publishing instance, so a superseded `/reload` generation cannot evict its successor.
  The `ServingSessionRegistry` is a `Set` of ids with no such guard.
- **Exposure.**
  `AgentPrepHandler` (`src/handlers/before-agent-start.ts`) withholds a tool when `isToolFullyDenied`, removes denied skills with `withoutDeniedSkills`, and recomputes both every prompt, so relaxing restores (#873).
  `visibleSkillPromptEntries` also drops denied skills from the skill-read gate's entries; under unrestricted a dropped entry's reads go through the path gates instead, which the runner allows, so it needs no change.
- **Skill-input notice.**
  `SkillInputGatePipeline.evaluate` warns "Skill … is not permitted" when the check is `deny`, before `runner.run`; under unrestricted the call would then be allowed after a false warning.
- **Zones (measured, `fallow guard`):** `handlers/` may import `authority/`; `authority/` may import `config/` and `session/`.
  All new edges stay inside those.
- **Package skill constraints:** composition-root tests stub `PI_CODING_AGENT_DIR` and clear every `Symbol.for()` slot in `afterEach` (a new slot joins the list); `docs/cross-extension-api.md` tables the event's resolutions and `setter`; a new term of art earns a glossary entry in the same change.

## Design Overview

### Flow

```text
gate -> check (pre-resolved or resolved)
          ├─ allow (rule / session) --------------------------> decided by the rule or session grant (unchanged)
          └─ deny | ask (rule, floor, sentinel, executed-command deny)
                ├─ unrestricted covers this node -> allow, decidedBy unrestricted   <- new, before escalation
                ├─ deny ------------------------> block (rule)
                └─ ask -------------------------> escalate: links, then terminal (auto-approve | human | parent | denying)
```

Unrestricted is neither a fifth layer nor a rewrite: it is an override at the gate, after the check and before escalation.
That answers the glossary's open question 7, and the check still runs, so the record shows the rule the mode overrode.

### Data shapes

```typescript
// src/authority/decider.ts
export type RuntimeModeSetter = "flag" | "command"; // renamed from AutoApproveSetter (step 2)
export type UnrestrictedScopeKind = "own" | "spawned";
// Decider gains:
| { kind: "unrestricted"; setter: RuntimeModeSetter; scope: UnrestrictedScopeKind }

// src/service/permission-events.ts — PermissionDecisionResolution gains:
| "unrestricted"
```

`resolutionFor` maps the variant to `"unrestricted"`, `setterOf` returns its setter, `narrowDecider` narrows it (all-or-nothing, like `narrowAutoApprove`), and `agent-renderer.ts`'s never-refuses arm lists it.
An unrestricted decider never crosses the forwarding wire (it decides before escalation), but the guard is updated beside the type all the same.

### `UnrestrictedMode` (`src/authority/unrestricted-mode.ts`)

One node's state, built in the factory so a session switch starts it empty.

```typescript
export type UnrestrictedGrant = Extract<Decider, { kind: "unrestricted" }>;

/** What the gate runner asks per check. */
export interface UnrestrictedGrants {
  grantFor(): UnrestrictedGrant | null;
}

/** What exposure asks per prompt. */
export interface UnrestrictedCoverage {
  covers(): boolean;
}

/** What a descendant reads off an ancestor's published entry. */
export interface SpawnedCoverage {
  spawnedSetter(): RuntimeModeSetter | null;
}

/** The session-lifecycle half. */
export interface UnrestrictedLifecycle {
  start(ctx: UnrestrictedSessionContext): void; // flag, publish, status
  end(ctx: UnrestrictedStatusSink | null): void; // withdraw always; clear status when ctx
}
```

- State: a map from `own` / `spawned` to the setter that turned each on.
- `start(ctx)`: when the `readLaunchFlag` thunk (over `pi.getFlag("unrestricted")`) is true, enable `own` and `spawned` with setter `flag`; publish `this` under `ctx.sessionManager.getSessionId()` (step 10); sync status.
- `end(ctx)`: withdraw the entry it published, identity-scoped, whether or not a runtime context exists; clear the status key when `ctx` is present.
- `enable(scope, setter)`, `disable(scope?)` (no scope clears both, the flag's too), `describe()`, `isActive()` (this node's own state), `syncStatus(sink)`.
- `grantFor()`: `own` on → `{ kind: "unrestricted", setter, scope: "own" }`; otherwise the first in-process ancestor whose entry answers `spawnedSetter()` → `{ …, scope: "spawned" }` (step 10); otherwise `null`.
  Read live on every call, so a toggle, in this node or an ancestor, applies to the next check.
- `covers()`: `grantFor() !== null`.
- Status: key `` `${EXTENSION_ID}:unrestricted` ``, text `unrestricted` while `isActive()`; Pi's footer renders every key (`footer-data-provider.ts`), so the two modes show side by side.

### The registry (`src/authority/unrestricted-registry.ts`, step 10)

`getUnrestrictedSessionRegistry()` over `globalThis` + `Symbol.for("@gotgenes/pi-permission-system:unrestricted-registry")`, exporting the key for test teardown.
`publish(sessionId, entry: SpawnedCoverage)`, `withdraw(sessionId, entry)` (compare-and-delete, the `unpublishPermissionsService` model), `get(sessionId)`.
It stores the live mode object, so a toggle needs no re-publication, and an entry is the one mode fact ADR 0016 §6 admits across a node boundary; it moves no registration and no live authority.
An ancestor that published nothing (a node without this extension) is stepped over by the walk.

The walk reuses `AncestorNodes`, made generic over the node type in step 3 and moved to `src/authority/ancestor-nodes.ts`, so `inherited-registrations.ts` keeps its "no authority" promise.
The consumer's call site:

```typescript
// inside UnrestrictedMode.grantFor(), after the own-scope check
const setter = this.ancestors.findFirst((entry) => entry.spawnedSetter() ?? undefined);
return setter === undefined ? null : { kind: "unrestricted", setter, scope: "spawned" };
```

`ancestors` is `new AncestorNodes<SpawnedCoverage>(serviceLifecycle, subagentRegistry, (id) => registry.get(id))`, built in `index.ts`; the mode asks a collaborator for an answer and never reaches through it.

### The runner grant

`GateRunner` gains a fifth constructor collaborator, `unrestricted: UnrestrictedGrants`.
After step 1 the runner reads:

```typescript
const check = preResolvedCheckOf(descriptor) ?? this.resolver.resolve(...);
const logContext = { ... };
if (check.source === "session" && check.state === "allow") return this.allowFromSessionGrant(...);
const unrestricted = check.state === "allow" ? null : this.unrestricted.grantFor();
if (unrestricted !== null) return this.allowUnrestricted(gate, check, unrestricted);
// applyPermissionGate, emitDecision, recordSessionGrant as before
```

`allowUnrestricted` writes `permission_request.unrestricted` (`...logContext`, `resolution: "unrestricted"`, `resolvedAction: check.state`, `decidedBy`), emits `buildDecisionEvent(descriptor.decision, check, agentName, decidedBy, { approved: true, forSession: false })`, records no session grant, and returns allow.
`resolvedAction` is the glossary's term for what a check resolves to.

### Exposure

`AgentPrepHandler` gains an eighth collaborator, `unrestricted: UnrestrictedCoverage`, read once per prompt: while it covers the node, the `shouldExposeTool` predicate passed to `resolveExposedTools` answers true for every tool, and `withoutDeniedSkills` is skipped.
Turning the mode off restores the withholding at the next prompt by the same recomputation.

### Setters

- `index.ts` registers `pi.registerFlag("unrestricted", { type: "boolean", description })` and `registerUnrestrictedCommand(pi, { mode })`.
- `src/authority/unrestricted-command.ts`: `parseUnrestrictedArgs` (pure) over `on [own|spawned|both]` (bare `on` = both), `off [own|spawned|both]` (bare `off` = all), `status` (and the empty form), `help`, anything else → usage warning; `handleUnrestrictedCommand` enables/disables with setter `command`, syncs status, reports `describe()`, and on any enabling notifies a warning that config denies no longer hold and that the mode is meant for use inside an isolation boundary.
  Argument completions follow `auto-approve-command.ts`'s; the two parsers stay separate, since their scope grammars differ.
- `SessionLifecycleHandler` gains a ninth collaborator, `UnrestrictedLifecycle`: `start(ctx)` beside `applyLaunchFlag`, and `end(ctx | null)` at shutdown outside the `if (ctx)` guard that today wraps `autoApprove.clearStatus`, so the registry entry is withdrawn even with no runtime context.

### Edge cases stated as behavior (each tested)

| Behavior                                                                                                                | Step |
| ----------------------------------------------------------------------------------------------------------------------- | ---- |
| A rule `deny` and a rule `ask` are allowed, with `resolvedAction` naming which                                          | 7, 9 |
| A rule `allow` and a session grant keep their own decider under unrestricted                                            | 7    |
| No session grant is recorded for an unrestricted allow, so turning the mode off prompts again                           | 7, 9 |
| The wrapper floor, the unparseable sentinel, and an executed-command deny (`sudo rm x` under `rm *: deny`) are allowed  | 9    |
| A path deny and an external-directory deny are allowed                                                                  | 9    |
| A denied `/skill:` invocation is allowed and shows no "not permitted" warning                                           | 7, 9 |
| No authorizer link and no prompter is called                                                                            | 9    |
| A tool and a skill hidden by a full deny return while the mode covers the node, and hide again after `off`              | 8, 9 |
| A toggle applies to the next check without re-activation                                                                | 6, 9 |
| `off` with no scope clears the flag's scopes too                                                                        | 6    |
| A session switch starts with the mode off when no flag is set                                                           | 9    |
| An `own`-only parent leaves its in-process child restricted; `spawned` covers a child and a grandchild                  | 10   |
| Turning `spawned` off in the parent restricts a running in-process child at its next check                              | 10   |
| A superseded generation's shutdown does not withdraw its successor's entry                                              | 10   |

## Module-Level Changes

New:

- `src/authority/ancestor-nodes.ts` — `AncestorNodes<TNode>`, `NodeIdentity`, `ParentChainRegistry` (moved, step 3).
- `src/authority/unrestricted-mode.ts` — `UnrestrictedMode`, its role interfaces, `UnrestrictedGrant`.
- `src/authority/unrestricted-registry.ts` — `getUnrestrictedSessionRegistry`, `UNRESTRICTED_SESSION_REGISTRY_KEY`.
- `src/authority/unrestricted-command.ts` — `registerUnrestrictedCommand`, `parseUnrestrictedArgs`, `handleUnrestrictedCommand`.
- `test/authority/ancestor-nodes.test.ts` (moved `describe("AncestorNodes")`), `test/authority/unrestricted-mode.test.ts`, `test/authority/unrestricted-registry.test.ts`, `test/authority/unrestricted-command.test.ts`.

Changed (`src/`):

- `src/handlers/gates/runner.ts` — split (step 1), fifth collaborator and `allowUnrestricted` (step 7).
- `src/handlers/gates/descriptor.ts` — `isUnconditionalDeny`'s doc ("no human's answer can change the outcome") says it holds while unrestricted is off.
- `src/handlers/gates/skill-input-gate-pipeline.ts` — the notice follows the runner's block (step 4); `evaluate` becomes `async` and its docstring changes.
- `src/authority/decider.ts` — `RuntimeModeSetter` rename, `RUNTIME_MODE_SETTERS`, `unrestricted` variant and narrowing.
- `src/authority/decision-resolution.ts`, `src/service/permission-events.ts` (`setter` doc made mode-neutral, `unrestricted` resolution), `src/authority/auto-approval.ts` (rename only), `src/presentation/agent-renderer.ts`.
- `src/authority/inherited-registrations.ts` — `AncestorNodes` moves out; the inheriting lookups import it.
- `src/handlers/before-agent-start.ts` — `UnrestrictedCoverage` collaborator.
- `src/handlers/lifecycle.ts` — `UnrestrictedLifecycle` collaborator.
- `src/index.ts` — flag, mode, registry, ancestors, command, and the wiring into the runner, the agent prep handler, and the lifecycle handler.

Changed (`test/`):

- `test/handlers/gates/runner.test.ts` (new `describe("GateRunner — unrestricted")`), `test/helpers/gate-fixtures.ts` (`makeGateRunner` gains an `unrestricted` override defaulting to `{ grantFor: () => null }`), `test/helpers/handler-fixtures.ts`, `test/helpers/external-directory-fixtures.ts` (the same null object).
- `test/handlers/gates/skill-input-gate-pipeline.test.ts`, `test/handlers/before-agent-start.test.ts` (one construction), `test/handlers/lifecycle.test.ts` (one factory).
- `test/authority/decider.test.ts`, `test/authority/decision-resolution.test.ts`, `test/authority/inherited-registrations.test.ts` (loses the moved block).
- `test/composition-root.test.ts` — clear the new slot in `afterEach`; new `describe("unrestricted, set by --unrestricted or /permission-system:unrestricted")`.

Docs (step 11):

- `docs/decisions/0016-policy-channels.md` — a dated amendment under §6: the mechanism is an override at the gate runner for any check resolving `deny` or `ask` (a rule after the session layer cannot override a deny since [#1120]); an allowed check keeps its decider; the service queries report policy; the out-of-process clause is [#1197]; the Status section gains the amendment line.
- `docs/architecture/architecture.md`:
  - a new `### Unrestricted overrides at the gate` section after `### Auto-approve is a terminal`, whose last sentence links it;
  - the authority-model text diagram (`evaluate(action, recorded authority)`) gains the override before escalation;
  - the scope-table row "An auto-approve that overrides explicit denies" (line ~59) cites the new section;
  - module-tree entries for the four new modules, `runner.ts`, `skill-input-gate-pipeline.ts`, `before-agent-start.ts`, `lifecycle.ts`, `decider.ts`, `inherited-registrations.ts`;
  - the roadmap's `[#1119]` step `✅` (heading and Mermaid node `S1119`) with a `Landed:` note, and its `Target:` corrected (it names `src/policy/permission-manager.ts` and `src/config/status.ts`, neither of which changes; `status.ts` no longer exists);
  - the health-metrics row `registerFlag` in `src/index.ts`, recomputed 1 → 2 (baseline measured at planning: 1).
- `docs/glossary.md` — an `Unrestricted` entry (an override at the gate, its scopes, `decidedBy`, `resolvedAction`, the setters), open question 7 removed and the list renumbered, the `Channel` entry's launch-flag example, and the `Layer`/`Composed policy` entries checked to stay accurate (unrestricted is not a layer).
- `docs/configuration.md` — a `### Unrestricted` section after `### Auto-approve`: the flag (with the same swallowed-positional caveat), the command table, the scopes, what still blocks (gate errors, unregistered tools), what it does not do (forwarded asks, service queries, out-of-process children), the review-log and event shapes, the isolation-boundary guidance, and the zero-mechanism alternative (`pi -ne -e <each other extension>`).
- `docs/cross-extension-api.md` — an `unrestricted` resolution row; the `setter` row names both modes; the sentence listing resolutions that emit no `ui_prompt` gains `unrestricted`.
- `docs/subagent-integration.md` — in-process children inherit `spawned` through the registry walk; out-of-process children stay restricted ([#1197]).
- `README.md` — a "What It Does" bullet for the mode; no Upgrading entry (not breaking).
- `.pi/skills/package-pi-permission-system/SKILL.md` — the composition-root slot list gains `:unrestricted-registry`; the `inherited-registrations.ts` mention of the ancestor walk names `ancestor-nodes.ts`.

Predicted unchanged, with the claim each rests on:

- `src/policy/permission-manager.ts`, `src/policy/rule.ts`, `src/policy/permission-resolver.ts`, `src/policy/serving-policy.ts` — the override lives in the runner (operator decision).
- `src/authority/forwarded-request-server.ts`, `authorizer-selection.ts` — a covered node never escalates; an uncovered one escalates exactly as today.
- `src/service/permissions-service.ts` — queries report the composed policy.
- `src/handlers/tool-call-boundary.ts`, `src/handlers/permission-gate-handler.ts` — their blocks are not policy decisions.
- `src/exposure/skill-prompt-sanitizer.ts` — `visibleSkillPromptEntries` keeps dropping denied skills; their reads fall to the path gates, which the runner allows.

## Test Impact Analysis

New tests the design enables:

- `GateRunner` under a stub `UnrestrictedGrants`: every check state × grant/no-grant, with the full review entry and decision event asserted, no gate or UI needed.
- `UnrestrictedMode` as a value over its scopes and a fake ancestor walk: own before spawned, setter retained, live toggles.
- The registry's compare-and-delete in isolation.
- The command's pure parser over every grammar form.

Tests that become redundant: none; the yolo-era fast-path tests were deleted by #1118, and nothing this plan adds duplicates an existing layer.

Tests that stay as-is because they exercise the layer itself:

- `runner.test.ts`'s existing descriptor-path cases, which run with the null grant and pin that the mode off changes nothing.
- `composition-root.test.ts`'s `auto-approve … > asks synthesized after resolution` ([#712]'s contract at the terminal) and `fact-shaping inheritance stops at live authority` (a link is still never inherited after step 3's move).
- `before-agent-start.test.ts`'s full-deny withholding cases, run with coverage `false`.

## Invariants at risk

| Invariant (source)                                                                               | Constituency                       | Pinned by                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------ | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A deny blocks and an ask escalates when no runtime mode overrides (deny-preserving, ADR 0016 §5) | every operator                     | `runner.test.ts` deny/ask cases through `makeGateRunner`'s null grant (real `GateRunner`, real `applyPermissionGate`); step 7 adds a case asserting `grantFor` is not consulted for an allow |
| Asks synthesized after resolution reach the terminal under auto-approve ([#712])                 | operators running auto-approve     | `composition-root.test.ts` `auto-approve … > under the launch flag > asks synthesized after resolution` (real factory); unchanged                                                            |
| Live authority is never inherited across nodes (ADR 0007 §7, ADR 0012 decision 1)                | link authors                       | `composition-root.test.ts` `fact-shaping inheritance stops at live authority`; must stay green through step 3's move                                                                         |
| Session approvals do not leak across same-cwd session switches                                   | every operator                     | `composition-root.test.ts` `session approvals do not leak…`; step 9 adds the same for the mode (command `on`, session switch, a denied command blocks)                                       |
| `decidedBy` is stamped at the deciding site (#726)                                               | review-log auditors                | step 7's runner tests assert the full `decidedBy` record and `resolution`                                                                                                                    |
| Exposure withholds a fully denied tool and restores it when policy relaxes (#815, #873)          | operators relying on hidden tools  | `before-agent-start.test.ts` withholding cases (real handler over a resolver double); step 8 adds the restore-and-rehide pair under the mode                                                 |
| `runDescriptor` stays under fallow's cyclomatic (20) and cognitive (15) thresholds               | the pre-commit `fallow audit` gate | measured baseline 18 / 14 / 152 lines; predicted after step 1 (estimated): `runDescriptor` under 80 lines, cyclomatic ≤ 12; after step 7, `runDescriptor` +1 branch, still ≤ 14              |

## TDD Order

Each step runs `pnpm --filter @gotgenes/pi-permission-system exec vitest run <files> && pnpm --filter @gotgenes/pi-permission-system run check` before committing; steps 3, 7, 9, and 10 run the full package suite.
Re-read moved code against the `code-design` skill before committing an extraction (steps 1 and 3).

1. **`refactor(pi-permission-system): split the gate runner's session paths out of runDescriptor`.**
   Prepares step 7, whose new branch would otherwise push `runDescriptor` past fallow's thresholds (measured 18 cyclomatic, 14 cognitive, 152 lines).
   Extract the session-grant fast path into a private `allowFromSessionGrant(...)` and steps 4 and 6 (grant width, `SessionApproval.forGrants`, `recordSessionApproval`) into `recordSessionGrant(descriptor, gateResult)`, passing a local `ResolvedGate` value (`descriptor`, `check`, `agentName`, `requestId`, `logContext`) rather than five parameters; place helpers below their caller.
   Verify: `runner.test.ts` unchanged and green with the same test count; `pnpm --silent fallow health packages/pi-permission-system/src/handlers/gates/runner.ts` no longer flags `runDescriptor` for cyclomatic or cognitive; record the numbers in the commit body.
   Killing mutation: none (pure refactor); delete the `recordSessionApproval` call inside `recordSessionGrant` once to confirm the existing session-grant tests go red, then restore.

2. **`refactor(pi-permission-system): name the runtime-mode setter for both modes`.**
   Prepares step 5: rename `AutoApproveSetter` → `RuntimeModeSetter` and `AUTO_APPROVE_SETTERS` → `RUNTIME_MODE_SETTERS` (`decider.ts`, `decision-resolution.ts`, `permission-events.ts`, `auto-approval.ts`; no test references, re-derive with `grep -rn AutoApproveSetter packages/pi-permission-system`), and make the `setter` field doc name "a runtime mode (auto-approve)" until step 9 adds the second.
   Killing mutation: none (rename); `pnpm run check` is the verification.

3. **`refactor(pi-permission-system): move the ancestor walk into its own module, generic over the node`.**
   Prepares step 10's registry walk without hanging an authority-granting lookup off `inherited-registrations.ts`, whose header promises none.
   Move `AncestorNodes`, `NodeIdentity`, `ParentChainRegistry`, and `PermissionsServiceLocator`'s role to `src/authority/ancestor-nodes.ts` as `AncestorNodes<TNode>` with `locate: (sessionId: string) => TNode | undefined`; the inheriting lookups and `index.ts` use `AncestorNodes<PermissionsService>`.
   Move `describe("AncestorNodes")` from `test/authority/inherited-registrations.test.ts` to `test/authority/ancestor-nodes.test.ts`.
   Verify: full suite green, including `composition-root.test.ts` `split-provider extractor inheritance` and `fact-shaping inheritance stops at live authority`; `pnpm fallow dead-code` clean.
   Killing mutation: none (move); confirm the moved test count equals the removed one.

4. **`refactor(pi-permission-system): warn about a denied skill once the runner has blocked it`.**
   Prepares step 7, so the unrestricted grant needs no skill-specific code.
   `evaluate` awaits `runner.run`, then warns only when `check.state === "deny"` **and** the outcome is a block (a block alone would warn on a refused ask); update the "not `async` because…" docstring.
   Behavior is unchanged today (a skill descriptor always carries `preCheck`, and a deny always blocks), so the existing notifier tests stay as they are.
   Killing mutation: none here; step 7 adds the test this ordering makes possible.

5. **`refactor(pi-permission-system): add the unrestricted decider and resolution`.**
   Add the `unrestricted` variant, `UnrestrictedScopeKind`, its narrowing (`narrowUnrestricted`, all-or-nothing over `RUNTIME_MODE_SETTERS` and the scope kinds), `resolutionFor`'s `"unrestricted"` arm, the `PermissionDecisionResolution` value, `setterOf`'s arm, and the agent-renderer's never-refuses arm.
   No producer yet, so `refactor:`.
   Tests (`decider.test.ts`, `decision-resolution.test.ts`):
   - `asDecider` round-trips `{ kind: "unrestricted", setter: "flag", scope: "spawned" }` and rejects a bad `setter`, a bad `scope`, and a missing field;
   - `resolutionFor` answers `"unrestricted"` for the variant, and for a `forwarded` frame wrapping it;
   - `setterOf` answers the variant's setter.
   Killing mutations:
   - narrowing: make `narrowUnrestricted` accept any `scope` string — the bad-scope case goes red;
   - resolution: map the arm to `"auto_approved"` — the resolution case goes red;
   - setter: make `setterOf` test only `auto_approve` — the setter case goes red.

6. **`refactor(pi-permission-system): hold one node's unrestricted state`.**
   Add `src/authority/unrestricted-mode.ts` with the state, `start` (flag and status only; publication lands in step 10), `end`, `enable`, `disable`, `describe`, `isActive`, `syncStatus`, `grantFor` (own scope only; the walk lands in step 10), and `covers`.
   No consumer yet, so `refactor:`.
   Tests (`unrestricted-mode.test.ts`, values over a recording status sink):
   - `start` with the flag on enables both scopes with setter `flag` and shows `unrestricted`; with it off, nothing and no indicator;
   - `grantFor` answers `{ kind: "unrestricted", setter, scope: "own" }` when `own` is on and `null` when only `spawned` is (its own calls are not spawned);
   - `disable()` clears the flag's scopes; `disable({ kind: "own" })` leaves `spawned`;
   - a toggle after `start` changes the next `grantFor` answer;
   - `end(null)` does not throw, and `end(ctx)` clears the status key.
   Killing mutations:
   - scope: make `grantFor` answer for `spawned` too — the only-`spawned` case goes red;
   - flag: ignore `readLaunchFlag()` in `start` — the flag case goes red;
   - status: drop `syncStatus` from `start` — the indicator case goes red.

7. **`refactor(pi-permission-system): let the gate runner allow what the unrestricted mode covers`.**
   `GateRunner` takes `unrestricted: UnrestrictedGrants`; `allowUnrestricted` as in the Design Overview; the four construction sites updated (`makeGateRunner` gains an `unrestricted` override defaulting to the null object; the two other fixtures pass it; `index.ts` constructs `UnrestrictedMode` with a `() => false` thunk and passes it).
   Update `isUnconditionalDeny`'s doc in `descriptor.ts`.
   Production state is always empty here, so `refactor:`.
   Tests (`runner.test.ts`, new `describe("GateRunner — unrestricted")`, real runner via `makeGateRunner` with a stub grant):
   - a `deny` check is allowed: outcome allow, review entry `permission_request.unrestricted` with `resolution: "unrestricted"`, `resolvedAction: "deny"`, the check's `origin`, and the full `decidedBy`; `escalate` not called; the decision event carries `result: "allow"`, `resolution: "unrestricted"`, `setter`;
   - an `ask` check is allowed with `resolvedAction: "ask"` and `escalate` not called;
   - a rule `allow` and a session `allow` keep their decider, and `grantFor` is not called (assert the stub's call count);
   - `recordSessionApproval` is never called on an unrestricted allow;
   - with the null grant, a `deny` still blocks (the existing deny case, re-asserted here as the control).
   Tests (`skill-input-gate-pipeline.test.ts`): a `deny` skill check run through a runner whose grant covers it is allowed and the notifier is not warned.
   Killing mutations:
   - state filter: drop `check.state === "allow" ? null :` — the allow-keeps-its-decider cases go red;
   - grant: return `applyPermissionGate`'s result even when granted — the deny-allowed case goes red;
   - attribution: write `resolvedAction: "ask"` unconditionally — the deny case goes red;
   - skill notice: revert step 4's ordering (warn before the run) — the skill case goes red.

8. **`refactor(pi-permission-system): expose every tool and skill while the unrestricted mode covers the node`.**
   `AgentPrepHandler` takes `unrestricted: UnrestrictedCoverage` (the one construction in `before-agent-start.test.ts` and `index.ts`).
   Still always off in production, so `refactor:`.
   Tests (`before-agent-start.test.ts`, coverage as a stub):
   - covered: a fully denied tool stays in `setActive`'s list and a denied skill stays in `options.skills`;
   - coverage flipped to false on the next prompt: the tool is withheld and the skill removed again.
   Killing mutations: skip the `covers()` read for tools (the tool case goes red); for skills (the skill case goes red).

9. **`feat(pi-permission-system): allow everything, denies included, with --unrestricted or /permission-system:unrestricted`.**
   Register the flag; add `src/authority/unrestricted-command.ts` and register it; `SessionLifecycleHandler` takes `UnrestrictedLifecycle` (`start` beside `applyLaunchFlag`, `end` outside the `if (ctx)` guard); `index.ts` passes `() => pi.getFlag("unrestricted") === true`; the `setter` doc names both modes.
   Until step 10, `spawned` is recorded but covers nothing; both land before a release is dispatched.
   Tests:
   - `unrestricted-command.test.ts`: the parser over every form (bare, `status`, `help`, `on`, `on own|spawned|both`, `off`, `off <scope>`, an unknown word and an extra word → usage); the handler enables with setter `command`, syncs status, reports `describe()`, warns on enabling, and does not warn on `off`.
   - `lifecycle.test.ts`: `start` is called at session start; `end` is called at shutdown with `null` when there is no runtime context.
   - `composition-root.test.ts`, booted with `flagValues: { unrestricted: true }` over `permission: { "*": "ask", bash: { "*": "ask", "rm *": "deny", "sudo *": "allow" }, path: { "~/.ssh/*": "deny" } }`-style config: `rm -rf build` runs, and the review entry is `permission_request.unrestricted` with `decidedBy` `{ kind: "unrestricted", setter: "flag", scope: "own" }` and `resolvedAction: "deny"`; an ask command runs and the stub prompter is not called; a registered link (through the service on `permissions:ready`) is not called; `sudo rm x` (executed-command deny), `bash -c 'ls'` (wrapper floor), and an unparseable command run; a read of a denied path runs; a fully denied tool is exposed at `before_agent_start`; `/permission-system:unrestricted off` then the same `rm` blocks; the command `on own` then a session switch (factory re-run, no flag) blocks again.
   Killing mutations:
   - flag: make `start` ignore the thunk — the flag cases go red;
   - wiring: pass the null grant to `GateRunner` in `index.ts` — the deny-runs case goes red;
   - parser: map bare `on` to `own` only — the parser's bare-`on` case goes red;
   - lifecycle: move `end` inside the `if (ctx)` guard — the `null`-context lifecycle case goes red.

10. **`feat(pi-permission-system): in-process subagents inherit unrestricted mode from their parent`.**
    Add `src/authority/unrestricted-registry.ts`; `start` publishes the mode under the session id and `end` withdraws it; `grantFor` walks `AncestorNodes<SpawnedCoverage>` after the own scope; `index.ts` builds the walker over `serviceLifecycle`, `subagentRegistry`, and the registry; `composition-root.test.ts` clears the new slot in `afterEach`.
    Tests:
    - `unrestricted-registry.test.ts`: `withdraw` with another instance leaves the entry; with the publisher removes it; the accessor returns one instance across calls.
    - `unrestricted-mode.test.ts` (a fake walker): `spawned` in an ancestor answers `scope: "spawned"` with that ancestor's setter; `own` takes precedence over an ancestor's `spawned`; an ancestor with `own` only answers nothing; `spawnedSetter()` answers only for `spawned`.
    - `composition-root.test.ts`, following the `subagent registry sharing across factory instances` setup (parent boots, `subagents:child:session-created` registers the child, the child boots on its own fake Pi): with the parent on `both`, the child's `rm -rf build` runs with `decidedBy.scope: "spawned"`; with the parent on `own`, the child's same command blocks; turning the parent's `spawned` off makes the child's next call block; a grandchild of a `both` parent runs.
    Killing mutations:
    - walk: skip the ancestor walk in `grantFor` — the child-runs case goes red;
    - scope: make `spawnedSetter()` answer for `own` — the `own`-only parent case goes red;
    - identity: make `withdraw` delete unconditionally — the other-instance registry case goes red;
    - liveness: cache the ancestor answer at `start` — the parent-turns-off case goes red.

11. **`docs(pi-permission-system): document unrestricted mode`.**
    Every Docs item under Module-Level Changes, including the ADR 0016 §6 amendment, the roadmap `✅` with its `Landed:` note and the corrected `Target:`, and the health-metrics recompute (`grep -c 'registerFlag' packages/pi-permission-system/src/index.ts`, predicted 2).
    Before committing, grep `packages/pi-permission-system/docs`, `README.md`, and `.pi/skills/` for `AutoApproveSetter`, `AncestorNodes`, and `final allow-all rule` and reconcile every hit outside `docs/plans/`, `docs/retro/`, and `docs/architecture/history/`.

## Risks and Mitigations

- **The mode is a real bypass.**
  It is opt-in, set only by a human (launch flag or a slash command the agent cannot type), loud in the footer and on enabling, and every override is logged with the rule it overrode; [#1121] makes an agent's own `pi --unrestricted` launch an ask.
- **Pi's CLI parse swallows a positional after a boolean extension flag** (measured by #1118 against the pinned 1.0.0 `parseArgs`).
  The configuration section repeats auto-approve's safe spellings.
- **A stale registry entry** from a node that died without `session_shutdown` would keep covering its children; a child of a dead parent is itself being torn down, and the entry's object answers from its last state.
  Accepted, as `ServingSessionRegistry` accepts its stale marks; the compare-and-delete covers the `/reload` case.
- **Exposure lags the toggle by one prompt** (it runs at `before_agent_start`), while gates apply at the next check; a tool restored by the mode is also callable before the next prompt only if the model already knew of it.
  Documented.
- **A consumer switching exhaustively over `resolution`** sees an unknown value; the event type is additive by its own contract, and `cross-extension-api.md` gains the row.
- **Conflicts with open PRs** [#1192] and [#1169], which edit `auto-approve-command.ts` and the auto-approve toggle; this plan does not edit `auto-approve-command.ts`, and step 2's rename touches `auto-approval.ts` only at its type imports.
  Whichever lands second rebases.

## Open Questions

- Whether the two command modules' identical `getArgumentCompletions` (now three copies with `config-modal.ts`) should share a helper; the assessor rated it optional, and it is left to an improvement round.
- Whether a child with its own UI should show an inherited indicator; deferred with the out-of-process clause ([#1197]), the only shape where a child has a footer.

[#712]: https://github.com/gotgenes/pi-packages/issues/712
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1121]: https://github.com/gotgenes/pi-packages/issues/1121
[#1169]: https://github.com/gotgenes/pi-packages/pull/1169
[#1192]: https://github.com/gotgenes/pi-packages/pull/1192
[#1197]: https://github.com/gotgenes/pi-packages/issues/1197
