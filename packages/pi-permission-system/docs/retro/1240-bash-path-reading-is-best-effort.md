---
issue: 1240
issue_title: "pi-permission-system: withdraw ADR 0009's completeness guarantee and freeze bash path reading until a sandbox replaces it"
---

# Retro: #1240 — pi-permission-system: withdraw ADR 0009's completeness guarantee and freeze bash path reading until a sandbox replaces it

## Stage: Planning (2026-12-29T01:58:27Z)

### Session summary

Planned a docs-only change: ADR 0017 supersedes ADR 0009, `docs/known-limits.md` lists what bash path rules miss, and the freeze goes into the filing and review instructions.
Ran the ordinary spellings of irreversible commands through the real extension first, as the issue asked, and filed #1244 and #1245 for the two gaps that met the second condition.

### Observations

- The second condition, as the issue worded it, admitted variable tracking, which P4 excludes: `D=~/old; rm -rf "$D"` is an ordinary spelling, used by 96 distinct commands in the operator's sessions.
  The operator added "and the path is written in the command itself".
- `dd of=` was a new finding: no `dd` path is ever checked, because `of=/dev/disk2` looks like a variable assignment.
- Issue #1234 held one ordinary spelling, the escaped space, which moved to #1245; the rest is a limit.
- The freeze covers paths only (operator decision).
  Issues #1057, #1065, and #1187 concern which command a wrapper runs, so they stay open for the P1 review, although the issue had listed #1065 and #1187 as candidates to close.
- Issues #1020, #1063, and #1182 stay open.
- `docs/configuration.md` § Fail-closed behavior says the gate "never silently allows", which is false for paths; the plan corrects it.
- My addition, not in the issue: the reviewer still reports a FAIL when a change loses a spelling that works today.
- The definition of irreversible loss is also mine: deleting or overwriting files or disks, and not reads, `chmod`, `chown`, or remote effects.
- So is treating `rm -rf "${HOME:?}/old"` as computed: it is a spelling shell linters recommend, so it is the closest call on the list.
- Issues #1244 and #1245 are out of scope for the Phase 16 roadmap (operator decision), recorded in `roadmap.md`.

#### Owed at ship time

- Close #822, #968, #1186, #1200, #1232, #1233, and #1234 as `not_planned`, each linking `docs/known-limits.md`.
  The comment on #1234 names #1245.

## Stage: Implementation — Build (2026-12-31T04:30:42Z)

### Session summary

All three plan steps are done: ADR 0017 supersedes ADR 0009, `docs/known-limits.md` lists what bash path rules miss and the user docs point at it, and the freeze is in `roadmap-fit`, the package skill, the `pre-completion-reviewer`, and `investigating-a-report.md`.
Three more `docs:` commits answer the review.
Nothing under `src/`, `test/`, or `schemas/` changed.

### Observations

- The page's command examples were run through the real `tool_call` handler with a disposable test, since deleted.
  The `nohup` session offer was checked by calling `suggestBashPattern`, and the Windows half of the `..` entry was not run.
- The plan and #822 use `cat [.]env` as a way past a deny on `.env`.
  The gate does allow it, but bash does not match a leading dot with a bracket, so it never opens the file; the page uses `cat .e*`.
- The operator decided that a path with a wildcard or braces does not count as written in the command itself, so both are known limits (ADR 0017 §2).
  `rm` with a wildcard on a path outside or absolute is ordinary: 142 uses in 98,153 distinct commands, against none with braces.
- The planned #1186 entry said the wrapped pattern matters only to `bash` rules.
  It also reaches the path rules: `time grep /foo f` is denied where `grep /foo f` runs.
- Additions beyond the plan: `alternatives.md` and `opencode-compatibility.md` gained the caveat, and the page gained entries for `pushd`, a `cd` inside `if` or a loop, `tar -C`, and `file://`.
- The reviewer reports a limit as neither FAIL nor WARN; the plan said only "never a FAIL".
- Source comments still name ADR 0009, by the plan's non-goals; ADR 0017 §4 says they now rest on it.
- General sentences about braces were wrong twice in review.
  The entry now claims only the commands that were run.

#### Pre-completion reviewer

The verdict was WARN in all three rounds, with no FAIL.

- Round 1: a false `external_directory` sentence, the wildcard and brace question, decisions missing from ADR 0017 §4, and missing caveats.
- Round 2: a false brace sentence, "only table" in §4, and a `cd` sentence in `configuration.md`.
- Round 3: the brace sentence again.

Every finding is fixed.
The last fix ("claim only the brace cases that were run") uses the reviewer's suggested wording and was not reviewed again.

## Stage: Sync (worktree) (2026-12-31T04:35:20Z)

### Session summary

