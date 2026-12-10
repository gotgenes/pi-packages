---
issue: 1164
issue_title: "pi-permission-system: a deny on a wrapper's executed command does not deny the wrapper (sudo rm x asks under rm *: deny)"
---

# A deny on a wrapper's executed command denies the wrapper

## Release Recommendation

**Release:** ship independently

This issue's Phase 16 roadmap step is tagged `Release: independent`, and the roadmap's `Release batches` subsection lists no batch: every step releases on its own, and each breaking step ships in its own release.

## Problem Statement

A `deny` on a command does not deny it when a wrapper runs it.
With `bash: {"*": "ask", "rm *": "deny"}`, `rm x` is denied, but `sudo rm x`, `xargs rm`, `find . -exec rm {} ;`, `bash -c 'rm x'`, and `time rm x` all ask.
Since [#1118] made auto-approve a terminal that answers every ask the chain's links defer, each of those runs under `--auto-approve`, against ADR 0016 §5's "denies never escalate, so they still hold".

The cause is that a wrapper's executed command is never a command unit, and `resolveCommandUnit` (`src/handlers/gates/bash-command.ts`) checks it only when the wrapper's own rule already allows and a floor exemption holds.
ADR 0013 §10 decides the opposite: a wrapper combinator that evaluates the executed inner unit.

## Goals

- A `deny` on a wrapper unit's executed command denies the wrapper unit, for every wrapper kind: indirection (`sudo`, `env`, `xargs`, `find -exec`, `nohup`, `doas`, `watch`, …), execution modifiers (`time`, `timeout`, `nice`, `stdbuf`, `setsid`), and inline-shell payloads (`bash -c`, `sh -c`, `eval`), whatever the wrapper's own rule or session grant says.
- An inline-shell payload is re-parsed into command units, so a denied command anywhere in it denies the wrapper (`bash -c 'cd /tmp && rm x'`).
- The change only tightens: nothing read from the executed command can move a result toward `allow`, and the executed command's units never join the chain's unit list, its asking units, or its session suggestion.
- **Breaking** (`fix(pi-permission-system)!:` with a `BREAKING CHANGE:` footer): on upgrade, with no config edit, a wrapped command whose executed command a rule denies goes from `ask` to `deny`, including when the wrapper has its own explicit `allow`/`ask` rule or a session grant, and including a deny from a deny-by-default `*` (`"*": "deny"` with `"sudo *": "allow"` now denies `sudo rm x` instead of asking).

## Non-Goals

- **Relief for an execution modifier under a catch-all.**
  `time git status` under `bash: {"*": "ask", "git status": "allow"}` keeps asking: the execution-modifier exemption still applies only when the wrapper's own rule allows (operator decision).
  Whether pass-through should apply unconditionally is the open question [#926] already carries, with its 2026-10-18 reply naming exactly this `timeout` gap.
  A relief is a `feat:` with its own list of inputs to refuse, and does not ride a tightening `fix!:`.
- **The serving node's half.**
  A parent's `deny` on the command a forwarded wrapper unit runs is [#1176] (filed by this planning, operator decision): it changes the forwarding wire (`AskingBashUnit`, `askingUnitSchema`), which this change leaves alone.
- **Argument spellings for executed-command units.**
  The units carry the home spelling (`WordReader.spellHomeAtStart`) and no argument spelling, because the `ArgumentSpeller` answers for spans of the primary tree, exactly as a salvaged region's units carry none.
  So `sudo rm builds/x` under `rm /tmp/builds/*: deny` still asks; that is [#1128]'s gap, and its fix should extend to these units.
- **Peels that misread or refuse the executed command.**
  `timeout --sig KILL 5 rm -rf /` and `nice --adj 5 rm -rf /` ([#1057]), `watch cat x \; rm y` and `parallel cat x \; rm y ::: a` (a `\;` the re-parse reads literally), `env -a cat rm x`, `env -P cat rm x`, `env --unset rm cat x` (refused modes), and `time { rm -rf /tmp/x; }` ([#1043]) name no executed command `rm` matches, so each keeps today's floor (`ask`), never `allow`.
- **Inline-shell payloads nested past two quoting levels.**
  `executedUnitOf` unquotes one layer of surrounding quotes without unescaping, so `bash -c "bash -c \"rm x\""` re-parses into garbage at the second level; it keeps the floor.
- **Blame in the deny message.**
  The agent-facing deny names the inner rule (`rule 'rm *'`) and the wrapper's text as the command; naming the executed command there is ADR 0013's staging step 5 (unit blame), unchanged here.
- **The path projection of an inline-shell payload.**
  Paths inside `bash -c '…'` stay unprojected; this change gates the `bash` surface only.
- **Emitting the executed command into the chain's flat unit list** (rejected at the design gate): an inner `ask` would join the asking units, the session option would grant a bare `rm *`, and a session-granted wrapper would ask again whenever its inner command asks.
- No `Co-authored-by:` trailer: the issue is the operator's own, and PR [#971]'s mechanism is a relief this plan does not adopt.

## Background

- `src/access-intent/bash/command-enumeration.ts` owns `BashCommand` and the walk.
  `makeCommandUnit` reads a `command` node's words once and answers the three wrapper questions: `wrapperKind` (`classifyWrapperWords`), `executedUnit` (`executedUnitOf`, display-only today), and `floorExemption` (`floorExemptionOf`).
  `UnitScope` relays the enclosing statement's facts (context, redirect write, unresolved parse, salvaged, the `WordReader`, the optional `ArgumentSpeller`); `salvagedScope` already starts a walk with no speller.
  `collectTimedSubshell` emits `time ( … )` as one unit with `floorExemption: "execution-modifier"` and descends its subshell, so each command inside is already a unit.
- `src/access-intent/bash/wrapper-analysis.ts`'s `executedUnitOf` peels indirection to the innermost command (bounded by `MAX_UNWRAP_DEPTH = 4`), and for an opaque payload returns the unquoted payload program.
  Its doc says it "deliberately looks past an `sh -c` layer the gate must not look past"; that bars **relief** read off it, and the package skill's rule ("a fact that relieves an ask is never read off the bash projection") leaves tightening free to read it.
- `src/access-intent/bash/program.ts`'s `BashProgram.build` holds a `BashReparser` and already hands it to `withSalvagedRoots`; `logging/command-redaction.ts` re-parses inline-shell payloads the same way, bounded at four layers (ADR 0010's 2026-09-19 amendment).
- `src/handlers/gates/bash-command.ts`'s `resolveCommandUnit` resolves a unit's own text, then floors or exempts a wrapper unit only when `base.state === "allow"` and the allow is not a session grant (`resolveWrapperUnit`), then floors a `parseUnresolved` unit, then tags context and `executedUnit`.
  `resolveBashAdvisoryCheck` (`src/service/bash-advisory-check.ts`) shares `resolveBashCommandCheck`, so the service's advisory answer moves with the gate.
- Since [#1120], `evaluateWithSessionLayer` keeps a composed config `deny` final before any session rule, so resolving an executed command through the resolver already honors "a config deny outranks the session layer".
- AGENTS.md constraints that apply: pnpm only; run package work from the repo root (`pnpm --filter @gotgenes/pi-permission-system …`); no workflow tool (`ci_find`, `ci_watch`, `issue_close`) changes, so no Pi restart is needed before `/ship`.

### How the evidence was produced

- **Reproduction:** a disposable Vitest spike (deleted before this commit) through the real tree-sitter parser (`BashProgram.parseSync` → `commands()`) and `resolveBashCommandCheck`, over a real `PermissionResolver` on `createInMemoryGlobalManager`, on `main` at `e0717203`.
  It reproduced the issue's whole table under both of its policies, n = 1 per command (deterministic, no cache in the path).
- **Prototype:** the same spike computed the two candidate designs beside today's decision: A, resolve `executedUnit` as one string; B, re-parse `executedUnit` with `BashProgram.parseSync` and resolve its units.
  B's prototype ran the full program build (salvage, path resolver, speller) where the implementation walks with no speller, so it can only over-report matches relative to the design.
- **Blast radius:** 90,857 unique `bash` commands extracted from every session transcript under `~/.pi/agent/sessions/` (the `investigating-a-report.md` recipe), none truncated.
  1,026 carry a wrapper unit, 99 an opaque payload, 343 an execution-modifier unit.
  - Under the operator's real policy (global `config.json` plus this repo's project `config.json`): **0 decisions change** under A or B (measured).
  - Under a synthetic `bash: {"*": "allow", "rm *": "deny", "git push *": "deny", "git commit *": "deny"}`: A changes 0 and B changes 7, all `ask` → `deny`, every one a multi-statement `bash -c '…'` script holding an `rm -rf` or `git commit` (measured).
- **Control:** the same commands without the wrapper (`rm x`, `git status`) resolve as the issue states, so the policy, not the harness, decides the bare form.

## Design Overview

### The wrapper combinator, tightening half

ADR 0013 §10's wrapper clause, built as a verdict over a wrapper node and its children:

```text
wrapper unit verdict =
  own rule denies                     → that deny (wrapper's rule; children not consulted)
  any executed-command unit denies    → that deny, named on the wrapper's text
  otherwise                           → today's logic (session grant kept, floor, exemption relief)
```

Only `deny` is read from the children.
A child's `ask` or `allow`, its floor, and its exemption never reach the parent, so every error in the children (a misread peel, an over-spelled home, a re-parse of a payload whose quoting the naive unquote mangled) can only produce a false `deny`, never a weaker decision.

### Data shape

`BashCommand` gains one optional field:

```typescript
export interface BashCommand {
  // … existing fields …
  /**
   * The command units of the command this wrapper unit runs, enumerated from a
   * re-parse of {@link executedUnit}: one unit for a peeled indirection, the
   * payload program's units for an inline shell. Read only to tighten: a
   * deny among them denies the wrapper unit. Absent for an ordinary command,
   * a wrapper with no established executed command, and a `time ( … )` unit,
   * whose subshell's commands are units of their own.
   */
  readonly executedCommandUnits?: readonly BashCommand[];
}
```

Units nest: an executed command that is itself a wrapper carries its own `executedCommandUnits` (`bash -c 'sudo rm x'` → `sudo rm x` → `rm x`).
Since `executedUnitOf` already unwraps chained indirection to the innermost command, nesting arises only from a payload that holds a wrapper.

### Enumerator

`UnitScope` gains the re-parser and a nesting depth:

```typescript
interface UnitScope {
  // … existing fields …
  readonly reparser: BashReparser;
  /** How many executed-command re-parses enclose this walk; 0 at the top. */
  readonly executedDepth: number;
}
```

`collectCommands(node, words, reparser, speller?)` and `collectSalvagedCommands(node, words, reparser)` take the re-parser as a required parameter; `BashProgram.build` passes the `parser` it already holds.
Required, not optional, so no production caller can silently drop the tightening.

In `makeCommandUnit`, after `executedUnitOf` yields text, `executedCommandUnitsOf(text, scope)` re-parses it, walks the root with `collectCommandsInto` under `executedScope(scope)`, deletes the tree, and returns the units (or `undefined` when there are none):

```typescript
function executedCommandUnitsOf(text: string, scope: UnitScope): BashCommand[] | undefined {
  if (scope.executedDepth >= MAX_UNWRAP_DEPTH) return undefined;
  const tree = scope.reparser.parse(text);
  if (!tree) return undefined;
  try {
    const out: BashCommand[] = [];
    collectCommandsInto(tree.rootNode, executedScope(scope), out);
    return out.length === 0 ? undefined : out;
  } finally {
    tree.delete();
  }
}
```

`executedScope` starts fresh like `salvagedScope`: no context, no redirect write, not unresolved, not salvaged, no `ArgumentSpeller` (its spans belong to the primary tree), the same `WordReader` and re-parser, and `executedDepth + 1`.
The depth bound reuses `MAX_UNWRAP_DEPTH`, exported from `wrapper-analysis.ts`; it bounds cost, since each re-parse reads a strict substring and the recursion terminates without it, so no test can observe it with an input the unquote reads (no killing mutation is claimed for it).

`collectTimedSubshell` builds its unit without executed-command units: its subshell's commands are already units, and re-parsing `(rm x)` would make the `time` unit win the deny tie and report `time (rm x)` instead of `rm x` in `context: "subshell"` (the tidy-first assessor's finding).
`makeCommandUnit`'s optional third parameter becomes an options object, `{ floorExemption?, executedCommandEnumerated?: true }`, so the timed caller states both facts.

### Gate

`resolveCommandUnit` becomes:

```typescript
const base = resolveOnBashSurface(cmd.text, cmd.spellings ?? [], agentName, resolver);
const decided =
  (base.state === "deny" ? undefined : executedCommandDeny(cmd, base, agentName, resolver)) ??
  resolveWrapperUnit(cmd, base, agentName, resolver); // owns its own guard after step 2
```

`executedCommandDeny` walks `cmd.executedCommandUnits` depth-first in source order: each child resolves on the `bash` surface with its own `spellings`, a `deny` returns `{ ...childDeny, command: base.command }` with `floorExemption` dropped, and otherwise the walk descends into that child's units.
The first deny in source order wins, so the result is deterministic.
The deny keeps the child's `matchedPattern`, `origin`, `matchedSpelling`, and any rule `reason`, because that rule decided; `command` stays the wrapper unit's text, as `resolveWrapperUnit` already does, so the decision value names what runs.
`floorUnparsedUnit` and `tagWithUnitFacts` then run as today (the first floors only an `allow`; the second adds `commandContext` and `executedUnit`).

Edge cases stated as behavior, each with its test step:

| Case                                                            | Result                                                                        | Step |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---- |
| Wrapper's own rule denies                                       | the wrapper's deny; no child resolved                                         | 5    |
| Wrapper's own rule is an explicit `ask`                         | child deny → deny                                                             | 5    |
| Wrapper allowed by a session grant                              | child deny → deny (a config deny outranks the session layer, [#1120])         | 5    |
| Child resolves `ask` or `allow`                                 | today's result, asking units unchanged                                        | 5    |
| Child denied only through its own child (`bash -c 'sudo rm x'`) | deny                                                                          | 5    |
| Deny-by-default `*` with `"sudo *": "allow"`                    | `sudo rm x` denies                                                            | 5    |
| `time (rm x)`                                                   | unit carries no executed-command units; deny reported on `rm x` in `subshell` | 4, 5 |
| Misread or refused peel (Non-Goals list)                        | unchanged `ask`                                                               | 5    |

### Measured predicted effect

| Command                                                                                           | `*: ask, rm *: deny, git status: allow` today → after | `*: allow, rm *: deny` today → after |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------ |
| `sudo rm x`, `xargs rm`, `find . -exec rm {} ;`, `bash -c 'rm x'`, `eval "rm $f"`, `nohup rm x &` | ask → deny                                            | ask → deny                           |
| `time rm x`                                                                                       | ask → deny                                            | deny → deny                          |
| `bash -c 'cd /tmp && rm x'`, `sudo bash -c 'ls; rm x'`                                            | ask → deny                                            | ask → deny                           |
| `time git status`                                                                                 | ask → ask                                             | allow → allow                        |
| `bash -c 'git status'`                                                                            | ask → ask                                             | ask → ask                            |
| `timeout --sig KILL 5 rm -rf /`                                                                   | ask → ask                                             | ask → ask                            |

All rows measured through the prototype described above.

### Design review

- **Dependency width:** `UnitScope` grows by two fields that every walk needs; `collectHostedCommands` currently lists every field by hand, which step 1 removes so the new fields relay without a second list.
- **Parameter relay:** the re-parser rides `UnitScope` like `words` and `speller`, so no intermediate function's signature changes.
- **Import edges:** `command-enumeration.ts` already imports the type `TSNode` from `./parser`; adding `BashReparser` from the same module adds no edge, and `parser.ts` imports nothing from the enumerator.
  `command-enumeration.ts` → `wrapper-analysis.ts` (`MAX_UNWRAP_DEPTH`) is an existing edge.
- **Output arguments:** `collectCommandsInto`'s `out` array is the walk's existing accumulator, reused unchanged.

## Module-Level Changes

- `src/access-intent/bash/command-enumeration.ts`
  - Step 1: `collectHostedCommands` builds its scope by spreading the inherited one.
  - Step 4: `BashCommand.executedCommandUnits`; `UnitScope.reparser` and `executedDepth`; `topLevelScope`, `salvagedScope`, new `executedScope`; `collectCommands`/`collectSalvagedCommands` gain the required `reparser`; `makeCommandUnit` options object; new private `executedCommandUnitsOf`; `UnitFacts`/`makeUnit` carry the field; `collectTimedSubshell` passes `executedCommandEnumerated`; doc comments on `collectCommands` and the `executedUnit` field.
- `src/access-intent/bash/wrapper-analysis.ts` (step 4): export `MAX_UNWRAP_DEPTH`; `executedUnitOf`'s doc says the text is read for display and to tighten, never to relieve.
- `src/access-intent/bash/program.ts` (step 4): `BashProgram.build` passes `parser` to both collect calls; `commands()` doc mentions the executed-command units.
- `src/handlers/gates/bash-command.ts`
  - Step 2: `resolveWrapperUnit` owns its guard (`wrapperKind`, `allow`, not a session grant) and loses its `wrapperKind` parameter.
  - Step 5: new private `executedCommandDeny`; `resolveCommandUnit` consults it; the `resolveBashCommandCheck` JSDoc (an explicit `ask` on a wrapper is no longer left untouched when its executed command is denied) and `resolveWrapperUnit`'s "no inner rule is read at all" sentence.
- Tests:
  - `test/handlers/gates/bash-command.test.ts` (steps 3, 5).
  - `test/handlers/gates/bash-command-metamorphic.test.ts` (step 3 split, step 4 `collectCommands(tree.rootNode, words, parser, argumentSpellings)` call at line ~615, step 5 flip and new property).
  - `test/access-intent/bash/program.test.ts` and `program-parse-sync.test.ts` (step 4): 23 and 3 exact `toEqual` unit fixtures gain `executedCommandUnits` (counts from the tidy-first assessor; re-derive with `rg -n 'executedUnit' <file>` before editing); new tests for the field.
  - `test/access-intent/bash/command-enumeration.test.ts` (step 4) if it calls `collectCommands` (grep it).
  - `test/service/bash-advisory-check.test.ts` (step 5): one parity test.
- Docs (step 6):
  - `docs/glossary.md`: `Wrapper unit` and `Executed command` (the executed command is always checked for a deny, re-parsed into units; it is still never a command unit of the chain); `Combining rule`'s third bullet if its wording changes.
  - `docs/domain-model.md`: the wrapper-unit row of the combining-rules table and the `time git status` paragraph (add the deny half).
  - `docs/configuration.md`: `#### Fail-closed behavior` (both wrapper bullets and the auto-approve paragraph after them) and `#### Wrapper transparency`'s "Three things this does not change" (the inner-deny bullet now holds for every wrapper, not only an exempt one).
  - `README.md` line 22 ("Fails closed" bullet): add that a deny on the command a wrapper runs denies it.
  - `docs/decisions/0013-permission-policy-model.md`: an amendment dated at implementation, recording the wrapper combinator's tightening half (re-parsed executed-command units, deny-only), that §11's relief keeps the shipped reading (only where the wrapper's own rule allows; [#926] carries the rest), that `bash -c`/`eval` payloads are now re-parsed for tightening only (the floor on `allow` is unchanged), and the frontmatter `amended:` date.
  - `docs/architecture/architecture.md`: the `command-enumeration.ts`, `program.ts`, `wrapper-analysis.ts` ("display-only" `executedUnit`), and `bash-command.ts` module-tree entries; this issue's roadmap step `✅` (heading and the `S1164` Mermaid node) with a `Landed:` note.
  - `.pi/skills/package-pi-permission-system/SKILL.md` line ~291 (the fail-closed summary): a deny on the command a wrapper runs denies the wrapper.
- Predicted unchanged:
  - `src/policy/serving-policy.ts`, `src/authority/forwarded-request-schema.ts`, `src/types.ts` (`AskingBashUnit`): the serving half is [#1176].
  - `src/logging/command-redaction.ts`: it re-parses payloads on its own walk and reads `executedUnit` only as a masked log field.
  - `src/presentation/*`: a deny carries the same fields a wrapper deny carries today (`command`, `matchedPattern`, `executedUnit`).
  - `docs/cross-extension-api.md`: no `PromptRequestFacts` field changes.

## Test Impact Analysis

1. **New tests the change enables:** enumeration tests asserting a wrapper unit's executed-command units for each wrapper kind (previously the executed command was a display string only), and gate tests driving hand-built units with `executedCommandUnits` against a mocked resolver, which pin the combinator's rows independently of the parser.
2. **Redundant tests:** none removed.
   The existing wrapper-transparency `it.each(["deny", "ask"])` "consulting no inner rule" test stays green (its hand-built unit has no executed-command units) and still pins that the relief branch is not consulted for an explicit wrapper rule.
3. **Tests that must stay as they are:** the metamorphic "a transparent wrapper does not weaken" and "an execution modifier inherits the verdict" equality properties (the [#803] and [#963] invariants), and every `decide()` test whose command names no denied executed command.

Breaking assertions, measured through the prototype under `rm *: deny`:

- `bash-command.test.ts` "a sudo layer's own options › keeps the floor": `sudo -nu cat rm x`, `sudo --user cat rm x` flip to deny.
- "env, xargs, and doas option grammars › keeps the floor": `xargs -i rm cat x`, `xargs -l rm cat x`, `xargs --max-lines rm cat x` flip to deny; `env -P cat rm x`, `env --unset rm cat x`, `env -a cat rm x`, `xargs -J cat rm x`, `doas -a cat rm x` stay ask.
- `bash-command-metamorphic.test.ts` "floors %s rather than resolving a misread inner command" (prefix resolver `rm` → deny): `time sudo rm -rf x`, `timeout 5 bash -c 'rm x'`, `timeout -- 5 sudo rm x`, `timeout -s KILL -- 5 bash -c 'rm x'`, `nice -n 1 -- timeout -- 5 sudo rm x`, `timeout {5,sudo} rm x`, `timeout $(echo 5 sudo) rm x` flip to deny; `timeout --sig KILL 5 rm -rf /`, `nice --adj 5 rm -rf /`, `time { rm -rf /tmp/x; }`, `timeout $D pnpm test`, `nice -n $N pnpm test` stay ask.

## Invariants at risk

| Invariant (source)                                                              | Constituency                                 | Pinned by                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An exemption cannot weaken an explicit wrapper rule ([#803], ADR 0013 §11)      | every policy                                 | `bash-command.test.ts` "wrapper transparency" (hand-built units, real fold) and the metamorphic never-weaker block (real parser)                                                                            |
| An execution modifier decides exactly as the bare command ([#963])              | `*: allow` users relying on `time`/`timeout` | metamorphic "an execution modifier inherits the verdict" (real parser, equality both directions)                                                                                                            |
| `time ( … )` reports the inner command in `context: "subshell"` ([#1027])       | prompt and review-log readers                | new step-4 enumeration test (no executed-command units) and step-5 test asserting `command: "rm x"`, `commandContext: "subshell"` for `time (rm x)`; confirm the step-5 test passes on `main` first (a pin) |
| A chain's asking units are its own units only ([#1030], [#1095])                | forwarded asks, session suggestions          | new step-5 test: `sudo rm x` under `*: ask, rm *: ask` lists one asking unit, `sudo rm x`                                                                                                                   |
| A session grant is never floored ([#1033])                                      | session-grant holders                        | existing "a wrapper's session grant" block; the new deny on a granted wrapper is deliberate and pinned by its own step-5 test                                                                               |
| The forwarded floor rides an asking winner ([#1029])                            | serving nodes                                | existing "the floor that raised an ask" block (asks unchanged)                                                                                                                                              |
| A deny never escalates, so auto-approve never answers it (ADR 0016 §5, [#1118]) | auto-approve users                           | the gate decides `deny` before the chain; existing `GateRunner` deny tests, plus this change's deny assertions                                                                                              |

No quantitative invariant applies; the extra re-parse runs once per wrapper unit (1,026 of 90,857 corpus commands, measured, 1.1%).

## TDD Order

1. **`refactor(pi-permission-system): build a hosted execution's scope from the enclosing one`.**
   `collectHostedCommands` (`command-enumeration.ts`) replaces its field-by-field `UnitScope` literal with `{ ...scope, context, writesViaRedirect: false, parseUnresolved: false }`.
   Prepares step 4: without it, the re-parser and depth must be listed there too, and a forgotten depth resets the bound inside every `$(…)`.
   Verify: full package suite green, `pnpm --filter @gotgenes/pi-permission-system run check`.
   No new tests, so no killing mutation.

2. **`refactor(pi-permission-system): let resolveWrapperUnit decide when the wrapper floor applies`.**
   Move the inline guard in `resolveCommandUnit` (`cmd.wrapperKind && base.state === "allow" && !isSessionGrant(base)`) into `resolveWrapperUnit`'s early return, which drops its `wrapperKind` parameter.
   Prepares step 5, whose line becomes `executedCommandDeny(…) ?? resolveWrapperUnit(…)`.
   Verify: `bash-command.test.ts` and the metamorphic suite green.

3. **`test(pi-permission-system): pin the asks a denied executed command will turn into denies`.**
   In `bash-command.test.ts`, move the five rows listed under Test Impact Analysis out of the two "keeps the floor" tables into a new `describe("a wrapper whose executed command a rule denies")` still asserting `ask` with `<indirection-bash-wrapper>`; in the metamorphic file, split the seven flipping rows out of "floors %s rather than resolving a misread inner command" into their own `it.each`, still asserting `ask`.
   Add the issue's table to the new `describe` as `decide()` rows under both policies, asserting today's values.
   These are characterization pins: each must pass now.
   Killing mutation: none needed for a pin of shipped behavior; step 5 flips exactly these blocks, which is the evidence they discriminate.

4. **`refactor(pi-permission-system): give a wrapper unit the command units of the command it runs`.**
   Enumerator, `program.ts`, and `wrapper-analysis.ts` changes from Module-Level Changes; update the 26 exact fixtures and the metamorphic `collectCommands` call in the same commit (the field and the required parameter break them at once).
   New tests in `program.test.ts` (grouped under a new `describe("a wrapper unit's executed command units")`):
   - `sudo rm x` → `[{ text: "rm x" }]`; `find . -exec rm {} \;` → `[{ text: "rm {}" }]`; `time rm x` → `[{ text: "rm x" }]`.
   - `bash -c 'cd /tmp && rm x'` → `[{ text: "cd /tmp" }, { text: "rm x" }]`.
   - `bash -c 'sudo rm x'` → one unit `sudo rm x` with `wrapperKind: "indirection"`, `executedUnit: "rm x"`, and its own `executedCommandUnits: [{ text: "rm x" }]`.
   - `time (rm x)` → the `time` unit has no `executedCommandUnits`.
   - An ordinary command and `env` alone carry none.
   - An executed command's argument is never spelled: a `rm builds/x` behind `sudo` in a cwd where the primary unit is respelled carries no `spellings` on the inner unit.

   Typed `refactor:`: the gate does not read the field yet, so no decision changes.
   Killing mutations: make `executedCommandUnitsOf` return `undefined` unconditionally (kills every positive row); drop the `executedCommandEnumerated` check in `makeCommandUnit` (kills the `time (rm x)` row); pass `scope.speller` into `executedScope` (kills the no-spelling row).
   Verify: full suite, `check`, and `pnpm fallow dead-code` (the new exported constant must have its importer).

5. **`fix(pi-permission-system)!: a deny on the command a wrapper runs denies the wrapper`.**
   `executedCommandDeny` and the `resolveCommandUnit` change; flip step 3's pinned blocks to `deny` (`matchedPattern: "rm *"` or the prefix resolver's rule), leaving the stay-ask rows as they are.
   New `bash-command.test.ts` tests, hand-built units over `makeResolver`, under `describe("a wrapper unit's executed command")`:
   - a child deny denies, naming the wrapper text as `command`, the child's `matchedPattern`, `executedUnit` tagged, no `floorExemption`;
   - an explicit wrapper deny keeps the wrapper's rule and resolves only once;
   - an explicit wrapper `ask` with a child deny → deny;
   - a session-granted wrapper (`source: "session"`) with a child deny → deny;
   - a child `ask` leaves the floored `ask` and lists one asking unit, the wrapper;
   - a grandchild deny (child without its own rule match) → deny;
   - two denying children → the first in source order is reported.

   New `decide()` tests over the real parser: the issue's table flipped (every `rm` row denies under both policies, `time git status` asks under the first and allows under the second); `bash -c 'cd /tmp && rm x'`, `sudo bash -c 'ls; rm x'`, `xargs -I{} sh -c 'rm {}'` deny; `"*": "deny", "sudo *": "allow"` denies `sudo rm x`; `time (rm x)` denies with `command: "rm x"` and `commandContext: "subshell"`; `sudo rm x` under `*: ask, rm *: ask` lists one asking unit.
   New metamorphic property `describe("bash command gate — a wrapper never weakens a deny on the command it runs")`: for `sudo`, `xargs`, `find . -exec … \;`, `env`, `nohup`, `doas`, `time`, `timeout 5`, `bash -c '…'`, `eval '…'`, and `sudo bash -c '…'` around `rm -rf x` and `git push --force`, a deny on the bare command is a deny on the wrapped one.
   `bash-advisory-check.test.ts`: `resolveBashAdvisoryCheck` denies `sudo rm x` under `rm *: deny`.
   Update the `resolveBashCommandCheck` JSDoc and `resolveWrapperUnit`'s doc.
   Killing mutations, one per class:
   - make `executedCommandDeny` return `undefined` → every deny row above turns red;
   - stop descending into a child's own units → the grandchild and `bash -c 'sudo …'` rows turn red;
   - guard the call with `base.state === "allow"` (the old reading) → the explicit-ask row and every `*: ask` policy row turn red;
   - skip it for a session grant → the session-grant row turns red;
   - return the first non-`allow` child instead of the first `deny` → the child-`ask` asking-unit row turns red;
   - consult children before the wrapper's own deny → the "resolves only once" row turns red.

   Commit body ends with:

   ```text
   BREAKING CHANGE: a wrapped command whose executed command a rule denies is now
   denied instead of prompted. This holds for every wrapper (sudo, xargs, find
   -exec, env, time, timeout, bash -c, eval, ...), including when the wrapper has
   its own allow or ask rule or a session grant, and for a deny from a
   deny-by-default "*". To let one wrapped command through, allow the executed
   command itself (for example "rm /tmp/cache/*": "allow" after "rm *": "deny");
   the wrapper floor still asks for it.
   ```

   Verify: full suite, `check`, `lint`.

6. **`docs(pi-permission-system): a deny on the command a wrapper runs denies the wrapper`.**
   Every doc in Module-Level Changes' step-6 list, the ADR 0013 amendment dated from `date -u +%Y-%m-%d`, and the roadmap `✅` plus `Landed:` note.
   Before editing, grep `docs/` and `.pi/skills/` for "executed command", "display-only", "floored to", and "never a command unit" to catch prose the list misses, and read the architecture doc's Mermaid blocks for a bash-fold node.
   Verify: `pnpm exec rumdl check` on each edited file.

## Risks and Mitigations

- **A false deny from a misread executed command.**
  `executedUnitOf` shows an incomplete peel, so a deny on the wrong word can fire (`sudo -u $U rm x` denies though `$U` could split into another command).
  Mitigation: the direction is fail-closed by construction; the user's escape is the inner rule, and the review log records `executedUnit` beside the deciding rule.
- **A deny-by-default policy denies wrapped commands it used to ask about.**
  Mitigation: stated in the `BREAKING CHANGE:` footer with the remedy; measured 0 changes under the operator's real policy.
- **Tree lifetime.**
  A re-parse tree that is not deleted leaks WASM memory.
  Mitigation: `executedCommandUnitsOf` deletes in `finally`, after the walk copied every unit to plain data; the units hold strings only.
- **Cost.**
  One extra parse per wrapper unit, nested at most `MAX_UNWRAP_DEPTH` deep; measured 1.1% of corpus commands carry a wrapper unit.
- **A fixture update masks a wrong enumeration.**
  The 26 fixture edits add a field whose value the implementer computes by hand from the command text, never by running the enumerator and pasting.
  Mitigation: step 4's dedicated tests pin each shape before the bulk edit.

## Open Questions

- Whether an `ask` on the executed command should also tighten (`"rm *": "ask"` with `"sudo *": "allow"` already floors to ask, so no case is known where it would change a decision); deferred until one is.

[#926]: https://github.com/gotgenes/pi-packages/issues/926
[#971]: https://github.com/gotgenes/pi-packages/pull/971
[#803]: https://github.com/gotgenes/pi-packages/issues/803
[#963]: https://github.com/gotgenes/pi-packages/issues/963
[#1027]: https://github.com/gotgenes/pi-packages/issues/1027
[#1029]: https://github.com/gotgenes/pi-packages/issues/1029
[#1030]: https://github.com/gotgenes/pi-packages/issues/1030
[#1033]: https://github.com/gotgenes/pi-packages/issues/1033
[#1043]: https://github.com/gotgenes/pi-packages/issues/1043
[#1057]: https://github.com/gotgenes/pi-packages/issues/1057
[#1095]: https://github.com/gotgenes/pi-packages/issues/1095
[#1118]: https://github.com/gotgenes/pi-packages/issues/1118
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1128]: https://github.com/gotgenes/pi-packages/issues/1128
[#1176]: https://github.com/gotgenes/pi-packages/issues/1176
