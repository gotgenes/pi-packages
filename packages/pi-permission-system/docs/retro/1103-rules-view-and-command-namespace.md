---
issue: 1103
issue_title: "pi-permission-system: a /permission-system: command namespace, with a view of a session's rules and editing of its session layer"
---

# Retro: #1103 — a /permission-system: command namespace, with a view of a session's rules and editing of its session layer

## Stage: Planning (2026-12-21T00:11:34Z)

### Session summary

Planned an 11-step TDD order.
It reimplements PR #1192's auto-approve completion and usage convention, then guards the session layer against `ask`/`deny` in two preparatory steps (a shared `isSessionGrant` predicate and the bash path fix).
It then keys and edits `SessionRules`, adds a policy-owned rules-in-effect listing, builds a fuzzy-filtered `/permission-system:rules` view with session-rule editing, and ends with the breaking `/permission-system:settings` rename and docs.
Filed #1201 (deny suspension) and #1202 (issued-grants list) as new Phase 16 steps, and #1203 (unrestricted convention) as out of scope, recorded in a separate roadmap commit.

### Observations

- Measured fail-open: a session-sourced `deny` or `ask` on a bash path token returned a `GateBypass` `allow`, because `bash-path.ts` clears `allSessionCovered` only for a non-session check.
  It was driven through the real `PermissionManager`, `PermissionResolver`, and `describeBashPathGate` with a synthetic session ruleset, since no API records a session deny yet.
  The Tidy-First assessor confirmed it is the only such site, so the plan fixes it (step 3) before session `deny`/`ask` exist (step 5).
- Operator decisions:
  - scope: the core of ADR 0016 §8 now; deny suspension and the issued-grants list are follow-ups;
  - the view is a custom component with a live search line, not `key=value` arguments ("No human is going to want to type `surface=bash action=deny`");
  - search uses pi-tui's `fuzzyFilter`, the way `/resume` does, re-sorted by position so evaluation order survives (`fuzzyFilter` alone sorts by score, as does `SettingsList`'s `enableSearch`);
  - a session rule is keyed on `(surface, pattern)`, a re-grant or edit moves it last, and an edited rule's origin is `grantedBy: "command"`;
  - PR #1192 is reimplemented first, and its convention governs the new commands; `Co-authored-by: Idris Gadi <85882535+IdrisGit@users.noreply.github.com>` goes on step 1.
- The operator raised #1192 mid-gate; I had seen it in the PR sweep and not put it to them.
  An open third-party PR on a sibling command in the same namespace is gate substance, not just a ship-time close target.
- The namespace was already half-landed: `auto-approve` and `unrestricted` registered under `/permission-system:`, so only the settings command is renamed.
- Measured: the operator's real config composes to 39 config rules plus the default.
- Adopted tidyings: the shared predicate (step 2), the bash path fix (step 3), hoisting the composition-root `runCommand` helper (step 8), and narrowing `registerPermissionSystemCommand`'s `pi` parameter (folded into step 10).
  To avoid a dead-code window, `getComposedConfigRules` and `isConfigRule` are deleted in the rename step, after `rulesInEffect` exists (step 6) and carries their scope-redefinition test.
- `src/session/` may not import `core` or `logging` (fallow guard), so the new session modules use a local review-log interface and `Rule["action"]`.

#### Deferred tidyings

- `src/authority/unrestricted-command.ts`: the third copy of the single-word `getArgumentCompletions`; tracked by #1203, which reopens a shared completion helper.
