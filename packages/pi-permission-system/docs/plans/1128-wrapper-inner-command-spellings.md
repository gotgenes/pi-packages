---
issue: 1128
issue_title: "pi-permission-system: a floor-exempt wrapper's inner command is matched without its spellings"
---

# A wrapper's inner command is matched in the spellings the bare command has

## Release Recommendation

**Release:** ship independently

The issue is not a step of the package's architecture roadmap: `docs/architecture/architecture.md` lists this issue as out of the open phase's scope, and the 2026-11-19 triage ranks it second as a lane item independent of that phase.

## Problem Statement

With `bash: {"*": "allow", "rm /tmp/builds/*": "deny"}` and a working directory of `/tmp`, `rm builds/x` is denied, because [#910] matches each command also with every path argument replaced by the absolute path it resolves to.
Put the same command behind `time` and it runs: `time rm builds/x` is allowed by `*`.
Behind `sudo` it prompts (`<indirection-bash-wrapper>`) where the bare command is denied.

The command a wrapper runs is matched against the `bash` rules in two places, and neither carries the argument spelling:

- **The exemption's relief (A).**
  A floor-exempt wrapper (`time`/`timeout`/`nice`/`stdbuf`/`setsid`, ADR 0013 §11) is decided by the rule of the command it runs: `resolveWrapperUnit` (`src/handlers/gates/bash-command.ts`) resolves `executedUnit` with `[]` spellings.
  This is the gap the issue names.
- **The deny walk (B).**
  [#1164] gave every wrapper unit the units of the command it runs (`executedCommandUnits`), re-parsed from `executedUnit`, and `firstExecutedCommandDeny` reads a `deny` from them.
  The re-parse walks under an `executedScope` with no `ArgumentSpeller`, because the speller answers by the primary tree's source spans, so those units carry the home spelling and never an argument spelling.
  The [#1164] and [#1176] plans both list this as a Non-Goal and name this issue as its owner.

## Goals

- A wrapper's inner command is matched in the spellings the same command would be matched in without the wrapper, in both places (operator decision: A and B).
  - **B:** every unit of a peeled indirection's executed command carries the argument spelling of each word the primary parse resolved, so a `deny` written against an absolute path denies `sudo rm builds/x`, `xargs rm builds/x`, `time sudo rm builds/x`, and `time rm builds/x`, as it denies `rm builds/x`.
  - **A:** a floor-exempt wrapper's inner command resolves with its own spellings, so an `ask` written against an absolute path asks for `time rm builds/x`, and an absolute `allow` after a broader `ask` allows it, exactly as for `rm builds/x`.
- The spellings come from the program analysis, never from string surgery on the unit's spellings: each word carries the absolute spelling the primary parse's speller gave it, and the peel hands the inner command's words on with their offsets rebased onto the inner text.
- **Breaking** (`fix(pi-permission-system)!:` with a `BREAKING CHANGE:` footer on each of the two behavior steps): on upgrade, with no config edit, a wrapped command behind a `deny` or `ask` written against an absolute path is denied or asked where it was allowed or floored, and a floor-exempt wrapper whose inner command an absolute `allow` covers is allowed where it asked.
  The precedents are [#910] and [#1164], both `fix!:`.

## Non-Goals

- **An inline shell's payload** (`bash -c 'rm builds/x'`, `eval "…"`).
  Its program is one quoted word of the primary parse, so no word inside it was resolved, and its executed units keep the home spelling only.
  It fails toward `ask` (the `<opaque-bash-wrapper>` floor), never toward `allow`, and no floor exemption covers an opaque layer.
- **A home spelling reaching the exemption's relief.**
  `executedUnitSpellings` includes the home-expanded inner text for consistency with the executed units, which already carry it, but an exempt inner command is named literally (`floorExemptionOf`'s literal-head test), so `time ~/bin/tool` keeps the indirection floor (measured) and the gate never reads a home spelling there.
  It is pinned at the enumerator only.
- **The serving node's resolution of a forwarded exempt wrapper's inner command** ([#1182]).
  The wire carries neither the exemption nor `executedUnit`; when [#1182] adds them it can forward `executedUnitSpellings` beside them.
  This plan's B half does reach the serving node, through the existing `executedCommands` tree (see Design Overview).
- **The whole-command resolves** (the trivially-empty path and the [#452]/[#712] whole-string check), which no unit owns and so stay unspelled.
- **The deny tie's report** ([#1177]) and **the recursive verdict tree** ([#1181]): this change adds match candidates to existing units and moves no unit.
- **The architecture roadmap's sweep line naming this issue** (`architecture.md`, "out of scope for the roadmap"): it records a disposition at sweep time, not current behavior, and stays as written.
- No `Co-authored-by:` trailer: the issue is the operator's own, and no third-party mechanism is adopted.

## Background

- `src/access-intent/bash/command-enumeration.ts`:
  - `readCommandUnit(node, scope)` builds the unit's text and its `CommandWord[]` (each `{ ...argWord, text, offset }`, `offset` into the unit text), and beside them an argument spelling through the `spelled`/`respelled` accumulators, asking `scope.speller?.absoluteSpellingOf(word)` for each non-computed word.
  - `makeCommandUnit` computes `executedUnit = executedUnitOf(text, words)`, the unit's `spellings` (`distinctSpellings(text, [spellHomeAtStart(text), argumentSpelling])`), and `executedCommandUnits = executedCommandUnitsOf(executedUnit, scope)`.
  - `executedCommandUnitsOf` re-parses the executed text and walks it under `executedScope(scope)`, which keeps the `WordReader` and re-parser and drops the speller.
  - `salvagedScope` also carries no speller, so a salvaged region's words are never spelled.
- `src/access-intent/bash/wrapper-analysis.ts`: `executedUnitOf(unitText, words)` runs the private `unwrapIndirection` walk, which already returns a peeled result's inner words rebased onto the inner text (`rebase` spreads each word and shifts its `offset`), then throws the words away and returns the text.
  `makeCommandUnit` is its only production caller; `wrapper-analysis.test.ts` calls it at its helper (line 228) and three direct sites (lines 417, 497, 808).
- `src/access-intent/bash/bash-path-resolver.ts`: the `ArgumentSpeller` it returns answers by the node's `startIndex:endIndex` span, recorded only for a whole-argument token that resolved to an absolute path that is not a glob and differs from the token.
- `src/handlers/gates/bash-command.ts`: `resolveCommandUnit` resolves the unit's own text with its `spellings`, then `firstExecutedCommandDeny` over `executedCommandsOf(cmd)` (which already maps each executed unit's `spellings`), then `resolveWrapperUnit`, whose `inner-rule` arm (`wrapperAllowOf`) resolves `wrapper.inner` with `[]`.
- AGENTS.md / package skill constraints that apply: a unit's spellings come from the program analysis, never the matcher; a change that relieves an ask lists the inputs it refuses (below); "wildcard matching must be explicit and tested".

### How the evidence was produced

All numbers in this plan are **measured** on `main` at `23798c1d`, through a disposable Vitest spike over the real parser (`BashProgram.parseSync`), `resolveBashCommandCheck`, and `decideBashChain` (`test/helpers/gate-fixtures.ts`, an in-memory manager and real resolver), run from `packages/pi-permission-system`.
A throwaway prototype of exactly the design below (about 45 changed lines across the three `src/` files) passed `tsc`, produced the right-hand column, and turned 3 of 7,103 tests red, each a pin of today's unspelled behavior (listed under Test Impact Analysis).
The prototype and spike were reverted; the plan's tests are written fresh.
Tree-sitter node indices were measured to be UTF-16 code units (`rm é😀/x b` puts the second word at 3–8), the same unit JavaScript string offsets use, which the span-keyed speller relies on.

## Design Overview

### Measured predicted effect

After `cd /tmp &&`:

| Policy                                                  | Command                                                              | Today                              | After                                           |
| ------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------- |
| `{"*":"allow","rm /tmp/builds/*":"deny"}`               | `rm builds/x` (control)                                              | deny                               | deny                                            |
| same                                                    | `time rm builds/x`, `timeout 5 rm builds/x`, `nice -n 5 rm builds/x` | **allow** (`*`)                    | deny (B)                                        |
| same                                                    | `sudo rm builds/x`, `xargs rm builds/x`, `time sudo rm builds/x`     | ask (`<indirection-bash-wrapper>`) | deny (B)                                        |
| same                                                    | `bash -c 'rm builds/x'`                                              | ask (`<opaque-bash-wrapper>`)      | ask (unchanged)                                 |
| `{"*":"allow","rm /tmp/builds/*":"ask"}`                | `time rm builds/x` (and `timeout`, `nice`)                           | **allow** (`*`)                    | ask, `floorExemption: "execution-modifier"` (A) |
| same                                                    | `sudo rm builds/x`                                                   | ask (floor)                        | ask (floor, unchanged)                          |
| `{"*":"allow","rm *":"ask","rm /tmp/builds/*":"allow"}` | `rm builds/x` (control)                                              | allow                              | allow                                           |
| same                                                    | `time rm builds/x` (and `timeout`, `nice`)                           | ask (`rm *`)                       | allow (A)                                       |
| same                                                    | `sudo rm builds/x`                                                   | ask (floor)                        | ask (floor, unchanged)                          |

Once B lands, it alone fixes every deny row, `time` included: `firstExecutedCommandDeny` runs before `resolveWrapperUnit`.
A changes the outcome only where the wrapper's own text resolved `allow` and an inner `ask` or `allow` matches only through a spelling, so A's tests use those policies.

### Each word carries its own spelling

`CommandWord` gains one optional field, documented as never read by the wrapper analysis:

```ts
export interface CommandWord extends ArgWord {
  readonly text: string;
  readonly offset: number;
  /** The absolute path the program's path resolver resolved this word to; absent when it gave none. */
  readonly absoluteSpelling?: string;
}
```

`readCommandUnit` records it per word, with today's `argWord.computed` skip, and returns `{ text, words }` only.
Two module-private helpers in `command-enumeration.ts` derive what the accumulators built:

```ts
/** `text` with each spelled word's span replaced by its absolute spelling, or `undefined` when none is spelled. */
function argumentSpellingOf(text: string, words: readonly CommandWord[]): string | undefined;

/** The other spellings of `text`: its home-expanded form and its argument spelling, each once. */
function spellingsOf(text: string, words: readonly CommandWord[], reader: WordReader): readonly string[] | undefined {
  return distinctSpellings(text, [reader.spellHomeAtStart(text), argumentSpellingOf(text, words)]);
}
```

The splice reproduces `spelled` exactly: the text is the gaps plus each `word.text`, and each `offset` is `text.length` at push time, including the one-space gap where a hosted redirect sat (a pin for that case lands first, step 1).

### The peel returns the inner words

`executedUnitOf` changes its return type in place rather than gaining a sibling, so "executed unit" keeps naming the un-parsed peel and "executed command" keeps naming the re-parsed units (`executedCommandUnits`, `ExecutedBashCommand`):

```ts
export interface ExecutedUnit {
  readonly text: string;
  /** The inner command's words, offsets rebased onto `text`; empty for an inline shell's payload, which has none. */
  readonly words: readonly CommandWord[];
}
export function executedUnitOf(unitText: string, words: readonly CommandWord[]): ExecutedUnit | null;
```

`nothingNew` still decides `null`; a peeled result returns `unwrapped.words`, an opaque one `[]`.

### B: a speller for the re-parse

`executedScope(scope, words)` builds the re-parse's speller from the inner words, keyed by span in the inner text, which is the re-parse's own source:

```ts
function executedScope(scope: UnitScope, words: readonly CommandWord[]): UnitScope {
  const base: UnitScope = { writesViaRedirect: false, parseUnresolved: false, salvaged: false,
    words: scope.words, reparser: scope.reparser, executedDepth: scope.executedDepth + 1 };
  const speller = innerWordSpeller(words); // `${offset}:${offset + text.length}` → absoluteSpelling, or undefined when none
  return speller === undefined ? base : { ...base, speller };
}
```

The re-parsed `command` node's words then reach `readCommandUnit` through the ordinary path, which sets their `absoluteSpelling` from that speller, so a nested re-parse (`bash -c 'sudo rm x'` behind a wrapper, `sudo timeout 5 rm x`) derives its own speller from its own words with no further code.
The speller never answers for a primary-tree node, so the [#1164] retro's hazard (a re-parsed word borrowing the spelling of the primary word at the same offsets) cannot occur: the only spans it knows are the inner command's own words.
Salvaged and opaque inputs stay unspelled structurally, since their words carry no `absoluteSpelling` to build from.

The units feed two readers unchanged: `firstExecutedCommandDeny` on the local gate, and, through `executedCommandsOf` and `withAskingUnits`, the forwarded `executedCommands` tree, whose schema already carries `spellings` ([#1176]); `ResolverServingPolicy` matches what the child fixed.
So B also closes the serving-node half of the deny gap, with no wire change.

### A: the inner command's spellings on the unit

`BashCommand` gains `executedUnitSpellings?: readonly string[]` beside `executedUnit`: "other spellings of `executedUnit` the shell runs identically", absent when there are none.
`makeCommandUnit` sets it to `spellingsOf(executed.text, executed.words, scope.words)`, for every unit with an executed unit (a fact about that text, as `spellings` is about `text`), and `makeUnit` gains one rung for it.

The gate states the pairing where the inner text is chosen, rather than reading `executedCommandUnits[0]` and relying on the re-parse yielding the inner command first:

```ts
type WrapperAllow =
  | { kind: "floored"; sentinel: string }
  | { kind: "own-rule" }
  | { kind: "inner-rule"; exemption: FloorExemption; inner: string; innerSpellings: readonly string[] };

// resolveWrapperUnit, inner-rule arm
return {
  ...resolveOnBashSurface(wrapper.inner, wrapper.innerSpellings, agentName, resolver),
  command: base.command,
  floorExemption: wrapper.exemption,
};
```

The result may carry `matchedSpelling` naming the inner command's spelling beside `command: base.command`, as the deny path already does (`{ ...denied, command: cmd.text }` keeps the child's `matchedSpelling`), and `matchedSpelling` is already in the log's redaction set.
`resolveOnBashSurface`'s doc comment loses its "a wrapper's inner text has no unit of its own" clause.

### Inputs the relief refuses

A relieves (an absolute `allow` now allows `time rm builds/x`), so these stay where they are, each pinned in step 5 or by an existing test:

- **An explicit `ask` or `deny` on the wrapper's own text**: only an `allow` reaches `resolveWrapperUnit` ([#803]); `{"*":"ask","rm /tmp/agent-builds/*":"allow"}` keeps `time rm agent-builds/x` asking on `*`.
- **A non-exempt wrapper**: `sudo rm agent-builds/x` stays floored however its inner command resolves.
- **A word the resolver did not spell**: a glob (`time rm agent-builds/*`), a computed word, a bare name naming nothing, an argument after a non-literal `cd` — the inner spelling is built only from words the primary speller answered for, so these match as typed, as the bare command does.
- **An inline shell's payload**: never exempt, and its words are never spelled.

### Edge cases stated as behavior

| Case                                                                       | Behavior                                                    | Step |
| -------------------------------------------------------------------------- | ----------------------------------------------------------- | ---- |
| Inner command behind nested modifiers (`sudo timeout 5 rm builds/x`)       | executed unit carries `rm <cwd>/builds/x`                   | 4    |
| Re-parsed word at a spelled primary word's offsets (`ls a/b; sudo rm c/d`) | `rm c/d` carries its own spelling, never `a/b`'s            | 4    |
| Inline shell payload (`bash -c 'rm builds/x'`)                             | executed unit unspelled; gate keeps `<opaque-bash-wrapper>` | 4    |
| Quoted argument (`time rm 'a b/c'`)                                        | spelled without quotes, `rm <cwd>/a b/c` (measured)         | 5    |
| Home-prefixed inner command (`sudo ~/bin/x`)                               | `executedUnitSpellings: ["<home>/bin/x"]`; gate unaffected  | 5    |
| Nothing to spell (`time rm x`)                                             | no `executedUnitSpellings` key                              | 5    |
| Salvaged wrapper                                                           | salvaged copy carries neither unit nor executed spellings   | 4    |

### Design review

- **Parameter relay:** the inner words travel from the peel to `executedScope` inside `makeCommandUnit`, one call deep; no signature outside `command-enumeration.ts` and `wrapper-analysis.ts` changes.
- **Interface width:** `absoluteSpelling` is one optional field on a value the wrapper analysis already passes through; the assessor rejected a generic `CommandWord` subtype as wider than the field it isolates.
- **Explicit invariant:** `executedUnitSpellings` is stamped beside `executedUnit` at the one site that computes both, instead of inferred from the re-parse's unit order.
- **Fallow:** no new import edge; every change is inside existing modules.

## Module-Level Changes

- `src/access-intent/bash/wrapper-analysis.ts`:
  - `CommandWord` gains `absoluteSpelling?` (step 2).
  - `executedUnitOf` returns `ExecutedUnit | null`; `ExecutedUnit` exported (step 3).
  - Its doc comment and `architecture.md`'s entry name the words.
- `src/access-intent/bash/command-enumeration.ts`:
  - `readCommandUnit` records `absoluteSpelling` per word and drops the accumulators; `argumentSpellingOf` and `spellingsOf` are added below their callers (step 2).
  - `makeCommandUnit` reads `executedUnitOf(...)?.text` (step 3).
  - `executedScope(scope, words)` and `executedCommandUnitsOf(text, scope, words)` build and relay the inner-word speller; the doc comments on `UnitScope.speller`, `executedScope`, `BashCommand.executedCommandUnits`, and `BashCommand.spellings` (its producer list) are rewritten to match (step 4).
  - `BashCommand.executedUnitSpellings`, `UnitFacts.executedUnitSpellings`, the `makeUnit` rung, and the `makeCommandUnit` stamp (step 5).
- `src/handlers/gates/bash-command.ts`: `WrapperAllow`'s `inner-rule` arm gains `innerSpellings`; `wrapperAllowOf` fills it; `resolveWrapperUnit` passes it; the file-head and `resolveOnBashSurface` comments updated (step 5).
- `test/access-intent/bash/program.test.ts`: step 1 pin; step 4 flips "spells no argument of the command it runs" and rewrites "borrows no spelling from a primary word at the same offsets"; step 4 and 5 rows.
- `test/access-intent/bash/wrapper-analysis.test.ts`: helper and three direct call sites read `.text`; one words test (step 3).
- `test/handlers/gates/bash-command.test.ts`: step 4 updates "an exempt wrapper, by its own text" (line ~1411) to ``executedCommands: [{ command: "rm builds/x", spellings: [`rm ${cwd}/builds/x`] }]``, and adds rows to the `"a rule written with an absolute path"` describe (line ~1098) in steps 4 and 5.
- `docs/architecture/architecture.md`:
  - The `command-enumeration.ts` entry (line ~1013): replace "carries no `ArgumentSpeller` because the speller answers by the primary tree's source spans" with the inner-word speller, and add `executedUnitSpellings` and the per-word `absoluteSpelling` (steps 4, 5).
  - The `wrapper-analysis.ts` entry (line ~1014): `executedUnitOf` returns the inner text and its rebased words (step 3).
  - The `bash-command.ts` entry (line ~1056): "while the whole-command and wrapper-inner resolves carry none" becomes "the whole-command resolves carry none, and a wrapper's inner resolve carries the unit's `executedUnitSpellings`" (step 5).
- `docs/configuration.md`:
  - After the absolute-spelling paragraph (line ~624): a sentence that a command behind a wrapper is matched in the same spellings, except an inline shell's payload, which is matched as typed (step 5).
  - The wrapper-deny bullet (line ~711): one example, `cd /tmp && sudo rm agent-builds/x` denied by `rm /tmp/agent-builds/*` (step 4).
- `docs/subagent-integration.md` (line ~154): the wrapper's executed commands are carried "in the spellings the child computed for each, except an inline shell's payload, whose arguments the child does not resolve" (step 4).
- `.pi/skills/package-pi-permission-system/SKILL.md`, the argument-spelling producer bullet: an executed command's re-parse takes each word's spelling from the peeled word at the same span of the inner text, and an inline shell's payload words are never spelled (step 4).
- Before each doc edit, grep `packages/pi-permission-system/docs/`, `.pi/skills/`, and the package's `src/`/`test/` comments for "carries no `ArgumentSpeller`", "no spellings", "wrapper-inner", "inner command", and "spells no argument" to catch prose this list misses.

Predicted **unchanged**, each a claim the implementing session can falsify:

- `src/policy/executed-command-deny.ts`, `src/policy/serving-policy.ts`, `src/authority/forwarded-request-schema.ts`, `src/types.ts` (`ExecutedBashCommand`): they already read and carry `spellings` per executed command.
- `src/access-intent/bash/bash-path-resolver.ts` and `program.ts`: the primary speller is consumed as today.
- `src/logging/command-redaction.ts`: it reads `inlineShellPayloadNode`, not `executedUnitOf` (grep confirmed `command-enumeration.ts` is the only `src/` importer of `executedUnitOf`).
- `test/handlers/gates/bash-command-metamorphic.test.ts`: its resolvers match `intent.command` only, so spellings change no relation.
- `test/policy/serving-policy.test.ts`: the [#1176] spelling-matched executed deny already pins the serving side.
- `test/service/bash-advisory-check.test.ts`: the advisory path calls the same `resolveBashCommandCheck`.

## Test Impact Analysis

1. **New tests the change enables:** the inner words with rebased offsets become testable on `executedUnitOf` without a parse (step 3); executed-unit argument spellings and `executedUnitSpellings` become enumerator-level facts (steps 4, 5); the gate's spelling-matched relief and tightening behind a wrapper become end-to-end rows over the real resolver.
2. **Tests made redundant:** none; the two `program.test.ts` pins that asserted the absence of spellings are rewritten to assert the right spelling, keeping their intent (the borrow guard stays a borrow guard).
3. **Tests that stay as they are:** the six existing `spellings: [...]` pins in `program.test.ts` and the gate's absolute-path describe, which pin step 2's refactor; the metamorphic "a wrapper never weakens a deny on the command it runs" property; `bash-command.test.ts` "floors an exemption that names no inner command" (line ~555).

The three tests the prototype turned red, all expected flips: `program.test.ts` "spells no argument of the command it runs" and "borrows no spelling from a primary word at the same offsets" (step 4), and `bash-command.test.ts` "an exempt wrapper, by its own text" (step 4, whose `executedCommands` gain a spelling).

## Invariants at risk

| Invariant                                                                                                                                              | Constituency         | Pinned by                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- | ------------------------------------------------------------------------------------------------ |
| Only a `deny` is read from executed units ([#1164]); a spelling can lift one only where it lifts the bare command's (last match wins across spellings) | everyone             | `bash-command.test.ts` executed-deny rows and the absolute-allow-lifts row; metamorphic property |
| A re-parsed word never borrows a primary word's spelling ([#1164] retro)                                                                               | everyone             | step 4's rewritten borrow test (`ls a/b; sudo rm c/d`)                                           |
| An exemption cannot weaken an explicit `deny`/`ask` on the wrapper ([#803], [#963])                                                                    | everyone             | step 5's own-rule-asks row; existing exemption rows                                              |
| A glob, computed word, non-absolute value, and salvaged token are never spelled ([#910], [#875])                                                       | everyone             | step 5's glob row; step 4's salvaged row; existing [#910] rows                                   |
| Forwarded executed commands are child-fixed and read deny-only on the serving node ([#1176])                                                           | parents of subagents | `serving-policy.test.ts`; step 4's updated asking-unit row shows the spelling on the wire        |
| A floored wrapper's result drops `matchedSpelling` ([#910])                                                                                            | prompt readers       | existing "floored wrapper row carries no `matchedSpelling`" test                                 |

No invariant is quantitative.

## TDD Order

1. **`test(pi-permission-system): pin a unit's argument spelling across a hosted redirect`**
   - `program.test.ts`, beside the existing argument-spelling pins: `rm 2>/dev/null builds/x` enumerates as `{ text: "rm builds/x", spellings: ["rm /projects/my-app/builds/x"] }` (compute by hand from the file's `cwd`; the step is a characterization, so it should pass on first run).
   - Guards step 2's splice equivalence at the one gap it found unpinned.
   - Killing mutation: in `gapBetween`, return `""` instead of `" "` where a hosted redirect sat (the text becomes `rmbuilds/x`).
2. **`refactor(pi-permission-system): carry each word's absolute spelling and derive the argument spelling from the words`**
   - `CommandWord.absoluteSpelling?`; `readCommandUnit` records it and returns `{ text, words }`; `argumentSpellingOf` and `spellingsOf` below `makeCommandUnit`, which calls `spellingsOf(text, words, scope.words)`.
   - No new tests: step 1's pin and the existing `spellings` pins in `program.test.ts` and `bash-command.test.ts` must stay green.
   - Re-read the moved derivation against the `code-design` skill before committing.
   - Guarding mutation (confirm it reds step 1's pin): make `argumentSpellingOf` append each spelling instead of splicing at `offset`.
3. **`refactor(pi-permission-system): return the inner command's words with the executed unit`**
   - `executedUnitOf` returns `ExecutedUnit | null`; `makeCommandUnit` reads `?.text`; `wrapper-analysis.test.ts`'s helper and its three direct calls read `.text`.
   - New test in `wrapper-analysis.test.ts`'s `executedUnitOf` describe: `sudo -u root rm a/b` returns words `rm` at offset 0 and `a/b` at offset 3 (each a full `CommandWord` from the file's `words` helper, rebased), and `bash -c 'rm a/b'` returns `words: []`.
   - Killing mutation: in `rebase`, drop `- origin` (offsets stay those of the whole unit; the text is unchanged, so only the new test reds).
4. **`fix(pi-permission-system)!: a bash deny written with an absolute path reaches the command a wrapper runs`**
   - `executedScope(scope, words)` with the inner-word speller; `executedCommandUnitsOf(text, scope, words)`; `makeCommandUnit` passes `executed.words`.
   - `program.test.ts`, the `"a wrapper unit's executed command units"` describe:
     - flip "spells no argument of the command it runs" to `executedCommandUnits: [{ text: "rm builds/x", spellings: ["rm /projects/my-app/builds/x"] }]` and rename it to what it now claims;
     - rewrite "borrows no spelling from a primary word at the same offsets" to assert `rm c/d` carries `["rm /projects/my-app/c/d"]`, keeping its comment's reason;
     - add `sudo timeout 5 rm builds/x` (nested peel), `bash -c 'rm builds/x'` (no spelling on the payload's unit), and a salvaged wrapper over the shape `cat <<'MSG' 2>&1 | sudo rm builds/x\nmsg\nMSG` from the salvage describe (line ~2097), asserting the salvaged copy's executed unit carries no `spellings` — run it and compute the expected value from the enumerator's rules, do not paste output.
   - `bash-command.test.ts`, `"a rule written with an absolute path"` describe, under `{"*":"allow","rm /tmp/agent-builds/*":"deny"}` after `cd /tmp &&`:
     - `sudo rm agent-builds/x`, `xargs rm agent-builds/x`, `time rm agent-builds/x` → `deny`, `matchedPattern: "rm /tmp/agent-builds/*"`, `command` the wrapper unit's text, `matchedSpelling: "rm /tmp/agent-builds/x"`;
     - `bash -c 'rm agent-builds/x'` → `ask`, `<opaque-bash-wrapper>` (the refusal).
   - Update "an exempt wrapper, by its own text" (line ~1411): its `executedCommands` gain ``spellings: [`rm ${cwd}/builds/x`]``.
   - Docs: `architecture.md` `command-enumeration.ts` entry's speller clause, `configuration.md` wrapper-deny example, `subagent-integration.md` line ~154, the package skill's producer bullet, and the `src/` doc comments listed under Module-Level Changes.
   - Killing mutations:
     - make `executedScope` ignore `words` (no speller): kills every positive row in both files;
     - give the re-parse `scope.speller` instead of the inner-word speller: kills the rewritten borrow test (`rm c/d` would read `a/b`'s spelling);
     - key the inner-word speller on `offset` alone, dropping the end: no planned test is predicted to die, so record the outcome as a finding either way.
   - Footer: `BREAKING CHANGE: a bash rule written against an absolute path now matches the command a wrapper runs (sudo, xargs, time, find -exec, …); under a deny on that path, such a wrapped command is denied where it was allowed or prompted.`
5. **`fix(pi-permission-system)!: time, timeout, nice, stdbuf, and setsid match the command they run in its absolute-path spelling`**
   - `BashCommand.executedUnitSpellings`, `UnitFacts` field, `makeUnit` rung, `makeCommandUnit` stamp; `WrapperAllow.innerSpellings`, `wrapperAllowOf`, `resolveWrapperUnit`.
   - `program.test.ts`, a new `describe("a wrapper unit's executed unit spellings")`:
     - `time rm builds/x` → `["rm /projects/my-app/builds/x"]`;
     - `time rm 'a b/c'` → `["rm /projects/my-app/a b/c"]`;
     - `sudo ~/bin/x` → `[join(homedir(), "bin/x")]` (the home spelling; compute as the file already does);
     - `time rm x` and `bash -c 'rm builds/x'` → the key is absent (`toStrictEqual` on the unit, or `toBeUndefined` on the field).
   - `bash-command.test.ts`, same describe, after `cd /tmp &&`:
     - `{"*":"allow","rm /tmp/agent-builds/*":"ask"}` + `time rm agent-builds/x` → `ask`, `matchedPattern: "rm /tmp/agent-builds/*"`, `floorExemption: "execution-modifier"`, `command: "time rm agent-builds/x"`, `matchedSpelling: "rm /tmp/agent-builds/x"`;
     - `{"*":"allow","rm *":"ask","rm /tmp/agent-builds/*":"allow"}` + `time rm agent-builds/x` → `allow` (parity with the bare command's existing row);
     - refusals under that same policy: `sudo rm agent-builds/x` → `ask`, `<indirection-bash-wrapper>`; `time rm agent-builds/*` → `ask`, `rm *`;
     - `{"*":"ask","rm /tmp/agent-builds/*":"allow"}` + `time rm agent-builds/x` → `ask` on `*` (the wrapper's own `ask` is never relieved).
   - Docs: `architecture.md` `bash-command.ts` and `command-enumeration.ts` entries, `configuration.md`'s absolute-spelling paragraph.
   - Killing mutations:
     - in `wrapperAllowOf`, set `innerSpellings: []`: kills the `ask` and relief rows, and leaves step 4's deny rows green (they decide in the deny walk);
     - in `makeCommandUnit`, stamp `executedUnitSpellings: undefined`: kills the enumerator rows and the gate's `ask`/relief rows;
     - in `spellingsOf`'s call for the executed unit, pass the unit's `words` instead of `executed.words`: kills the enumerator rows (the splice offsets are the unit's, not the inner text's).
   - Footer: `BREAKING CHANGE: a command behind time, timeout, nice, stdbuf, or setsid is now matched in the same absolute-path spelling as the bare command, so an ask or allow written against an absolute path decides it as it decides the bare command.`

The pre-completion review runs after step 5 (the `pre-completion` skill).

## Risks and Mitigations

- **A re-parse whose tree differs from the inner words' layout** (a heredoc or redirect collapsed to one space inside the peeled slice): the speller keys on the inner text's own offsets, which are the re-parse's source, so a node either sits exactly on a peeled word's span or gets nothing; a mismatch can only drop a spelling (the pre-change behavior), never attach a wrong one.
  Step 4's borrow test pins the wrong-attachment direction.
- **Non-ASCII arguments**: measured that node indices are UTF-16 code units, matching the string offsets the words carry; step 5's quoted row exercises a multi-character gap, and the risk is the same drop-only failure if a future parser changed index units.
- **Relief (A) wider than the bare command**: the inner spelling is built only from words the primary speller resolved, and only an `allow` on the wrapper reaches it; step 5's refusal rows pin each input listed under Design Overview.
  Correction from implementation: the primary speller resolved the wrapper's arguments, not the bare command's, and the two differ.
  The command's name (`./deploy.sh`, or a bare name naming an entry in the working directory) took an absolute spelling the bare command never has; `asBareCommand` drops it, folded into step 5.
  So does every word of a command run in another directory than the one its words were resolved against (`ExecutedUnit.runsInAnotherDirectory`: `find -execdir`/`-okdir`, `fd -C`/`--base-directory`), or handed to a shell or a template (`ExecutedUnit.runsOpaqueCommandLine`: `parallel`, `rush`, `rust-parallel`, `watch`), also folded into step 5.
  A pattern-first command's pattern is the other such word, accepted as a residual and pinned by an `it.fails` row ([#1186], operator decision).
- **A forwarded request grows**: each executed command may now carry one spelling; the schema bounds the tree at `MAX_UNWRAP_DEPTH` and `spellings` already exists, so no reader changes.
- **The `matchedSpelling`/`command` pairing on an inner-rule result** reads as "matched as `rm /tmp/agent-builds/x`" beside the wrapper text; the deny path already presents the same pairing, so the prompt's `matched as` line is consistent across both.

## Open Questions

- None blocking.
  Whether [#1182] should forward `executedUnitSpellings` is that issue's design question.

[#452]: https://github.com/gotgenes/pi-packages/issues/452
[#712]: https://github.com/gotgenes/pi-packages/issues/712
[#803]: https://github.com/gotgenes/pi-packages/issues/803
[#875]: https://github.com/gotgenes/pi-packages/issues/875
[#910]: https://github.com/gotgenes/pi-packages/issues/910
[#963]: https://github.com/gotgenes/pi-packages/issues/963
[#1164]: https://github.com/gotgenes/pi-packages/issues/1164
[#1176]: https://github.com/gotgenes/pi-packages/issues/1176
[#1177]: https://github.com/gotgenes/pi-packages/issues/1177
[#1181]: https://github.com/gotgenes/pi-packages/issues/1181
[#1182]: https://github.com/gotgenes/pi-packages/issues/1182
[#1186]: https://github.com/gotgenes/pi-packages/issues/1186
