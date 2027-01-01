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
