---
issue: 1121
issue_title: "pi-permission-system: only a human approves an agent's edit to the policy files or the forwarding tree"
---

# Retro: #1121 — only a human approves an agent's edit to the policy files or the forwarding tree

## Stage: Planning (2026-12-20T20:57:21Z)

### Session summary

Planned ADR 0016 §9's self-protection as a seventh gate that floors any non-deny result to a human-only ask, with a `selfProtection` marker on `ForwardedAccessFacts` that the envelope, `terminalFor`, and the serving policy each read.
The operator settled three gates (every protected write asks with no session option; parent-directory tokens excluded; cross-directory node trees deferred) and deferred the filed follow-up [#1198] to a later phase.
The plan has eleven steps: five preparatory `refactor:` steps, two `refactor:` consumer steps, one `feat!:`, one end-to-end `test:`, and one `docs:`.

### Observations

- The serving node answers a forwarded request from its own rules (`ResolverServingPolicy`), so without the wire marker a parent's catch-all `allow` would auto-approve a child's protected write; this is the design's load-bearing finding, not the local gate.
- Measured with a disposable vitest spike over 943 pi-packages session files (since deleted): 120 `write`/`edit` calls and 110 parsed bash calls (all unproven, none proven writes) would prompt; a parent-directory rule would add 255; one relaxed `pi` launch.
  A per-file session grant would have saved 32 of 120 prompts.
- Verified in Pi 1.6.1's compiled `dist/cli/args.js` and `agent-session-services.js`: a boolean extension flag is set `true` for `--flag=anything`, so the launch detector treats `--auto-approve=false` as relaxing.
- The tidy-first assessor corrected four design points before the plan recorded them: an `argv` field on every `BashCommand` would break ~112 exact-shape assertions (now a sparse `relaxedPiLaunch?: true`); `buildToolAskPayload` over a path-resolved check yields `value: "path_write"` (path targets use `buildPathAskPayload`); the session zone cannot import `src/types.ts` (`ProtectedRoot` is exported from `config/`); `PermissionSession` declares `implements ToolCallGateInputs`.
- The flag names move to `src/config/launch-flags.ts` so the bash analysis and `pi.registerFlag` read one table, instead of a drift test.
- [#1156] (a reported `write`/`edit` deny bypass under the agent-dir roots) is a sibling; its reporter ran 45.1.0, before [#1120], so a session grant overriding the deny is a lead for that issue.
- PR [#983] (`authorizerTrust`) is still open; the cap is placed ahead of the license check so its lift cannot reach a protected ask.

#### Deferred tidyings

- `src/handlers/gates/path.ts` and `external-directory.ts`: the `getToolInputPath` → `forToolPath` pair, repeated a third time by the new gate (assessor Optional, about two lines per site).
- `src/handlers/gates/tool-call-gate-pipeline.ts`: build the tool's `AccessPath` once per call, as `BashProgram` is parsed once, rather than in each gate.

## Stage: Implementation (TDD) (2026-12-20T21:33:00Z)

### Session summary

All eleven TDD steps landed as eleven commits, from `refactor(pi-permission-system): name the global agents directory once` to `docs(pi-permission-system): document self-protection`.
The `pi-permission-system` suite went from 7433 to 7507 passing (+74, the 2 expected failures unchanged), and root `test`, `check`, `lint`, and `fallow dead-code` are green after the last step.
The session stopped at the operator's request, before the pre-completion review.

### Observations

- Not done yet: the pre-completion reviewer has not been dispatched.
  The next session loads the `pre-completion` skill, scopes the diff to the plan commit (`git diff --name-only d33972281^..HEAD`), settles any findings, and only then runs `/ship 1121`.
- Deviations from the plan, each named in its commit body where it changed a commit:
  - Step 4 left `RELAXING_LAUNCH_FLAGS` out of `config/launch-flags.ts` until step 5, the first reader, so no step exported an unread symbol.
  - Step 7's wire tests sit in `test/authority/forwarding-io.test.ts` beside the `floor` and license round-trips, not in `forwarded-request-schema.test.ts`.
  - Step 10 dropped the extra `runner.test.ts` case: the composition-root unrestricted test drives the same override through the real runner, and removing the override killed it.
- Every planned killing mutation ran through `mutate` and killed its predicted tests.
  `ProtectedPaths`' absolute-path guard first survived its mutation, because a relative token resolved against the Vitest process directory and matched nothing either way; rooting that test's protected root at `process.cwd()` made the guard load-bearing.
  Step 7's ordering mutation (license checked before the protection) touched no single line, so it ran as a one-off script that restored the file in `finally`; it killed the licensed-and-protected case.
- The gate found absolute bash tokens outside the cwd through `pathRuleCandidates()` alone, so `externalAccesses()` was not needed.
- The changelog preview has exactly one line, the `feat(pi-permission-system)!:` subject; every other commit is `refactor:`, `test:`, or `docs:`.
- Pre-completion reviewer: not yet run.
- Live check: not run.

## Stage: Implementation — TDD, pre-completion review (2026-12-20T22:08:07Z)

### Session summary

Ran the pre-completion review the previous session left undone; it returned FAIL in round 1 and WARN in round 2, and every finding is now settled by the operator.
The fixes were folded into the unpushed commits they correct (autosquash), plus two new `docs:` commits; the `pi-permission-system` suite went from 7507 to 7516 passing (+9).
The changelog preview still has exactly one line, the `feat(pi-permission-system)!:` subject.

### Observations

- Round 1 FAIL, fixed: on a case-insensitive volume (macOS's default) a write to a not-yet-existing `Config.local.json` created the file Pi then loads as `config.local.json`, unprompted, because canonicalization keeps a missing name's typed case and the POSIX flavor compares case-sensitively.
  `ProtectedPaths` now case-folds both sides on every platform (operator chose this over a darwin-only fold or accepting the gap); folded into `refactor(pi-permission-system): match a path against labelled protected roots`, and making the fold the identity kills exactly the two new tests.
- Round 1 WARN, docs corrected: the dialog still shows "for this session" on a protected ask (`permission-dialog.ts` offers it whenever the prompt approves); with no `sessionApproval`, `permission-gate.ts` turns that answer into a plain allow and a serving node records nothing.
  The operator kept the dialog and had the docs say the answer approves only that call; the plan's Background claim that the option is withheld was wrong.
- Round 1 WARN, folded in: Pi's own `--no-extensions`/`-ne` (verified exact-match in Pi 1.6.1 `dist/cli/args.js`) and `npx`/`pnpm dlx` launches naming `@earendil-works/pi-coding-agent[@version]` are now relaxed launches; folded into `refactor(pi-permission-system): mark a bash unit that launches pi with a relaxing flag`, with six mutations each killing its predicted tests.
  The `feat!:` body and `BREAKING CHANGE:` footer were reworded to name `--no-extensions` and the one-call session answer.
- Round 1 WARN, filed: a write inside a `bash -c`/`sh -c`/`eval` payload reaches the self-protection gate as no protected target, so only the ordinary wrapper floor asks, and auto-approve or a link may answer it.
  Filed as [#1200], dispositioned "deferred to a later phase" in the Phase 16 sweep list (operator decision), and listed with the other unresolved-path gaps in `configuration.md`.
- Round 2 WARN, accepted (operator decision): `-ne` after any `pi`-basenamed word (`git -C ../pi grep -ne foo`) is a fail-closed false positive.
  Measured over this repo's 140 session directories: 0 such commands, and all 7 `pi … -ne` commands were real `pi -ne -e <probe>` live-check launches, which now prompt (and are denied headless).
- Round 2 WARN, accepted as gaps and documented: a tarball or URL package spec and the Windows shims `pi.cmd`/`pi.exe` are not detected.
- Pre-completion reviewer: round 1 FAIL, round 2 WARN; every finding settled as above.
- Live check (run at `/ship`, operator decision): installed Pi 1.10.0, `pi -p -ne -e packages/pi-permission-system/src/index.ts` under a scratch `PI_CODING_AGENT_DIR` whose config is `{"permission": {"*": "allow"}}`, in a scratch project.
  With no UI, a `write` to `.pi/agents/probe1.md` was refused under `<policy-file>` while a control `write` succeeded; under `--auto-approve`, `.pi/agents/probe2.md` and the case-variant `.pi/Extensions/pi-permission-system/Config.local.json` were both refused with one `auto_approve_refused` each; under `--unrestricted` the protected write succeeded, logged `permission_request.unrestricted`; a bash `pi -ne --version` was refused under `<relaxed-pi-launch>` while a control `echo` ran.

## Stage: Final Retrospective (2026-12-20T23:16:24Z)

### Session summary

Two trunk sessions carried #1121: one planned it and landed all eleven TDD steps before the operator stopped it for context, and a second ran the pre-completion review (round 1 FAIL, round 2 WARN), folded the fixes into the unpushed commits, ran a four-arm live check, shipped `pi-permission-system-v55.0.0`, and closed the issue.
Follow-up [#1200] (inline-shell payload writes) was filed and deferred to a later phase.

### Observations

#### What went well

- The pre-completion reviewer's re-derivation mandate ("enumerate your own candidate inputs", with five named invariants) found a real bypass the plan and 74 new tests missed: a case-variant spelling of a not-yet-existing protected file on macOS.
  The live check then reproduced the fix through real Pi (`Config.local.json` under `.pi/Extensions/` refused under `--auto-approve`).
- Review fixes on unpushed work landed as `git commit --fixup` plus a scripted `rebase -i --autosquash`, with an `exec git commit --amend -F` line rewording the `feat!:` footer in the same pass; a backup tag and an empty `git diff <tag> HEAD` proved the tree unchanged.
  The changelog kept its single `feat!:` line instead of gaining `fix:` lines for an unreleased feature.
- The live check isolated the checkout from both the published copy and the repo's own policy: a scratch `PI_CODING_AGENT_DIR` holding a copied `auth.json`, a `{"permission": {"*": "allow"}}` config, and an empty `settings.json`, with `pi -p --no-session -ne -e <checkout>/src/index.ts` run from a scratch project, so only self-protection could turn a write into an ask.

#### What caused friction

- `fact` — the plan's `ProtectedPaths` tests pinned a case-differing spelling only under the win32 flavor; nothing written says that the canonical alias carries the on-disk spelling only for an entry that exists, so a not-yet-existing name keeps its typed case on a case-insensitive macOS volume ([#1016]'s documented residual).
  Impact: a pre-completion FAIL, a test-and-fix commit folded back into step 3, and a second review round; operator-caught via the reviewer.
- `judgment` — the plan's Background stated, citing `permission-dialog.ts:fallbackRoster`, that the session option is offered only with a recordable `sessionApproval`; that function offers it whenever the prompt approves.
  Impact: four docs and the `BREAKING CHANGE:` footer promised an option the dialog did not withhold; one `docs:` commit and a reworded footer; caught by the reviewer.
- `judgment` — the plan derived the relaxing-launch list from the flags this package registers, missing Pi's own `--no-extensions`, which drops the permission system entirely, and the `npx`/`pnpm dlx` package-spec spelling.
  Impact: one folded-in detector change (seven tests, six mutations) after review; caught by the reviewer.
- `rule-ignored` — a `git add` batch bound `P=packages/pi-permission-system`, against `AGENTS.md`'s "never bind one to a shell variable".
  Impact: one denied call, re-run with full paths; the policy rule enforced it, self-identified.
- `rule-ignored` — three `ask_user` calls (one in planning, two in review) carried only thinking blocks, against `clarification-gates`' "Emit that briefing in the same message as the `ask_user` call".
  Impact: one wasted call each, recovered by asking in chat; the `ask_user` guard enforced it each time.
- `slip` — a two-entry `Edit` on `protected-paths.ts` overlapped its own regions.
  Impact: one rejected call, merged and re-run.

#### What the operator steered

- `steer:choice`: "We have used a lot of context window at this point.
  I'm thinking we should consider a good stopping point to resume in a new session.", after the TDD session had landed all eleven steps; the pre-completion review moved to a new session.
  Reach unstated.
  No earlier retro records the same choice.

Every gate answer took the recommended option or had none (the coverage-gap multi-select), so none is a `steer:choice`.

### Diagnostic details

- **Model-performance correlation** — both sessions ran `anthropic/claude-opus-5-5`; the two `pre-completion-reviewer` dispatches ran judgment-heavy security review (662 s and 301 s), an appropriate match.
- **Feedback-loop gap analysis** — each review fix ran its own test file, a mutation battery, and the four root gates before the autosquash; the round-2 comment-only squash re-ran lint, check, and the two affected files rather than the full suite, stated in the report.

### Changes made

1. `.pi/skills/package-pi-permission-system/SKILL.md` (Implementation Priorities): a check that only tightens folds case on every platform, and a rule that can allow does not ([#1016]).
2. `.pi/skills/package-pi-permission-system/SKILL.md` (Testing): the isolated live-check recipe (scratch `PI_CODING_AGENT_DIR`, `pi -p --no-session -ne -e <checkout>/…/src/index.ts`, a control arm), noting that the `pi -ne` launch itself now prompts.

[#983]: https://github.com/gotgenes/pi-packages/pull/983
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1016]: https://github.com/gotgenes/pi-packages/issues/1016
[#1156]: https://github.com/gotgenes/pi-packages/issues/1156
[#1198]: https://github.com/gotgenes/pi-packages/issues/1198
[#1200]: https://github.com/gotgenes/pi-packages/issues/1200
