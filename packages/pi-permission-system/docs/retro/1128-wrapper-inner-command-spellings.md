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
