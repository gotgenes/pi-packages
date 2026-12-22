---
issue: 1083
issue_title: "`cd ~/…` leaves the effective directory unknown and resolves later tokens against the cwd"
---

# A `cd` to the home directory moves the effective directory

## Release Recommendation

**Release:** ship independently

The roadmap's sweep list records this issue as out of scope for Phase 16 and worked from the triage lane, so it belongs to no batch.
It is a breaking fix and carries its own major.

## Problem Statement

A user runs `cd ~/.config/pi/agent/npm && sh ../../patches/reapply-all.sh` from `~/.config`, with a rule allowing `~/.config/*`.
The shell runs `~/.config/pi/patches/reapply-all.sh`, which the rule covers.
The prompt asks about `/home/patches/reapply-all.sh` instead, a path that does not exist and that no rule of theirs can match.

The projection treats a `cd` whose target starts with `~` as a move to an unknown directory.
A later relative path is then guessed against the session's working directory, or not projected at all when it is spelled `./x` or as a bare name.
So the same defect raises false asks and misses real files.

The trigger is in `cdLiteralTarget` and `literalTextOf` (`src/access-intent/bash/bash-path-resolver.ts`): a word starting with `~` returns `null`, an expansion returns `null`, and `foldCd` turns `null` into `UNKNOWN_BASE`.

## Goals

- `cd ~`, `cd ~/…`, `cd $HOME`, `cd $HOME/…` (quoted or not, `${HOME}` included), and a bare `cd` move the effective directory to where the shell goes.
- A target whose value the source does not settle stays unknown, as it is today.
- This is a **breaking** change: it alters which paths existing rules see, so commands that ran silently can now ask or be denied.
  It ships as `fix(pi-permission-system)!:` with a `BREAKING CHANGE:` footer, a classification the operator made at PR review.

## Non-Goals

