---
issue: 1201
issue_title: "pi-permission-system: suspend a config rule for the session from the rules view"
---

# Retro: #1201 — pi-permission-system: suspend a config rule for the session from the rules view

## Stage: Planning (2026-12-23T15:25:21Z)

### Session summary

Planned a 10-step TDD order: four preparatory steps, the identity and store, composition, the manager and listing, the audit entry, the view, and docs.
The issue began as suspending a config `deny`; the operator widened it to any config rule, so the issue was retitled and its roadmap step updated.

### Observations

- Operator decisions at the gate:
  - a suspended rule acts as if its line were deleted from its file, over skipping the deny-is-final check or turning the rule into an `ask`;
  - the same rule deleted and put back is still suspended;
  - a suspension applies to the forwarded asks this session serves.
- The operator then asked whether `suspended` would be a real state, worried that "absence of evidence isn't evidence of absence".
  Two changes came from it: `suspended` is a required boolean, against the Tidy-First assessor's optional field, and calls made while a suspension is active are logged with the suspended rules that would have decided them, an empty list included.
- Deviation from what the operator was told: the chat proposed a `suspendedDeny` field on the check result and its log entry.
  Reading the gates showed that field would be lost: the path gate returns nothing when only the default matched, and a bash chain and a path family keep one winner.
  The plan writes one entry per request instead.
- The operator asked "Can we suspend an `allow`?" and chose any rule.
  That put the action into the identity, so a suspended `allow` edited to `deny` is a new, active deny.
- Measured: dropping only the composed rule is looser than deleting the line.
  With `path` `/x/*` ask and `path_write` `/x/*` deny in one file under a broad allow, dropping gives `allow` and deleting gives `ask`.
  That is why step 2 changes the shorthand expansion.
- Measured: the textual order of a wildcard surface key against a shorthand key changes the answer, and no test pins it.
  Step 2 pins it before refactoring.
- The assessor also found that a top-level `mcp__…` key makes two rows from one line; one shared identity covers it, so its proposed `relocateMcpToolKeyRules` refactor was dropped.
- The assessor ran on the design before it was widened and before the audit entry and the shorthand change were added.
  Those seams were read inline, not re-assessed.
- Not filed: creating a session `ask` or `deny` from a config row.
  It was offered as a follow-up, and the operator's answer did not take it up; the plan's Open Questions holds it.

## Stage: Implementation — TDD (2026-12-25T01:28:35Z)

### Session summary

All 10 plan steps landed: a config rule of any action can be suspended and restored from `/permission-system:rules`, and each call checked while one is suspended logs the suspended rules that would have decided it.
The package suite went from 7803 to 7885 tests.

### Observations

- Live check: run in a real Pi session under `tmux`, with a scratch agent directory and this checkout's source.
  `rm` was denied, ran while its rule was suspended with an entry naming the rule, and was denied again after Restore; the config file did not change.
- Two disposable sweeps over random configs backed the riskiest steps.
  Step 2's refactor changed no answer in 20,000 configs, and every listing difference was the duplicate `mcp` row its commit names.
  Suspending a rule matched deleting its line in 16,031 trials.
  Both sweeps left the emptied key in place, so they could not see the exception below; the reviewer found it by reading the expansion.
- Accepted by the operator: a suspended key still marks where its shorthand's or directional key's rules sit, so with a wildcard surface such as `path_*` between the two the answer can differ from deleting the line.
  It is documented in `docs/session-approvals.md` and ADR 0016.
- Deviations from the plan:
  - `ResolverServingPolicy` takes the audit as a required argument.
    With a default, leaving it out of `index.ts` failed no test; a composition-root test now covers a served ask too.
  - The witness decides whether to report from the checks it made, not from the state at report time, so a rule restored mid-call is still recorded.
  - The default and baseline rows' closing line changed as well, since "this view edits session rules only" stopped being true.
  - `PermissionResolver` declares `implements SuspendedDeciders`, because fallow flagged the method before step 9 wired it.
- Two tests were too weak until a mutation showed it: the shadowing test put the default after the deny, and the store's guard test used a session origin, which has no `file` to match.
- Cosmetic, accepted in the plan: suspending a rule that two entries of one file state turns one listed row into two suspended rows.
- The first baseline run of `pnpm run test` hung because the laptop slept; awake, everything passed.
- Pre-completion reviewer: WARN in three rounds, never on behavior.
  Reviewer warnings: the docs first said an empty `suspendedRules` list means no suspension mattered, and the correction then said the list always names what let a call run.
  Both were false, because suspending an `mcp` rule can add or withdraw the MCP baseline.
  All findings are fixed or accepted; the last two one-phrase fixes used the reviewer's own wording and were not reviewed again.
- Not filed: a call that a suspension loosens only through the MCP baseline logs an empty list.
  The docs say so; naming the cause would need the audit to compare the two answers rather than the two deciding rules.