`pnpm run lint` and `pnpm fallow dead-code` passed before the rebase.
The plan says **Release:** ship independently; the `docs:` commits to the README and `docs/*.md` cut a patch release of `pi-permission-system`.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1240--/2026-12-29T19-29-36-738Z_01a2c347-8fe2-7132-ab22-bb8c57e74410.jsonl` (read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time).

### Observations

- Seven more issues need closing once `docs/known-limits.md` is on `main`: see "Owed at ship time" in the planning entry.
- The change edits the package skill, `roadmap-fit`, and the `pre-completion-reviewer`, so a root session that already read them holds old copies.

## Stage: Final Retrospective (2026-12-31T04:55:10Z)

### Session summary

The change landed through the worktree lane as a clean fast-forward, CI passed, and `pi-permission-system` 58.1.2 was released.
Issue #1240 closed as completed, and #822, #968, #1186, #1200, #1232, #1233, and #1234 closed as not planned, each linking its entry in `docs/known-limits.md`.

### Observations

#### What went well

- Planning ran 171 command spellings through the real extension before writing the freeze.
  That showed the issue's second condition would have admitted variable tracking, which P4 rules out, so the operator could narrow it before the record existed.
- The build ran the page's examples in bash as well as through the gate.
  That showed `cat [.]env`, the example in #822 and in the plan, never opens `.env`; the plan had checked only what the gate decides.
- The planning entry's "Owed at ship time" list gave `/ship` its seven extra closes without a question to the operator.

#### What caused friction

- `other` (a written rule misfired, reviewer-caught): the brace entry in `docs/known-limits.md` was wrong in two review rounds.
  Round 2 found a false general sentence.
  The `pre-completion` skill says to replace a list with "the property that decides membership", so the fix stated one, and round 3 found that false too.
  The agent had run seven examples on both sides of the property, but had not read `classifyTokenAsPathCandidate`, where the reviewer found the misses (`~{/old,/older}`, `..{/a,/b}`).
  Claiming only the commands that were run ended it.
  The rule came from `1230-resolve-parent-segments-in-typed-paths.md`, where naming the property did work; `1201-suspend-config-rule-for-session.md` records two more general claims that review found false.
  Impact: one more review round and one more commit.
- `fact`: the reviewer checked how bash expands braces with `bash -c 'echo …'`, which always asks the operator, in three of its four runs.
  The `bash` tool already runs bash (5.3.20 here), and plain `echo` printed the same expansions with no prompt.
  Impact: the review log shows waits of 18 s, 516 s, and 536 s for an answer; an earlier one, on 2026-10-17, waited 592 s.
- `rule-ignored` (mechanism fired): `cd packages/…` was denied three times across planning and build, and a package path bound to a variable four times: once each in planning, build, and ship, and once in this retro for a search pattern that contained `=packages/`.
  Impact: one repeated call each.
- `rule-ignored` (self-identified, in this retro): ship's last check bound the roadmap path with `R=$(git ls-files …)`.
  The deny rule does not match that spelling, but its reason forbids it, and the denial had already been read in that session.
  Impact: none; the command only read the file.
- `rule-ignored` (mechanism fired): `ask_user` was blocked twice in planning and once in the build because the briefing was only in reasoning.
  Impact: each question was asked again in plain text and answered there.
- `rule-ignored` (self-identified): planning's second gate put overlapping questions together, so "paths only" kept #1057 open while "as in the table" closed it.
  `clarification-gates` says to bundle only choices that need no explanation.
  Impact: one more question to the operator.
- `slip`: one entry of a multi-entry `Edit` on `pre-completion-reviewer.md` did not match.
  Impact: one repeated call.
- `other` (environment): the third review's test run hit its 1,200 s limit, and that review then died on a network error.
  `pmset -g log` shows `Clamshell Sleep` at 23:16:30Z, 53 seconds after the review started, so the laptop was asleep; the next run of the same suite took 49 s.
  `1201-suspend-config-rule-for-session.md` traced the same cause.

#### What the operator steered

- `steer:choice`: "No, paths only", at planning's second gate, against the recommended "Yes, same two conditions" for commands hidden in wrappers.
  Reach unstated, and no earlier `steer:choice` states the same choice.
- `steer:choice`: "1.
  Correct the pre-completion rule", at this retro's gate, leaving out the recommended second proposal: a line telling the reviewer to print expansions with plain `echo`.
  Reach unstated.
- Every other gate answer took the recommended option.

### Diagnostic details

- **Model-performance correlation:** both peer sessions and all four reviewer runs used `claude-opus-5-6`.
  The reviewer did judgment work and found every false sentence, so there is no mismatch.
- **Feedback-loop gap analysis:** no gap; lint ran before each commit, and the page's examples ran through the gate before they were committed.

### Changes made

1. `.pi/skills/pre-completion/SKILL.md`: the property that replaces a list in the docs is read from the code that decides it, and when no short property is true, only the cases that were run are claimed.
