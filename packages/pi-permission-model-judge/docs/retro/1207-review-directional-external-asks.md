---
issue: 1207
issue_title: "pi-permission-model-judge: proven reads and writes outside the working directory are never reviewed"
---

# Retro: #1207 — pi-permission-model-judge: proven reads and writes outside the working directory are never reviewed

## Stage: Planning (2026-12-22T04:23:55Z)

### Session summary

Confirmed the issue's diagnosis in `src/typo-reviewer.ts` and in the two `pi-permission-system` gates that pick the surface.
Settled the design with the operator, ran it as a disposable spike (96 of 96 tests, `tsc` clean, all five step 2 mutations killed), discarded the spike, and wrote a five-step plan.

### Observations

- Operator decisions: a local family rule in the judge, a plain `fix:`, and two extra docs changes (the `cross-extension-api.md` correction and the sibling-checkout note).
- Rejected: exporting `surfaceFamilyOf` (two ordered releases and a breaking peer-floor bump), three literal names (a new suffix would recreate this bug), and `payload.kind` (ADR 0011 limits the payload to presentation).
- The operator's log shows 16 directional asks with a matching path and no decision entry; the issue counted 18 with a different path extraction.
- The operator approved 13 of those 16, so the fix will also send legitimate reads to the model.
  Six of 56 past denials were for paths that exist on disk.
  The operator should exempt their sibling checkouts in their own `typoPatterns`; the plan does not edit that config.
- The featured dropped-prefix pattern matches the bare `development/pi/pi-packages` directory, although the docs call that path exempt.
  This is an open question in the plan, not part of the fix.
- The Tidy First assessor found that `log.review(DECISION_EVENT, record)` does not compile, because `DecisionBase` is an interface; the plan keeps the spread.
- The live check needs a fresh Pi session that loads the judge from this checkout.

## Stage: Implementation — TDD (2026-12-22T04:33:26Z)

### Session summary

