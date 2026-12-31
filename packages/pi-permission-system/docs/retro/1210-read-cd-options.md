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
