---
issue: 1230
issue_title: "pi-permission-system: an external_directory allow rule covers a bash path that leaves the directory through `..`"
---

# Retro: #1230 — pi-permission-system: an external_directory allow rule covers a bash path that leaves the directory through `..`

## Stage: Planning (2026-12-27T04:49:24Z)

### Session summary

Confirmed the third-party report against the real gates and found the same hole in relative paths, on the built-in file tools and extension tools as well as `bash`.
The operator chose to fix every path that has a resolved form, as a non-breaking `fix:`, and to file the two leftovers separately.
The plan has three steps and rests on a prototype that passed the whole suite; the prototype itself is not committed.

### Observations

- **Resolve the typed spelling, do not drop it.**
  The report suggests dropping it, as #997 did for absolute paths.
  For a relative path that would lose a deny: `../other/a/../b` matches a `../other/*` deny only through its typed spelling.
- **The first prototype was wider and was narrowed.**
  Putting the change in `normalizePathPolicyLiteral` also covered Windows `/tmp/../x` and paths after an unknown `cd`, but it could newly allow `cd "$D" && cat $P/../src/x` and gave Windows commands a spelling an existing test forbids.
  That part is #1233.
- **#1232 is a separate confirmed bypass.**
  `cat ok/link/../secret` opens `vault/secret` while the gate checks `ok/secret`; both an `external_directory` allow and a `path` deny get it wrong.
- **One accepted loss.**
  A path rule such as `"*/../*": "deny"` stops matching `src/../x`.
  The close comment should say so and name the `bash` surface as the alternative.
- **A weak test row was caught at planning time.**
  `HEAD..main` does not tell a segment check from a substring check, because normalizing leaves it alone; the plan uses `./HEAD..main`.
- The `tidy-first-assessor` recommended no preparatory step.
  Its optional one, removing a repeated assertion in `path-normalization.test.ts` and a vacuous test in `access-path.test.ts`, was left out because the change does not need it.
- `makeGateRunner` approves every ask, so the new acceptance test uses `deny` baselines.

## Stage: Implementation — TDD (2026-12-27T17:57:54Z)

### Session summary

All three plan steps landed: `..` is resolved in the typed spelling for `bash` and extension tools, then for a built-in file tool's relative path, then the docs.
The package suite went from 7,886 to 7,921 tests.
The review added a docs correction, and issue #1234 was filed for a gap it found.

### Observations

- **The acceptance test uses an `ask` baseline, not the `deny` the plan named.**
  A session approval cannot override a config deny, so the session row could not pass.
  The fixture's human refuses every ask instead, which also lets the test use the report's own policy.
- **The plan's commit subjects were rejected.**
  `committed` refuses a subject ending in `..` and one over 120 characters.
  One rejected commit went unnoticed until the second review, which had been dispatched in the same message as the commit.
- **The absolute-path row in `native-tool-target-acceptance.test.ts` is guarded twice now.**
  Killing it takes a mutation in both `native-tool-target.ts` and `path-flavor.ts`, which was run as a script.
- **Live check: run.**
  A fresh `pi -p` session with this checkout's extension and the report's policy ran `cat /tmp/<file>` without asking, and `cat /tmp/../etc/passwd` asked on the `*` rule for `/etc/passwd`.
- **Pre-completion reviewer: WARN in all three rounds, no FAIL; every finding is settled.**
  - The docs overstated which paths keep their `..`, and two rewrites of the list each missed a case.
    The final wording names the property (the working directory is unknown) with examples.
    That last one-line edit was not reviewed again.
  - An escaped `..` (`/tmp/\.\./etc/passwd`) is still allowed, because escapes are not removed from bash words.
    It is older than this change and wider than `..`; filed as #1234 (operator decision).
  - More denies stop matching than the plan said; accepted (operator decision).
