---
issue: 1209
issue_title: "pi-permission-system: an unquoted `$HOME` that is a whole argument reaches no path gate"
---

# Read an unquoted `$HOME` that is a whole argument

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap lists this issue as out of its scope (operator decision), so it belongs to no batch.
[#1210] is the next item in the same lane and does not need to ship with it.

## Problem Statement

With `{"*": "allow", "external_directory": "deny"}` and a cwd outside home, `rm -rf "$HOME"` is denied and `rm -rf $HOME` runs.
No path gate is consulted for the unquoted spelling, in any position: an operand, a redirect target, a `for` word, a `case` subject.
A `path` rule that denies `~` misses it the same way.

The trigger is the parse.
`tree-sitter-bash` gives a lone unquoted `$HOME` the type `simple_expansion`, and `${HOME}` the type `expansion`.
Every collector in `token-collection.ts` asks whether a node's type is in `ARG_NODE_TYPES` before reading its text, and neither type is.
`"$HOME"` is a `string` and `$HOME/x` a `concatenation`, and both are in the set.

[ADR 0017] froze reading further forms of path from bash text.
This issue meets its second condition: irreversible loss outside the working tree, in an ordinary spelling, with the path written in the command.
The newest triage lists it as one of the exceptions that go ahead.

## Goals

- `$HOME`, `${HOME}`, `$PWD`, and `${PWD}` reach the path gates as a whole unquoted argument exactly as their quoted spellings do.
- A reference the source does not settle (`$DIR`, `${HOME:-/tmp}`, or a `HOME` the program reassigns) stays unread.
- Not breaking: `fix(pi-permission-system):`, decided by the operator with the measured effect in view.

## Non-Goals

- **Widening `ARG_NODE_TYPES`.**
  `command-redaction.ts` reads it for a different question, and an unresolvable `$opt` must stay outside it.
- **`cd -P /etc`** ([#1210]), **`dd if=` and `of=`** ([#1244]), which includes `dd of=$HOME`, and **an escaped space** ([#1245]).
  Each has its own issue.
- **Following a variable from its assignment** (`D=$HOME; rm -rf "$D"`), and any other variable name.
  ADR 0017 §4 declines both.
- **Exempting commands that touch no file.**
  `echo $HOME` is now read as naming the home directory, as `echo "$HOME"` already is.
- **Word splitting.**
  A home directory whose path holds a space is read whole, where bash splits an unquoted `$HOME` into two words.
  `$HOME/x` is already read that way.

## Background

- `WordReader` (`node-text.ts`) reads argument nodes as one program's shell expands them.
  Its `text` already resolves a bare `$HOME`, and its `isComputed` already answers whether a reference resolves, including after a reassignment.
- `ShellVariables` holds the closed set `HOME` and `PWD`, and which of them the program rebinds.
  `PWD` resolves to the marker `.`, which the resolver places at the directory in force there.
- `ARG_NODE_TYPES` is checked at seven sites in `token-collection.ts`: one each in the redirect, statement-operand, embedded-option, and pattern-first collectors, and three in the generic one.
- `commandArgumentWords` in the same file does not filter on it, so option guards already see `$HOME` and do not change.
- The package skill says a listed known limit loses its entry in the change that fixes it.

## Design Overview

### One question for the collectors

`WordReader` gains a predicate, because it holds both facts the answer depends on: the node types it can read, and the variables the program leaves alone.

```typescript
/**
 * Whether the node is an argument whose text a path can be read from: a
 * literal or quoted word, or a bare reference that resolves (`$HOME`).
 *
 * Constraint: a bare reference that does not resolve (`$opt`) answers false.
 * The collectors still count it as a word, but there is no text to read.
 */
isReadableArgument(node: TSNode): boolean {
  return (
    ARG_NODE_TYPES.has(node.type) ||
    (VARIABLE_EXPANSION_TYPES.has(node.type) && !this.isComputed(node))
  );
}
```

A collector asks it and reads the text from the same object:

```typescript
if (words.isReadableArgument(child)) {
  tokens.push(wholeArgumentToken(child, words.text(child), operand));
}
```

No collector learns about variables, and no classifier gains a `$HOME` branch.
Every collector already receives the `WordReader`, so no parameter or import edge is added.

### What each collector does with it

- **Generic, redirect, `for`, and `case`** read the reference as they read the quoted spelling.
  `echo x > $HOME` takes the `redirect-destination` role, because its target is not computed.
- **Pattern-first** still spends a pattern slot on it: `grep $HOME f` reads only `f`, as today.
  After the pattern it is an operand, and after `-f` it is the script file.
- **`sed -i $HOME /etc/hosts`** changes for the better.
  Today `-i` swallows `$HOME` as its suffix and `/etc/hosts` is then skipped as the script, so a write target reaches no gate.
  With the change `$HOME` is the script and `/etc/hosts` is read, as with `"$HOME"`.
- **`$PWD`** also gains an absolute spelling on the `bash` surface, so `ls $PWD` is matched as `ls /projects/app` too.
  `ls "$PWD"` already is.
- **`cd $HOME`** now reports the home directory itself, as `cd ~` and `cd "$HOME"` do.

### How the evidence was produced

A prototype of this predicate was swapped into the seven sites, measured through the real `BashProgram.parse`, and removed.
The gate is deterministic, so each command ran once per tree, with `main` as the control.

| Input                                                                     | Real or synthetic | Result                                                                                         |
| ------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------- |
| 41 command shapes, each with four references, unquoted against quoted     | synthetic         | all 164 pairs give the same external paths and rule candidates; 126 differ on `main`           |
| The same shapes with `$DIR`, `$OPT`, and `${HOME:-/x}`                    | synthetic         | all 123 unchanged from `main`                                                                  |
| The quoted spellings                                                      | synthetic         | none changed from `main`                                                                       |
| 99,804 distinct commands from this machine's session files and review log | real              | 2 change, each gaining the home directory: `echo $HOME`, and a Python heredoc salvaged as bash |
| `rm -rf $HOME` through both path gates over a real `PermissionManager`    | synthetic         | `external_directory` and `path` both deny                                                      |

Only the 530 of those commands that mention `$HOME`, `${HOME}`, `$PWD`, or `${PWD}` were parsed, since no other command can reach the new clause.
The full suite had one failure with the prototype in place, which step 3 updates.

## Module-Level Changes

- `packages/pi-permission-system/src/access-intent/bash/node-text.ts`: `WordReader.isReadableArgument`.
- `packages/pi-permission-system/src/access-intent/bash/token-collection.ts`
  - The generic collector branches once instead of three times.
  - All sites ask `words.isReadableArgument`, and the `ARG_NODE_TYPES` import goes.
  - Comments that name `ARG_NODE_TYPES` (`collectStatementOperandTokens`, `commandArgumentWords`, `collectPatternCommandTokens`) are reworded.
- `packages/pi-permission-system/src/access-intent/bash/redirect-analysis.ts`: the comment on `DESCRIPTOR_NODE_TYPES` names the set the collector filters on; reworded, no code change.
- Tests, under `packages/pi-permission-system/test/`:
  - `access-intent/bash/node-text.test.ts`, `access-intent/bash/token-collection.test.ts`, `access-intent/bash/program-external-accesses.test.ts`, and `handlers/gates/bash-effect-invariants.test.ts`.
  - `access-intent/bash/redirect-analysis.test.ts`: the comment on its transcribed `DESCRIPTOR_NODE_TYPES`.
- `packages/pi-permission-system/docs/known-limits.md`: the `rm -rf $HOME` entry and its `[#1209]` definition go.
- `packages/pi-permission-system/docs/configuration.md`
  - The quoting sentence covers a bare `$HOME` as well as `$HOME/x`.
  - The variables bullet says the reference is read whole or as a prefix.

Predicted unchanged:

- `src/logging/command-redaction.ts` and `test/access-intent/bash/redirect-analysis.test.ts`'s own use of `ARG_NODE_TYPES`: the exported set does not change.
- `src/access-intent/bash/bash-path-resolver.ts`: it reads tokens, and a `HOME` the program rebinds is still filtered there.
- `src/access-intent/bash/command-enumeration.ts`: it reads argument spellings, whose shape does not change.
- `docs/architecture/architecture.md`: it says a plain reference is resolved at token collection, which becomes true of the bare form.
- `docs/decisions/0017-bash-path-reading-is-best-effort.md`: its table is dated "at the time of this record".
- `.pi/skills/package-pi-permission-system/SKILL.md`: it already forbids a `$HOME` branch in a classifier, and this adds none.

## Test Impact Analysis

1. `isReadableArgument` can be tested as a value over real parses, including a reassigned `HOME`, which the collector tests cannot reach because they share a reader that rebinds nothing.
2. No existing test becomes redundant.
3. The tests that keep an unresolvable reference out of the token list (`grep -A $N`, `grep $PATTERN`, `grep -e $X`) stay as they are; they guard the other half of the predicate.

## Invariants at risk

| Invariant                                                                              | Pinned by                                                                                                                                               |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A computed word spends the pattern slot or flag value it fills ([#823])                | `token-collection.test.ts` "a consumed flag argument, whatever node type it is" and "a pattern positional the parser does not type as an argument"      |
| A program that rebinds `HOME` or `PWD` projects nothing from it ([#995])               | `program-external-accesses.test.ts` "a program that reassigns HOME or PWD"; step 3 adds the bare spelling                                               |
| A substitution hosted in an argument is searched for its own commands ([#741], [#945]) | `token-collection.test.ts` "an execution hosted in a quoted argument" and "a command hosted in a prefix position"; step 1 edits this code               |
| An operand withdrawn from `find`'s read claim stays withdrawn                          | `program-external-accesses.test.ts` "withdraws find's read claim…"; `commandArgumentWords` is untouched                                                 |

These tests drive the real parser.

## TDD Order

1. **`refactor(pi-permission-system): branch once on whether a word is an argument (#1209)`**

   In `collectGenericCommandTokens`, replace the three `ARG_NODE_TYPES` checks with one guard: a child outside the set is recursed into and skipped.
   The hosted-execution search, the command-name skip, and the push follow in today's order.
   It prepares step 2, which would otherwise swap three checks that must agree.
   Reword the comment that says the recursion is "trailing".
   The existing suite is the check.

2. **`refactor(pi-permission-system): ask the word reader which arguments can be read (#1209)`**

   Add `isReadableArgument` returning `ARG_NODE_TYPES.has(node.type)`, and route every site in `token-collection.ts` through it.
   Reword the comments listed under Module-Level Changes.
   It leaves step 3's source change as one clause.
   The existing suite is the check.

3. **`fix(pi-permission-system): check an unquoted $HOME against the path rules (#1209)`**

   Write the tests outside-in, see them fail, then add the `VARIABLE_EXPANSION_TYPES` clause.

   - `bash-effect-invariants.test.ts`: `rm -rf $HOME` and `rm -rf ${HOME}` are denied by `external_directory: deny`, and by a `path` deny on `~`; `rm -rf $DIR` is not.
   - `program-external-accesses.test.ts`:
     - `ls $HOME` and `ls ${HOME}` report the home directory.
     - `cd /etc && ls $PWD` reports only `/etc`, now marked `not-verbatim`, and `cd "$D" && ls $PWD` reports nothing external.
     - `HOME=/etc; ls $HOME` reports nothing.
     - `cd $HOME && cat id_rsa` moves out of its shared `it.each` and now reports the home directory ahead of the file.
   - `token-collection.test.ts`, with the helper each describe already has:
     - generic: `ls $HOME`, `ls ${HOME}`, `ls $PWD` (as `.`), `ls 2>/dev/null $HOME`; nothing for `ls $DIR` or `ls ${HOME:-/tmp}`.
     - redirect: `echo x > $HOME` is a `redirect-destination`; `echo x > $DIR` contributes no token for `$DIR`.
     - statements: `for d in $HOME` and `case $HOME in` read it; `for d in $DIRS` does not.
     - pattern-first: `grep pat $HOME` reads it; `grep $HOME /etc/passwd` reads only the file; `grep -f $HOME /etc/passwd` reads both; `sed -i $HOME /etc/hosts` reads `/etc/hosts`; `grep pat $DIR` reads nothing.
   - `node-text.test.ts`: `isReadableArgument` is true for a word, `"$HOME"`, `$HOME`, and `${PWD}`.
     It is false for `$DIR`, `${HOME:-/tmp}`, `$(cmd)`, `3`, and `$HOME` after `HOME=/tmp;`.

   Killing mutations.
   All but the third were run through the prototype, with rows for the collectors and both gates, and each killed what is listed.

   | Mutation                                                                                | Must turn red                                                             |
   | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
   | Replace the new clause with `false`                                                     | every row that expects `$HOME` or `$PWD` to be read, and both gate denies |
   | Drop `&& !this.isComputed(node)`                                                        | the `$DIR`, `$DIRS`, and `${HOME:-/tmp}` rows                             |
   | The same mutation, against `node-text.test.ts`                                          | the reassigned `HOME` row                                                 |
   | `child.type !== "simple_expansion" &&` ahead of the predicate in the redirect collector | the redirect row                                                          |
   | The same in the statement collector                                                     | the `for` and `case` rows                                                 |
   | The same in the pattern-first collector                                                 | `grep pat $HOME` and `grep -f $HOME …`                                    |
   | The same in the generic collector                                                       | the `ls $HOME` and `ls $PWD` rows, and the `rm -rf $HOME` gate denies     |

   Two expected survivors:

   - Dropping `isComputed` leaves the `HOME=/etc; ls $HOME` row in `program-external-accesses.test.ts` green, because the resolver filters a rebound home too.
   - The embedded-option site cannot be pinned, because a home directory never reads as `--opt=value`.

4. **`docs(pi-permission-system): drop the bare $HOME gap from the known limits (#1209)`**

   `docs/known-limits.md` and `docs/configuration.md`, as listed.
   Run `ls $HOME` and `ls "$HOME"` through the gate before writing that they are treated alike.

After step 4:

- Re-run the unquoted-against-quoted comparison and the logged commands against the real change, since the prototype's numbers do not cover steps 1 and 2.
- Try it once in a real Pi session with only this package loaded, `external_directory` denied, and a scratch cwd.
  Use `ls $HOME`, never a destructive command.

## Risks and Mitigations

- **A harmless mention of `$HOME` is now denied or asked about**, such as `echo $HOME`.
  This is one command in the 99,804 measured, and the quoted spelling is already treated this way.
- **The change stops reading something read today**, which ADR 0017 §3 calls a regression.
  No command in either sweep lost a path.
- **`$PWD` gains a `bash` spelling, which an allow rule could match.**
  It is the directory the shell is in, and the quoted form is matched the same way.
  With a cwd that holds a space, the spelling is one word where bash passes two, as `$PWD/x` already is.
- **A fused word is split by the grammar** (`ls $HOME\ x`), so the home directory is reported where bash reads another name.
  That is one path too many rather than one missed, and the entry carries `not-verbatim`, so nothing is relieved by it.

## Open Questions

None.

[ADR 0017]: ../decisions/0017-bash-path-reading-is-best-effort.md
[#741]: https://github.com/gotgenes/pi-packages/issues/741
[#823]: https://github.com/gotgenes/pi-packages/issues/823
[#945]: https://github.com/gotgenes/pi-packages/issues/945
[#995]: https://github.com/gotgenes/pi-packages/issues/995
[#1210]: https://github.com/gotgenes/pi-packages/issues/1210
[#1244]: https://github.com/gotgenes/pi-packages/issues/1244
[#1245]: https://github.com/gotgenes/pi-packages/issues/1245
