---
issue: 1128
issue_title: "pi-permission-system: a floor-exempt wrapper's inner command is matched without its spellings"
---

# Retro: #1128 — pi-permission-system: a floor-exempt wrapper's inner command is matched without its spellings

## Stage: Planning (2026-12-13T04:06:20Z)

### Session summary

Reproduced the bypass on `main` (`time rm builds/x` allowed past an `rm /tmp/builds/*` deny; `sudo rm builds/x` floored to ask instead of denied) through a disposable spike over the real parser and resolver.
Prototyped the full design (about 45 lines across `wrapper-analysis.ts`, `command-enumeration.ts`, `bash-command.ts`), confirmed it with `tsc` and the suite (3 of 7,103 tests red, all expected flips), reverted it, and wrote a five-step plan.

### Observations

- Operator chose scope A + B: the exemption's relief (`resolveWrapperUnit`'s inner resolve) **and** the #1164 deny walk's re-parsed `executedCommandUnits`, which the #1164 and #1176 plans had both deferred to this issue.
- Once B lands, it alone fixes every deny row, `time` included, because `firstExecutedCommandDeny` runs before `resolveWrapperUnit`; A's tests must therefore use an inner `ask`/`allow` rule matched only through a spelling, or they pass at Red.
- Mechanism: each `CommandWord` carries its `absoluteSpelling`; `executedUnitOf` returns the inner text plus its rebased words (in place, keeping "executed unit" for the peel and "executed command" for the re-parse); a span-keyed speller over the inner words feeds the re-parse; `BashCommand.executedUnitSpellings` feeds the gate explicitly rather than reading `executedCommandUnits[0]`.
- Measured that web-tree-sitter node indices are UTF-16 code units, so the inner words' string offsets key the re-parse's spans directly.
- Breaking (`fix!:` twice), following the #910 and #1164 precedents; step 5 relieves an ask, so the plan lists its refused inputs (wrapper's own ask/deny, non-exempt wrappers, unspelled words, inline-shell payloads).
- Tidy-First assessor: accepted its two preparatory refactors (derive the argument spelling from per-word spellings; return the peeled words) and its optional redirect-gap pin as step 1.
  It also flagged that a re-parsed `inner` home spelling is unreachable at the gate (an exempt inner head is literal), which the plan records as a Non-Goal pinned at the enumerator only.
- A forwarded wrapper's `executedCommands` gain the argument spelling with no wire change, so B also closes the serving node's deny half; #1182 (the exempt inner on the serving node) stays separate.
- No follow-up issues filed.

#### Deferred tidyings

- `src/access-intent/bash/command-enumeration.ts` `makeUnit`: a conditional-spread ladder that this change grows to eight rungs; collapsing it is not needed here.

## Stage: Implementation — TDD (2026-12-13T17:09:01Z)

### Session summary

All five plan steps landed (redirect-gap pin, per-word `absoluteSpelling`, `executedUnitOf` returning the inner words, the deny-walk speller, the exempt wrapper's `executedUnitSpellings`), then six pre-completion review rounds widened the fix and added one separate `fix:` for a shipped bug.
The `pi-permission-system` suite went from 7,102 passed + 1 expected fail to 7,178 passed + 2 expected fail (+76 tests, one new `it.fails` pinning #1186).
Two follow-ups were filed (#1186, #1187), each recorded out of scope against Phase 16.

### Observations

- Round 1 FAIL (operator: fix): a wrapped command's name took an absolute spelling the bare command never gets, because the primary speller resolved the wrapper's arguments, not the bare command's.
  `time ./deploy.sh prod` was allowed where `./deploy.sh prod` asks under `{"*":"allow","./deploy.sh *":"ask","/tmp/*":"allow"}`, and a bare-name head (`src`) leaked through the existence probe.
  The re-parse (deny walk) was already safe there because the word adapter reads a `command_name` node as computed; only `executedUnitSpellings` leaked.
  `asBareCommand` now drops the name's spelling for both.
- The general lesson behind rounds 1–5: an executed unit's words carry spellings resolved *as the wrapper's arguments*, so each place the wrapped command differs from the bare one is a loosening under last-match-wins.
  The rounds found the head word, `find -execdir`/`-okdir`, `fd -C`/`--base-directory` (before the command and after the `\;`), the shell/template wrappers (`parallel`, `rush`, `rust-parallel`, `watch`), and a nested exec layer under `sudo`/`time` losing its trailing words.
  Each was folded into the `time`-family commit by `--fixup` and autosquash; moving a fixup earlier than the code it depends on conflicts, so the `-execdir` fixup was retargeted from the deny-walk commit to the step-5 commit.
- `execTerminatorIndex` ended every wrapper layer at the first `;`/`+`; it now does so only for a layer whose own exec flag hands it the command.
  That fixed the nested-fd gap and a bug that shipped before #1128 (`time rm x \; /etc/passwd` slipped past `rm *passwd: deny`), so it is its own `fix(pi-permission-system):` commit, not a fixup.
- Residuals accepted by the operator and filed: #1186 (a pattern-first command's pattern behind a wrapper is spelled as a path; `it.fails` row) and #1187 (only a `find` command's first exec clause is read, and `+` ends a clause where the tool reads it as an argument; both measured through the gate, both predate #1128).
- The reworded deny-walk `BREAKING CHANGE:` footer now names the loosening direction too: an absolute allow after a relative deny lifts the deny behind a wrapper, as it does for the bare command.
- Broken probes caught by mutation: the "never relieves an ask on the wrapper's own text" row passed because the chain's `cd /tmp` unit also asked on `*` (fixed with `"cd *": "allow"`); the first `fd -x cat a` reader row passed because a bare name naming nothing is never spelled (fixed with `b/a`).
- Surviving mutations, each predicted or explained: a start-only span key in `spellerOfWords` (the speller is asked only about whole argument nodes); including the terminator word in the trailing-word scan (`\;` cannot spell `-C`); the glob refusal row against the resolver's own glob check (the classifier rejects the token first).
- A disposable spike file was staged once by `git add -A` and caught by the pre-commit hooks; delete spikes before any wide `git add`.
- Pre-completion reviewer: round 1 FAIL, rounds 2–6 WARN; every WARN was fixed or filed by operator decision, and round 6 found no loosening of any other peel consumer.
