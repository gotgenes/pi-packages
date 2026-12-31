---
issue: 1191
issue_title: "pi-subagents: one agent file with invalid YAML frontmatter stops every custom agent from loading"
---

# Retro: #1191 — pi-subagents: one agent file with invalid YAML frontmatter stops every custom agent from loading

## Stage: Planning (2026-12-30T21:28:07Z)

### Session summary

Planned one breaking change covering #1191, #1196, and agent names that differ only in case.
A name whose file cannot be loaded is refused, with the file and reason, until the file is fixed.
The plan has four preparatory commits, four behavior commits, and one docs commit.

### Observations

- **The defect is worse than the issue says.**
  Pi itself exits 1 in `pi -p` and interactive mode, and the message does not name the agent file.
- **Why skipping was rejected.**
  An unknown type runs as `general-purpose` with every built-in tool, so skipping a restricted custom agent gives its callers more access, not less.
  The operator chose refusal for every broken name, not only those that replace another agent.
- **Scope added.**
  Frontmatter that is not a mapping (`tools:read`) and an unreadable file get the same treatment, and an unknown type is refused when `general-purpose` is disabled or broken.
  The operator saw these listed at the gate and did not object.
- **Found by the assessor.**
  A queued agent resolves its config again when it starts, so a file broken in between would have run with no prompt or tools; `assembleSessionConfig` now refuses it.
  Pi also sets `parentSession` on user forks, as a file path where this package stores a session ID, so the child check tells the two apart.
- **Credit.**
  Steps 5, 7, and 8 carry a `Co-authored-by:` trailer for Evgeny Grigorenko, whose commits are in PRs #1226, #1227, and #1228.
- **At ship time.**
  Close #1196 along with #1191.
  The three PRs are already closed.

#### Deferred tidyings

- `packages/pi-subagents/src/config/agent-types.ts`: `AgentTypeRegistry.DEFAULT_AGENT_NAMES` has no `src/` consumer, only tests.

## Stage: Implementation — TDD (2026-12-31T04:52:10Z)

### Session summary

Completed all nine steps of the plan: four preparatory commits, four behavior commits, and one docs commit.
The `pi-subagents` suite went from 2283 to 2327 tests, and every mutation the plan named was killed.

### Observations

- **Live check: run, in Pi 1.12.0, in a temporary project with one valid and one broken agent file.**
  `pi -p` started, wrote one warning to stderr, refused `reviewer` with the file and reason, and ran the valid agent.
  Interactive `pi` showed the warning once and nothing more when a child ran.
  A probe extension confirmed that the child loaded project extensions, so its silence was not for want of the package.
- **One more mutation than planned.**
  Keying the registry's overlay by `config.name` left two of the three case tests green, because `explore` is already lowercase.
  Keying the built-in side by `config.name` kills those two.
- **Parser message.**
  Pi's parser reports an unquoted `*` key as `Unexpected scalar at node end`, so the tests pin only how each message opens and that the offending line is quoted.
- **Environment.**
  A `brew upgrade` during step 5 removed `node` for a moment, and the checks that failed then passed unchanged when re-run.

#### Pre-completion reviewer, round 1: WARN, settled

The operator chose to fix all three findings, in `fix(pi-subagents-worktrees): isolate a listed agent whatever the case of its name` and `fix(pi-subagents)!: refuse an agent file whose frontmatter is misplaced or tagged as another type`.
The first adds a second package to release with this change.
Issue #1248 holds the matching gap in `pi-permission-system`; the operator made it a new step of that package's Phase 16, after #1194.
As found:

1. **Worktree isolation can be lost.**
   `packages/pi-subagents-worktrees/src/workspace-provider.ts` compares `worktreeAgents` with the agent's name exactly.
   With `worktreeAgents: ["Explore"]` and a user `explore.md`, a call to `Explore` now resolves to `explore`, misses the list, and runs in the parent's directory without a notice.
   The case-insensitive names commit introduces this.
2. **A block that does not start the file is ignored.**
   A blank line or a space before the opening `---` still loads the agent with all seven tools, because Pi reads such a file as having no frontmatter.
   This was so before the change, and it has the same effect as #1196.
