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
