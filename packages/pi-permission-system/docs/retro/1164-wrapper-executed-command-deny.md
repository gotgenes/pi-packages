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

## Stage: Final Retrospective (2026-12-10T06:56:27Z)

### Session summary

One session ran planning, TDD, ship, and this retro on `main`: a measured design gate (string match vs. re-parse), six plan steps plus two reviewer follow-ups, and the `pi-permission-system` 49.0.0 release with #1164 closed.
Issue [#1176] was filed and placed as the Phase 16 step after this one.

### Observations

#### What went well

- Pricing the two designs against 90,857 real transcript commands decided the shape: the cheaper string match caught 0 of the 7 real deny-reaching commands, all multi-statement `bash -c` scripts, which the issue's headline cases would never have shown.
- The tidy-first assessor read past its brief: it found the `time ( … )` deny-tie reporting regression and five "keeps the floor" rows the design summary had not predicted, both confirmed by prototype before the plan was written.
- The pre-completion reviewer ran its own differential probe (7,480 command × policy pairs, executed-command units stripped vs. kept) and reported 0 weakened decisions and no change in any non-deny result, which is stronger evidence for "tightening only" than the planned tests alone.
- The step-3 characterization pins made step 5's red exactly the planned set: 52 reds, every one a pinned or new row.

#### What caused friction

- `rule-ignored` (self-identified, mechanism fired) — the first exploration command opened with `cd packages/pi-permission-system && …`, and the project's `cd packages/*` deny rule blocked it.
  Impact: one denied call, no rework.
- `slip` (self-identified) — a Python-generated spike test escaped `\;` as `\\\\;`, so the `watch`/`parallel` rows ran as two commands.
  Impact: one extra spike run.
- `rule-ignored` (self-identified, mechanism fired) — the roadmap-fit `ask_user` for [#1176] carried its briefing only in thinking and the guard blocked it; the gate was re-asked as plain text and answered in chat.
  This recurs across many retros (`packages/pi-permission-system/docs/retro/1028-config-file-read-once.md`, `packages/pi-permission-system/docs/retro/1118-auto-approve-terminal.md`, `docs/retro/1138-adopt-fallow-3-46-features.md`), and the guard is the mechanism already in place.
  Impact: one blocked call.
- `slip` (self-identified) — step 4's first scripted mutation battery read only Vitest's stdout, where a non-TTY run prints no `FAIL` lines, so all three mutations read as surviving.
  Impact: one re-run of the battery (about a minute); no wrong commit.
- `judgment` (self-identified) — the plan claimed "pass `scope.speller` into `executedScope`" would kill the no-spelling row without checking how the speller keys its answers; it keys by source span, so the mutation survived until a test placed a re-parsed word at a spelled primary word's span (`ls a/b; sudo rm c/d`).
  Impact: one added test, which now also documents why the speller must stay out.
- `judgment` (reviewer-caught) — the assessor named one instance of the deny-tie reporting shift (`time ( … )`), and the plan fixed that instance rather than the class: any wrapper whose executed text holds a nested execution the primary parse already enumerated (`sudo echo $(rm x)`, 43 cases in the reviewer's enumeration) now reports the wrapper instead of the substitution.
  Impact: a non-blocking reporting regression shipped, recorded in the close comment; no decision changed.
- `other` (a rule gap, reviewer-caught) — `PermissionCheckResult.executedUnit`'s JSDoc in `src/types.ts` still called the field display-only for the gate.
  `/plan-issue`'s reworded-mechanism grep covers the skills, the `docs/` tree, and `test/` comments, not `src/` comments, and the plan's own grep followed it.
  Stale `src/` comments are a recurring reviewer WARN (`packages/pi-subagents/docs/retro/0230-extract-concurrency-queue.md`, `packages/pi-subagents/docs/retro/0444-shrink-widget-to-background-agents.md`, `packages/pi-permission-system/docs/retro/0861-unregistered-chain-link-warning.md`).
  Impact: one follow-up `docs:` commit and a delta review round.
- `judgment` — the plan's `base.command` for the denied result relied on the resolver echoing the command; a test fake that does not echo exposed it, and the implementation uses `cmd.text`.
  Impact: a small, recorded deviation.

#### What the operator steered

No steering: every gate answer (design B, defer the relief to [#926], file the serving half, place [#1176] after this step) matched the recommendation.

### Diagnostic details

- **Model-performance correlation** — every main-session turn and all three subagent runs (the tidy-first assessor and two pre-completion reviews) ran on `anthropic/claude-opus-5-5`, read from the transcripts' turn labels; all three were judgment-heavy reviews, so no mismatch.
- **Escalation-delay tracking** — no stretch exceeded five calls on one error; the longest was the step-4 fixture update (about eight calls), which was progress rather than a stuck error.
- **Feedback-loop gap analysis** — verification ran per step: the targeted test file at red and green, `check` after each interface change, the full package suite and `fallow dead-code` at step 4, and the root gates at the end and before the push.

### Changes made

1. `.pi/prompts/plan-issue.md` — the reworded-mechanism grep now names the package's `src/` comments beside its `test/` comments.
2. Filed [#1177] (`bug`, `pkg:pi-permission-system`): a deny on a substitution inside a wrapper is reported on the wrapper, not the substituted command; the table in its body was measured on `main` after the release through `BashProgram.parseSync` and `resolveBashCommandCheck`.
3. `packages/pi-permission-system/docs/architecture/architecture.md` — Phase 16's sweep list records [#1177] as out of scope for the roadmap (operator decision), committed as `docs(pi-permission-system): disposition #1177 against Phase 16`.

[#926]: https://github.com/gotgenes/pi-packages/issues/926
[#1176]: https://github.com/gotgenes/pi-packages/issues/1176
[#1177]: https://github.com/gotgenes/pi-packages/issues/1177