3. **Tagged YAML roots pass the mapping check.**
   A root tagged `!!omap`, `!!set`, `!!binary`, or `!!timestamp` is an object but not a plain one, so it loads with all seven tools.

The reviewer also noted two smaller things.
A queued agent whose file is deleted, not broken, before it starts still runs as `general-purpose`, as it did before.
`---tools: read` loads with all seven tools, because Pi drops the character after the opening `---`; the second fix covers it.

#### Pre-completion reviewer, round 2: WARN, settled

This round covered the two fixes.
The operator chose to file the first finding as #1249 and name the risk in the docs and the breaking-change note, and to fix the second.
The fix is `fix(pi-subagents)!: refuse an agent file whose frontmatter ends early at a divider`.
As found:

1. **A global agent's permission rules can be lost on a case-sensitive file system.**
   `AgentFileLocator` in `pi-permission-system` opens `<name>.md` in both agent directories, using the spelling the agent reports.
   With a global `Explore.md` and a project `explore.md`, a call to `Explore` now runs as `explore`, so the global file's `permission:` block is not found.
   Confirmed afterwards by running `FilePolicyLoader` on a case-sensitive disk image.
2. **A `---` line inside the block ends it early.**
   A `tools:` line below a divider such as `--- # tools` becomes prompt text, and the agent gets all seven tools.
   Reproduced through the real loader.
   None of the 1,426 frontmatter blocks checked has anything but whitespace after its closing `---`.
3. **Smaller points.**
   The docs row for a misplaced `---` does not say to remove a rule that opens a prompt.
   The breaking-change note says "invisible characters", but only whitespace and Unicode format characters are covered.
   Auto-approval scoped to an agent by name in `pi-permission-system` compares case exactly, which can only leave an ask in place.

#### Pre-completion reviewer, rounds 3 and 4: WARN, settled

Round 3 found that an opening line of five or more dashes still lost a key, and that the docs gave the wrong fix for some closing lines.
Sweeping every character after three to nine dashes turned up two more such openings, so the rule became the plain one: only whitespace may directly follow the opening `---`.
Round 4 compared the check with Pi's parser on about 2.6 million short strings and found no defect in the code.
Its four findings were wording, plus shapes missing from #1248, and all are fixed; those last edits had no review of their own.

The suites ended at 2348 tests for `pi-subagents` (from 2283) and 76 for `pi-subagents-worktrees` (from 74).

#### For `/sync-worktree` and `/ship`

- Release both `pi-subagents` and `pi-subagents-worktrees`, and close #1196 with #1191.
- `origin/main` also added a link definition at the end of `pi-permission-system`'s `roadmap.md`, so expect a small conflict there; keep both lines.
- The operator made #1249 a new step of `pi-permission-system`'s Phase 16, after #1248.

#### Lesson

Three rounds each found another way to lose a `tools:` line at a `---` line.
Sweeping every character at each position of the delimiter lines before the first review would have found them together.

## Stage: Sync (worktree) (2026-12-31T05:54:34Z)

### Session summary

Root lint and `pnpm fallow dead-code` passed before the rebase.
The plan's marker is `**Release:** ship independently`: `pi-subagents` takes a major release and `pi-subagents-worktrees` a patch, and #1196 closes with #1191.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1191--/2026-12-30T22-58-37-171Z_01a2c92d-45f2-71c2-84f0-2906de60796e.jsonl` — read with `read_session_file({ path: "/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1191--/2026-12-30T22-58-37-171Z_01a2c92d-45f2-71c2-84f0-2906de60796e.jsonl" })` for message-level verification at land/retro time.

### Observations

- The last open decision, where #1249 goes in the `pi-permission-system` roadmap, was settled here: a new step after #1248.
- The live check predates the fixes made in review, which tests alone cover.
- The branch adds two steps to `pi-permission-system`'s `roadmap.md`; that package's source is unchanged, and it needs no release.

## Stage: Final Retrospective (2026-12-31T06:07:35Z)

### Session summary

Shipped #1191 with #1196 as `pi-subagents` 28.0.0 and `pi-subagents-worktrees` 0.3.4; CI and the release run passed the first time.
The planned work went smoothly, and most of the friction was four review rounds on one function, `delimiterProblem`.

### Observations

#### What went well

