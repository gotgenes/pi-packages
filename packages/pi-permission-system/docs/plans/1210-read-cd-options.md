---
issue: 1210
issue_title: "pi-permission-system: `cd -P /etc` resolves later relative paths against a directory named `-P`"
---

# Read the options a `cd` is given

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap lists this issue as out of its scope (operator decision), so it belongs to no batch.

## Problem Statement

`cd /etc && cat ./passwd` is denied by a `path` deny on `/etc/passwd`, and `cd -P /etc && cat ./passwd` runs.
The option is taken for the directory, so `./passwd` is looked up as `/projects/my-app/-P/passwd`.
The directory still counts as known, so the fallback for a `cd` that cannot be worked out does not apply either.
`external_directory` sees `/etc` and misses `/etc/passwd`.

The trigger is `cdOperand` in `bash-path-resolver.ts`: it skips a bare `--` and returns the next argument, whatever it is.

[ADR 0017] froze reading further forms of path from bash text.
This issue meets neither of its conditions and is fixed anyway, once, "because the fix is small and fails safe" (§2).
Both halves of that sentence bound this plan.

## Goals

- After `cd` with `-L`, `-P`, or `-e`, alone, repeated, clustered, or quoted, later relative paths are looked up where they are after the same `cd` without the option.
- After `cd` with any other word that starts with `-`, the directory is unknown.
- After `--`, the next argument is the directory, as today: `cd -- -P` names a directory `-P`.
- Not breaking: `fix(pi-permission-system):`.
  No logged command changes, and the operator chose an ordinary `fix:` for the two closest precedents ([#1209], 2 logged commands changed, and [#1230], 2 decisions).

## Non-Goals

- **`cd \-P /etc`**, which still reads as a directory named `\-P`.
  A backslash inside a path is a listed known limit.
- **`cd -- "-"`**, which goes to the previous directory in bash and still reads as a directory named `-`.
  It is as it was, and the freeze covers it.
- **`cd -P link/..`**, where `-P` follows the link before the `..`.
  The extension removes the `..` first, as it does for every path; the known limit "A symlink followed by `..`" covers it.
- **A `cd` that fails.**
  A `cd` that is followed is still taken to succeed, which is also a listed limit.
- **`cd` behind `command` or `builtin`, and `pushd`.**
  Neither is followed today.
- **Splitting `literalTextOf`**, which is over the complexity limits already.
  The change calls it and does not edit it.

## Background

- `foldCd` turns a `cd` command into the directory in force after it: a known one, or `UNKNOWN_BASE`.
- `cdOperand` finds the argument `cd` moves to, skipping assignments, redirects, a bare `--`, and the `$` of `$"…"`.
- `literalTextOf` reads an argument without its quotes, and returns `null` when it holds an expansion or is a lone `-`.
- `settledTarget` handles a target that is not literal.
  It already refuses a value that starts with `-`, which is why `cd -"P"` and `cd -` leave the directory unknown.
- The package skill says a listed known limit loses its entry in the change that fixes it.

### What bash accepts

Measured by running each form in bash 3.2.57 (macOS `/bin/bash`) and bash 5.3.20, with stdout and the exit status discarded in favor of `$PWD`.

| Form                                               | 3.2                  | 5.3                  |
| -------------------------------------------------- | -------------------- | -------------------- |
| `-P`, `-L`, `-PL`, `-LP`, `-P -L`, `"-P"`, `-P --` | moves to `/etc`      | moves to `/etc`      |
| `-e`, `-Pe`, `-eP`                                 | fails, does not move | moves to `/etc`      |
| `-@`, `-P@`, `-x`, `-Px`, `-P/etc`, `--help`, `-1` | fails, does not move | fails, does not move |
| `-P` and `-P --` with no directory                 | moves to home        | moves to home        |
| `"-"`                                              | not measured         | previous directory   |
| `-- -P`, `-- --`                                   | a directory so named | a directory so named |

The 3.2 run had no usable previous directory, so its answer for `cd "-"` says nothing.

`-e` is read as an option although 3.2 rejects it.
Under `&&` the later command then does not run, and under `;` it is a `cd` that fails, which is a listed limit.
Leaving `-e` out would keep this issue's defect for `cd -Pe /etc` on every newer bash.

`-@` leaves the directory unknown: where a platform supports it, `cd -@` shows a file's extended attributes as a directory, so later paths are not beneath the one named.

## Design Overview

The loop that finds the argument splits in two: one function lists the arguments, and one reads them.

```typescript
/** What a `cd` is told: where to go, or an option that hides it. */
type CdArgument =
  | { readonly kind: "operand"; readonly operand: TSNode | null }
  | { readonly kind: "unread-option" };

function cdArgument(commandNode: TSNode): CdArgument {
  const words = cdArguments(commandNode);
  for (const [index, word] of words.entries()) {
    const text = literalTextOf(word);
    if (text === "--") {
      return { kind: "operand", operand: words[index + 1] ?? null };
    }
    if (!text?.startsWith("-")) return { kind: "operand", operand: word };
    if (!CD_OPTIONS.test(text)) return { kind: "unread-option" };
  }
  return { kind: "operand", operand: null };
}

/** `-L`, `-P`, and `-e`, alone or clustered. */
const CD_OPTIONS = /^-[LPe]+$/;
```

`foldCd` gains one line and is otherwise unchanged:

```typescript
const argument = cdArgument(commandNode);
if (argument.kind === "unread-option") return UNKNOWN_BASE;
const { operand } = argument;
```

- `cdArguments(commandNode): TSNode[]` holds the four skips `cdOperand` does today.
- A `null` operand still means the home directory, so `cd -P` alone goes home.
- An argument `literalTextOf` cannot read (`-$X`, `$OPT`, a lone `-`, `-"P"`) is returned as the operand, and `settledTarget` leaves the directory unknown, as today.
- Reading the option through `literalTextOf` also makes a quoted `"--"` end the options and a quoted `"-"` unknown, which is how bash treats them.
- `settledTarget` still checks the source text before trusting a home target, so `cd -P - 2>/dev/null`, whose `-` the grammar drops, stays unknown.

### How the evidence was produced

A prototype of the code above was measured through the real `BashProgram.parse` and removed.
The commands are synthetic; the logged ones are real.
The gate is deterministic, so each command ran once per tree, with the unchanged source as the control.

| Input                                                                                                  | Result                                                                                             |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `cd -P /etc && cat ./passwd`, also with `-L` and `-Pe`, under a `path` deny on `/etc/passwd`           | allowed before, denied after; external paths go from `/etc` to `/etc` and `/etc/passwd`            |
| 3,840 commands: 30 option spellings, 16 targets, 4 later commands, joined by `&&` and by `;`           | every accepted option without a redirect beside it gives the same paths and decisions as no option |
| The same, for options not accepted                                                                     | 96 of 128 commands per option report a path under an unknown directory, the same count as `cd $O`  |
| Plain `cd`, `cd --`, `cd -- -P`, `cd $O`, `cd -`, `cd \-P`                                             | unchanged                                                                                          |
| 98,678 distinct commands from this machine's session files, searched for a `cd` followed by a `-` word | the only form in ordinary use is `cd -`, which does not change                                     |

The two spellings with a redirect beside the option also report `/dev/null`, so they were not compared with the plain command; step 2 has a row for one.

A deny was lost in 26 of the 3,840, all one shape: `cd -P sub/deep`, then `cat ../../n`, under `external_directory: deny`.
That file is inside the working directory, and the same command without `-P` is allowed today.

The gate decisions were measured on a first version of the prototype, written as one loop.
The version above gave the same external paths and rule candidates for all 3,840, and the gates decide from those.

## Module-Level Changes

- `packages/pi-permission-system/src/access-intent/bash/bash-path-resolver.ts`
  - `cdOperand` becomes `cdArgument`, with the `CdArgument` type and `CD_OPTIONS`.
  - `cdArguments` is new, below it.
  - `foldCd` handles `unread-option`, and its comment says which options are skipped and which leave the directory unknown.
- `packages/pi-permission-system/test/access-intent/bash/program-external-accesses.test.ts`: new rows.
- `packages/pi-permission-system/test/handlers/gates/bash-effect-invariants.test.ts`: the gate rows.
- `packages/pi-permission-system/docs/known-limits.md`: the `cd -P /etc` entry and its `[#1210]` definition go.
- `packages/pi-permission-system/docs/configuration.md`: the list under "What the bash projection resolves" says that `-L`, `-P`, and `-e` are read, and the paragraph on an unknown directory says that any other option causes one.

Predicted unchanged:

- `docs/decisions/0017-bash-path-reading-is-best-effort.md`: "fixed anyway, once" stays true, and the record is not edited per fix.
- `docs/decisions/0009-bash-path-projection-completeness-contract.md`: superseded, and it names no option.
- `docs/architecture/roadmap.md`: its line on this issue records an operator decision, and [#1209] left its own alone.
- `docs/architecture/architecture.md`: it names neither function.
- `src/path/path-normalizer.ts` and the `workdir` seed: they take a directory, not a `cd` command, so a `workdir` named `-P` still is one.
- `src/access-intent/bash/command-effects.ts`: it names `cd` as a command that touches no file, and reads no argument.

## Test Impact Analysis

1. The two functions are private to the module and are tested through `BashProgram`, like the code they replace.
2. No existing test becomes redundant, and none changes: the full suite (7,957 tests) passed with the prototype in place.
3. The redirect rows and the `$"…"` rows in `program-external-accesses.test.ts` stay as they are.
   They pin the skips that move into `cdArguments`.

## Invariants at risk

| Invariant                                                                  | Pinned by                                                                                                 |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A redirect is not `cd`'s argument, wherever it sits                        | "folds a cd whose target follows its redirect" and its two neighbors                                      |
| `cd $"/etc"` folds to the string it holds ([#1083])                        | "a cd to a locale-translated string"                                                                      |
| A target the source does not settle leaves the directory unknown ([#1083]) | "a target the source does not settle keeps the directory unknown", including `cd -"P"` and `cd -- - 2>&1` |
| `cd -- --` names a directory `--`                                          | "folds a directory named like the end of the options"                                                     |

All are in `program-external-accesses.test.ts` and drive the real parser.
The first two were checked by deleting each skip at its new place in `cdArguments`: three and two tests failed.

## TDD Order

1. **`refactor(pi-permission-system): list a cd's arguments before reading them (#1210)`**

   Move the null, prefix, redirect, and `$"…"` skips from `cdOperand` into `cdArguments`, below it.
   `cdOperand` keeps only the `--` rule: the second argument when the first is a bare `--` word, else the first.
   The `optionsEnded` flag goes.

   It prepares step 2.
   With the option branches added to today's loop, the function reaches cognitive complexity 19, and `fallow audit --staged` in the pre-commit hook rejects the commit (measured).
   With the loop split, the finished change passes it.
   The existing suite is the check, with the two deletions under Invariants at risk as its mutations.

2. **`fix(pi-permission-system): resolve paths after cd -P and cd -L where the shell reads them (#1210)`**

   Write the tests outside-in, see them fail, then change `cdOperand` to `cdArgument` and add the line in `foldCd`.

   - `bash-effect-invariants.test.ts`, a new describe:
     - `cd -P /etc && cat ./passwd` and the same with `-L` are denied by a `path` deny on `/etc/passwd`, and by an `external_directory` deny on `/etc/passwd`.
     - `cd -P sub/deep && cat ../../n` is allowed under `external_directory: deny`.
   - `program-external-accesses.test.ts`:
     - A new describe for a `cd` given an option, inside "effective working directory projection".
       After `-P`, `-L`, `-e`, `-PL`, `-P -L`, `"-P"`, `-P --`, `"--"`, and `2>/dev/null -P`, `cd … /etc && cat ./passwd` reports `/etc` and `/etc/passwd`.
     - In "a cd to the home directory": `cd -P` joins the "traversal out of home" rows, and `cd -P ~/work` the "traversal beneath home" rows.
     - In "a target the source does not settle keeps the directory unknown": `-x sub`, `-Px sub`, `-@ sub`, `--help`, `-P/etc`, `"-"`, `-P -`, and `-P - 2>/dev/null`.
     - "folds a directory named like the end of the options" becomes a table: `--`, `-P`, and `-x` after `--`.

   Three rows pass before the change and are pins: the three after `--`.

   Killing mutations, each run through the prototype against the `program-external-accesses` rows above:

   | Mutation                                                    | Turned red                                                    |
   | ----------------------------------------------------------- | ------------------------------------------------------------- |
   | `CD_OPTIONS` to `/^-[LP]$/`                                 | `-e` and `-PL`                                                |
   | `CD_OPTIONS` to `/^-[LPe]/`                                 | `-Px sub` and `-P/etc`                                        |
   | Return `unread-option` without testing `CD_OPTIONS`         | every accepted option but `"--"`, and both home rows          |
   | Delete the `CD_OPTIONS` line                                | the unknown rows, but not `-P -` or `-P - 2>/dev/null`        |
   | `continue` in place of the return at `--`                   | the three rows after `--`                                     |
   | `word.text` in place of `literalTextOf(word)`               | `"-P"`, `"--"`, and `"-"`                                     |

   `-P -` and `-P - 2>/dev/null` survive the fourth mutation by design: `settledTarget` is what refuses them.
   The gate rows are not covered by this table; run the third mutation against them, which must turn the four denies red.

3. **`docs(pi-permission-system): drop the cd -P gap from the known limits (#1210)`**

   `docs/known-limits.md` and `docs/configuration.md`, as listed.

After step 3, try it once in a real Pi session with only this package loaded, a scratch working directory, and a scratch file outside it under a `path` deny.
Run `cd -P <dir> && cat ./<file>` and, as the control, the same with a file the deny does not name.

## Risks and Mitigations

- **A path checked today is no longer checked**, which ADR 0017 §3 calls a regression.
  The sweep found one shape that loses a deny, and there the old decision was wrong.
- **An allow rule now covers more.**
  `cd -P /tmp && rm builds/x` is matched as `rm /tmp/builds/x` too, so an allow on that path applies.
  It is what the same command without `-P` does, and it is given only after an option in `CD_OPTIONS`; after any other, the argument gets no absolute spelling.
- **A `cd` with an option bash rejects now leaves the directory unknown**, so a later `../x` is flagged.
  No logged command has one.

## Open Questions

None.

[ADR 0017]: ../decisions/0017-bash-path-reading-is-best-effort.md
[#1083]: https://github.com/gotgenes/pi-packages/issues/1083
[#1209]: https://github.com/gotgenes/pi-packages/issues/1209
[#1230]: https://github.com/gotgenes/pi-packages/issues/1230
