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

## Stage: Implementation — TDD (2026-12-10T06:46:05Z)

### Session summary

All six planned steps landed as their own commits: two tidyings, the characterization pin, the enumerator's `executedCommandUnits`, the `fix!:` that reads a deny from them, and the docs (glossary, domain model, configuration, README, ADR 0013 amendment, architecture tree and roadmap `✅`, package skill).
Two follow-up commits answered the pre-completion reviewer's WARN: a test pinning that every re-parse tree is deleted, and the stale `PermissionCheckResult.executedUnit` doc in `src/types.ts`.
The `pi-permission-system` suite went from 6,879 to 6,957 tests (+78).

### Observations

- Deviation: the denied result names `cmd.text` as `command`, not the plan's `base.command`; the advisory test's resolver fake answers without echoing a command, and the unit's own text is the more direct source (recorded in the fix commit body).
  The planned `base` parameter of `executedCommandDeny` went with it.
- The planned killing mutation "pass `scope.speller` into `executedScope`" survived the planned no-spelling test, because the speller answers by source span and no re-parsed span coincided with a spelled primary one.
  A new test (`ls a/b; sudo rm c/d`, where `c/d` sits at `a/b`'s span) kills it, and shows why the speller must stay out: it would borrow a wrong absolute spelling.
- The "stop descending" mutation killed only the hand-built grandchild test at first; a real-parse `bash -c 'sudo rm x'` row was added so it also kills a parser-driven case.
- The 26 fixture updates were applied by a script that inserted `executedCommandUnits: [{ text: <executedUnit> }]` beside each literal `executedUnit`; every such site's executed command is one simple command, and the three `it.each` sites and the two `(rm x)` subshell cases were edited by hand (`sudo (rm x)` and `time -p (rm x)` re-parse into a subshell unit plus `rm x` in `subshell`).
- Pre-completion reviewer: WARN, then WARN on the delta.
  Its differential probe (7,480 command × policy pairs, executed-command units stripped vs. kept) found 0 weakened decisions and no difference in any non-deny result.
  Reviewer warnings: findings (a) the stale `types.ts` doc and (b) the unpinned tree deletion are fixed; (c) is open and non-blocking — a wrapper whose argument holds an outer-shell substitution (`sudo echo $(rm x)`, 43 cases in its enumeration) now wins the deny→deny tie over the substitution unit, so the report names the wrapper with `executedUnit` instead of `rm x` in `command_substitution`.
  The verdict is unchanged; it is the same reporting shape the plan avoided for `time ( … )`, and a candidate follow-up is to prefer the more specific unit on a deny tie.

[#926]: https://github.com/gotgenes/pi-packages/issues/926
[#1176]: https://github.com/gotgenes/pi-packages/issues/1176
