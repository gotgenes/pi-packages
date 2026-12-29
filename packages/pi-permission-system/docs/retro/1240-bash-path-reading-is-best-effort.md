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

#### Owed at ship time

- Close #822, #968, #1186, #1200, #1232, #1233, and #1234 as `not_planned`, each linking `docs/known-limits.md`.
  The comment on #1234 names #1245.
- The operator's answer on where #1244 and #1245 sit against Phase 16 was still pending when this was written; the proposal is out of scope for the roadmap.
