---
issue: 1121
issue_title: "pi-permission-system: only a human approves an agent's edit to the policy files or the forwarding tree"
---

# Self-protection: only a human approves an agent's edit to the policy files

## Release Recommendation

**Release:** ship independently

This issue's Phase 16 roadmap step is tagged `Release: independent`, and the roadmap's Release batches subsection declares no batch; the change is breaking (`feat!:`), and the README commits each breaking change to its own release.

## Problem Statement

Nothing in `src/` protects this extension's own policy from the agent it gates.
With a common configuration (`write: allow`, `path: { "*": "allow" }`), an agent's `edit` to `.pi/extensions/pi-permission-system/config.json` or `.pi/agents/<name>.md` runs unprompted, and the next tool call reads the edited policy.
The same holds for the forwarding tree: `readForwardedPermissionResponse` accepts any well-formed `responses/<request-id>.json`, so an agent with write access there could approve a pending forwarded ask (traced, not run).
An agent can also start a relaxed process outside the session's reach by launching `pi --auto-approve` or `pi --unrestricted` from bash.

ADR 0016 §9 (criterion K6) decides the remedy: each of these becomes an `ask` that only a human may approve, synthesized at the gate after resolution so no catch-all `allow` suppresses it.
The ADR leaves one question to this issue: whether a "for this session" answer covers later edits to the same file.

## Goals

- An agent's write to any of these becomes an `ask`, whatever the rules and session grants say:
  - each of this extension's `config.json` and `config.local.json`, global and project;
  - the global agent directory (`<agentDir>/agents`) and the project agent directory (`<cwd>/.pi/agents`), each with everything below it;
  - the forwarding tree at its resolved location (`ExtensionPaths.forwardingDir`, which follows `PI_CODING_AGENT_SESSION_DIR`).
- An agent's bash launch of `pi` with `--auto-approve` or `--unrestricted` becomes an `ask`.
- Only a human may approve these asks:
  - an authorizer link's `allow` (or `allow_units`) is capped to `defer`, ahead of any license, so a later `authorizerTrust` lift composes after the cap rather than over it;
  - the auto-approve terminal does not answer it;
  - a serving node's `allow` rule or session grant does not answer a forwarded one;
  - with no human reachable it is denied (the existing `DenyingAuthorizer`);
  - unrestricted mode allows it (the existing runner override, which runs before escalation).
- A protected ask offers no "for this session" option and no "save as a rule" option: every protected write asks (operator decision, 2026-12-20).
- **Breaking:** new prompts on agent edits to policy files and on relaxed `pi` launches.
  Commit type `feat(pi-permission-system)!:` with a `BREAKING CHANGE:` footer.

## Non-Goals

- **A per-file session grant.**
  The operator chose per-edit prompting: the ADR's threat is an agent that rides an approval of one edit to make an unseen second one (approve "add an allow", then remove a deny).
  Measured on this machine's pi-packages history, a per-file grant would have saved 32 of 120 prompts.
- **Parent-directory tokens.**
  A bash write or unproven token that names a parent directory of a protected root (`rm -rf .pi`, `mv .pi /tmp`) is not protected; the root and everything below it is.
  Protecting parent directories measured at 255 additional prompts against the same corpus, mostly `cd <repo>`, `git -C <repo>`, and `pnpm exec … .`; it is the same best-effort residual as an interpreter's write (ADR 0009).
