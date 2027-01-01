---
issue: 1210
issue_title: "pi-permission-system: `cd -P /etc` resolves later relative paths against a directory named `-P`"
---

# Retro: #1210 — pi-permission-system: `cd -P /etc` resolves later relative paths against a directory named `-P`

## Stage: Planning (2026-12-31T17:37:55Z)

### Session summary

Confirmed the issue's diagnosis in the code, ran the option forms in bash 3.2 and 5.3, prototyped the fix, measured it, and removed the prototype.
The plan is one `refactor:` that splits the argument loop, one `fix:`, and one `docs:`.

### Observations

- ADR 0017 freezes new ways of reading paths from bash text, and grants this issue a one-time exception because the fix is small and fails safe.
  The plan leaves `cd \-P`, `cd -- "-"`, and `cd -P link/..` as they are for that reason.
- No `ask_user` gate ran: the operator filed the issue, and the ADR settles whether to fix it.
- The plan types the fix as an ordinary `fix:`, following the operator's choice for #1209 and #1230.
  This was not put to the operator again; no logged command changes (98,678 distinct commands searched).
- `-e` is read as an option although bash 3.2 rejects it, and `-@` leaves the directory unknown.
- The first prototype kept one loop and failed `fallow audit --staged` (cognitive complexity 19).
  The tidy-first assessor predicted this from a hand count, and its extraction passes, so it became step 1.
- The gate decisions were measured on the first prototype only.
  The second gave the same paths and rule candidates for all 3,840 commands.
- The sweep takes about 160 seconds alone, so a re-run needs its own test timeout and must stay out of a full-suite run.
  Two runs here were lost to that.
- The first round of killing mutations was discarded: a denied shell call left an old spike file in place, and every mutation read as killed because that file always failed.

## Stage: Implementation — TDD (2027-01-01T20:07:41Z)

### Session summary

All three steps landed as planned: the `refactor:` that lists a `cd`'s arguments, the `fix:` that reads `-L`, `-P`, and `-e`, and the `docs:`.
The package suite went from 7,957 to 7,985 tests.

### Observations

- Every killing mutation turned red the rows the plan named, and the gate rows went red under the third one.
- Two rows were added beyond the plan: `'-P'` among the accepted options and `-P -x sub` among the unknown ones.
- `CD_OPTIONS` was compared with real bash over 160 option words: no disagreement with bash 5, and only the forms holding `-e` with bash 3.2, as the plan says.
- `docs/configuration.md` got one edit the plan did not list: the `bash` surface's list of arguments with no absolute spelling also says when a `cd` leaves the directory unknown.
- Live check: run in a real `pi -p` session with only this package loaded and a `path` deny on one scratch file.
  `cd -P <dir> && cat ./secret.txt` was denied, and the same command on a file the deny does not name ran.
- Pre-completion reviewer: PASS, with no warnings.
  It compared old and new code with real bash over its own sweeps and found no `cd` that succeeds in bash 5.3 and now resolves to a wrong directory.
- The reviewer noted one gap that predates this change and has no entry in `docs/known-limits.md`: `cd {fd}</dev/null -x /etc` takes `{fd}` as the directory.

## Stage: Sync (worktree) (2027-01-01T20:09:30Z)

### Session summary

Root `pnpm run lint` and `pnpm fallow dead-code` pass.
The plan's marker is `**Release:** ship independently`, and the package to release is `pi-permission-system`.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1210--/2026-12-31T23-21-54-742Z_01a2ce68-f530-7248-9189-99d2660cc524.jsonl` — read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time.

### Observations

- No follow-up issue was filed.
  The `{fd}</dev/null` gap in the stage above was reported to the operator and left as it is.

## Stage: Final Retrospective (2027-01-01T20:33:10Z)

### Session summary

The fix shipped as `pi-permission-system` 58.1.4, with no stage correcting the code of an earlier one.
The ship ran every step without a stop.
This retro found that the `{fd}<` gap noted during TDD is a working bypass, not the harmless case the notes describe.

### Observations

#### What went well

- The pre-completion reviewer used real bash as the judge: it ran its own `cd` commands through the old source, the new source, and bash 5.3, and compared where each ended up.
  That tested the plan's claim on inputs the plan never listed, and it is what turned up the `{fd}<` gap.
- The tidy-first assessor predicted from a hand count that the fix would fail the `fallow audit --staged` commit hook.
  Planning measured it, and the extraction became step 1, so TDD never met that failure.

#### What caused friction

- `rule-ignored` (self-identified in this retro): ADR 0017 and the package skill give every unfixed path gap an entry in `docs/known-limits.md`, with its example run through the gate first.
  TDD, sync, and ship each reported the `{fd}<` gap as an open offer, and none added the entry or ran an example.
  The recorded example, `cd {fd}</dev/null -x /etc`, hid how much it matters, because bash rejects `-x` and does not move.
  Without `-x`, bash 5.3 moves to `/etc`, and `cd {fd}</dev/null /etc && cat ./passwd` is checked as `/projects/my-app/{fd}/passwd`, so a `path` deny on `/etc/passwd` misses it.
  Bash 3.2 does not have this redirect form, and `external_directory` still sees `/etc`.
  Impact: the gap went undocumented through three stages and a release.
- `slip` (self-identified): planning sent the command that wrote its spike test in one message with a test run and six `mutate` calls that needed it.
  The command was denied, the old spike stayed, and it failed on every run, so all six mutations reported `killed`.
  Impact: the spike was written again and seven calls were repeated.
- `rule-ignored` (mechanism fired): seven commands were denied for a package path bound to a variable, or for a search pattern that looked like one: two in planning, two in the tidy-first assessor, and one each in TDD, ship, and this retro.
  Impact: one repeated call each, apart from the planning denial above.
  The rule is working: since it landed on 2026-12-19 it has denied 81 calls in 58 sessions, about 1.7% of the `bash` calls on those days, where commit `75229fefd` measured 33% of December's calls opening with such a binding before it.
- `slip` (self-identified): planning left its 160-second sweep in the package's test folder, so a full-suite run included it and hit the 10-minute limit.
  The next command removed it with an `rm` placed after the sweep, which timed out first, so the following full-suite run included it too.
  Impact: two full-suite runs and one sweep lost.

#### What the operator steered

Nothing in words.
During sync the operator denied one `bash` call, a leftover assignment that did nothing.

### Diagnostic details

- **Model-performance correlation**: every stage and both subagents ran on `claude-opus-5-6`, and the live check ran its two fixed commands on `claude-sonnet-5-6`.
  Both fit the work.
- **Feedback-loop gap analysis**: tests and type checks ran after each source step, and killing mutations ran before each source commit.

### Changes made

1. `packages/pi-permission-system/docs/known-limits.md`: an entry for a `cd` with a `{name}` redirect before its directory.
   Its example was run through both gates first: the `path` deny misses it, and `external_directory` denies it.