- The case-sensitivity gap in #1249 was confirmed by running `FilePolicyLoader` on a case-sensitive disk image, which macOS can create without a Linux host.
- The `tidy-first-assessor` found two design errors before the plan was written: a queued agent resolves its config again when it starts, and Pi sets `parentSession` on forks too.
- `/ship` had nothing to repair: the merge fast-forwarded, and the sync note named both packages and the second issue to close.

#### What caused friction

- `rule-ignored` (reviewer-caught): the plan tested 17 hand-picked frontmatter shapes and 1,555 real files.
  `.pi/prompts/plan-issue.md` says a parser's testable surface is its input domain "rather than the inputs you can picture", but the step it then gives is to run real samples.
  Real samples show false alarms, and every defect here was a miss.
  After round 1 the sweep covered only the opening line, so round 2 found the closing line.
  Earlier retros with the same cause: `packages/pi-permission-system/docs/retro/1064-bare-env-runs-no-command.md`, `1083-fold-home-prefixed-cd-target.md`, `1128-wrapper-inner-command-spellings.md`, and `1218-skill-rules-cover-reads.md` beside it, and `docs/retro/1190-run-tests-tool.md`.
  Impact: three extra review rounds, two extra breaking `fix:` commits, and three history rewrites.
- `rule-ignored` (self-identified, in this retro): the sweeps behind the counts in these notes were spike files, deleted after each run.
  The #1083, #1201, and #1218 retros record the same deletion.
  Impact: nothing in the suite would notice if Pi's parser changed, which the package skill lists as a silent break.
- `fact` (operator-caught): `mktemp -d` creates its directory under `/var/folders`, where the permission policy asks; it allows `/tmp`.
  Planning used `/tmp/pi1191.XXXX` and was never asked.
  Impact: six prompts in the TDD session, which waited about 25 minutes in total (measured from the permission log), and one denied command.
- `rule-ignored` (self-identified, in this retro): the sync note said the live check predated the review fixes, and `/ship` reported that at the end instead of asking first.
  Impact: the misplaced, tagged, and divider refusals shipped without a live run.
  Run in this retro against the shipped source, `pi -p` refused the misplaced and divider files with their reasons, warned about all three, and ran a healthy agent.
- `slip` (self-identified): a denied command held step 2's commit, and the next call in the same message committed step 2's test change under step 3's subject.
  Impact: one repair call, nothing pushed.
- `rule-ignored` (mechanism fired): `cd packages/…` was denied once in planning and twice in TDD, a package path bound to a variable once in each, and a search pattern once in this retro; `ask_user` was blocked once in TDD and once in sync for having no text block.
  Impact: re-sent calls only.

Two interruptions came from outside the work: a Homebrew upgrade that removed `node` for a moment, and a network outage that stopped TDD from 23:43 to 04:17.

#### What the operator steered

- `steer:fact`: "We did a brew upgrade", while the agent was working out why `node` had vanished.
- `steer:choice`: "Use /tmp as the path.", denying a command on a `/var/folders` disk image; reach unstated.
  `docs/retro/1217-split-architecture-docs-by-purpose.md` records a denied scratch location too, but for a script under `~/.cache`.

Every gate answer took the recommendation.

### Diagnostic details

- **Model-performance correlation:** the main sessions, the assessor, and all four reviewer rounds ran on `claude-opus-5-6`.
  The reviewer's generated inputs are what found the defects.
- **Escalation-delay tracking:** `delimiterProblem` changed after each of rounds 1 to 3; the first WARN was the point to generate every combination.
- **Feedback-loop gap analysis:** tests, types, and mutations ran at every step.
  The gap was the missing sweep at step 7, where the check was written.

### Changes made

1. `packages/pi-subagents/test/config/agent-file-sweep.test.ts`: 84,672 generated agent files, read through Pi's own parser; none may load with every built-in tool.
   It passes on the shipped check, and fails on the versions rounds 1 and 2 reviewed and with round 3's opening-line rule restored.
2. `.pi/prompts/plan-issue.md`: a plan that adds a parser or matcher includes a generated sweep as a committed test; real samples are for false alarms.
3. `.pi/skills/shell-traps/SKILL.md`: scratch directories are created under `/tmp`.
   The live-check recipe in `.pi/skills/package-pi-permission-system/SKILL.md` now does the same.