- **Carrying the directory through every construct** ([#1181]).
  The walk loses the directory in control-flow bodies, substitutions, functions, and later pipeline stages.
  The operator agreed to land this fix first and widen [#1181] to one recursive walk that carries shell state.
- **An absolute or relative target the shell rewrites** (`cd /abs/a/\.\./..`, `cd a/{..,b}`): it folds as spelled today and keeps doing so.
  Recorded in [#1181].
- **Reporting the directory a bare `cd` enters**: `cd && ls` still runs no gate, because there is no argument to project.
  Recorded in [#1181].
- **An unquoted `$HOME` that is a whole argument** ([#1209]): `cd $HOME` folds, but the `$HOME` argument itself stays unprojected.
- **`cd -P /etc`** ([#1210]): a `cd` holding an option still reads the option as its target.
- **`$PWD` in a `cd` target**: it stays unknown.
  No logged command uses one, and `$PWD` resolves to the marker `.`, which is not the text the shell receives.
- **`~user`, `~+`, `~-`, and `cd -`** stay unknown.
- PR [#1084] is the reference for this change, not its merge target.

## Background

- `BashPathResolver.foldCd` computes the directory after a command.
  `UNKNOWN_BASE` is its fail-safe answer: a `../x` is flagged against the session cwd, and rule candidates keep only their literal text ([#393]).
- `literalTextOf` reads a target it can take as written, and passes escapes, globs, and braces through as text.
- `WordReader.argWord` (`node-text.ts`) already answers whether a word's value is known: `computed` is true for an escape, a glob, a brace expansion, an unresolvable variable, a `HOME` the program rebinds, and any node type it does not recognize.
- `ShellVariables.spellHomeAtStart` (`shell-variable-expansion.ts`) spells a leading `~`, `$HOME`, or `${HOME}` as the home directory with the rest verbatim, and answers nothing once the program rebinds `HOME`.
- `docs/decisions/0009-bash-path-projection-completeness-contract.md` lists the literal `cd` fold among its guarantees, so this change amends it.
- The package skill requires a change that narrows an ask to list the inputs it must refuse; the table under "What stays unknown" is that list.

## Design Overview

### How the evidence was produced

- **Logged commands.**
  Every distinct `command` in this machine's live review log (11,554), parsed by the real `BashProgram` with this repository's root as the cwd, on `main` and on a prototype of this design.
- **Edge cases.**
  Hand-written commands through the same `BashProgram`, on both trees.
  These are synthetic: they probe the refusals and do not claim frequency.
- **Shell behavior.**
  `/bin/bash` 3.2.57, which Pi runs on macOS, and bash 5.3.20, run in a temporary home directory.
- The prototype is not committed; the implementing session re-measures the logged commands against its own tree.

### Reading the target

`cdLiteralTarget` splits into finding the operand and reading it.

```typescript
private foldCd(commandNode: TSNode, base: EffectiveBase): EffectiveBase {
  if (extractCommandName(commandNode, this.words) !== "cd") return base;
  const operand = cdOperand(commandNode);
  if (operand === null) return this.bareCdBase;
  const target = literalTextOf(operand) ?? exactOperand(operand, this.words);
  if (target === null) return UNKNOWN_BASE;
  return this.deriveBaseFromCdTarget(base, target);
}

function exactOperand(node: TSNode, words: WordReader): string | null {
  const value = words.exactValue(node);
  return value === undefined || value.startsWith("-") ? null : value;
}
```

`literalTextOf` does not change.
The new reading is consulted only where the old one answered "unknown", so a target that folds today folds the same way.
The single exception is `cd $ /etc`, described under "A bare `cd`".

`WordReader.exactValue(node): string | undefined` answers the string the program receives, or nothing unless the source and the startup home settle it.

```typescript
exactValue(node: TSNode): string | undefined {
  const reader = new WordReader(this.variables.withPwdUnresolved());
  const { value, computed } = reader.argWord(node);
  if (computed) return undefined;
  const lead = leadingUnquotedText(node);
  if (!lead.startsWith("~")) return value;
  if (node.text !== "~" && !lead.startsWith("~/")) return undefined;
  return this.variables.spellHomeAtStart(value);
}
```

- `ShellVariables.withPwdUnresolved()` returns the same variables with `PWD` added to the names it will not resolve.
  Without it `"$PWD-old"` would read `.-old`, a directory inside the cwd.
  Its doc comment says the set then holds a name the program did not rebind.
- The doc comment on `exactValue` contrasts it with `ArgWord.value`, which keeps `~` as written even when `computed` is false.
- Both methods land with their first caller: `fallow dead-code` rejects an unused class member.

### What stays unknown

Each row was run through the prototype, which kept `main`'s flag on a following `../x`.

| Target                                                                                  | Why                                                                     |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `~root/x`, `~root/"x"`, `~+/"x"`, `~-/"x"`                                              | not read from `HOME`                                                    |
| `~{root,x}`                                                                             | bash 3.2 enters the first alternative                                   |
| `~"work"`, `~"/work"`, `~""`, `~$HOME`, `~\/work`                                       | bash does not expand the tilde                                          |
| `~/a\ b`, `~/a*`, `~/dev/proj/{../../..,x}`, `~/dev/proj/\.\./\.\.`, `~/dev/proj/.?/.?` | the shell rewrites the word, and may leave the directory the text names |
| `$PWD`, `"$PWD-old"`, `$HOME$PWD`                                                       | `.` is a marker, not the value                                          |
| `${HOME:-/tmp}/x`                                                                       | an operator                                                             |
| `-`, `-"P"`                                                                             | an option or the previous directory                                     |
| any home spelling once the program rebinds `HOME`                                       | the value is not tracked                                                |

The PR review accepted folding `cd ~/my\ dir` and keeping the backslash in the path.
This plan refuses it instead: with a cwd under home, folding `~/dev/proj/\.\./\.\.` silences a `../secret` that `main` flags.
Both bash versions leave the directory there, and 3.2 does for the brace and `.?` forms.
The cost is 4 of the 11,554 logged commands, all `cd ~/Library/Application\ Support/…`, which keep today's behavior.
The quoted spelling (`cd ~/"my dir"`) folds.

### A bare `cd`

A bare `cd` is read from finding no operand, so a lost operand must not look like one.
Two shapes that lose it are refused, and both were confirmed on the prototype:

- **A failed parse.**
  In `cd <> /dev/null /etc`, the grammar leaves `/etc` on the redirect.
- **A lone `$`.**
  In `cd $`, the operand is an unnamed node, which the operand loop skips today.

The base a bare `cd` moves to is one named, readonly value, built in the constructor.
The `redirected_statement` arm withdraws it when its statement did not parse.

```typescript
case "redirected_statement": {
  const after = this.walkCurrentShellSequence(node, base, out);
  return after === this.bareCdBase && parseUnresolvedWithin(node)
    ? UNKNOWN_BASE
    : after;
}
```

The identity check limits the withdrawal to a bare `cd`: `cd /etc <> f` folds as it does today.
`cdOperand` counts an unnamed child as an operand, and neither reader accepts it.
So `cd $ /etc` changes from `/etc` to unknown, which is right: bash enters a directory named `$`.

### Consequences to state, not fix

- **The fold assumes the `cd` succeeds.**
  With a cwd of `~/dev/proj`, `cd ~/dev/proj/missing; cat ../secret` is flagged on `main` and silent afterwards, while the shell reads `~/dev/secret`.
  `cd missing; …` and the absolute spelling are already silent on `main`.
  The ADR amendment records it, and [#1181] carries it as a case.
- **A few spellings outside the agreed list also fold**, because their value is exact: `cd 2024`, `cd "x"~y`, `cd ""~/x` (a directory named `~`), and `cd /mnt$HOME`.
  All were unknown, and each now names the directory the shell enters.
- **An unquoted `$HOME` with a space in it** splits into two words in bash.
  The projection reads it whole, as it already does for every other argument.
- On win32, `os.homedir()` is a drive path, which `interpretBashCdTarget` accepts as absolute.

### Measured effect

Over the 11,554 logged commands, `main` against the prototype:

| Slice             | Commands that change                            |
| ----------------- | ----------------------------------------------- |
| External paths    | 457 (453 gain a path, 7 lose one, some do both) |
| Rule candidates   | 633                                             |
| Command spellings | 609                                             |

The external-path counts equal PR [#1084]'s.
A gained path is the token resolved from the home directory the `cd` named.
Every path the seven commands lost was a guess against the cwd.

## Module-Level Changes

- `packages/pi-permission-system/src/access-intent/bash/bash-path-resolver.ts`
  - `cdLiteralTarget` becomes `cdOperand`; `exactOperand` is new; `foldCd` composes them.
  - `bareCdBase` is a readonly field assigned in the constructor body, since it reads the injected collaborators.
  - `redirected_statement` gets its own arm; `parseUnresolvedWithin` is imported from `./parse-health`, which imports only the `TSNode` type.
  - `ARG_NODE_TYPES` is no longer imported here; `token-collection.ts` and `command-redaction.ts` still use it.
  - Comments on `EffectiveBase`, `foldCd`, and the operand readers list what folds and what does not.
  - The `default` arm's comment says the walk "never under-flags", which is false: `cd a/b && echo $(cd /etc && cat ../secret)` projects nothing for `/secret`.
    It becomes a statement of what the arm does, citing [#1181].
- `packages/pi-permission-system/src/access-intent/bash/node-text.ts`: `WordReader.exactValue`.
- `packages/pi-permission-system/src/access-intent/bash/shell-variable-expansion.ts`: `ShellVariables.withPwdUnresolved`.
- Tests: `program-external-accesses.test.ts`, `program.test.ts`, `node-text.test.ts`, `shell-variable-expansion.test.ts`, and `bash-path-resolver.test.ts` under `test/access-intent/bash/`, and `test/handlers/gates/self-protection.test.ts`.
- `packages/pi-permission-system/docs/decisions/0009-bash-path-projection-completeness-contract.md`: a dated amendment, the `amended:` date and the Status line, and the effective-working-directory guarantee.
- `packages/pi-permission-system/docs/configuration.md`
  - The self-protection list uses `cd ~/.pi/agent/agents && echo x > a.md` as a write it cannot see; that write is now protected, so the example becomes `cd "$DIR" && echo x > a.md`.
  - "Some arguments get no absolute spelling" lists a bare `cd`; it is removed, and a home target the shell rewrites is added.
  - "What the bash projection resolves" names the home spellings, and the paragraph after it names what stays unknown.
- `packages/pi-permission-system/docs/architecture/architecture.md`: the `node-text.ts`, `shell-variable-expansion.ts`, and `bash-path-resolver.ts` entries.

Predicted unchanged:

- `src/path/path-normalizer.ts`: `interpretBashCdTarget` already accepts an absolute or drive path.
- `src/access-intent/bash/command-enumeration.ts`: it reads the resolver's argument spellings, whose shape does not change.
- `src/path/protected-paths.ts`: its comment speaks of a non-literal `cd`, which still exists.
- `docs/troubleshooting.md`, `README.md`, the config schema, and `.pi/skills/package-pi-permission-system/SKILL.md`: none describes a home-prefixed `cd` target.

## Test Impact Analysis

1. `exactValue` makes the reading testable as a value, without a program or a working directory.
2. No existing test becomes redundant.
3. Three tests use `cd ~/x` as their example of a non-literal `cd` and must move to `cd "$DIR"`.
   Only the traversal one fails after the change; the other two would stay green while testing a known base.
   With the prototype in place the full suite had exactly that one failure.

## Invariants at risk

| Invariant                                                       | Pinned by                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A non-literal `cd` makes the base unknown ([#393])              | `program-external-accesses.test.ts` "flags relative paths conservatively after a non-literal cd" and "treats `cd -` as an unknown effective directory"; `program.test.ts` "keeps a $PWD token literal-only after a non-literal cd" |
| A program that rebinds `HOME` projects nothing from it ([#995]) | `program-external-accesses.test.ts` `a program that reassigns HOME or PWD`; the rebinding rows step 4 adds                                                                                                                         |
| A salvaged region is walked under the unknown base ([#875])     | `walkForCandidates(salvaged, UNKNOWN_BASE, …)` is untouched, and a `cd` inside a region still folds only within it                                                                                                                 |
| A list folds across a redirect-then-pipe ([#454])               | `program-external-accesses.test.ts` "folds a leading current-shell cd across a redirect-then-pipe"                                                                                                                                 |
| A target that folds today folds the same way                    | the `effective working directory projection` and `a leading cd` describes, plus the re-measured logged commands                                                                                                                    |

These tests drive the real parser and resolver.
`program-external-accesses.test.ts` mocks only `realpathSync`, to the identity.

## TDD Order

Every commit from step 3 on carries, as its last paragraph:

```text
Co-authored-by: Saúl Nogueras <susensio@gmail.com>
```

Reference the PR as `Refs #1084`, never with a closing keyword.

1. **Re-point the three "non-literal cd" tests at `cd "$DIR"`.**
   Friction removed: two of them would otherwise stay green under a claim that is no longer true.

   - `program-external-accesses.test.ts` "does not flag a revision range after a non-literal cd" expects `[]`.
   - `program-external-accesses.test.ts` "flags a whole-segment traversal inside a longer token after a non-literal cd" expects `["/projects/b"]`.
   - `program.test.ts` "does not make a revision range a rule candidate after an unknown cd" expects no candidates.

   All three expected values pass on `main`.
   Commit: `test(pi-permission-system): use an unresolvable target where a test needs an unknown directory (#1083)`

2. **Hoist one read-an-argument helper in `node-text.test.ts`.**
   Friction removed: `argumentIsComputed`, `argWordOf`, and `argWordAfter` each repeat parse, find the argument, read, and delete, and `exactValue`'s tests would add a fourth copy.
   The helper takes the program text and a read callback, runs it before `tree.delete()`, and builds its reader from `ShellVariables.scan`.
   Commit: `test(pi-permission-system): share one argument reader across the node-text tests (#1083)`

3. **Separate finding a `cd`'s operand from reading it.**
   Friction removed: the fix would otherwise mix this split and a guard removal with new behavior.
   `cdLiteralTarget` becomes `cdOperand`, and `foldCd` calls `literalTextOf` on the result.
   The `ARG_NODE_TYPES` guard goes: `literalTextOf` handles exactly those four types and answers `null` for the rest.
   The skip of unnamed children stays in this step.
   The existing suite is the check.
   Commit: `refactor(pi-permission-system): find a cd's operand before reading it (#1083)`

4. **Fold a home target.**
   Work from the outside in.

   Red, in `program-external-accesses.test.ts` with `externalValuesOf`:

   - Each spelling reaches `<home>/notes.txt` for `cd … && cat ../notes.txt`: `~/work`, `~/"work"`, `$HOME/work`, `"$HOME/work"`, `"${HOME}/work"`, `$HOME"/work"`, `-- ~/work`, `2>/dev/null ~/work`.
   - `~`, `$HOME`, `"$HOME"`, `${HOME}`, `cd`, `cd --`, and `cd 2>/dev/null` reach the home directory's parent for `../n`.
   - Every row of "What stays unknown" keeps `/projects/n`.
   - `HOME=/tmp; cd ~/w`, `HOME=/tmp cd`, `HOME=/tmp; cd "$HOME/w"`, and `HOME=/tmp; cd $HOME` keep `/projects/n`.
   - With a cwd of `<home>/dev/proj`, the brace, escaped, and `.?/.?` targets keep `<home>/dev/secret` for `../secret`.
   - `cd <> /dev/null /etc`, `cd <> /dev/null`, `true && cd <> /dev/null /etc`, `cd $`, and `cd $ /etc` keep `/projects/n`.
   - `cd 2024 && cat ../n` projects nothing.
   - In the win32 describe, with `HOME` stubbed to `C:\Users\me`, `~/work` and `"$HOME/work"` reach `c:\users\me\n`.
   - With `HOME` stubbed to a temporary directory holding `id_rsa`, `cd ~ && cat ./id_rsa`, `cd && cat id_rsa`, and `cd $HOME && cat id_rsa` project the file.
     A `./x` that names nothing on disk is not an external candidate even after an absolute `cd`, so this test needs a real file.

   Red, elsewhere:

   - `program.test.ts`: after `cd ~/x`, the candidate for `src/a.ts` leads with its absolute path.
   - `bash-path-resolver.test.ts`: `cd ~/x && rm a/b` spells the argument as `<home>/x/a/b`.
   - `self-protection.test.ts`, `a shell`: with `HOME` stubbed to the temporary root, `cd ~/agent/agents && echo x > a.md` and `cd "$HOME/agent" && echo x > agents/a.md` ask.
   - `node-text.test.ts`: `exactValue` as a value, one row per outcome.
   - `shell-variable-expansion.test.ts`: `withPwdUnresolved` resolves `$HOME`, not `$PWD`, and keeps an existing rebinding.

   Killing mutations, each run against the prototype with the outcome shown:

   | Mutation                                                  | Turns red                                                                          |
   | --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
   | `foldCd` reads `literalTextOf(operand)` alone             | every folding spelling, win32, self-protection, candidate, and spelling rows       |
   | `if (operand === null) return UNKNOWN_BASE`               | the bare `cd` rows                                                                 |
   | the `redirected_statement` arm returns `after`            | the three `<>` rows                                                                |
   | `cdOperand` skips unnamed children again                  | `cd $`, `cd $ /etc`                                                                |
   | `exactOperand` returns `value ?? null`                    | `-`, `-"P"`                                                                        |
   | `exactValue` drops `if (computed) return undefined`       | the brace, escape, glob, `$PWD`, and operator rows, and the `$HOME` rebinding rows |
   | `exactValue` drops the lone-tilde refusal                 | `~"/work"`, `~""`, `~$HOME`                                                        |
   | `exactValue` returns `value` for a leading tilde          | every `~` spelling, folding or refused                                             |
   | `exactValue` uses `this` instead of the `PWD`-less reader | `"$PWD-old"`, `${PWD}x`, `$HOME$PWD`                                               |
   | `withPwdUnresolved` returns a set holding only `PWD`      | the `$HOME` rebinding rows                                                         |

   Write the body to a file and commit with `-F`.
   Subject: `fix(pi-permission-system)!: resolve paths after a cd to the home directory where the shell reads them (#1083)`

   ```text
   BREAKING CHANGE: After `cd ~`, `cd ~/x`, `cd $HOME/x`, or a bare `cd`,
   relative paths are now matched where the shell reads them, under the home
   directory. A command that ran silently can now ask or be denied by a `path`,
   `external_directory`, or `bash` rule that names the real path, and a write
   into Pi's agent directory after such a `cd` now asks. To keep such a command
   running, allow the path it really reaches, for example
   `"external_directory": { "~/work/*": "allow" }`.
   ```

5. **Document it.**
   The ADR 0009 amendment, `docs/configuration.md`, and the three architecture entries, as listed under Module-Level Changes.
   The amendment records the refusals, the failed-`cd` consequence, and [#1181] as where the rest goes.
   Do not repeat PR [#1084]'s claim that `cd ~ && cat ./notes.txt` now names the file: it does so only when the file exists.
   Commit: `docs(pi-permission-system): describe a cd to the home directory (#1083)`

6. **Check it for real; no commit.**
   Re-measure the logged commands on `main` and on the finished tree, and compare the full output for each command rather than the counts.
   Expect the table under "Measured effect", within what the log has grown by.
   Then run the issue's reproduction in an isolated Pi session, as the package skill's live-check recipe describes, with an absolute-path control.

At ship time, thank `@Susensio` by name and close PR [#1084] with the implementing SHAs.

## Risks and Mitigations

- **A refused spelling is missing from the list.**
  `argWord` answers `computed` for any node type it does not know, so a new shape stays unknown rather than folding.
- **A bare `cd` is read where an operand was lost some other way.**
  Probing 33 `cd` spellings found three, which bounds what was looked for, not what exists.
  Two are refused.
  The third is a target that is only an escaped space: the grammar drops the word without an error, so it reads as a bare `cd` where bash enters a directory named with a space.
  It is accepted, since nothing in the tree shows it.
  The unknown base is what a statement that failed to parse gets, and such a statement is also floored to `ask` on the `bash` surface.
- **The failed-`cd` consequence silences a flag.**
  It makes the home spelling behave as the relative and absolute ones already do, and it is recorded rather than hidden.
- **Users see new asks.**
  The change is marked breaking, and the footer names the rule that restores a command.
- **The code is short-lived.**
  [#1181] would absorb `foldCd`; `exactValue` and the tests are what it would keep.

## Open Questions

- None for this change.
  How the walk should treat a `cd` that may have failed is [#1181]'s to decide.

[#393]: https://github.com/gotgenes/pi-packages/issues/393
[#454]: https://github.com/gotgenes/pi-packages/issues/454
[#875]: https://github.com/gotgenes/pi-packages/issues/875
[#995]: https://github.com/gotgenes/pi-packages/issues/995
[#1084]: https://github.com/gotgenes/pi-packages/pull/1084
[#1181]: https://github.com/gotgenes/pi-packages/issues/1181
[#1209]: https://github.com/gotgenes/pi-packages/issues/1209
[#1210]: https://github.com/gotgenes/pi-packages/issues/1210
