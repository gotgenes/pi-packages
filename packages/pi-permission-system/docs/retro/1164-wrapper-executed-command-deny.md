---
issue: 1164
issue_title: "pi-permission-system: a deny on a wrapper's executed command does not deny the wrapper (sudo rm x asks under rm *: deny)"
---

# Retro: #1164 — pi-permission-system: a deny on a wrapper's executed command does not deny the wrapper (sudo rm x asks under rm *: deny)

## Stage: Planning (2026-12-10T06:18:42Z)

### Session summary

Reproduced the issue's whole table through the real parser and `resolveBashCommandCheck`, prototyped two designs, and priced both against 90,857 unique transcript commands.
The operator chose the wrapper combinator (re-parse each wrapper unit's executed command into `executedCommandUnits`, deny-only), deferred the `time git status` relief to [#926], and split the serving-node half into [#1176], which became a new Phase 16 step after this one.
The plan has six steps: two `refactor:` tidyings, a `test:` characterization pin, the enumerator `refactor:`, the `fix!:`, and docs.

### Observations

- The string-match design (A) changed 0 corpus decisions under a synthetic `rm`/`git push`/`git commit` deny policy; the re-parse design (B) changed 7, all multi-statement `bash -c` scripts.
  Under the operator's real policy both change 0.
  That measurement, not the issue's headline cases, decided the shape.
- Rejected at the gate: emitting the executed command into the flat unit list, because an inner `ask` would join the asking units and the session option would grant a bare inner pattern.
- The tidy-first assessor caught two design gaps: a `time ( … )` unit re-parsing `(rm x)` would win the deny tie and report `time (rm x)` instead of `rm x` in `subshell` (the plan skips the re-parse there), and five "keeps the floor" rows in `bash-command.test.ts` flip to deny (`sudo -nu cat rm x`, `sudo --user cat rm x`, `xargs -i/-l/--max-lines rm cat x`), confirmed by prototype.
- `executedUnitOf`'s naive one-layer unquote means a payload nested past two quoting levels re-parses into garbage; it keeps the floor, recorded as a Non-Goal rather than fixed.
- The depth bound (`MAX_UNWRAP_DEPTH`) is a cost guard only: each re-parse reads a strict substring, so no killing mutation is claimed for it.
- Breaking surface beyond the obvious: a deny-by-default `*` with `"sudo *": "allow"` now denies `sudo rm x` instead of asking; it is in the planned `BREAKING CHANGE:` footer.

#### Deferred tidyings

- `src/logging/command-redaction.ts`: `MAX_PAYLOAD_DEPTH` duplicates the bound `MAX_UNWRAP_DEPTH` now exported from `wrapper-analysis.ts`; the logging zone is outside this change.

[#926]: https://github.com/gotgenes/pi-packages/issues/926
[#1176]: https://github.com/gotgenes/pi-packages/issues/1176