Completed all five plan steps: the record refactor, the family rule with its tests, two judge docs commits, and the `cross-extension-api.md` correction.
Two review rounds then added a second fix (a subagent's whole `bash` command is no longer matched as a path) and a docs commit on which form of a path the patterns see.
The judge's suite went from 90 to 97 tests, and the root `check`, `lint`, `test`, and `fallow dead-code` gates pass.

### Observations

- The five plan steps landed as written, and every planned mutation was killed by the tests it named.
  The second fix and the last docs commit are additions the operator approved after review.
- Live check: run with `pi -p --approve` from the repo root.
  A `read` of `~/development/pi/pi-nocd/README.md` was denied with the corrected path, and the review log gained a `model_judge.decision` entry with `surface: "external_directory_read"`.
  The second fix was tried at ship time, through a subagent in an interactive session.
  `ls ~/development/pi/pi-nocd/ -la` was denied, with the resolved path on the record.
  `ls /opt/homebrew/etc # development/pi/pi-nocd/README.md` left no `model_judge.decision` entry and reached the prompt.
- Pre-completion reviewer, round 1: WARN (fixed).
  `candidatePathsOf` tested a forwarded `bash` ask's `value`, the whole command, as if it were a path.
  Two of the 78 decisions in the operator's log hold a command in `path`; both deferred.
- Pre-completion reviewer, round 2: WARN (documented, with a follow-up).
  Ignoring `value` also drops the typed path of a forwarded file-tool ask, which matters mainly on Windows.
  The operator chose to document it here and to have `pi-permission-system` forward `path` separately, filed as #1208.
  A list of file-tool names in the judge was rejected because it could go stale silently, as the surface name did in this issue.
- Pre-completion reviewer, round 3: WARN (fixed).
  Two sentences in the new docs commit overstated what an ask carries; both were corrected in that commit.
- The first run of the second fix's test raced the source edit in the same message, so its Red was invalid; reverting the guard with `mutate` supplied the evidence instead.
- When #1208 ships, the resolved-path paragraphs under `typoPatterns` in `docs/configuration.md` need an update.

## Stage: Final Retrospective (2026-12-22T05:22:03Z)

### Session summary

Planned, implemented, shipped, and reviewed #1207 in one session: `pi-permission-model-judge` 5.0.1 and `pi-permission-system` 56.0.1.
The planned five-step fix landed cleanly; review then exposed an older bug that the fix widened, and correcting it took three more review passes.
The typed-path gap that correction left is filed as #1208, and the operator's own `typoPatterns` now exempt their sibling checkouts.

### Observations

#### What went well

- The reviewer was told to enumerate its own ask shapes, and it found the command-as-path bug, which no test, spike, or mutation could see.
- The ship-time live check drove an interactive session through `tmux` with two subagent commands.
  Putting the typo in a shell comment (`ls /opt/homebrew/etc # development/pi/pi-nocd/README.md`) isolated the second fix: the resolved path was clean and only the command text matched.
- Reverting the guard with `mutate` replaced an invalid Red run in one call.

#### What caused friction

- `judgment` (reviewer-caught): planning did not notice that the judge matched a forwarded `bash` ask's whole command as a path.
  The planning session had printed the #630 plan's risk table, which names this case, and had read `candidatePathsOf`.
  The surface check had been hiding it for directional asks.
  Impact: a second `fix:` commit and three more review passes.
- `rule-ignored` (reviewer-caught): three claims about what an ask carries were written without checking the code that builds it.
  They were "asks from an older subagent stay as they are" (told to the operator at a gate), "nothing here tells the two apart" (source comment), and "carry the resolved path alone" (docs).
  `AGENTS.md` principle 1 and the `clarification-gates` skill both cover this.
  Impact: one correction to the operator, one commit amended twice, two edits to #1208, and two of the review passes.
- `rule-ignored` (operator-caught): the round-2 gate used "typed path" without defining it, and all its options assumed the judge must work with what the forwarded ask already carries.
  `clarification-gates` covers both: define terms first, and offer the option that removes a shared premise.
  Impact: two extra round trips; the better design (forward `path`, #1208) appeared only after the operator's second question.
- `rule-ignored` (self-identified): calls that depended on each other went out in one message, which Pi runs in parallel.
  A Vitest Red run raced the `Edit` that made it pass, and the post-release `git pull` ran beside `ci_watch` instead of after it.
  Impact: one invalid Red replaced by a mutation, and one extra investigation of a release that was fine.
- `rule-ignored` (self-identified here): two Red runs piped Vitest through `grep`, against the `testing` skill.
  Impact: none here, but this is at least the seventh retro to record it.
- `rule-ignored` (self-identified): the operator was told several times that sibling checkouts could be wrongly denied, on the evidence that 6 of 56 past denials were for paths that exist.
  All six came from `claude-haiku-4-5` under older instructions; the current instructions already defer on other checkouts, and the one such review under them did defer.
  The config file had been opened by script, but only its patterns were printed.
  Impact: an overstated risk at the planning gate and in the plan; no rework.
- `rule-ignored` (mechanism fired): two planning commands were denied for `cd packages/…` and for binding a package path to a variable.
  Impact: two re-issued commands.
- `slip` (mechanism fired): the first reviewer-WARN `ask_user` call had no visible text, and the text-first guard blocked it.
  Impact: the gate was rewritten as plain text; #1087 tracks the guard's permanent home.
- `other`: a Homebrew upgrade broke `node` for under a minute, failing one lint run and two commits.
  Impact: one diagnostic call and a retry.

#### What the operator steered

- `steer:choice`: "I think it would be nice to restore it for file tools, but you said something could fall out of sync or out of date?", after the agent recommended documenting the typed-path gap.
  Reach unstated; no earlier retro records the same choice.
- `steer:choice`: "I accept 2 but I want to hold off on 1, for now.
  Let's continue to monitor this.", after the agent recommended both retro proposals.
  Proposal 1 was an issue for a project extension that makes `edit` and `write` sequential, so Pi runs a message's calls in order when it edits a file.
  Reach unstated; the hold covers this proposal only.
- Every other gate answer took the recommended option.
  "Sorry, what do you mean by "typed path" and also "Restore the typed path"?" was a question about the gate, not a choice.

### Diagnostic details

- **Model-performance correlation:** every turn, and all four subagent transcripts (the tidy-first assessor and three reviewer sessions, one resumed), ran on `anthropic/claude-opus-5-6`.
  All of that work was judgment-heavy, so there is no mismatch.
- **Feedback-loop gap analysis:** the package suite and `tsc` ran at each code step and the root gates after each commit batch; no gap.
- **Batching, measured over this repo's transcripts:** in December so far, 138 messages ran Vitest in the same parallel message as an `edit` or `write`, out of 1,040 messages with an edit.
  October (sessions from the 15th on) had 85 of 658 and November had 83 of 960.
- **Piped Vitest, same transcripts:** 308 of 511 commands in December, 327 of 482 in November, and 247 of 411 in October.
  The count is a regex match on `vitest run … |` with `tail`, `grep`, `head`, `rg`, or `sed`, so it is approximate.

### Changes made

1. Commented on #1190 with the piped-Vitest counts above.
2. Held, by operator decision: the sequential `edit`/`write` extension.
   The batching counts above are the baseline for a later retro to compare against; a count shows how often the calls share a message, not how often the race changed a result.
