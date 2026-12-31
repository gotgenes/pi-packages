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
