---
issue: 1176
issue_title: "pi-permission-system: a serving node's deny on a forwarded wrapper unit's executed command does not deny it"
---

# A serving node's deny on a forwarded wrapper unit's executed command denies it

## Release Recommendation

**Release:** ship independently

This issue's Phase 16 roadmap step is tagged `Release: independent`, and the roadmap's `Release batches` subsection lists no batch: every step releases on its own, and each breaking step ships in its own release.

## Problem Statement

[#1164] made a `deny` on the command a wrapper runs deny the wrapper unit at the local gate, but it left the forwarding wire alone.
A subagent whose own policy leaves `sudo rm x` asking forwards one asking unit, `{ command: "sudo rm x", matchedPattern: "*" }`, and the serving node (the parent) resolves only that text against its rules.
Nothing on the unit names the command the wrapper runs, so a parent `"rm *": "deny"` never matches, the ask escalates to the parent's chain, and under a parent `"*": "allow"` it is approved outright.
The serving node cannot re-derive the executed command, because only the child's parse can produce it, which is the same reason [#1019] forwards a unit's spellings child-fixed.

## Goals

- A parent `deny` on the command a forwarded wrapper unit runs denies that unit, exactly as [#1164] makes a local `deny` deny the local wrapper unit: `sudo rm x`, `xargs rm`, `find . -exec rm {} ;`, `time rm x`, `bash -c 'cd /tmp && rm x'`, and `bash -c 'sudo rm x'` from a subagent are denied by a parent `rm *: deny`.
- The child forwards each asking wrapper unit's executed commands as a child-fixed, **nested** field that mirrors the enumerator's `executedCommandUnits` (operator decision: the shape is a subtree of ADR 0013 §10's verdict tree, the direction the operator wants to pursue).
- The child and the serving node read those commands through **one** function, so their deny walks cannot drift.
- Only a `deny` is read from the executed commands on the serving node, as locally: an `ask` or `allow` there never relieves or adds anything.
- An older serving node still reads a newer child's request (it strips the unknown key), and a newer serving node still reads an older child's (the field is optional).
- **Breaking** (`fix(pi-permission-system)!:` with a `BREAKING CHANGE:` footer, operator decision): on upgrade, with no config edit, a forwarded wrapper ask whose executed command the parent's rules deny goes from `ask` (or a parent `allow`) to `deny`.

## Non-Goals

- **A forwarded wrapper unit the child asked about by rule carries no floor** ([#1178], filed by this planning, placed as the Phase 16 step after this one by operator decision).
  Under a child `*: ask` and a parent `*: allow`, a forwarded `sudo ls` is approved where the parent's own gate floors it; that is the floor's analog of this issue, on the same wire, and changes what a forwarded `floor` means.
- **The relief half on the serving node.**
  Nothing read from the executed commands may relieve an ask (ADR 0013 §11 relief stays local and wrapper-kind-bound); the wire carries no wrapper kind, exemption, or context, so the serving node could not apply one if it wanted to.
- **The full verdict tree on the wire.**
  The nested shape is the first relation of ADR 0013 §10's tree (a node and the commands it runs); wrapper kinds, contexts, and per-node verdicts are for the change that builds the tree, which has no issue yet.
- **Argument spellings for executed commands** ([#1128]'s gap): they carry what the enumerator gives them (the home spelling only), and the serving node matches what it is given.
- **Peels that misread or refuse the executed command** ([#1057], [#1043], the `\;` and refused-mode `env` cases): those name no executed command a rule matches locally, and they forward the same text, so they keep today's result on the serving node too.
- **The deny tie reported on the wrapper rather than a substitution** ([#1177]): the serving node reports a forwarded executed-command deny on the forwarded unit's text, as the local gate does.
- **Version skew.**
  An older child sends no executed commands, and an older serving node strips them, so either pair behaves as today; both nodes in one process load the same package, so the window is an out-of-process child across an upgrade.
- **ADR 0008's illustrative schema block**, as in [#1029]'s plan: the ADR records the decision, and `docs/architecture/architecture.md` describes the current wire.
- No `Co-authored-by:` trailer: the issue is the operator's own, and the mechanism follows [#1019]'s child-fixed-fact precedent.

## Background

- `src/access-intent/bash/command-enumeration.ts` gives each wrapper unit `executedCommandUnits?: readonly BashCommand[]`, the units of a re-parse of its `executedUnit`, nested where an executed command is itself a wrapper, bounded at `MAX_UNWRAP_DEPTH` (4, `wrapper-analysis.ts`) nested re-parses: primary units sit at `executedDepth` 0, each re-parse adds 1, and `executedCommandUnitsOf` returns `undefined` at depth 4, so at most four nested list levels exist and a depth-4 node carries none.
  The deepest chains the spike below could produce were three levels (`sudo bash -c 'sudo bash -c "sudo rm x"'`, `eval 'eval "eval rm x"'`), because `executedUnitOf`'s one-layer unquote garbles a fourth quoting level.
- `src/handlers/gates/bash-command.ts`: `resolveCommandUnit` resolves a unit's own text, then (when that is not a `deny`) the private `executedCommandDeny` walks `cmd.executedCommandUnits` depth-first in source order and returns the first `deny`, renamed onto the wrapper unit's text; then `resolveWrapperUnit` and `floorUnparsedUnit`.
  The module-private `ResolvedUnit { check, spellings }` pairs a verdict with the spellings of the command it names, and `withAskingUnits` projects every asking unit to `{ command, spellings?, matchedPattern?, floor? }`.
- `src/types.ts` defines `AskingBashUnit`; `ForwardedAccessFacts.askingUnits` carries the list onto the ask details and the wire.
- `src/authority/forwarded-request-schema.ts` reads the request tolerantly (ADR 0008 §4): unknown keys are stripped at every level, and a malformed `floor`, `askingUnits` entry, or unit `spellings` drops the whole access intent so the ask escalates rather than reading a wider fact.
  The only recursive schema in the package is `commandEffectsEntry` in `config-schema.ts` (getter recursion); `decider.ts`'s hand-written guard is the depth-bounded precedent for a recursive record read off disk.
- `src/policy/serving-policy.ts`'s `ResolverServingPolicy.resolve` judges each asking unit with `resolveUnit` (a `bash-command` intent with the child-fixed spellings, then `honorChildFloor`) and folds most-restrictive.
  It holds `Pick<PermissionResolver, "resolve">`, whose parameter (`AccessIntent | PathValuesAccessIntent`) is a supertype of `ScopedPermissionResolver.resolve`'s, so the policy's resolver is assignable to `ScopedPermissionResolver` (verified by the tidy-first assessor against `permission-resolver.ts`).
- Pass-through sites, each spreading or passing `askingUnits` whole: `askingUnitsFact` (`handlers/gates/tool.ts`), `toAccessFacts` (`authority/forwarded-request-server.ts`, the link-facing disclosure boundary), `narrowedAccessFacts` (`authority/ask-narrowing.ts`), and the relay spread in `ParentAuthorizer` (`authority/approval-escalator.ts`).
- AGENTS.md constraints that apply: pnpm only, package work run from the repo root (`pnpm --filter @gotgenes/pi-permission-system …`); no workflow tool changes, so no Pi restart before `/ship`.

### How the evidence was produced

- **Reproduction:** a disposable Vitest spike (deleted before this commit) on `main` at `68a4f3aa`.
  The child half ran the real tree-sitter parser (`BashProgram.parseSync`) and `resolveBashCommandCheck` over a real `PermissionResolver` on `createInMemoryGlobalManager({ bash: { "*": "ask" } })`; its `askingUnits` were handed, as the wire carries them, to a real `ResolverServingPolicy` over two in-memory parent policies.
  The commands are the issue's synthetic headline cases plus controls, n = 1 per row (deterministic, no cache in the path).
- **Prototype:** the same spike flattened each asking unit's `executedCommandUnits` and checked them deny-only against the parent's resolver before the unit's own result.
  A flat walk and the nested design read the same nodes in the same order, so the prototype's decisions are the design's.
- **Control:** a bare `rm x` from the child is already denied by both parent policies today, so the parent's rule, not the harness, decides the bare form; `sudo ls` and `bash -c 'git status'` (no denied executed command) are unchanged by the prototype.
- **Real artifacts:** the live review log (`~/.pi/agent/extensions/pi-permission-system/logs/`, 2026-05-03 to 2026-12-10) holds 79 forwarded asks whose child-side `permission_request.waiting` entry carries an `executedUnit` (71 distinct executed commands), joined on `requestId` to a serving-side `forwarded_permission.*` entry (measured).
  None of the 71 matches a `bash` deny in the operator's global or this repo's project config (`find / *`, `cd packages/*`, `rg -r*`, three `git commit*-F …` shapes), checked with a regex approximating those patterns (measured).
  Both nodes compose the same config for an in-process child in the same cwd, and the serving node resolves agent-scoped to the child, so [#1164] already denies such a command on the child before anything is forwarded; this change reaches only nodes whose composed policies differ (another project cwd, an out-of-process child, a `config.local.json` the parent edited mid-run, a relay hop) (estimated, by construction).

## Design Overview

### Measured predicted effect

| Child runs (child `bash: {"*": "ask"}`)                                       | Parent `{"*": "ask", "rm *": "deny"}` today → after | Parent `{"*": "allow", "rm *": "deny"}` today → after |
| ----------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------- |
| `sudo rm x`, `xargs rm`, `find . -exec rm {} ;`, `time rm x`, `nohup rm x &`  | ask → deny                                          | allow → deny                                          |
| `bash -c 'cd /tmp && rm x'`, `bash -c 'sudo rm x'`, `sudo bash -c 'ls; rm x'` | ask → deny                                          | allow → deny                                          |
| `ls && sudo rm x`                                                             | ask → deny                                          | allow → deny                                          |
| `rm x` (control)                                                              | deny → deny                                         | deny → deny                                           |
| `sudo ls`, `bash -c 'git status'`                                             | ask → ask                                           | allow → allow ([#1178])                               |
| `timeout --sig KILL 5 rm -rf /` (misread peel, [#1057])                       | ask → ask                                           | allow → allow                                         |

All rows measured through the spike and prototype above.

### Data shape

```typescript
// src/types.ts

/**
 * A command a forwarded wrapper unit runs, as the child's parse enumerated it:
 * the command as typed, its other spellings, and the commands it runs in turn
 * when it is itself a wrapper. Child-fixed; the serving node reads only a
 * `deny` from it.
 */
export interface ExecutedBashCommand {
  command: string;
  /** Absent when there are none; never an empty list. */
  spellings?: readonly string[];
  /** Absent when there are none; never an empty list. */
  executedCommands?: readonly ExecutedBashCommand[];
}

export interface AskingBashUnit {
  command: string;
  matchedPattern?: string;
  spellings?: readonly string[];
  floor?: string;
  /**
   * The commands this unit runs, when it is a wrapper: child-fixed, since only
   * the child's parse can produce them, and read only for a deny. Absent when
   * there are none.
   */
  executedCommands?: readonly ExecutedBashCommand[];
}
```

### One deny walk, two callers

New module `src/policy/executed-command-deny.ts`:

```typescript
/**
 * The first deny a rule gives a command among those a wrapper unit runs,
 * depth-first in source order, or `undefined` (ADR 0013 §10's wrapper
 * combinator, its tightening half). A node's own deny stops descent into it.
 * Only a `deny` is returned, so a misread executed command can deny too much
 * and never relieve anything.
 */
export function firstExecutedCommandDeny(
  executed: readonly ExecutedBashCommand[],
  agentName: string | undefined,
  resolver: ScopedPermissionResolver,
): PermissionCheckResult | undefined;
```

The result is the deciding rule's check, with that node's text as `command`; each caller renames `command` onto the unit it judges.

The child (`bash-command.ts`):

```typescript
const executed = executedCommandsOf(cmd); // BashCommand tree → ExecutedBashCommand[]
const denied =
  base.state === "deny" ? undefined : firstExecutedCommandDeny(executed, agentName, resolver);
const decided = denied ? { ...denied, command: cmd.text } : resolveWrapperUnit(cmd, base, agentName, resolver);
```

The serving node (`serving-policy.ts`):

```typescript
private resolveUnit(unit: AskingBashUnit, agentName: string): PermissionCheckResult {
  const own = this.resolver.resolve({ kind: "bash-command", surface: "bash", command: unit.command, spellings: unit.spellings ?? [], agentName });
  if (own.state === "deny") return own;
  const denied = firstExecutedCommandDeny(unit.executedCommands ?? [], agentName, this.resolver);
  return denied ? { ...denied, command: unit.command } : honorChildFloor(own, unit.floor);
}
```

The precedence mirrors the local gate: the unit's own deny first (its rule reported), then an executed-command deny past the unit's own `allow` or `ask`, a session grant, and the child's floor, then today's floor handling.
An executed-command deny overriding a serving session grant is [#1120]'s "a config deny outranks the session layer", the same reading the local gate applies to a session-granted wrapper.

`executedCommandsOf` is a private mapping in `bash-command.ts` (a translation into the wire's terms lives with the module that needs it): `text` → `command`, `spellings` kept only when non-empty, `executedCommandUnits` mapped recursively and kept only when non-empty, `context` and the other enumeration facts dropped.
Omitting empty lists is load-bearing: the reader's `.min(1)` would drop the whole access intent for an empty one and escalate every forwarded wrapper ask.

### The child's asking units

`ResolvedUnit` gains a **required** `executedCommands: readonly ExecutedBashCommand[]` (empty when none), typed like `spellings`, so a site that rebuilds the pair must state it.
`resolveCommandUnit` sets it from `executedCommandsOf(cmd)` (computed once, shared with the deny check).
`floorUnparsedUnit` keeps it when it replaces `command` with the whole command line: the executed commands still run under the whole command, and only a deny is read from them, so keeping them can only tighten.
`withAskingUnits` stamps `executedCommands` on each asking unit when the list is non-empty.

### The wire reader

`askingUnitSchema` gains `executedCommands`, built by a bounded constructor rather than `z.lazy` or getter recursion:

```typescript
/** The executed commands of an asking unit, nested at most `levels` deep. */
function executedCommandsSchema(levels: number) {
  return z
    .array(
      z.object({
        command: z.string(),
        spellings: z.array(z.string()).min(1).optional(),
        executedCommands:
          levels > 1 ? executedCommandsSchema(levels - 1).optional() : z.undefined(),
      }),
    )
    .min(1);
}

const askingUnitSchema = z.object({
  // … existing fields …
  executedCommands: executedCommandsSchema(MAX_UNWRAP_DEPTH).optional(),
});
```

The bound reuses `MAX_UNWRAP_DEPTH` (an `authority/` → `access-intent/` value import, which `fallow guard` allows), so the reader accepts exactly what the enumerator can produce and the invariant is stated where both read it.
A forged request nested deeper than that, a malformed node, or an empty list fails the unit, and so the whole access intent, and the ask escalates, as a malformed `spellings` does: dropping the field alone would read as "runs nothing", a wider fact than the child stated.
No zod recursion runs past four levels, so a forged deep nesting cannot exhaust the stack in the reader.

### Disclosure

`toAccessFacts` passes `askingUnits` to authorizer links whole, so a link sees `executedCommands` too.
Every executed command is the peeled or unquoted text of the unit's own `command`, and its spellings are the kind `spellings` already discloses, so no new class of fact crosses the boundary (ADR 0011 §10 is unaffected).

### Edge cases stated as behavior

| Case                                                                  | Serving result                                                      | Step |
| --------------------------------------------------------------------- | ------------------------------------------------------------------- | ---- |
| Executed command denied, unit's own rule `allow`                      | deny, the executed command's rule, `command` the unit's text        | 5    |
| Executed command denied, unit's own rule `ask`                        | deny                                                                | 5    |
| Unit carries a child floor, executed command denied                   | deny (the floor never runs)                                         | 5    |
| Serving session grant on the unit, executed command denied            | deny                                                                | 5    |
| Unit's own rule denies                                                | the unit's own rule; executed commands not consulted for the report | 5    |
| Denied only through a nested executed command (`bash -c 'sudo rm x'`) | deny                                                                | 1, 5 |
| Two denying executed commands                                         | the first in source order                                           | 1    |
| Executed command matched only through its spelling                    | deny                                                                | 1, 5 |
| Executed command resolves `ask` or `allow`                            | today's result                                                      | 1, 5 |
| Unit with no `executedCommands` (older child, non-wrapper)            | today's result                                                      | 5    |
| Parse-unresolved wrapper unit floored to the whole command            | forwards its executed commands                                      | 4    |
| Malformed, empty, or over-deep `executedCommands` on the wire         | access intent dropped; ask escalates                                | 3    |

### Design review

- **Dependency width:** `firstExecutedCommandDeny` reads `command`, `spellings`, and `executedCommands` from each node, which is the whole of `ExecutedBashCommand`; the resolver is the single-method `ScopedPermissionResolver`.
- **Import edges:** `handlers/gates/bash-command.ts` → `policy/executed-command-deny.ts` (handlers may import policy; `bash-command.ts` already imports `#src/policy/restrictiveness`), `policy/serving-policy.ts` → same-directory `./executed-command-deny`, and `authority/forwarded-request-schema.ts` → `#src/access-intent/bash/wrapper-analysis` (allowed, checked with `pnpm --silent fallow guard` at planning time).
  The new module imports only `#src/types` and `./permission-resolver` (type), neither of which reaches back to `serving-policy.ts` or `bash-command.ts`, so no cycle.
- **Connascence of algorithm:** removed rather than added: the child's walk moves into the shared function in step 1, before the serving node calls it.
- **Output arguments, parameter relay:** none; `executedCommands` rides `ResolvedUnit`, the object that already pairs a verdict with its unit's facts.

## Module-Level Changes

- `src/types.ts`
  - Step 1: `ExecutedBashCommand`.
  - Step 3: `AskingBashUnit.executedCommands` with its doc.
- `src/policy/executed-command-deny.ts` (new, step 1): `firstExecutedCommandDeny`.
- `src/handlers/gates/bash-command.ts`
  - Step 1: private `executedCommandsOf`; `resolveCommandUnit` calls `firstExecutedCommandDeny`; the private `executedCommandDeny` is removed (its sole caller is `resolveCommandUnit`); the `resolveWrapperUnit` doc's "decided before this function, by `executedCommandDeny`" sentence names the new function.
  - Step 4: `ResolvedUnit.executedCommands` (required); `resolveCommandUnit` sets it; `floorUnparsedUnit` keeps it; `withAskingUnits` stamps it; the `withAskingUnits` and `ResolvedUnit` docs.
- `src/authority/forwarded-request-schema.ts` (step 3): `executedCommandsSchema`; `askingUnitSchema.executedCommands`; the `askingUnitSchema` doc.
- `src/policy/serving-policy.ts` (step 5): `resolveUnit`'s executed-command deny; the class doc (a forwarded wrapper unit's executed commands are read for a deny, child-fixed, never re-derived).
- Tests:
  - `test/policy/executed-command-deny.test.ts` (new, step 1).
  - `test/policy/serving-policy.test.ts` (step 2 hoist; step 5 new `describe`).
  - `test/authority/forwarding-io.test.ts` (step 3): the `askingUnits` round-trip and malformed-drop table.
  - `test/handlers/gates/bash-command.test.ts` (step 4): the four exact-equality `askingUnits` assertions on wrapper units that gain `executedCommands`, located by the tidy-first assessor at lines 738 (hand-built `sudoRm`, `toEqual`), 1344 (`sudo rm y`), 1399 (`sudo ~/bin/x`), and 1411 (`time rm builds/x`); re-locate with `rg -n 'askingUnits\)\.to' <file>` before editing, and compute each expected value by hand from the command text (whether the executed `~/bin/x` carries a home spelling is unverified; check the enumerator, do not paste its output).
  - `test/authority/forwarded-request-server.test.ts` (step 4): the "carries a bash chain's asking units onto the escalated ask details" projection gains a nested `executedCommands` (it writes the request to disk and reads it back through the schema).
  - `test/composition-root.test.ts` (step 4): "forwards the floor that raised a child's bash ask" (`sudo rm x`, line 357) gains an `askingUnits` assertion naming `executedCommands: [{ command: "rm x" }]`.
- Docs (step 6):
  - `docs/glossary.md` § Executed command: a forwarded asking unit carries its executed commands, so the serving node checks them for a deny too.
  - `docs/configuration.md` § Fail-closed behavior, the forwarded paragraph (the one opening "A subagent's floored ask keeps its floor"): a parent `deny` on the command a forwarded wrapper runs denies it, with the `sudo rm x` / `rm *` example.
  - `docs/subagent-integration.md` § Permission Forwarding: the paragraph naming what the parent judges per forwarded command.
  - `docs/decisions/0013-permission-policy-model.md`: an amendment dated at implementation recording the serving half (child-fixed nested executed commands on the wire, deny-only, one shared walk), replacing the 2026-12-10 amendment's forward reference to [#1176] by a pointer to it, the frontmatter `amended:` date, and the status line's "as amended through" date.
  - `docs/architecture/architecture.md`: a new `executed-command-deny.ts` entry in the `policy/` tree; the `serving-policy.ts`, `forwarded-request-schema.ts`, and `bash-command.ts` entries (`executedCommandDeny` → `firstExecutedCommandDeny`; `withAskingUnits`'s projection gains `executedCommands?`); this issue's roadmap step `✅` (heading and the `S1176` Mermaid node) with a `Landed:` note.
  - `.pi/skills/package-pi-permission-system/SKILL.md`, the fail-closed summary under `## Debugging`: a deny on the command a wrapper runs denies the wrapper on a serving node too.
  - Before editing, grep `packages/pi-permission-system/docs/`, `.pi/skills/`, and the package's `src/` and `test/` comments for `executedCommandDeny`, "serving node's half", "forwarded wrapper", and "spellings the child" to catch prose this list misses.
- Predicted unchanged:
  - `src/handlers/gates/tool.ts` (`askingUnitsFact` spreads `check.askingUnits`), `src/authority/forwarded-request-server.ts` (`toAccessFacts` passes the array), `src/authority/ask-narrowing.ts` (`narrowedAccessFacts` keeps `[...remaining]`), `src/authority/approval-escalator.ts` (the relay spreads the facts): each passes units whole; step 4's projection and composition-root tests pin the first three, and the relay rides the same object.
  - `src/presentation/*`: renders read `unit.command` only.
  - `src/access-intent/bash/*`: the enumerator already produces `executedCommandUnits`.
  - `test/service/bash-advisory-check.test.ts` and `test/handlers/gates/bash-command-metamorphic.test.ts`: the local decision is unchanged; both must stay green through step 1.
  - `docs/domain-model.md` (its wrapper-unit row describes the local combinator, unchanged), `README.md` (its "Fails closed" bullet already states the deny generically), `docs/cross-extension-api.md` (no `PromptRequestFacts` field changes), ADR 0008 (see Non-Goals).

## Test Impact Analysis

1. **New tests the extraction enables:** `firstExecutedCommandDeny` is testable on plain data over a real resolver, so source order, own-deny-stops-descent, spelling matches, and ask/allow-ignored are pinned once, below both callers, where today they are reachable only through `resolveBashCommandCheck` with hand-built `BashCommand` trees.
2. **Redundant tests:** none removed.
   The gate's "a wrapper unit's executed command" `describe` (`bash-command.test.ts` line 623) stays: it pins the gate's wiring (the rename onto `cmd.text`, the precedence against `resolveWrapperUnit` and a session grant), which the new module does not own.
3. **Tests that must stay as they are:** the metamorphic "a wrapper never weakens a deny on the command it runs" property (line 443) and `bash-advisory-check.test.ts`'s wrapper deny, the [#1164] invariants step 1 refactors under; every `serving-policy.test.ts` floor, chain, and spelling test, which pins that a unit without executed commands keeps today's result.

## Invariants at risk

| Invariant (source)                                                                                        | Constituency                               | Pinned by                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Only a `deny` is read from an executed command; nothing relieves ([#1164], ADR 0013 2026-12-10 amendment) | every policy, local and serving            | step 1's ask/allow-ignored test; the metamorphic never-weakens property (real parser, the gate); step 5's executed-ask serving test |
| The first deny in source order is reported ([#1164])                                                      | review-log and prompt readers              | `bash-command.test.ts` "reports the first denied command in source order" (line 771) and step 1's order test                        |
| A forwarded floor clamps a serving `allow` ([#1029])                                                      | serving nodes under a permissive catch-all | `serving-policy.test.ts` "honors the floor the child raised" (unchanged, units without executed commands)                           |
| Each asking unit is judged, most restrictive wins ([#1030])                                               | forwarded chains                           | `serving-policy.test.ts` "judges every unit the child left asking"; step 5's `ls && sudo rm x` chain test                           |
| Spellings are child-fixed, never recomputed ([#1019])                                                     | relative-path and `~` rules on the parent  | existing spelling tests; step 5's spelling-matched executed deny                                                                    |
| A malformed child-fixed field drops the intent rather than reading wider (ADR 0008 §4)                    | serving nodes                              | step 3's malformed table, beside the existing `spellings` rows                                                                      |
| A config deny outranks the session layer ([#1120])                                                        | session-grant holders on the parent        | step 5's serving-session-grant test                                                                                                 |
| `toAccessFacts` discloses no new class of fact (ADR 0011 §10)                                             | authorizer-link authors                    | step 4's projection test asserts the exact facts                                                                                    |

No quantitative invariant applies: the serving node resolves one extra `bash-command` intent per executed command of a forwarded wrapper unit (79 such forwarded asks in seven months of the operator's review log, measured).

## TDD Order

1. **`refactor(pi-permission-system): read a wrapper's executed commands through one deny walk`.**
   Add `ExecutedBashCommand` to `src/types.ts` and `src/policy/executed-command-deny.ts` with `firstExecutedCommandDeny`; in `bash-command.ts` add `executedCommandsOf` (omitting empty `spellings`/`executedCommands`), switch `resolveCommandUnit` to `firstExecutedCommandDeny(executedCommandsOf(cmd), …)` renamed onto `cmd.text`, and delete `executedCommandDeny`.
   Prepares step 5: the serving node calls the same function, so the two sides cannot drift.
   New `test/policy/executed-command-deny.test.ts`, over a real `PermissionResolver` on `createInMemoryGlobalManager`, grouped under `describe("firstExecutedCommandDeny")`:
   - no executed commands → `undefined`;
   - one denied node → its rule (`rm *`), `command: "rm x"`;
   - two denied siblings (`git push x` under `git push *: deny`, then `rm x` under `rm *: deny`) → `git push *`;
   - a node whose own rule denies (`sudo rm x` under `sudo *: deny`) holding a denied child (`rm x` under `rm *: deny`) → `sudo *`;
   - a denied grandchild under an undenied node → the grandchild's rule;
   - a node matched only through its spelling (`~/bin/tool`, spellings `["/child-home/bin/tool"]`, rule `/child-home/bin/*: deny`) → deny;
   - nodes that resolve `ask` and `allow` → `undefined`.

   Killing mutations: return the first non-`allow` result (kills the ask/allow row); drop the recursion into `executedCommands` (kills the grandchild row); pass `[]` for spellings (kills the spelling row); walk a node's children before its own check (kills the own-deny row); keep walking and return the last deny (kills the siblings row).
   Verify: the new file, `bash-command.test.ts`, `bash-command-metamorphic.test.ts`, `bash-advisory-check.test.ts`, the full package suite, `pnpm --filter @gotgenes/pi-permission-system run check`, and `pnpm fallow dead-code` (the new export must have its importer).
   An extraction is a copy: re-read the moved walk against the `code-design` skill before committing.

2. **`test(pi-permission-system): share the serving-policy test helpers across their describes`.**
   In `test/policy/serving-policy.test.ts`, hoist `WRAPPER` (defined in three `describe`s), `unitsIntent`, and `sessionGranting` to module scope.
   Prepares step 5's new `describe`, which needs all three; mechanical, no new tests, so no killing mutation.
   Verify: the file green.

3. **`refactor(pi-permission-system): accept a forwarded asking unit's executed commands on the wire`.**
   `AskingBashUnit.executedCommands`; `executedCommandsSchema(MAX_UNWRAP_DEPTH)` on `askingUnitSchema`.
   Typed `refactor:`: no writer sends the field yet, so no request reads differently.
   `test/authority/forwarding-io.test.ts`, under the existing `describe("askingUnits")`:
   - the round-trip test gains a unit with nested executed commands four levels deep (spellings on one node), compared with `toStrictEqual`;
   - the malformed table gains rows that drop the intent: `executedCommands` not an array, an empty list, a node whose `command` is not a string, a node with empty `spellings`, a nested empty `executedCommands`, and a chain five levels deep.

   Killing mutations: delete the field from `askingUnitSchema` (the round trip strips it, red); append `.catch(undefined)` to it (the malformed rows keep the intent, red); build it with `MAX_UNWRAP_DEPTH + 1` (the five-level row, red); with `MAX_UNWRAP_DEPTH - 1` (the four-level round trip, red).
   Verify: the file, `check`.

4. **`refactor(pi-permission-system): forward each asking wrapper unit's executed commands`.**
   `ResolvedUnit.executedCommands` (required), set in `resolveCommandUnit`, kept by `floorUnparsedUnit`, stamped by `withAskingUnits` when non-empty.
   Typed `refactor:`: the serving node does not read the field until step 5, so no decision changes; the changelog gets the change once, on step 5.
   Update in the same commit the four wrapper `askingUnits` assertions in `bash-command.test.ts` (Module-Level Changes), each value computed by hand.
   New `bash-command.test.ts` tests, in a new `describe("each wrapper unit carries the commands it runs")` beside "each unit carries the spellings of the command it names":
   - `bash -c 'sudo rm x'` under `*: ask` → `executedCommands: [{ command: "sudo rm x", executedCommands: [{ command: "rm x" }] }]`;
   - `ls && sudo rm x` under `*: ask` → `ls` carries no key, `sudo rm x` carries `[{ command: "rm x" }]`;
   - a hand-built parse-unresolved wrapper unit (`{ text: "sudo rm x", parseUnresolved: true, wrapperKind: "indirection", executedUnit: "rm x", executedCommandUnits: [{ text: "rm x" }] }`, resolver `*: allow`) floored to the whole command keeps `executedCommands: [{ command: "rm x" }]`.

   `forwarded-request-server.test.ts`: the asking-units projection test gains a nested `executedCommands` on its wrapper unit.
   `composition-root.test.ts` (line 357): assert `request.accessIntent?.askingUnits` `toStrictEqual` the one floored unit with `executedCommands: [{ command: "rm x" }]`.
   Killing mutations: drop the stamp in `withAskingUnits` (the new and updated assertions, red); stop recursing in `executedCommandsOf` (the `bash -c 'sudo rm x'` row, red); return `executedCommands: []` from `floorUnparsedUnit` (the unresolved row, red); stamp an empty list when there are none (the `ls` row and every non-wrapper `toStrictEqual` in the file, red); drop the field from `toAccessFacts`'s pass-through by projecting units to `{ command, … }` (the projection test, red).
   Verify: the three files, `check`, the full suite.

5. **`fix(pi-permission-system)!: a parent's deny on the command a forwarded wrapper runs denies it`.**
   `ResolverServingPolicy.resolveUnit` per Design Overview; the class doc.
   New `describe("ResolverServingPolicy denies a unit whose executed command its rules deny")` in `serving-policy.test.ts`, real resolver, `unitsIntent`:
   - `{ command: "sudo rm x", matchedPattern: "*", executedCommands: [{ command: "rm x" }] }` under `{"*": "allow", "rm *": "deny"}` → deny, `matchedPattern: "rm *"`, `command: "sudo rm x"`; the same under `{"*": "ask", "rm *": "deny"}` → deny;
   - the same unit with `floor: WRAPPER` under `{"*": "allow", "rm *": "deny"}` → deny (not the floor's ask);
   - a serving session grant on `sudo rm x` (`sessionGranting`) under `{"*": "ask", "rm *": "deny"}` → deny;
   - under `{"*": "allow", "sudo *": "deny", "rm *": "deny"}` → `matchedPattern: "sudo *"`;
   - `{ command: "bash -c 'sudo rm x'", executedCommands: [{ command: "sudo rm x", executedCommands: [{ command: "rm x" }] }] }` under `{"*": "allow", "rm *": "deny"}` → deny;
   - an executed `~/bin/tool` with spellings `["/child-home/bin/tool"]` under `{"*": "allow", "/child-home/bin/*": "deny"}` → deny;
   - an executed command the parent only asks about (`{"*": "allow", "rm *": "ask"}`, unit floored) → ask on `WRAPPER`, unchanged;
   - a chain `ls` plus the `sudo rm x` unit under `{"*": "allow", "rm *": "deny"}` → deny;
   - the same `sudo rm x` unit without `executedCommands` → today's `allow`, the older-child case.

   Killing mutations, one per class:
   - delete the executed-command check (every deny row, red);
   - run it only when `own.state === "allow"` (the `*: ask` row, red);
   - run `honorChildFloor` first and the check only on an `allow` (the floored row, red);
   - skip the check when `own.source === "session"` (the session-grant row, red);
   - consult executed commands before the unit's own deny (the `sudo *` row, red);
   - return `denied` without renaming `command` (the `command: "sudo rm x"` assertion, red).

   Commit body ends with:

   ```text
   BREAKING CHANGE: a subagent's forwarded wrapper command (sudo, xargs,
   find -exec, env, time, timeout, bash -c, eval, ...) whose executed
   command the parent's rules deny is now denied by the parent instead of
   being prompted for or allowed by a parent rule. To let one through,
   allow the executed command itself in the parent's policy.
   ```

   Verify: `serving-policy.test.ts`, the full suite, `check`, `lint`.

6. **`docs(pi-permission-system): a parent's deny on the command a forwarded wrapper runs denies it`.**
   Every doc in Module-Level Changes' step-6 list, the ADR 0013 amendment dated from `date -u +%Y-%m-%d`, and the roadmap `✅` plus `Landed:` note; run the listed grep first, including `src/` comments.
   Verify: `pnpm exec rumdl check` on each edited file.

## Risks and Mitigations

- **An empty list on the wire escalates every forwarded wrapper ask.**
  The reader's `.min(1)` drops the whole intent for an empty `executedCommands` or `spellings`, so a writer that stamps `[]` turns every forwarded wrapper ask into an escalation the parent's policy never resolves.
  Mitigation: `executedCommandsOf` and `withAskingUnits` omit empty lists, pinned by step 4's `ls` row and the non-wrapper `toStrictEqual` assertions; step 3's empty-list row pins the reader.
- **The reader's bound drifts from the enumerator's.**
  If `MAX_UNWRAP_DEPTH` rises, both read the one constant, so they move together; a separately typed literal would let a real request fail.
  Mitigation: one constant, and step 3's four-level round trip.
- **A false deny from a misread executed command, now on the parent too.**
  Mitigation: the direction is fail-closed by construction; the escape is an allow on the executed command in the parent's policy, as locally.
- **Version skew hides the fix.**
  An older parent strips the field and keeps today's result; stated in Non-Goals, and the window is an out-of-process child across an upgrade.
- **Fixture edits mask a wrong projection.**
  Step 4's four updated assertions are computed by hand from the command text, never pasted from the enumerator; the dedicated new tests pin each shape first.

## Open Questions

- Whether a tracking issue for ADR 0013 §10's full verdict tree on the wire should be filed; the operator wants to pursue the direction, and this plan's nested shape is its first relation.
  Deferred until that change is scoped.

[#1019]: https://github.com/gotgenes/pi-packages/issues/1019
[#1029]: https://github.com/gotgenes/pi-packages/issues/1029
[#1030]: https://github.com/gotgenes/pi-packages/issues/1030
[#1043]: https://github.com/gotgenes/pi-packages/issues/1043
[#1057]: https://github.com/gotgenes/pi-packages/issues/1057
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1128]: https://github.com/gotgenes/pi-packages/issues/1128
[#1164]: https://github.com/gotgenes/pi-packages/issues/1164
[#1177]: https://github.com/gotgenes/pi-packages/issues/1177
[#1178]: https://github.com/gotgenes/pi-packages/issues/1178
