---
issue: 1165
issue_title: "pi-permission-system: settle the domain vocabulary — policy, rule origin, decider, check"
---

# Retro: #1165 — pi-permission-system: settle the domain vocabulary — policy, rule origin, decider, check

## Stage: Vocabulary exploration (2026-12-02T05:22:38Z)

### Session summary

The session began as `/plan-issue` for [#1124] and stopped before a plan was written: the design gate's first question (what the event's new `channel` field names) was answered with a question about whether `origin` names a scope, and the session turned into an interactive walk through the package's domain vocabulary.
The settled and proposed terms are recorded below and in this issue, which was filed to own this work; [#1124] is now planned behind it.
A side exploration found that a wrapper's executed command is never checked against its own rules and filed it as [#1164].

### Observations

Settled with the operator:

- **Rule key** is a rule's surface plus its pattern (`bash` + `git *`).
- **Action** is what a rule specifies (`allow`, `ask`, `deny`); `PermissionState`/`state` in code are the same concept, and the event's `result` is the **decision**, not an action.
- **Policy** holds rules only, and a policy is one policy source's rules: the global policy, the project-local policy, an agent policy, the session policy, the default policy.
- **Composed policy** is every policy in layer order for one agent at one moment; composing includes rewrites (the fail-closed floor); "effective policy" stays undefined.
- **Layer** is `default` → `baseline` → `config` → `session`; `default` replaces `builtin`.
- **Rule origin** is the policy source a rule came from, at the finest grain known, replacing both the `RuleOrigin` string and `Rule.layer`: `{layer: "default"} | {layer: "baseline"} | {layer: "config", scope, file} | {layer: "session", grantedBy: "prompt" | "forwarded" | "serving"}`.
- The published `origin` string is **replaced** by the structured rule origin (a `feat!:` in [#1124]; ADR 0016 K5 amended by this issue).
- The fail-closed **floor** is a marker on the rule (`floor: "fail-closed"`), so a floored rule keeps its origin.
- **Matched rule** is the rule a check resolved to; **decider** is what decided a request (`decidedBy`), and `DecisionSource` becomes `Decider`.
- "Origin" and "source" are always used in a phrase (rule origin, policy source), never bare.
- **Command unit** is specific to bash.
- Unrestricted's place in the composed policy is named when [#1119] is planned.

Proposed and not yet confirmed: access, check (one access resolved against the composed policy), check result, resolved action, request, candidate value, compound unit, nested unit, wrapper unit, executed command, and combining rule as an umbrella over last-match-wins, most-restrictive-wins, inner-replaces-outer, and the wrapper's rule.
The levels under a tool call are gate → request → check (one per access) → candidate value.

Left open for the glossary's `Open questions` (operator decision): channel versus the outcome-changing settings and its `debugLog` example; splitting "runtime knob" into outcome-changing and display settings; auto-approve's `scope` (perhaps *coverage*) and dropping "mode"; session rule versus session approval versus grant; the four bare `source`s in code; whether `ruleset` stays as the plain data word.

Comparing against AWS IAM, Cedar, XACML, and OPA came late and changed answers: the operator first chose a broad "policy" (rules plus outcome-changing settings) and reversed it once every external system turned out to mean rules only.
Bring the external comparison to the first vocabulary gate next time; the comparison was made from memory and must be checked against each system's docs before it lands in `docs/domain-model.md`.

A miscount reached the operator: the missing-session-id gap was first stated as 816 records, and a re-run of the same window measured 671; [#1166] cites the measured number.

Filed from this session: [#1164] (new Phase 16 step after [#1120]), this issue (new step before [#1124], which became `feat!:` with a hard dependency on it), [#1166] (out of scope for the roadmap).
The worktree and branch still carry [#1124]'s number; no plan for [#1124] was committed.

## Stage: Planning (2026-12-02T05:27:12Z)

### Session summary

Wrote the plan in retrospect, in the same session that settled the vocabulary, at `docs/plans/1165-domain-vocabulary.md`.
It is docs only and runs through `/build-plan`: six steps covering the policy-side glossary entries, a confirmation gate and then the checking-side entries, the `Open questions` section, `docs/domain-model.md`, the ADR 0016 K5 amendment, and the roadmap mark.

### Observations

- The glossary and the domain model describe today's `origin` string, not the settled structured shape; that shape lives only in the K5 amendment until [#1124] builds it, and the plan names this as an invariant for the reviewer.
- The checking-side terms (check, request, access, candidate value, the unit kinds, combining rule) were proposed but never confirmed, so the plan opens step 2 with an `ask_user` gate rather than writing them as settled.
- Two glossary anchors are renamed (`#origin` → `#rule-origin`, `#ruleset` → `#composed-policy`); a repo-wide grep found one cross-file linker, in `architecture.md`, and the plan updates it instead of keeping stub headings.
- Step 4 verifies the IAM, Cedar, XACML, and OPA rows against each system's docs before writing them, since the comparison was made from memory.

## Stage: Implementation — Build (2026-12-02T06:37:01Z)

### Session summary

All six plan steps landed in the same session that planned them: the policy-side and checking-side glossary entries, the `## Open questions` section, `docs/domain-model.md` (linked from the glossary, the README, and the package skill), the ADR 0016 K5 amendment, and the roadmap `✅`.
Three more `docs:` commits answered the pre-completion reviewer's warnings, and the final delta round returned PASS.

### Observations

- At step 2's confirmation gate the operator accepted every checking-side term except "access", which went to the open questions as awkward for now; the Access intent entry carries the meaning instead.
- A disposable test through a real `PermissionManager` and `PermissionResolver` (`resolveBashAdvisoryCheck`) measured the worked example before it was written, and it caught an error in step 1's own floor entry: the session layer is not floored, so "every `allow` in the composed policy" was wrong; corrected in step 4's commit with a note in its body.
- The external-system rows were checked by web search against each system's docs; snippets confirmed IAM, Cedar, and XACML well enough to cite, and OPA's `input` could not be confirmed, so only its base documents remain.
  IAM permissions boundaries and XACML's PIP and PAP were dropped the same way.
- Pre-completion reviewer: WARN, then WARN, then WARN, then PASS.
  Round 1 found four items: the example's session rule records `npm test*`, not `npm test`; the Gate and Request entries implied every check belongs to a request; open question 9 cited closed [#481] as its settling issue; and the K5 amendment omitted `/permission-system show`'s rendering of the origin string.
  Rounds 2 and 3 were both about one sentence: each enumeration of the gates that raise no request missed a case (the bash external directory gate, then the bash gates' session-grant bypass, which mints a `requestId`).
  The fix that passed stated the rule ("each gate judges for itself") with one verified example instead of an enumeration; enumerating a code-path property in prose invited a new counter-example each round.
- The round-4 reviewer's `pnpm run lint` hit its 900-second tool timeout; a direct run right after finished clean.

## Stage: Sync (worktree) (2026-12-02T16:43:53Z)

### Session summary

`pnpm run lint` and `pnpm fallow dead-code` both pass; the plan's marker is `**Release:** ship independently`, and the `docs:` commits to the glossary, `docs/domain-model.md`, and the README cut a Documentation release for `pi-permission-system`.
The work rides the worktree and branch created for [#1124], whose plan was never written; [#1124] is planned next, on top of this.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1124--/2026-11-28T20-39-40-640Z_01a223e2-915f-73ea-8060-14711e2f2eda.jsonl` — read with `read_session_file({ path: "<path>" })` for message-level verification at land/retro time.

### Observations

- The branch's `issue-1124-` prefix does not match this issue, and `/ship` finds the branch by `issue-<N>-*`, so it needs renaming before `/ship 1165` can see it; the worktree directory stays `issue-1124`, so `/ship`'s `worktree-rm.sh 1165` teardown will not find it.
- The branch also carries the [#1164] roadmap disposition commit from the side exploration, which lands with this work.

## Stage: Final Retrospective (2026-12-05T18:59:58Z)

### Session summary

The root session fast-forward-merged `issue-1165-domain-vocabulary` (`8cdaf33a` → `480517d4`), passed lint, `fallow dead-code`, and CI, closed this issue with bf08260 as the anchor commit, and released `pi-permission-system-v46.1.1`.
The worktree teardown did not run: the worktree directory is still `issue-1124`, so `worktree-rm.sh 1165` cannot find it, and the gate asking whether to remove it went unanswered when the operator moved on to this retro.
The synthesis spans all four peer stages, read from the one peer transcript that carries them (2,907 rendered lines, renamed from `#1124 Planning` to `#1165 Vocabulary`, `Build`, and `Sync`).

### Observations

#### What went well

- The peer's sync stage predicted both identity mismatches (the branch name and the worktree directory) before the ship, so the ship read them from the breadcrumb instead of discovering them at the teardown.
- The `Peer session transcript` path in the sync breadcrumb found the session after its display name changed three times; a lookup by issue number (`list_session_files` on `…/issue-1165`) returns nothing, because Pi keys session files by working directory, not by name.
- The vocabulary session turned a stalled design gate into a filed issue, a plan, and a landed glossary and domain model in one peer session, with every term confirmed at a gate.

#### What caused friction

- `other` (work reattributed to a new issue inside an existing worktree) — the operator reattributed the #1124 planning session's work to this issue, but the directory, the branch, and the session file all stayed keyed to 1124.
  The branch needed a rename at sync (one extra gate), the ship's `worktree-rm.sh 1165` cannot find the `issue-1124` directory, and the session cannot be found by this issue's number.
  Self-identified by the peer at sync.
  Impact: one extra gate at sync, one unresolved teardown gate at ship; no rework.
- `judgment` — the external-system comparison (AWS IAM, Cedar, XACML, OPA) came after the operator had already chosen a broad "policy", and it reversed that choice.
  `packages/pi-permission-system/docs/retro/0863-interpreter-inline-script-role.md` records the same call: the operator asked about prior art only after the plan was committed, and the answer abandoned the plan.
  Operator-caught both times.
  Impact: one reversed vocabulary decision mid-gate; no committed rework.
- `judgment` — pre-completion review ran four rounds, and rounds 2 and 3 were about one sentence that enumerated the gates raising no request; each fix enumerated again, and each round found a case it missed.
  Stating the rule ("each gate judges for itself") with one verified example passed.
  Self-identified at round 3.
  Impact: two extra review rounds and two `docs:` commits (2950a19, 2408b08).
- `rule-ignored` (mechanism fired) — `ask_user` was blocked for a message with no text block three times: twice in the peer (`Where to go from here`, `Phase 16 dispositions`) and once in the ship's teardown gate.
  The `clarification-gates` skill was loaded each time, and the `ask-user-text-first.ts` guard caught each one.
  Impact: one retry each; the ship's plain-text retry went unanswered.
- `slip` (mechanism fired) — `cd packages/pi-permission-system` was denied by the `cd packages/*` rule once in the peer's planning and once in the ship's close-comment research.
  Impact: one re-run each.

#### What the operator steered

- `steer:fact`: "We can ammend or replace ADRs.", after the agent proposed a `channel` field beside the published `origin` string to stay within ADR 0016 K5.
- `steer:choice`: "If we think about external systems, like AWS IAM, how do they use "policy"?", after the agent had laid out the broad and narrow readings of "policy"; the follow-up "I wish I had thought to compare to external systems earlier" reversed the broad choice.
  Reach unstated.
- `steer:choice`: "Option two.
  I think a composed policy is the totality.", then "I guess leave it undefined and stick with composed for now.", on whether "effective policy" names the totality.
  Reach unstated.
- `steer:choice`: "Let's tackle 1 through 3 and leave 4 through 8 open; this has carried on a long time.", after the agent listed eight open terms.
  Reach unstated.
- `steer:choice`: "Go ahead and file a vocabulary issue and reattribute this work to that issue..", which the agent had recommended (file first, then plan #1124); the reattribution half is what left the worktree keyed to 1124.
  Reach unstated.
- `steer:choice`: "All of these look good except access, which seems awkward, at this moment.", against the agent's proposed checking-side term "access".
  Reach unstated.

No earlier `steer:choice` in `docs/retro` or `packages/*/docs/retro` states any of these choices.

### Diagnostic details

- **Model-performance correlation** — every turn in the peer session, all four `pre-completion-reviewer` runs (60, 27, 19, and 11 turns), and this root session ran on `anthropic/claude-opus-5-5`.
  The reviewers' work (verifying prose claims about gate code paths against source) is judgment-heavy, so the model fits.
- **Escalation-delay tracking** — the review loop spent three rounds on one sentence's enumeration before changing strategy from listing cases to stating the rule; no single tool-call stretch exceeded five calls on one error.
- **Unused-tool detection** — the first external-system comparison was made from memory; `radius_web_search` was available then and was used only at build time, where it dropped OPA's `input`, IAM permissions boundaries, and XACML's PIP and PAP as unconfirmed.

### Changes made

1. `.pi/skills/clarification-gates/SKILL.md` § The option space: before a gate on a domain term, a policy model, or a config shape, show how established systems name or shape it, checked against their docs.
2. Completed the ship's deferred teardown with `scripts/worktree-rm.sh 1124 --delete-branch`, which removed the `issue-1124` worktree and deleted `issue-1165-domain-vocabulary`.

[#481]: https://github.com/gotgenes/pi-packages/issues/481
[#1119]: https://github.com/gotgenes/pi-packages/issues/1119
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1124]: https://github.com/gotgenes/pi-packages/issues/1124
[#1164]: https://github.com/gotgenes/pi-packages/issues/1164
[#1166]: https://github.com/gotgenes/pi-packages/issues/1166
