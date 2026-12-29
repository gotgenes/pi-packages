---
issue: 1240
issue_title: "pi-permission-system: withdraw ADR 0009's completeness guarantee and freeze bash path reading until a sandbox replaces it"
---

# Say that reading paths from bash is best-effort, and freeze it

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap records this issue as out of scope, so it belongs to no batch.
The README and `docs/*.md` ship in the npm package and a `docs:` commit there cuts a patch release, which is how users get the new wording.

## Problem Statement

ADR 0009 promises that a path written in one of its listed forms reaches the `path` and `external_directory` rules wherever it appears in a command.
That is not true today, and following each gap has turned up more of them.
Users read the promise in the README and `docs/configuration.md`, and agents read it as an invariant and file an issue for every violation.

This change withdraws the promise, says plainly what the package does instead, and stops extending how paths are read from bash text until a sandbox ([#892]) can take that job over.

## Goals

- A new record, ADR 0017, replaces ADR 0009's decision, and ADR 0009 is marked superseded.
- The freeze has two conditions, stated precisely enough for an agent to apply.
- Users can read one list of known limits, `docs/known-limits.md`.
- The README, the threat model, and `docs/configuration.md` say that a rule over bash text is not a boundary.
- The freeze is written where gaps are filed and reviewed.
- Seven open issues become known limits and are closed.
- Not breaking: no decision, default, or output changes.
  A written promise is withdrawn, and the operator was told of that classification before planning.

## Non-Goals

- Any change under `src/`, `test/`, or `schemas/`.
- Fixing [#1209] and [#1210], which have their own plans.
- Fixing [#1244] (`dd if=`/`of=`) and [#1245] (an escaped space), filed by this session.
  Both meet the second condition, so each gets its own fix.
- Command rules, prompts, and the wrapper floor.
  The freeze covers paths only (operator decision), so [#1057], [#1065], and [#1187] stay open and wait for the review of proposal P1.
- [#1020] (how a rule is compiled), [#1063] (how wide a session approval is), and [#1182] (forwarding) stay open; none is about reading a path from bash.
- Choosing or building the sandbox ([#892]).
- Rewriting ADR 0009's body, or the source comments, ADRs, and tests that cite it.
  They describe how the code works, which does not change.

## Background

- `docs/decisions/0009-bash-path-projection-completeness-contract.md` holds the promise, the list of accepted gaps, and decisions that are still in force.
- `docs/architecture/complexity-review.md`, P4, carries the operator's terms.
- ADR 0014 is the precedent for superseding: `status: superseded`, a `Status` section naming the successor, and the body left alone.
- `package.json` publishes `docs/*.md` but not `docs/decisions` or `docs/architecture`.
  So `docs/known-limits.md` ships, and it links to a record by its GitHub URL, as `docs/troubleshooting.md` does.
- ADR numbers here are sequential and the last is 0016.
- `docs:` is the commit type for all of this; a comment edit under `src/` would need `refactor:`, and none is planned.

## Design Overview

### What today's gate does with irreversible commands

The issue asks for this measurement before the record is accepted.

**How it was produced.**
A disposable Vitest file booted the real extension through `bootExtension(makeFakePi())` with a real `config.json`, and sent `bash` calls to its `tool_call` handler with no UI, so an ask came back as a block saying approval is required.
`HOME` pointed at a scratch directory holding `old/`, `older/`, `My Files/`, `.bashrc`, `dev/other/`, and the working directory `dev/proj/`.
The command list was written by hand for this plan, so it is not a census; the gate is deterministic, so each ran once per policy.
The control was six commands inside the tree, all allowed.
It ran at `566499099` on macOS and has been deleted.

Under `{"*": "allow", "external_directory": "deny"}`:

| Kind                                  | Denied                                                                                                                                                                              | Allowed                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `rm` naming a path                    | `~`, `~/old`, `~/*`, `/`, `/*`, `..`, `../*`, `"$HOME"`, `$HOME/old`, `"$HOME"/*`, `~/{old,older}`, `../{other,third}`, `~/"My Files"`, `~/My\ Files`, `/bin/rm`, `rmdir`, `unlink` | `$HOME` and `${HOME}` ([#1209]); `"${HOME:?}/old"`; `~root`                      |
| `rm` after a `cd`                     | `cd ~`, `cd`, `cd ..`, `cd /`, `cd /tmp`, `cd ../other`, a subshell, `pushd ..`                                                                                                     | `cd "$(git rev-parse --show-toplevel)/.." && rm -rf other`                       |
| `find … -delete`, `-exec rm`, `xargs` | `~`, `"$HOME"`, `/`, `..`, `../other`                                                                                                                                               | `find $HOME … -delete` ([#1209]); with `-exec` or `xargs`, `$HOME` asks          |
| `git -C`, `git clean`, `reset --hard` | `~/other`, `../other`, and after `cd ../other`                                                                                                                                      | `git -C $HOME clean -fdx` ([#1209])                                              |
| Overwriting                           | `>`, `tee`, `cp`, `mv`, `truncate`, `sed -i`, `shred`, `rsync --delete`, `tar -C`, `unzip -d`                                                                                       | the same with a bare `$HOME` ([#1209])                                           |
| Disks                                 | `mkfs.ext4 /dev/sda1`, `cat x > /dev/sda`, `wipefs`, `diskutil … /dev/disk2`                                                                                                        | **every `dd of=`** ([#1244]); `diskutil … disk2`, which names no path            |
| Variables and substitutions           | `for d in ~/old; do rm -rf "$d"; done` and other loops over literal paths                                                                                                           | `D=~/old; rm -rf "$D"`; `"$TMPDIR/foo"`; `"$(dirname "$PWD")"`; `for d in $HOME` |
| Inside another program                | `sudo rm -rf ~/old`; `bash -c` and `eval` ask                                                                                                                                       | `python3 -c`, a Python heredoc, `node -e`, a script file, `make clean`           |

Under rules that name single paths instead of a catch-all deny, two more things show:

- `rm -rf ~/My\ Files` is allowed although `~/My Files` is denied, and `rm -rf ~/"My Files"` is denied ([#1245]).
- A deny on `~/old/*` does not stop `rm -rf ~` or `rm -rf ~/old`.
  The rule matches the paths beneath a directory, not the directory or its parents.

A second disposable script read the operator's session files: 115,015 `bash` calls, 97,936 distinct commands, 1,695 `rm`-like invocations.

| Spelling of the deleted path                     | Distinct commands |
| ------------------------------------------------ | ----------------- |
| Relative, inside the tree                        | 941               |
| Absolute, `~`, `..`, or `$HOME/x`                | 611               |
| A variable set in the same command               | 96                |
| A loop variable or an environment variable       | 20                |
| A command substitution                           | 4                 |
| `${VAR:?}`                                       | 1                 |
| A bare `$HOME`, an escaped space, any `dd of=…`  | 0                 |

This is one operator's traffic, much of it spent developing this package.

### The two conditions

A gap in reading a path from bash text is fixed only when one holds:

1. An outside user reported it, whoever filed the issue.
2. It lets through irreversible loss outside the working tree, in a spelling a cooperative model would ordinarily write, **and the path is written in the command itself**.

The last clause is new (operator decision).
Without it the condition admits variable tracking, which P4 excludes: `rm -rf "$D"` is how models ordinarily write a deletion, as the 96 commands show.
"Written in the command itself" means literal text, `~`, `$HOME`, or `$PWD` at the point of use, not a value a variable, a substitution, or a script holds.
A form with an operator, such as `"${HOME:?}/old"`, counts as computed and goes on the list; the sessions hold one `${VAR:?}` deletion, of `${TMPDIR:?}`.

The record also defines the other terms:

- **Irreversible loss** is deleting or overwriting a file or a disk: `rm`, `find -delete`, `git clean`, a truncating redirect, `mv`, `cp`, or `tee` over an existing file, `rsync --delete`, `shred`, `dd`, `mkfs`.
- A read is not irreversible loss, and neither is a change of mode or owner.
- A remote effect (`git push --force`, dropping a database) is not outside-the-tree loss in this sense; command rules decide it.
- **A reproduction that uses `rm` does not qualify by itself.**
  The spelling has to be one a cooperative model writes; `rm -rf /et\c` is not.
- Traffic alone does not admit a gap.

[#1210] is a one-time exception, recorded as such.

### What ADR 0017 keeps from ADR 0009

A superseded record's live decisions need a home, because the source, the non-goals table, and ADRs 0007, 0013, and 0016 rely on them.
ADR 0017 restates each in a sentence and points at ADR 0009 for the reasoning:

- A bare word is treated as a path when it names an existing entry; the rules then decide.
- `HOME` and `PWD` are the only variables resolved, and only while the command does not reassign them.
- No per-command argument tables beyond what `PATTERN_FIRST_COMMANDS` holds.
- A word that cannot be proven safe is not turned into an ask.
- When the code does read a word, it leans toward checking it, and a judge can dismiss the surplus.

It withdraws the completeness promise, positional invariance as a promise, and the rule that a gap inside the contract is a bug.

### The list of known limits

`docs/known-limits.md` is one page of short entries: what gets through, one example, and what to write instead when a rule helps.
It is edited in place and carries no history.
Estimated size: about 20 entries in 80 to 100 lines.

It opens with the plain statement, then these sections and entries:

1. **Paths the command does not spell out.**
   - A path held in a variable: `D=~/old; rm -rf "$D"`.
     Suggest `"rm *$*": "ask"` under `bash`, and say it covers `rm` only.
   - A computed path: `rm -rf "$(cat list.txt)"`, `${HOME:-/tmp}/x`, `"${HOME:?}/x"`.
   - A path inside another program: `python3 -c`, a heredoc fed to an interpreter, a script file, `make clean`.
   - Another user's home: `~root/x`.
2. **Paths written in a form that is not read.**
   - A backslash or `$'…'` inside a path: `cat /et\c/passwd` ([#1234]).
   - Braces that produce `..`: `cat {..,y}/z` ([#968]).
   - A glob against a rule naming one file: `cat .e*` and `cat [.]env` past a deny on `.env` ([#822]).
   - A value attached to a short option: `tar -f/tmp/x`.
   - A `name=path` argument: `make PREFIX=/usr/local install`.
3. **Paths that resolve somewhere else.**
   - A symlink followed by `..` ([#1232]).
   - A `..` kept as typed on Windows, or when the working directory is unknown ([#1233]).
   - A `cd` that fails or is skipped: `false && cd build; cat ../x`.
   - A `cd` whose target is computed: `cd "$(git rev-parse --show-toplevel)/.." && rm -rf other`.
   - A new file named by a bare word, on the `path` surface.
4. **How rules behave.**
   - A deny on `~/old/*` covers what is beneath the directory, not `rm -rf ~/old` or `rm -rf ~`.
     Write both `~/old` and `~/old/*`; even then, deleting a parent such as `~` is not covered.
   - Behind a wrapper, the pattern of `sed`, `grep`, and the like is read as a path ([#1186]).
   - A write inside `bash -c` or `eval` to a [self-protected](../configuration.md#self-protection) file gets an ordinary ask, which auto-approve or a judge can answer ([#1200]).
5. **Gaps with an open issue.**
   - Paths: [#1209], [#1210], [#1244], [#1245].
   - Which command a wrapper runs: [#1057], [#1065], [#1187].
   - One line says an entry leaves when its fix ships.

Every example is run through the gate before it is written; "Verification" below says how.

### How a freeze rule reads where it is applied

For the `roadmap-fit` skill, at the end of "Before filing":

```markdown
A gap in how pi-permission-system reads a **path** from bash text is filed only when ADR 0017's freeze admits it: an outside user reported it, or it lets through irreversible loss outside the working tree, spelled as a cooperative model ordinarily would, with the path written in the command itself.
Any other such gap gets an entry in `packages/pi-permission-system/docs/known-limits.md` instead of an issue, and is not added to the change under way.
```

For the `pre-completion-reviewer`, in Step 2 before section 2a:

```markdown
A gap in how pi-permission-system reads a **path** from bash text is reported as a **limit**, never a FAIL, unless ADR 0017's freeze admits it.
Name it for `packages/pi-permission-system/docs/known-limits.md`, and do not ask for a fix in this change.
A path the base ref checked and this change no longer checks is a regression, not a gap: report that as FAIL.
```

The last sentence is an addition to the issue's terms.
Without it the reviewer would wave through a change that breaks a spelling that works today.

## Module-Level Changes

All paths are under `packages/pi-permission-system/` unless they start with `.pi/`.

| File                                                                | Change                                                                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/decisions/0017-bash-path-reading-is-best-effort.md`           | New: status, context, the measurement above, the decision, what it keeps, the two conditions, paths-only scope, consequences, and what reopens it ([#892] declined)                                                       |
| `docs/decisions/0009-bash-path-projection-completeness-contract.md` | `status: superseded`; the `Status` section names ADR 0017 and says the mechanisms described below still describe the code                                                                                                 |
| `docs/known-limits.md`                                              | New                                                                                                                                                                                                                       |
| `docs/configuration.md` § `external_directory` Surface              | The "What it deliberately does not resolve" text keeps its `cd` and `HOME` detail; the "governing record is ADR 0009" sentence becomes a statement that this is best-effort, linking the list and ADR 0017                |
| `docs/configuration.md` § Fail-closed behavior                      | "when in doubt it blocks or prompts, never silently allows" is false for paths; limit it to commands it cannot parse or that hide another command, and link the list                                                      |
| `docs/configuration.md` § Self-protection, § Bash Surface           | The [#1200] and [#1186] issue links become links to the list; the [#1020] link stays, since that issue stays open                                                                                                         |
| `docs/configuration.md` § `path` Surface                            | "are all caught" gains a link to the list                                                                                                                                                                                 |
| `docs/troubleshooting.md` § Threat Model                            | "Unapproved path-bearing tool access" is narrowed: checked for file tools, best-effort for `bash`; a new limitation says a rule over bash text is not a boundary and that without a sandbox these checks are all there is |
| `README.md` § What It Does                                          | "Protects sensitive file patterns" and "Guards external paths" stop promising more than file tools get; "cannot be evaded through a symlink alias" is limited to file tools, given [#1232]                                |
| `README.md` Quick Start text                                        | The `path` paragraph ("protect sensitive files … from every tool at once") gains one sentence on bash and a link                                                                                                          |
| `README.md` § Scope and non-goals                                   | "Hardening the gates against bypass" says where it stops: not reading more forms of paths from bash text; the isolation non-goal gains the no-sandbox sentence                                                            |
| `README.md` § Documentation                                         | A row for `docs/known-limits.md`                                                                                                                                                                                          |
| `docs/glossary.md`                                                  | New "Known limit" entry under Checking; "Judgment" cites ADR 0017                                                                                                                                                         |
| `docs/architecture/architecture.md`                                 | Two non-goal rows move from ADR 0009 to ADR 0017, one row is added (completeness in reading paths from bash text), and the two prose citations and the `access-intent/` table row follow                                  |
| `docs/architecture/complexity-review.md`                            | P4's Status gains the clause on paths written in the command, the paths-only scope, and the two new issues                                                                                                                |
| `docs/architecture/README.md`                                       | The complexity review is no longer "undecided": P4 is decided                                                                                                                                                             |
| `docs/architecture/investigating-a-report.md`                       | A first step under "Reproduce a bypass claim live": for a path read from bash, check the two conditions once it reproduces                                                                                                |
| `.pi/skills/roadmap-fit/SKILL.md`                                   | The paragraph above                                                                                                                                                                                                       |
| `.pi/agents/pre-completion-reviewer.md`                             | The paragraph above, and "limit" in the severity model as non-blocking                                                                                                                                                    |
| `.pi/skills/package-pi-permission-system/SKILL.md`                  | A priorities bullet stating the freeze and where the other priorities stop; the [#1186] mention cites the list; the two "ADR 0009" pointers near the end name ADR 0017 beside it                                          |

Predicted unchanged, each with its reason:

- `src/**` and `test/**`: their ADR 0009 citations point at reasoning that stays in that file, which does not move.
  This includes `bash-path-resolver.ts` ([#822]) and the `it.fails` row for [#1186] in `bash-command.test.ts`, which still documents a real difference.
- `docs/decisions/0007`, `0013`, and `0016`: they cite decisions ADR 0017 keeps.
- `docs/architecture/roadmap.md`: its disposition of this issue is already recorded, and the closed issues' dispositions are history.
- `SECURITY.md`: it already says the package is not a sandbox and keeps rule bypasses public.
- `.pi/prompts/*.md`: every prompt that files an issue already loads `roadmap-fit`.

## Test Impact Analysis

No tests change.
The testable surface is the list's examples and the text of the edited docs.

### Verification

1. **The examples.**
   Rebuild the probe as a disposable `test/` file, using the setup described under "What today's gate does", and run every example in `docs/known-limits.md` through it.
   Each must come out as the page says; delete the file before committing.
   Results already measured in this session, all "allowed" unless noted:

   | Policy beside `"*": "allow"`                           | Command                                                                                                                                                                                                             |
   | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `external_directory: "deny"`                           | `D=~/old; rm -rf "$D"`; `rm -rf "${HOME:?}/old"`; `cat ${HOME:-/tmp}/old/x`; `cat ~root/x`; `cat {..,y}/z`; `tar -f/tmp/x -t` (`tar -f /tmp/x -t` denied); `false && cd build; cat ../x`; `cd build/none; cat ../x` |
   | the same plus `bash: {"*": "allow", "rm *$*": "ask"}`  | `D=~/old; rm -rf "$D"` asks, as do `"$TMPDIR/foo"`, `$(cat list.txt)`, and `"${HOME:?}/old"`                                                                                                                        |
   | `external_directory: {"*": "deny", "~/ok/*": "allow"}` | `cat ~/ok/link/../secret`; `cd ~/ok/link && cat ../secret`; `cat ~/ok/\.\./vault/secret`                                                                                                                            |
   | `path: {"*": "allow", ".env": "deny"}`                 | `cat [.]env`; `cat .e*`; `cat \.env` (`cat .env` denied)                                                                                                                                                            |
   | `path: {"*": "deny", "src/*": "allow"}`                | `cd "$D" && cat src/../secrets/x` (without the `cd`, denied)                                                                                                                                                        |
   | `path: {"*": "allow", "~/old/*": "deny"}`              | `rm -rf ~`; `rm -rf ~/old` (`rm -rf ~/old/cache` denied)                                                                                                                                                            |

   Not yet run: `make PREFIX=/usr/local install`, a new bare file on the `path` surface, and [#1186]'s rule pair written with an absolute working directory.
   The Windows half of [#1233] was measured by its filer and cannot be run here; the page says "on Windows" and no more.

2. **The leftover promises.**
   `rg -n -i 'guarantee|never silently|cannot be evaded|all caught' packages/pi-permission-system/README.md packages/pi-permission-system/docs/*.md`, and read each hit for a claim about bash paths.

3. **The citations.**
   `rg -n '0009' packages/pi-permission-system/docs/*.md packages/pi-permission-system/docs/architecture/architecture.md .pi/skills .pi/agents`, and check that no hit still cites ADR 0009 as the record in force.
   Hits under `package-pi-subagents` name that package's own ADR 0009.

4. **The gates.**
   `pnpm run lint`, and `git diff --stat` showing nothing under `src/` or `test/`.

## Invariants at risk

- **The closed `HOME`/`PWD` set.**
  ADR 0016 and the roadmap step for [#1110] rest on ADR 0009's version of it.
  ADR 0017 restates it, so both still hold.
- **The two non-goals that rest on ADR 0009** (no per-command tables, no blanket ask).
  They move to ADR 0017 with the same meaning.
- **Working spellings keep working.**
  The freeze is about new forms; the existing suites under `test/access-intent/bash/` pin the current ones and are not touched.
  The reviewer paragraph names a lost spelling as a FAIL.

## TDD Order

No TDD cycles.
Build steps, each its own commit:

1. **ADR 0017, and ADR 0009 superseded.**
   Includes the citations in `architecture.md`, `docs/glossary.md`, the package's architecture `README.md`, and the P4 status.
   `docs(pi-permission-system): record that reading paths from bash is best-effort and frozen (#1240)`
2. **The list and the user-facing wording.**
   `docs/known-limits.md`, `README.md`, `docs/configuration.md`, `docs/troubleshooting.md`, after running verification 1.
   `docs(pi-permission-system): say what bash path rules do not catch (#1240)`
3. **The freeze where gaps are filed and reviewed.**
   The two skills, the reviewer, and `investigating-a-report.md`.
   `docs: hold new bash path gaps to the ADR 0017 freeze (#1240)`

The commit subjects in step 2 reach the changelog, so they are written for users.

## Closing the absorbed issues

Done at ship time, once `docs/known-limits.md` is on `main`, with `issue_close` and reason `not_planned`: [#822], [#968], [#1186], [#1200], [#1232], [#1233], [#1234].

Each comment says the gap is now a documented limit, links the page, and names what would reopen it: an outside report, or the sandbox work in [#892].
The comment on [#1234] also says that the escaped space moved to [#1245].

`/ship` closes only its own issue, so the retro's stage notes carry this list to that session.

## Risks and Mitigations

- **The list goes stale when a fix ships.**
  Its last section names the open issues, and the package skill's bullet tells a fix to remove its entry.
- **An agent reads the freeze as permission to ignore bash bugs.**
  Both texts say **path**, both name the conditions, and a lost spelling stays a FAIL.
- **Users read the change as a regression.**
  Every page says nothing about the checks themselves changed, and the limits come with rules to write.
- **`"rm *$*": "ask"` is taken as full cover.**
  The entry says it covers `rm` only; a `find` or `rsync` through a variable still runs.
- **The freeze never ends.**
  ADR 0017 names the one thing that reopens it: [#892] being declined.

## Open Questions

- Whether the wrapper half of bash reading should get a freeze of its own; the review of P1 decides.
- Where [#1244] and [#1245] sit against Phase 16.
  The proposal put to the operator is out of scope for the roadmap, in the triage lane with [#1209] and [#1210].

[#822]: https://github.com/gotgenes/pi-packages/issues/822
[#892]: https://github.com/gotgenes/pi-packages/issues/892
[#968]: https://github.com/gotgenes/pi-packages/issues/968
[#1020]: https://github.com/gotgenes/pi-packages/issues/1020
[#1057]: https://github.com/gotgenes/pi-packages/issues/1057
[#1063]: https://github.com/gotgenes/pi-packages/issues/1063
[#1065]: https://github.com/gotgenes/pi-packages/issues/1065
[#1110]: https://github.com/gotgenes/pi-packages/issues/1110
[#1182]: https://github.com/gotgenes/pi-packages/issues/1182
[#1186]: https://github.com/gotgenes/pi-packages/issues/1186
[#1187]: https://github.com/gotgenes/pi-packages/issues/1187
[#1200]: https://github.com/gotgenes/pi-packages/issues/1200
[#1209]: https://github.com/gotgenes/pi-packages/issues/1209
[#1210]: https://github.com/gotgenes/pi-packages/issues/1210
[#1232]: https://github.com/gotgenes/pi-packages/issues/1232
[#1233]: https://github.com/gotgenes/pi-packages/issues/1233
[#1234]: https://github.com/gotgenes/pi-packages/issues/1234
[#1244]: https://github.com/gotgenes/pi-packages/issues/1244
[#1245]: https://github.com/gotgenes/pi-packages/issues/1245