- **For the close comment.**
  Name the whole class of denies that stop matching, not only `*/../*`.
  A deny on a directory no longer covers a path typed through it that leaves it: `src/*` and `src/../README.md`, `/tmp/*` and `/tmp/../etc/hosts`.
  Two are real but narrow losses: a deny on a symlinked directory (`ok/link/../secret`, see #1232), and a deny on a URL prefix for an extension tool's `https://host/a/../b`.
  A `bash` rule matches the typed text and is the alternative for a command.
- **For #1233.**
  Its body says two kinds of path are matched only as typed.
  The review found the unknown-directory kind also covers text the parser had to recover, and a `shellTools` working directory such as `/tmp` on Windows.

## Stage: Sync (worktree) (2026-12-27T18:01:31Z)

### Session summary

Root lint and `pnpm fallow dead-code` pass before the rebase.
The plan's marker is `**Release:** ship independently`, so `/ship` can release `pi-permission-system` on its own.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1230--/2026-12-27T05-05-47-814Z_01a2b5e3-ff25-72af-8aeb-46e123e5d65d.jsonl` — read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time.

### Observations

- The close comment has content waiting in the TDD entry's "For the close comment" bullet; it should also name #1234 as the remaining escaped-`..` gap.
- The body of #1233 still says two kinds of path; the "For #1233" bullet has what to add.

## Stage: Final Retrospective (2026-12-27T18:15:32Z)

### Session summary

The fix went from a third-party report to `pi-permission-system` 58.1.1 in three sessions (plan, TDD and sync, ship), with no failed gate or CI run.
The review found an older bypass, filed as #1234, and three rounds of WARNs, two of them about one sentence in the docs.
This retro found an error in the published close comment.

### Observations

#### What went well

- Planning replayed the 8,779 real `bash` commands that contain `..` through the gates before and after the prototype, under the operator's own policy.
  Two decisions changed, both from allow to ask, so the gate offered a measured cost for a non-breaking `fix:`.
- The dispatch prompt asked the reviewer to derive its own inputs.
  It ran about 633,000 `bash` checks and found the escaped-`..` bypass (#1234), which neither the report nor the plan had.
- The TDD entry's "For the close comment" bullet gave `/ship` its content without a question to the operator.

#### What caused friction

- `rule-ignored` (self-identified, in this retro): the close comment misstates two of the lost denies, although `/ship` says to word it from the stage note.
  It says a URL-prefix deny stops matching `https://host/a/../b` "when the `..` leaves that prefix".
  A probe shows the deny on `https://evil.com/*` misses `https://evil.com/a/../b`, which is still under the prefix, because normalizing turns `//` into `/`.
  It also leaves out the deny on a symlinked directory (`ok/link/../secret`), which the note lists.
  Impact: a wrong statement about a permission rule was public on the issue until corrected.
- `judgment` (reviewer-caught): the docs listed every path that keeps its `..`, and the list was wrong three times.
  Each fix added the case the reviewer had named, and the next round found another: recovered text, then a `shellTools` working directory on Windows.
  Naming the property (the working directory is unknown) with examples ended it.
  `packages/pi-permission-system/docs/retro/1164-wrapper-executed-command-deny.md` records the same call: the plan fixed the named instance and not the class.
  Impact: two extra review rounds (202 s and 208 s) and one amended commit; #1233's body has the same incomplete list and needed a comment.
- `fact`: `committed` rejects a subject over 120 characters, or one ending in `.`, `!`, or `?`, and no skill says so.
  The plan's first subject broke both limits, and a later docs subject ended in `..`.
  Impact: two rejected commits.
- `rule-ignored` (reviewer-caught): the second of those rejections went unseen because the commit and the review of it were sent in one message, although `git-workflow` says to confirm a commit landed.
  Impact: the reviewer was told to review a commit that did not exist; it said so and reviewed the staged text, so the round was not wasted.
- `judgment` (reviewer-caught): the plan called `*/../*` "the exception" to "no deny is weakened", and the review found a whole class of lost denies.
  Impact: one more question for the operator, and a longer close comment.
- `other` (missing tools, operator-caught): this retro wrote three scripts over the session files, because the session readers leave out tool results, and a scratch Vitest file to check one claim about a rule.
  Planning and TDD wrote several scratch gate tests too.
  Impact: about five extra calls in this retro; filed as #1235 and #1236.
- `rule-ignored` (mechanism fired): commands were denied five times for a package path in a shell variable or a search pattern (twice in planning, once each in sync, ship, and this retro) and twice for `cd packages/…`.
  `ask_user` was blocked once in planning and once in TDD for a briefing that was only in reasoning.
  Impact: one repeated call each; the second planning denial meant writing a long spike script again.

#### What the operator steered

- `steer:choice`: "You're writing a lot of code to ascertain something(s).
  Do you need more tools?
  What's missing from your toolkit for retros?", during this retro.
  It led to #1235 and #1236; its reach was left unstated.
- Every gate answer took the recommended option.
- The operator denied one `bash` call that asked on `external_directory` for `/et\c/passwd` and `/et$'c'/passwd`, giving no reason.
  The paths were only there to print how bash expands them, and a harmless word showed the same thing.

### Diagnostic details

- **Model-performance correlation:** every turn and all four subagents (one assessor, three reviewers) ran on `claude-opus-5-6`.
  All four did judgment work, so there is no mismatch.
- **Unused-tool detection:** counting the subagents' models by script was unnecessary, since `read_session_file` labels each turn.
- **Feedback-loop gap analysis:** no gap; `run_tests` and `typecheck` ran in each code step, and the planned mutations ran before each commit.

### Changes made

1. The close comment on #1230: corrected the URL-prefix bullet and added the symlinked-directory one.
2. `.pi/skills/pre-completion/SKILL.md`: when a docs list is missing a case, replace it with the property that decides membership, plus examples.
3. `.pi/skills/git-workflow/SKILL.md`: the subject length and final punctuation that `committed` rejects.
4. Filed #1235 (tool results in the session readers) and #1236 (a tool that shows what the gates would decide).