- **A child in another working directory protecting its parent's project policy files.**
  Filed as [#1198], deferred to a later phase (operator decision): it needs an ancestor's working directory, a cross-node read ADR 0012 decision 1 does not admit.
- **Writes and launches from inside an interpreter** (`python -c`, a heredoc fed to `node`): not projected, per ADR 0009 and ADR 0016 §9's own best-effort clause.
- **A launch whose program name is computed** (`$PI_BIN --auto-approve`) or that runs Pi's entry script directly (`node …/dist/cli.js --auto-approve`): not detected.
- **An edit preview in the protected prompt.**
  The prompt names the protected path and why only a human may approve it, as other path asks do; showing the change is [#648].
- **Service queries.**
  `PermissionsService.checkPermission` keeps reporting the composed policy for a protected path, as it does under unrestricted mode; the floor is a gate fact, not a policy layer.
- **`authorizerTrust`** (PR [#983], open): not implemented here.
  The cap is placed ahead of the license check so the PR's lift, when it lands, cannot reach a protected ask.
- **Pi's own `settings.json` and installed package sources** (`~/.pi/agent/npm/…`): not this extension's policy files, so outside ADR 0016 §9.
  [#1156] (a `write`/`edit` deny under the agent-dir resource roots reportedly ignored) is a sibling defect, not fixed here.
  Its reporter ran 45.1.0, which predates [#1120] (a config deny outranks the session layer, 48.0.0); a broad session grant overriding the deny is a lead for that issue, not a finding.
- **The service advisory, the exposure pass, and the review-log redaction**: unchanged.

## Background

- **The gate pipeline.**
  `ToolCallGatePipeline.evaluate` (`src/handlers/gates/tool-call-gate-pipeline.ts`) produces six gate results, moves an unconditional deny to the front (`orderDenyFirst`), and runs each through `GateRunner.run`; the first block stops the call.
  `ToolCallGateInputs` is the session-side query interface; `PermissionSession` declares `implements ToolCallGateInputs` (`src/session/permission-session.ts:43`), so a new method there is a compile error until the session has it.
- **The floor precedent.**
  The bash wrapper floor (`floorToAsk`, `src/handlers/gates/bash-command.ts`) clamps a resolved `allow` to `ask` with a sentinel `matchedPattern` (`<opaque-bash-wrapper>`), keeping the rule's origin; it leaves a session grant standing.
  Self-protection follows the same shape but does not honor a session grant.
- **The runner.**
  `GateRunner.runDescriptor` (`src/handlers/gates/runner.ts`) takes a session `allow` on its fast path, then lets unrestricted mode allow any `deny`/`ask` (`runner.ts:161-166`), then escalates through `AskEscalator`.
  The "for this session" option is offered only when the descriptor carries a recordable `sessionApproval` (`canGrantForSession`), and the dialog's edit and save options only when it carries a proposal (`permission-dialog.ts:fallbackRoster`).
- **The authority spine.**
  `AuthorizerSelection.escalate` (`src/authority/authorizer-selection.ts`) composes the configured links, each wrapped by `encloseInDelegationEnvelope` (`src/authority/delegation-envelope.ts`), ahead of the terminal `terminalFor` picks: `AutoApprovingAuthorizer` when this node adjudicates and an auto-approve scope covers the ask, otherwise the selected terminal (`LocalUserAuthorizer`, `ParentAuthorizer`, or `DenyingAuthorizer`).
- **The forwarding wire.**
  A gate's child-fixed access facts (`ForwardedAccessFacts`, `src/authority/permission-forwarding.ts`) ride `PromptPermissionDetails.accessIntent`; `ParentAuthorizer` spreads them into the request (`approval-escalator.ts:318-327`), `forwardedAccessIntentSchema` reads them back (`forwarded-request-schema.ts`), `toAccessFacts` projects them field by field onto the serving node's ask details (`forwarded-request-server.ts`), and `ResolverServingPolicy.resolve` (`src/policy/serving-policy.ts`) answers the request from the serving node's own rules, auto-approving on `allow`.
  `floor` and `delegationLicense` are the two existing optional facts on that path.
- **Paths.**
  `computeExtensionPaths` (`src/config/extension-paths.ts`) holds `forwardingDir`; `config-paths.ts` owns `getGlobalConfigPath`, `getGlobalLocalConfigPath`, `getProjectConfigPath`, `getProjectLocalConfigPath`, and `getProjectAgentsDir`.
  The global agents directory is written out by hand twice: `policy-loader.ts:119` (`defaultAgentsDir`) and `permission-manager.ts:489` (`derivePolicyLoaderOptions`).
- **Bash analysis.**
  `BashProgram.pathRuleCandidates()` yields each path token with its `AccessPath` and attributed effect (`read`, `write`, `unproven`); `commands()` yields `BashCommand` units, each wrapper unit carrying `executedCommandUnits` (an indirection's peeled command, or an inline shell's payload units).
  Units carry only sparse optional facts; ~112 exact-shape `toEqual` assertions in `program.test.ts` and `program-parse-sync.test.ts` pin that, so a new fact must be sparse.
- **Pi's flag parsing (verified, Pi 1.6.1 `dist/cli/args.js` and `dist/core/agent-session-services.js`, the pinned devDependency).**
  An unknown `--name=value` or `--name [value]` is collected as an extension flag, and a flag registered `boolean` is set `true` whatever its value, so `--auto-approve=false` still turns auto-approve on.
  This package registers exactly two flags, `auto-approve` and `unrestricted` (`src/index.ts:85-88`).
- **Prior art.**
  Claude Code's documented "protected paths" (its own settings files among them) still prompt in `acceptEdits` mode, its classifier cannot approve them in a `--restricted` session, and only `bypassPermissions` skips them, the same split ADR 0016 §9 makes between a judge, auto-approve, and unrestricted.
- **AGENTS.md constraints.**
  Package paths written in full; never `cd` into a package; a disposable spike is deleted before commit (this plan's was).

## Design Overview

### The marker

```typescript
// src/types.ts, beside FloorExemption
/** What a self-protected ask protects; only a human may approve one (ADR 0016 §9). */
export type SelfProtection = "policy-file" | "forwarding-tree" | "relaxed-launch";

// src/authority/permission-forwarding.ts
export interface ForwardedAccessFacts {
  // …existing fields…
  /** Set only by the self-protection gate. Child-fixed; absence is the permissive reading. */
  selfProtection?: SelfProtection;
}
```

A named reason rather than a boolean, so the review log states *what* was protected, mirroring `FloorExemption`.
The agent-definition directories are policy files in the glossary's sense, so they share `"policy-file"`.

### The protected roots

```typescript
// src/config/extension-paths.ts
export interface ProtectedRoot {
  readonly path: string; // absolute: a directory (protects itself and below) or a file
  readonly kind: SelfProtection;
}
interface ExtensionPaths {
  // …existing fields…
  /** global config.json, config.local.json, <agentDir>/agents, forwardingDir */
  readonly globalSelfProtectedRoots: readonly ProtectedRoot[];
}
/** project config.json, config.local.json, <cwd>/.pi/agents */
export function projectSelfProtectedRoots(cwd: string): readonly ProtectedRoot[];
```

`PermissionSession.getSelfProtectedRoots()` returns the global roots plus `projectSelfProtectedRoots(activated cwd)`.
The session zone cannot import `src/types.ts` (fallow guard), so it names `ProtectedRoot` from `config/`, which may.
Project roots are protected whether or not the project is trusted: an untrusted project's files become live the moment trust is granted.

### The matcher

```typescript
// src/path/protected-paths.ts — generic, so path/ imports no core type
export class ProtectedPaths<K extends string> {
  constructor(normalizer: PathNormalizer, roots: readonly { path: string; kind: K }[]);
  /** The kind of the first root containing `target` (the root itself or below), else undefined. */
  kindOf(target: AccessPath): K | undefined;
}
```

Containment compares `target.value()` against each root's lexical form and `target.boundaryValue()` against its canonical form, both through `PathNormalizer.isWithinDirectory` (the flavor's `isWithin`, case-folding on win32), with each root built through `normalizer.forPath` at the call (so a root created mid-session, or reached through a symlink, is canonicalized when checked).
Precedent: `isPiInfrastructureRead`.
A literal-only path (`forLiteral`, after a non-literal `cd`) has a relative `value()` and never matches.

### The relaxed-launch fact

`src/config/launch-flags.ts` becomes the one home of the two flag names (`AUTO_APPROVE_FLAG`, `UNRESTRICTED_FLAG`, and `RELAXING_LAUNCH_FLAGS`, documented as "each relaxes policy, so an agent's launch with one is self-protected").
`index.ts` registers them from there, and the bash analysis reads the list from there (the `access-intent/bash` zone may import `config`), so the table cannot drift from what `pi.registerFlag` registers.

`src/access-intent/bash/pi-launch.ts` exports `launchesRelaxedPi(words: readonly CommandWord[]): boolean`: true when some word's value has basename `pi` and a later word either equals `--<flag>` or starts with `--<flag>=` for a relaxing flag, or is computed and may lead with a dash (`pi $FLAGS`, fail-closed).
The value is the quote-removed `ArgWord.value`, so `pi "--auto-approve"` counts.
Any later position counts, not only the word after a launcher, so `pnpm exec pi …`, `npx pi …`, `env pi …`, and `./node_modules/.bin/pi …` are all caught.
`makeCommandUnit` sets a sparse `BashCommand.relaxedPiLaunch?: true`; executed units (an inline shell's payload) are built by the same function, so `sh -c 'pi --unrestricted'` exposes it on `executedCommandUnits`.

### The shared clamp

```typescript
// src/policy/self-protection.ts
export function floorToHumanOnlyAsk(
  check: PermissionCheckResult,
  kind: SelfProtection,
): PermissionCheckResult;
```

A `deny` stands, unchanged.
Anything else (an `allow`, an `ask`, and a session grant, unlike the wrapper floor) becomes `{ ...check, state: "ask", matchedPattern: <sentinel> }` with `matchedSpelling` dropped, keeping the rule's origin.
Sentinels: `<policy-file>`, `<forwarding-tree>`, `<relaxed-pi-launch>`.
One home for the clamp, read by the child's gate and by the serving node's policy, so the two cannot disagree on what a protected answer may be.

### The gate

`describeSelfProtectionGate(tcc, bashProgram, resolver, protectedPaths, { extractors })` in `src/handlers/gates/self-protection.ts` collects targets:

- **A non-shell tool:** the path `getToolInputPath` extracts (built-ins, MCP `arguments.path`, a registered extractor), unless `capabilitySurfaceForTool("path", tool)` proves a read (`read`/`grep`/`find`/`ls`).
  `write` resolves on `path_write`; `edit`, an MCP tool, and an extension tool resolve on the bare `path` family.
- **A shell:** each `pathRuleCandidates()` entry whose effect is not `read`, resolved on `capabilitySurfaceForEffect("path", effect)`; plus each unit, recursing through `executedCommandUnits`, with `relaxedPiLaunch`, resolved as a `bash-command` intent on the unit's text and spellings.

For each target it asks `protectedPaths.kindOf(path)` (or takes `"relaxed-launch"`), resolves the target as the matching gate would, and applies `floorToHumanOnlyAsk`.
The most restrictive floored check decides (`pickMostRestrictive`), so a deny on any target denies.
No target, no gate (`null`).

The descriptor:

- `preCheck`: the floored check (never `source: "session"` with `allow`, so the runner's session fast path never takes it);
- `payload`: `buildPathAskPayload` for a path target, `buildToolAskPayload` for a launch unit, each with one appended evidence entry naming the protected target and that only a human may approve it;
- **no `sessionApproval`**, so neither the local dialog nor a serving node offers a session option, an edited pattern, or a save;
- `promptDetails.accessIntent`: `{ ...accessFactsFromPath(surface, path) | accessFactsFromValue("bash", unit), selfProtection: kind }`;
- `logContext`: the tool-call fields plus `selfProtection`.

The pipeline appends it as a seventh producer:

```typescript
const protectedPaths = new ProtectedPaths(normalizer, this.inputs.getSelfProtectedRoots());
// …
() => describeSelfProtectionGate(tcc, bashProgram, this.resolver, protectedPaths, {
  extractors: this.options.extractors,
}),
```

A protected write that another gate also asks on prompts twice; two asking gates ask two different questions, the pipeline's existing contract (#899).

### Who refuses to approve

- **Links** (`encloseInDelegationEnvelope`): before the surface and license checks, an `allow` or `allow_units` on an ask whose `accessIntent.selfProtection` is set becomes `defer`, and the envelope writes `authorizer_allow_refused` (`requestId`, `link`, `selfProtection`).
  A link's `deny` passes through.
- **Auto-approve** (`AuthorizerSelection.terminalFor`): when a grant covers the ask but `details.accessIntent?.selfProtection` is set, the selected terminal answers instead, and `auto_approve_refused` (`requestId`, `selfProtection`) is recorded.
- **A serving node** (`ResolverServingPolicy.resolve`): its body moves into a private `resolveChildFacts(intent)` with one exit, and `resolve` returns `floorToHumanOnlyAsk(resolveChildFacts(intent), intent.selfProtection)` when the fact is set.
  The floored ask then escalates through the serving node's own `AuthorizerSelection`, where the two refusals above apply to the projected details.
  `forwarded_permission.prompted` gains `selfProtection` beside `floor`.
- **The wire:** `forwardedAccessIntentSchema` gains `selfProtection: z.enum([...]).optional()` *without* `.catch`, so a malformed value fails the whole intent, as a malformed `floor` does (absence is the permissive reading); `toAccessFacts` projects it.
- **No human reachable:** the existing `DenyingAuthorizer` denies; nothing changes.
- **Unrestricted:** the existing runner override allows the floored `ask`; nothing changes.

### Edge cases stated as behavior, and the step that tests each

| Behavior                                                                        | Step |
| ------------------------------------------------------------------------------- | ---- |
| A sibling directory sharing a prefix (`.pi/agents-old`) is not protected        | 3    |
| A protected root reached through a symlink is protected                         | 3    |
| A literal-only (relative, unknown-base) bash token is not protected             | 3    |
| `pi "--auto-approve"`, `--unrestricted=1`, and `pi $FLAGS` are relaxed launches | 5    |
| `pi --approve`, `pip --unrestricted`, `pi -p "use --auto-approve"` are not      | 5    |
| A session grant covering a protected path does not suppress the ask             | 6, 9 |
| A `deny` on a protected target denies                                           | 6, 9 |
| A malformed `selfProtection` on the wire drops the whole intent                 | 7    |
| A licensed `external_directory` ask that is also self-protected is capped       | 8    |
| A `read` of a protected file raises nothing                                     | 9    |
| `rm -rf .pi` (a parent directory) raises nothing                                | 9    |
| `git add .pi/agents/x.md` (unproven) asks                                       | 9    |
| A protected ask carries no session option                                       | 9    |
| With no UI, a protected write is denied; under auto-approve it still is         | 10   |
| Under unrestricted mode a protected write is allowed                            | 10   |

## Module-Level Changes

### Added

- `src/config/launch-flags.ts`: `AUTO_APPROVE_FLAG`, `UNRESTRICTED_FLAG`, `RELAXING_LAUNCH_FLAGS`.
- `src/path/protected-paths.ts`: `ProtectedPaths<K>`.
- `src/access-intent/bash/pi-launch.ts`: `launchesRelaxedPi`.
- `src/policy/self-protection.ts`: `floorToHumanOnlyAsk`, the sentinel table.
- `src/handlers/gates/self-protection.ts`: `describeSelfProtectionGate`.
- Tests: `test/path/protected-paths.test.ts`, `test/access-intent/bash/pi-launch.test.ts`, `test/policy/self-protection.test.ts`, `test/handlers/gates/self-protection.test.ts`.

### Changed

- `src/config/config-paths.ts`: `getGlobalAgentsDir(agentDir)`.
- `src/config/policy-loader.ts` (`defaultAgentsDir`), `src/policy/permission-manager.ts` (`derivePolicyLoaderOptions`): call `getGlobalAgentsDir`.
- `src/types.ts`: `SelfProtection`.
- `src/config/extension-paths.ts`: `ProtectedRoot`, `globalSelfProtectedRoots`, `projectSelfProtectedRoots`.
- `src/index.ts`: imports the flag names from `config/launch-flags.ts`.
- `src/access-intent/bash/command-enumeration.ts`: `BashCommand.relaxedPiLaunch?`, set in `makeCommandUnit`/`makeUnit`.
- `src/session/permission-session.ts`: `getSelfProtectedRoots()`.
- `src/handlers/gates/tool-call-gate-pipeline.ts`: `ToolCallGateInputs.getSelfProtectedRoots()`, the seventh producer, the doc comment's "six gate producers", and the stale "no `implements` clause is needed" note (the session declares one).
- `src/authority/permission-forwarding.ts`: `ForwardedAccessFacts.selfProtection?`.
- `src/authority/forwarded-request-schema.ts`: the schema field.
- `src/authority/forwarded-request-server.ts`: `toAccessFacts` projection; `forwarded_permission.prompted` field.
- `src/policy/serving-policy.ts`: `resolveChildFacts` extraction; the clamp.
- `src/authority/delegation-envelope.ts`: the cap and `authorizer_allow_refused`.
- `src/authority/authorizer-selection.ts`: `terminalFor` refusal and `auto_approve_refused`.
- Test fixtures: `test/helpers/session-fixtures.ts` (`makePaths`, the only `ExtensionPaths` literal), `test/helpers/gate-fixtures.ts` (`makeGateInputs` gains `getSelfProtectedRoots`, default `[]`), `test/helpers/handler-fixtures.ts` (`makeHandler` uses the real session, so it inherits the method).
- Tests extended: `test/config/config-paths.test.ts`, `test/config/extension-paths.test.ts`, `test/policy/serving-policy.test.ts`, `test/authority/forwarded-request-schema.test.ts`, `test/authority/forwarded-request-server.test.ts`, `test/authority/delegation-envelope.test.ts`, `test/authority/authorizer-selection.test.ts`, `test/handlers/gates/tool-call-gate-pipeline.test.ts`, `test/composition-root.test.ts`.

### Docs

- `README.md`: a `### The major after <N>.x — …` upgrading section, reading `<N>` from `package.json` when the step runs (54.x at planning time; do not name the unreleased version).
- `docs/configuration.md`: a `### Self-protection` section beside `### Auto-approve` and `### Unrestricted`; the authorizer-chain record table gains `authorizer_allow_refused`; the extension-author paragraph names `accessIntent.selfProtection`; `### Auto-approve` and `### Unrestricted` each gain a sentence on protected asks.
- `docs/glossary.md`: a **Self-protection** entry under Authority; the Gate entry's "six gates" becomes seven; the Envelope entry names the protected-ask cap.
- `docs/architecture/architecture.md`: module-tree entries for the five new modules; updated entries for `extension-paths.ts`, `tool-call-gate-pipeline.ts` ("six gate producers"), `delegation-envelope.ts`, `authorizer-selection.ts`, `serving-policy.ts`, `forwarded-request-schema.ts`, `command-enumeration.ts`; the roadmap step `#### [#1121]` heading and Mermaid node `S1121` gain `✅`, plus a `Landed:` note.
- `.pi/skills/package-pi-permission-system/SKILL.md`: one sentence under Implementation Priorities naming the self-protection floor and its single clamp home, so a later floor or terminal does not bypass it.

### Predicted unchanged (blast radius, with the claim each rests on)

- `src/handlers/gates/runner.ts`: unrestricted already precedes escalation, and a floored check is never a session `allow`.
- `src/authority/approval-escalator.ts`: `ParentAuthorizer` spreads `accessIntent`, so the fact rides without an edit.
- `src/authority/denying-authorizer.ts`, `local-user-authorizer.ts`, `permission-dialog.ts`: the absent `sessionApproval` already removes the session, edit, and save options.
- `src/presentation/prompt-payload.ts` and the forwarded payload parser: the protection rides an evidence entry, a field they already carry.
- `src/service/*`: service queries report the composed policy (Non-Goals).

## Test Impact Analysis

1. **Newly possible unit tests:** `ProtectedPaths` over real temp directories (symlinks included) without a pipeline; `launchesRelaxedPi` across the flag grammar Pi 1.6.1 accepts; `floorToHumanOnlyAsk` as a pure value function; the gate as a pure descriptor over a real resolver.
2. **Redundant tests:** none; every change is additive.
3. **Tests that stay as they are:** the wrapper-floor serving tests (`serving-policy.test.ts` "honors the floor the child raised") pin `honorChildFloor`'s session-grant pass-through, which self-protection deliberately does not share; the license tests in `delegation-envelope.test.ts` stay green with the cap placed ahead of them.

The prescribed commands, measured at planning time (pi-packages history, 943 session files, 125,602 tool calls):

| Measure                                                                    | Value                          |
| -------------------------------------------------------------------------- | ------------------------------ |
| `write`/`edit` calls to a protected path (string match)                    | 120, in 73 sessions, 88 pairs  |
| bash calls with a write/unproven token inside a protected root (parsed)    | 110 of 72,480; 0 proven writes |
| bash calls a parent-directory rule would add (parsed)                      | 255                            |
| relaxed `pi` launches                                                      | 1                              |

## Invariants at risk

| Invariant (source)                                                                                               | Constituency                       | Pinned by                                                                                             |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Unrestricted allows a `deny`/`ask` before escalation, recorded `unrestricted` ([#1119] `Landed:`)                | operators running inside a sandbox | `runner.test.ts` "GateRunner — unrestricted"; step 10 adds a protected-write case                     |
| Auto-approve answers an ask every link defers, never on a relaying node ([#1118])                                | headless and auto-approve users    | `authorizer-selection.test.ts` existing auto-approve cases stay green; step 8 adds the refusal        |
| The nothing-on-disk license honors a licensed `external_directory` allow (ADR 0007 §8)                           | judge-link authors                 | `delegation-envelope.test.ts` "honors an allow the nothing-on-disk license covers", unchanged         |
| A serving `allow` is floored as the child's own gate floors a wrapper; a session grant stands ([#1029], [#1178]) | subagent users                     | `serving-policy.test.ts` floor describes, unchanged                                                   |
| A malformed `floor`/`askingUnits` fails the whole intent; an unknown `delegationLicense` drops alone ([#1067])   | forwarding integrity               | `forwarded-request-schema.test.ts`, unchanged; step 7 adds the `selfProtection` row                   |
| A config deny outranks the session layer ([#1120])                                                               | everyone                           | `permission-manager.test.ts` session-rules concern, unchanged; the gate's deny pass-through is step 6 |
| `BashCommand` units carry only sparse facts                                                                      | ~112 exact-shape assertions        | the sparse `relaxedPiLaunch?: true` leaves them green (step 5 runs both files)                        |

## TDD Order

1. **`refactor(pi-permission-system): name the global agents directory once`.**
   Prepares the protected root for `<agentDir>/agents`, which must be the directory the policy loader reads frontmatter from (tidy-first, Recommended).
   Add `getGlobalAgentsDir(agentDir)` to `config-paths.ts` beside `getProjectAgentsDir`, with a `config-paths.test.ts` case; replace `join(getAgentDir(), "agents")` in `policy-loader.ts:119` and `join(agentDir, "agents")` in `permission-manager.ts:489`.
   Leave `AGENT_DIR_INFRASTRUCTURE_ENTRIES`'s `"agents"` alone.
   Killing mutation: make `getGlobalAgentsDir` return `join(agentDir, "agent")`; the new case and the existing global-agent frontmatter tests in `permission-manager.test.ts` go red.
2. **`refactor(pi-permission-system): compute the self-protected roots`.**
   `SelfProtection` in `types.ts`; `ProtectedRoot`, `globalSelfProtectedRoots`, and `projectSelfProtectedRoots(cwd)` in `extension-paths.ts`; `makePaths` gains the field.
   Tests in `extension-paths.test.ts`: the four global roots with their kinds, the forwarding root following a relocated `sessionDir`, and the three project roots for a given cwd, each a literal expected list (`toEqual`).
   Killing mutations: drop the `forwardingDir` entry (the relocated-forwarding case goes red); label the agents directory `"forwarding-tree"` (the kinds case goes red).
3. **`refactor(pi-permission-system): match a path against labelled protected roots`.**
   `ProtectedPaths<K>` in `src/path/protected-paths.ts`, no consumer yet.
   Tests (`test/path/protected-paths.test.ts`, real temp directories, posix flavor): the root itself and a descendant match with their kind; `.pi/agents-old/x` does not; a file root matches only itself; a symlink pointing into a root matches through `boundaryValue`; a `forLiteral` relative token does not; two roots of different kinds each answer their own; a win32-flavored normalizer matches a case-differing spelling.
   Killing mutations, one per class: replace `isWithinDirectory` with `startsWith` on `value()` (sibling-prefix case red); drop the canonical comparison (symlink case red); return `roots[0].kind` for any match (two-kinds case red).
4. **`refactor(pi-permission-system): give the launch flags one home`.**
   Move the two flag-name constants from `index.ts` into `src/config/launch-flags.ts` with `RELAXING_LAUNCH_FLAGS`; `index.ts` imports them.
   No new test: the composition-root flag tests (`bootExtension` with `flagValues`) pin the registration; run `test/composition-root.test.ts`.
   Killing mutation: rename `UNRESTRICTED_FLAG`'s value to `"unrestrict"`; the composition-root unrestricted-flag test goes red.
5. **`refactor(pi-permission-system): mark a bash unit that launches pi with a relaxing flag`.**
   `pi-launch.ts` with `launchesRelaxedPi`, and the sparse `BashCommand.relaxedPiLaunch?: true` set in `makeCommandUnit`.
   This is the mechanism step; the data is the two-entry list step 4 already verified against Pi 1.6.1's flag parser.
   Tests (`test/access-intent/bash/pi-launch.test.ts`, through `BashProgram.parse(...).commands()`):
   - positive: `pi --auto-approve -p hi`, `pi --unrestricted=1`, `pi "--auto-approve"`, `./node_modules/.bin/pi --auto-approve`, `pnpm exec pi --unrestricted`, `npx pi --auto-approve`, `pi $FLAGS`, `env pi --auto-approve` (top unit), `sh -c 'pi --unrestricted'` (on `executedCommandUnits[0]`);
   - negative: `pi -p hello`, `pi --approve`, `pip --unrestricted`, `pi-foo --auto-approve`, `echo --auto-approve`, `pi -p "use --auto-approve"`, `--auto-approve pi`, and a plain unit asserted with `toStrictEqual` to carry no `relaxedPiLaunch` key.
   Run `program.test.ts` and `program-parse-sync.test.ts` to confirm the exact-shape assertions stay green.
   Killing mutations, one per class: compare `word.text` instead of `word.value` (quoted case red); drop the computed arm (`$FLAGS` red); compare the whole value instead of its basename (path case red); drop the `=` prefix arm (`=1` case red); stop setting it on executed units (`sh -c` case red).
6. **`refactor(pi-permission-system): one clamp for a human-only ask`.**
   `src/policy/self-protection.ts` with `floorToHumanOnlyAsk` and the sentinel table, no consumer yet.
   Tests (`test/policy/self-protection.test.ts`, literal checks built with `makeCheckResult`): a rule `allow` → `ask` with the kind's sentinel and the same origin; a session `allow` → `ask`; an `ask` → `ask` with the sentinel; a `deny` returned unchanged (`toBe` the input); `matchedSpelling` dropped.
   Killing mutations: return `check` when `source === "session"` (session case red); clamp a `deny` too (deny case red).
7. **`refactor(pi-permission-system): a serving node floors a self-protected forwarded ask`.**
   `ForwardedAccessFacts.selfProtection?`; the schema field without `.catch`; `toAccessFacts` projection; `forwarded_permission.prompted` gains the field; `ResolverServingPolicy` gains `resolveChildFacts` (tidy-first, Optional, folded here) and applies the clamp.
   Typed `refactor:`: no producer emits the fact until step 9.
   Tests:
   - `serving-policy.test.ts`, new describe "a self-protected forwarded ask reaches a human", real filesystem-backed manager with `path: {"*": "allow"}`: a `path_write` intent with `selfProtection` → `ask` with `<policy-file>`; the same intent without it → `allow` (control); a covering serving session grant → still `ask`; a serving `deny` → `deny`; a `bash` intent with `"relaxed-launch"` → `ask`.
   - `forwarded-request-schema.test.ts`: a valid value survives; `"bogus"` drops the whole `accessIntent` (assert the positive path against the same fixture first).
   - `forwarded-request-server.test.ts`: the escalated details' `accessIntent.selfProtection` equals the wire's (the projection test the file's own comment asks for per optional fact), and the `prompted` entry carries it.
   Killing mutations: skip the clamp in `resolve` (serving `ask` cases red); add `.catch(undefined)` to the schema field (malformed case red); drop the projection line (projection case red).
8. **`refactor(pi-permission-system): links and auto-approve refuse a self-protected ask`.**
   The envelope cap with `authorizer_allow_refused`, placed before the surface and license checks; `terminalFor`'s refusal with `auto_approve_refused`.
   Typed `refactor:` for the same reason as step 7.
   Tests:
   - `delegation-envelope.test.ts`, new describe "caps a self-protected ask whatever the surface": a link `allow` on a `bash` ask carrying `"relaxed-launch"` → `defer` plus one `authorizer_allow_refused` record (`toHaveBeenCalledWith` the full details); `allow_units` → `defer`; a licensed `external_directory` ask with `selfProtection` → `defer` and no `authorizer_allow_licensed`; a link `deny` passes through.
   - `authorizer-selection.test.ts`: with an auto-approve grant covering the ask and `selfProtection` set, `prompter.prompt` receives the selected terminal (assert identity against the stored authority's terminal, a signal only the refusal produces), and `auto_approve_refused` is logged; without the fact, the existing case still receives an `AutoApprovingAuthorizer`.
   Killing mutations: move the cap after the license check (licensed case red); delete the cap (bash case red); delete the `terminalFor` guard (refusal case red).
9. **`feat(pi-permission-system)!: only a human approves an agent's edit to the policy files or the forwarding tree`.**
   The gate, `ToolCallGateInputs.getSelfProtectedRoots()`, `PermissionSession.getSelfProtectedRoots()`, `makeGateInputs`'s default, and the seventh producer.
   Footer: `BREAKING CHANGE: an agent's write to this extension's config.json or config.local.json (global or project), to the global or project agent directory, or to the permission-forwarding directory, and an agent's bash launch of pi with --auto-approve or --unrestricted, now asks, offering no session option; only a human may approve it (a link's allow defers, auto-approve does not answer, and with no human it is denied).` Tests (`test/handlers/gates/self-protection.test.ts`, `makeRealResolver` over an in-memory allow-all manager, roots under a temp directory):
   - a `write` to the project `config.json` → `preCheck.state: "ask"`, `matchedPattern: "<policy-file>"`, `promptDetails.accessIntent.selfProtection: "policy-file"`, `logContext.selfProtection`, `sessionApproval` undefined, and the evidence entry present;
   - an `edit` under `.pi/agents/` → ask; a `write` under the forwarding root → `"forwarding-tree"`; a `read` of the config → `null`; an unrelated path → `null`;
   - an extension tool whose registered extractor names a protected path → ask;
   - a covering session rule (`sessionRule("path_write", "<root>/*")`) → still ask; a `path_write` deny on the target → `deny`;
   - bash: `echo x > .pi/agents/a.md` → ask; `git add .pi/agents/a.md` → ask; `cat .pi/agents/a.md` → `null`; `rm -rf .pi` → `null`; a home-spelled global agent path (`~/…/agents/x.md` against a stubbed home root) → ask (if `pathRuleCandidates` omits it, also read `externalAccesses()` and say so in the commit body); `pi --auto-approve -p hi` and `sh -c 'pi --unrestricted'` → ask with `<relaxed-pi-launch>`; a deny on one target and a protected ask on another → deny.
   - `tool-call-gate-pipeline.test.ts`: a `write` to a root `makeGateInputs` supplies, under an allow-all resolver, blocks through a runner whose prompter denies; with no roots it allows.
   Killing mutations, one per class: treat `unproven` as `read` (`git add` red); stop recursing into `executedCommandUnits` (`sh -c` red); attach the path gate's `sessionApproval` (no-session assertion red); delete the producer line from `gateProducers` (pipeline case red); drop `selfProtection` from `accessIntent` (marker assertion red).
10. **`test(pi-permission-system): pin self-protection end to end`.**
    `composition-root.test.ts`, `PI_CODING_AGENT_DIR` stubbed, global config `{"permission": {"*": "allow"}}`:
    - with no UI, an `edit` of the global `config.json` is blocked with the confirmation-unavailable refusal, while an unprotected `edit` is allowed (control);
    - with `flagValues: {"auto-approve": true}` and no UI, an ordinary ask (`bash: {"rm *": "ask"}`) is auto-approved while the protected `edit` is still blocked;
    - with `flagValues: {"unrestricted": true}`, the protected `edit` is allowed and recorded `unrestricted`;
    - `runner.test.ts` "GateRunner — unrestricted" gains a case with a `<policy-file>` preCheck.
    These pass on landing; prove each discriminates by mutation before committing: delete the `terminalFor` guard (auto-approve case red), delete the producer (no-UI case red), remove the unrestricted override (unrestricted case red).
11. **`docs(pi-permission-system): document self-protection`.**
    The Docs list above: README upgrading section, configuration section and table rows, glossary entry and edits, architecture entries, the `✅` on the step heading and `S1121`, its `Landed:` note, and the package-skill sentence.
    Re-read every moved or new module against `code-design` before this commit.
    Verify: `pnpm exec rumdl check` on each edited markdown file; `rg -n "six gate" packages/pi-permission-system/docs packages/pi-permission-system/src` returns only history files.

## Risks and Mitigations

| Risk                                                                                                     | Mitigation                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prompt fatigue in repos where agents edit `.pi/agents/` routinely                                        | Measured cost is 230 prompts over 943 sessions here; the README note says so, and unrestricted remains the in-sandbox escape.                      |
| A version-skewed serving node drops the unknown `selfProtection` key and auto-approves a forwarded write | In-process children share the parent's code; an out-of-process child on a newer version than its parent is the residual, named in the README note. |
| A later terminal or responder (PR [#1162], prompt responders) answers a protected ask without a human    | The marker is on `PromptPermissionDetails.accessIntent`, readable by any terminal; the package-skill sentence names the rule.                      |
| `pathRuleCandidates` misses a home- or absolute-spelled token outside the cwd                            | Step 9's global-agent case is the probe, with `externalAccesses()` as the named fallback.                                                          |
| The fail-closed computed-word arm prompts on `pi -p "$PROMPT"`                                           | Accepted: one relaxed launch in 72,480 measured bash calls; asking errs toward the human.                                                          |
| A protected write that another gate also asks on prompts twice                                           | The pipeline's existing contract; the second prompt is the human-only one.                                                                         |

## Open Questions

- Whether the service's `checkPermission` should report the self-protection floor (as the bash advisory reports the wrapper floor) is left until a consumer asks; no issue filed.
- Whether `@gotgenes/pi-permission-model-judge` should skip its model call on a self-protected ask (its `allow` would be capped anyway) is an optimization for that package.

[#648]: https://github.com/gotgenes/pi-packages/issues/648
[#983]: https://github.com/gotgenes/pi-packages/pull/983
[#1029]: https://github.com/gotgenes/pi-packages/issues/1029
[#1067]: https://github.com/gotgenes/pi-packages/issues/1067
[#1118]: https://github.com/gotgenes/pi-packages/issues/1118
[#1119]: https://github.com/gotgenes/pi-packages/issues/1119
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1156]: https://github.com/gotgenes/pi-packages/issues/1156
[#1162]: https://github.com/gotgenes/pi-packages/pull/1162
[#1178]: https://github.com/gotgenes/pi-packages/issues/1178
[#1198]: https://github.com/gotgenes/pi-packages/issues/1198
