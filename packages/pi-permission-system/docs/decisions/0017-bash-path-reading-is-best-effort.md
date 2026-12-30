---
status: accepted
date: 2026-12-30
---

# 0017 — Reading paths from bash text is best-effort, and frozen until a sandbox replaces it

## Status

Accepted.
This record replaces the decision in [ADR 0009](0009-bash-path-projection-completeness-contract.md), which is superseded.
It carries the decision on proposal P4 of the [complexity review](../architecture/complexity-review.md), made on 2026-12-27.
No check changes with it: every command is decided as it was before.

## Context

ADR 0009 promised that a path written in one of its listed forms reaches the `path` and `external_directory` rules wherever it appears in a command.
A gap inside that list was a bug, and a gap outside it was an accepted residual.

The promise is not true, and closing gaps has not made it true.
The record collected eleven amendments, and the fixes kept turning up further gaps.
At the time of this record, `rm -rf $HOME` gets past an `external_directory` deny that `rm -rf "$HOME"` hits ([#1209]), and `cat /et\c/passwd` gets past a `path` deny on `/etc/passwd` ([#1234]).

Two groups read the promise and were misled by it.
Users read it as protection they have.
Agents read it as an invariant and filed an issue for every violation.

A program that reads command text cannot know what the command will do.
A shell expands variables, runs substitutions, and starts other programs that open files of their own.
Only something that sits under the command, such as an operating system sandbox, sees every file it opens.
Issue [#892] is where that is worked out.

### What today's gate does with irreversible commands

The ordinary spellings of commands that destroy data were run through the gate before this record was accepted.

The real extension was loaded with a real config file, and `bash` calls were sent to its `tool_call` handler, on macOS at commit `566499099`.
The command list was written by hand, so it is not a census.
The gate is deterministic, so each command ran once per policy.
Six commands that stay inside the working tree served as the control, and all were allowed.

Under `{"*": "allow", "external_directory": "deny"}`:

| Kind                                     | Denied                                                                                       | Allowed                                                                                    |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `rm` naming a path                       | `~`, `~/old`, `/`, `/*`, `..`, `"$HOME"`, `$HOME/old`, `~/{old,older}`, `~/"My Files"`       | `$HOME` and `${HOME}` ([#1209]); `"${HOME:?}/old"`; `~root`                                |
| `rm` after a `cd`                        | `cd ~`, `cd`, `cd ..`, `cd /tmp`, `cd ../other`, a subshell, `pushd ..`                      | `cd "$(git rev-parse --show-toplevel)/.." && rm -rf other`                                 |
| `find … -delete`, `-exec rm`, `xargs rm` | `~`, `"$HOME"`, `/`, `..`, `../other`                                                        | `find $HOME … -delete` ([#1209])                                                           |
| `git -C`, `git clean`, `reset --hard`    | `~/other`, `../other`, and after `cd ../other`                                               | `git -C $HOME clean -fdx` ([#1209])                                                        |
| Overwriting a file                       | `>`, `tee`, `cp`, `mv`, `truncate`, `sed -i`, `shred`, `rsync --delete`, `tar -C`            | the same with a bare `$HOME` ([#1209])                                                     |
| Disks                                    | `mkfs.ext4 /dev/sda1`, `cat x > /dev/sda`, `wipefs`                                          | every `dd of=` ([#1244]); `diskutil … disk2`, which names no path                          |
| Variables and substitutions              | a loop over literal paths, `for d in ~/old; do rm -rf "$d"; done`                            | `D=~/old; rm -rf "$D"`; `"$TMPDIR/foo"`; `"$(dirname "$PWD")"`; `for d in $HOME` ([#1209]) |
| Inside another program                   | `sudo rm -rf ~/old`; `bash -c` and `eval` ask                                                | `python3 -c`, a heredoc fed to an interpreter, a script file, `make clean`                 |

Under rules that name single paths, `rm -rf ~/My\ Files` is also allowed past a deny on `~/My Files` ([#1245]).

The common spellings are caught.
Three of the misses are ordinary spellings with the path written in the command, and each has an open issue: [#1209], [#1244], and [#1245].
Almost all the others are paths the command does not spell out.

A second script read one operator's session files, holding 97,936 distinct `bash` commands, much of it work on this package.
Among its `rm`-like commands, 1,552 name a path that is relative, absolute, or home-relative.
A variable set in the same command holds the path in 96 more, and a bare `$HOME`, an escaped space, or a `dd of=` appears in none.

## Decision

### 1. Reading paths from bash text is best-effort

The package reads the common ways a command names a path, and checks those paths against the `path` and `external_directory` rules.
That catches ordinary mistakes.
It does not confine a command, and a rule over bash text is not a boundary.

Three things ADR 0009 said are withdrawn:

- its list of forms as a guarantee;
- positional invariance as a guarantee: that a path is found wherever in the command it stands;
- the triage rule that a gap inside that list is a bug.

A path given to a file tool (`read`, `write`, `edit`, and the like) is not affected.
There the path is an argument of the call, not something read out of text.

### 2. New ways of reading paths are frozen

A gap is a path the package misses, or a word it takes for a path that is not one.
A gap in reading a path from bash text is fixed only when one of these holds:

1. An outside user reported it, whoever filed the issue.
2. It lets through irreversible loss outside the working tree, in a spelling a cooperative model would ordinarily write, and the path is written in the command itself.

Every other gap is a known limit.
It gets an entry in [`docs/known-limits.md`](../known-limits.md), which is edited in place, and no issue.

The terms of the second condition:

- **Irreversible loss** is deleting or overwriting a file or a disk: `rm`, `find -delete`, `git clean`, `rsync --delete`, `shred`, `dd`, `mkfs`, a truncating redirect, or `mv`, `cp`, or `tee` over an existing file.
  A read is not, and neither is a change of mode or owner.
  A remote effect, such as `git push --force` or a dropped database, is not either; command rules decide those.
- **A spelling a cooperative model would ordinarily write** is one it uses to get work done, not one built to get past a rule.
  A reproduction that uses `rm` does not qualify by itself: `rm -rf /et\c` is not an ordinary spelling.
- **Written in the command itself** means literal text, `~`, `$HOME`, or `$PWD` at the point of use.
  A value held by another variable, a substitution, or a script is not, and neither is a form with an operator, such as `"${HOME:?}/old"`.
  A path with a wildcard or braces is not either, although `rm -rf ~/ol*` is an ordinary spelling: the shell works out the names, and for a wildcard it reads the disk to do it.

The last clause keeps out variable tracking.
`D=~/old; rm -rf "$D"` is an ordinary way to write a deletion, so without the clause the condition would admit following a variable from its assignment to its use, which ADR 0009 declined and this record still declines.

How often a gap appears in real traffic does not admit it, for the same reason.

Issue [#1210] (`cd -P /etc && cat ./passwd`) meets neither condition and is fixed anyway, once, because the fix is small and fails safe.

### 3. The freeze covers paths only

Which command a wrapper runs, what a command rule matches, and when a prompt appears are outside it.
A sandbox can say which files a command may reach.
It cannot say whether `git push --force` should run, so that work does not wait for one.

A change that stops checking a path the package checks today is a regression, not a gap, and the freeze does not excuse it.

### 4. What stays from ADR 0009

These decisions are still in force.
ADR 0009 holds the reasoning and the measurements behind them, and still describes how the code works.

- Whether a word is a path is decided without looking at the rules.
  A bare word is a candidate when it names an existing file or directory.
- The rules then decide what happens to a candidate.
  One that no explicit `path` rule matches is left unrestricted by that surface, so the universal `"*"` does not prompt for every word.
- `HOME` and `PWD` are the only variables resolved, and only while the command does not reassign them.
  Adding a third amends this record.
- `PATTERN_FIRST_COMMANDS` is the only built-in table used to tell which of a command's arguments are paths, within the bounds ADR 0009 gives it.
- A word that cannot be proven safe is not turned into an `ask`.
- When the code does read a word, it leans toward checking it.
  A judge or a human can dismiss a needless ask, and nobody sees a path that was dropped.

Positional invariance stays as behavior: the code still looks for a path in every position it does today, without promising to find it.
Source comments that cite ADR 0009 for that, or for the closed set of variables, describe the code correctly and now rest on this section.

## Rejected alternatives

- **Keep the promise and keep closing gaps.**
  Eleven amendments are the evidence against it.
- **Keep the promise and shorten its list of forms.**
  A shorter list is still a claim about every position and quoting style in a shell command, which is the part that keeps failing.
- **Ask whenever a command holds something the package cannot read.**
  ADR 0009 measured one version of this at 7% of commands.
  Prompts at that rate get approved without being read.
- **Fix whatever appears often in real traffic.**
  It admits variable tracking first, which is the largest piece of work and still misses a path a script holds.
- **Remove path reading from bash until there is a sandbox.**
  The measurement above shows it catches the common spellings of the most destructive commands.

## Consequences

- Users lose a written promise and no protection.
  The README, the threat model, and `docs/configuration.md` say what a bash path rule does not catch.
- Without a sandbox, these checks are all there is between an allowed `bash` call and the user's files.
- Some real gaps stay open on purpose.
  Each is listed, with a rule to write where one helps.
- An issue about a gap that meets neither condition is closed with a link to the list.
- The freeze is repeated where gaps are filed and reviewed: the `roadmap-fit` skill, the package skill, and the `pre-completion-reviewer`.
- When a listed gap is fixed, its entry leaves the list in the same change.

## What reopens this

The freeze ends when [#892] ships something that decides which files a command may reach.
If [#892] is declined, the freeze has no end, and this decision has to be made again.

[#892]: https://github.com/gotgenes/pi-packages/issues/892
[#1209]: https://github.com/gotgenes/pi-packages/issues/1209
[#1210]: https://github.com/gotgenes/pi-packages/issues/1210
[#1234]: https://github.com/gotgenes/pi-packages/issues/1234
[#1244]: https://github.com/gotgenes/pi-packages/issues/1244
[#1245]: https://github.com/gotgenes/pi-packages/issues/1245
