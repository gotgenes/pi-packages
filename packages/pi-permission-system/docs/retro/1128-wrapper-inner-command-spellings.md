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

## Stage: Final Retrospective (2026-12-13T17:20:25Z)

### Session summary

One session ran all four stages: planning (with a full prototype), five planned TDD steps, six pre-completion review rounds, ship, and this retro.
It shipped as `pi-permission-system` 52.0.0 with two `fix!` commits and one `fix:` for a shipped `\;`-truncation bug, and filed #1186 and #1187 as out-of-scope follow-ups.

### Observations

#### What went well

- The planning-time prototype predicted the implementation's test fallout exactly: the 3 red tests the plan named were the 3 the TDD steps flipped, and the measured predicted-effect table held row for row.
- The `mutate` tool caught two broken probes before commit that would otherwise have shipped as vacuous pins: the "never relieves an ask on the wrapper's own text" row (the chain's `cd /tmp` unit also asked on `*`) and the first `fd -x cat a` reader row (a bare name naming nothing is never spelled).
- The pre-completion reviewer verified tool behaviour against installed binaries (`fd` 10.5.2, `find`) rather than `--help`, which turned two plausible-looking claims (`fd -C`, `+` terminators) into measured findings.
- `git commit --fixup` plus `rebase --autosquash` kept the unpushed history to two clean `fix!` commits across four rounds of folded fixes; a `git diff <backup-tag> HEAD --stat` after each rebase confirmed the tree never changed.

#### What caused friction

- `rule-ignored` (reviewer-caught) — the plan's Design Overview rested on an unverified universal claim: the relief's inner spelling "is built only from words the primary speller resolved, the same words the bare command's own spelling is built from".
  The primary speller resolves a wrapper's words *as the wrapper's arguments*, which differs from the bare command in the head word, `find -execdir`/`-okdir`, `fd -C` (before and after the `\;`), the shell/template wrappers, nested exec layers, and pattern-first positionals.
  `.pi/prompts/plan-issue.md` already says to enumerate both directions when a design changes the evidence a guard reads and to verify a universal claim about the new source; the package skill already says a relieving change lists the inputs it must refuse.
  Impact: five extra review rounds (1 FAIL, 4 WARN with fixes), four history rewrites, two follow-up issues, and a planning-stage invariant table that had to be corrected.
- `slip` (self-identified) — a disposable spike file (`test/zz/r.test.ts`) was staged by `git add -A`; the pre-commit Biome hook rejected the commit.
  Impact: one rejected commit, no rework.
- `slip` (self-identified) — a prefix-assignment `F=… node -e` left `$F` unset for the following commands in the same call, so the first plan-note commit staged nothing.
  Impact: one re-run.
- `slip` (self-identified) — the plan draft used backslash-escaped backticks inside single-backtick code spans; caught by grep before the commit and switched to double-backtick delimiters.
  Impact: one edit.
- `judgment` (self-identified) — the first `-execdir` fixup targeted the deny-walk commit, but its code depended on `asBareCommand` from the later commit, so the autosquash rebase conflicted and was aborted, then retargeted.
  Impact: one aborted rebase, about six tool calls.
- `rule-ignored` (mechanism fired) — `ask_user` was blocked twice for a message with no text block, as recorded in earlier retros (`packages/pi-permission-system/docs/retro/1165-domain-vocabulary.md`, `packages/pi-subagents/docs/retro/1179-child-project-trust.md`); the guard worked and the gates went out as plain text.
  Impact: none beyond the re-send.

#### What the operator steered

Every gate took the agent's recommended option; none went against a recommendation, and no reach was stated.

- `steer:choice`: "A + B: relief and deny walk", the recommended scope at the planning gate.
- `steer:choice`: "Fix 1.
  2 (a), file an issue.", the recommended fix for the round-1 FAIL and the recommended residual-plus-issue for the pattern-first case.
- `steer:choice`: "1, I think." and "1", the recommended out-of-scope dispositions for #1186 and #1187.
- `steer:choice`: "Fix them all.", "Fix both.", "File it.", the recommended dispositions of the round-2, round-3, and round-6 findings.

The earlier reviewer-WARN `steer:choice` the operator confirmed as general (`packages/pi-subagents/docs/retro/1179-child-project-trust.md`) concerns keeping versus fixing a finding, not this pattern.

### Diagnostic details

- **Model-performance correlation** — all seven subagent runs (one `tidy-first-assessor`, six `pre-completion-reviewer` rounds) ran on `anthropic/claude-opus-5-5`, attributed from their task transcripts; appropriate for adversarial review, and the reviewer's binary-verified findings justified it.
- **Escalation-delay tracking** — no stretch exceeded five consecutive calls on one error; the longest was the aborted-then-retargeted fixup rebase (about six calls including the conflict resolution).
- **Feedback-loop gap analysis** — no gap: each step ran its file, the killing mutations, and `pnpm run check` before committing, and all four root gates ran after every review round.
- **Root cause of the review-round count** — the design had no oracle for its central invariant ("a wrapped command is decided no looser than the bare command"); each round found one more input by reading code.
  The existing metamorphic suite (`test/handlers/gates/bash-command-metamorphic.test.ts`) could not, because its resolvers match `intent.command` only and ignore spellings.

### Changes made

1. Filed [#1188] (operator decision): a spelling-aware property test over `decideBashChain` that a wrapper never decides its command looser than the bare command, the mechanism for the `rule-ignored` planning finding above.
2. `packages/pi-permission-system/docs/architecture/architecture.md`: recorded [#1188] as out of scope for the Phase 16 roadmap (operator decision), with its reference definition.

[#1188]: https://github.com/gotgenes/pi-packages/issues/1188
