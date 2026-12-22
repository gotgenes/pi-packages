---
issue: 1103
issue_title: "pi-permission-system: a /permission-system: command namespace, with a view of a session's rules and editing of its session layer"
---

# A rules view, session-layer editing, and the `/permission-system:` namespace

## Release Recommendation

**Release:** ship independently

This issue's Phase 16 roadmap step carries `Release: independent`, and the roadmap has no release batches.
The release is a major: the settings command is renamed with no alias, and the published `SessionGrantedBy` union widens.

## Problem Statement

The session layer can only be written to.
A human's "for this session" answer appends an `allow` to `SessionRules`, and the layer is cleared at `session_shutdown`.
Nothing shows it, nothing removes a rule from it, and it cannot hold an `ask` or a `deny`.
`/permission-system show` prints the composed config rules and leaves out the session layer, so what the session approved can't be seen.

The package's commands are also half-namespaced.
`/permission-system:auto-approve` and `/permission-system:unrestricted` already live under the prefix, and the settings command is still the bare `/permission-system`.

ADR 0016 §8 settles what the view may do.
It shows every rule in effect, filterable.
It edits session-layer rules only, in memory, in any direction.
Every edit is review-logged with its before and after.

## Goals

- `/permission-system:rules [search]` lists every rule in effect for this session in evaluation order: the default, the baseline, each config scope, then the session layer.
  Each row shows the rule's position, action, surface, pattern, and origin.
- The list narrows as you type, by fuzzy match over the whole row (pi-tui's `fuzzyFilter`, the token rules Pi's `/resume` search uses), and keeps evaluation order.
- A session rule shadowed by a config deny is marked, so an edit with no effect is visible (ADR 0016 §8).
- From the view, a session rule can be removed or changed to `allow`, `ask`, or `deny`, in memory, and each edit writes a `session_rule.removed` or `session_rule.changed` review-log record with its before and after.
- Config rules are shown and are not editable here.
- `/permission-system:auto-approve` gains whole-argument completions and shows its usage when run bare; this reimplements PR [#1192] through TDD.
- **Breaking:** the settings command moves from `/permission-system` to `/permission-system:settings` with no alias, and its `show` no longer lists rules.
  The commit is `feat(pi-permission-system)!:` with a `BREAKING CHANGE:` footer naming both commands.
- **Breaking (type level):** `SessionGrantedBy`, re-exported from `service.ts`, gains `"command"`, the origin of a rule edited in the view.

## Non-Goals

- **Suspending a config deny for the session** (ADR 0016 §7 and §8): filed as [#1201], a new Phase 16 step after this one.
  What identifies the same deny across a reload, and whether a suspension drops the rule or only exempts it from the deny-is-final check, are design questions of their own.
- **The serving node's list of the grants it issued to subagents** (ADR 0016 §8): filed as [#1202], a new Phase 16 step after [#1201].
  It needs a new record written in `ForwardedRequestServer.applyGrantScope`, which the view does not.
- **`/permission-system:unrestricted` adopting the [#1192] convention**: filed as [#1203], out of scope for the roadmap.
  This plan converts only the commands it touches (`auto-approve`, `settings`, the new `rules`); `src/authority/unrestricted-command.ts` is predicted unchanged.
- **A shared completion helper** across the commands: with `unrestricted` left alone, the rule of three is not met; [#1203] reopens it.
- **Reading or editing a child's session layer from the parent**: ADR 0016 rejected it as crossing a node boundary (ADR 0012 decision 1).
- **Tool exposure reading the session layer**: a session `deny` on `bash` `*` does not hide the tool; `isToolFullyDenied` keeps reading the composed policy, and the gate decides every call.
- **Writing an edit to a file**: the view edits memory only; saving a rule stays at the prompt ([#1123]).

## Background

### The session layer

- `SessionRules` (`src/session/session-rules.ts`) holds a `Ruleset`.
  `approve(surface, pattern, grantedBy)` expands a bare family surface into its directional members and pushes one `allow` per member, without de-duplicating.
  `recordSessionApproval` loops a `SessionApproval`'s grants into `approve`.
  `clear()` runs at `session_shutdown` through `PermissionSession`.
- One instance is built in `index.ts` and shared by `PermissionResolver` (reads `getRuleset`), `GateRunner` (records grants), and `ForwardedRequestServer` (records whole-session grants as `"serving"`, ADR 0006).
- `RuleOrigin`'s session member is `{ layer: "session"; grantedBy: SessionGrantedBy }`, with `SessionGrantedBy = "prompt" | "forwarded" | "serving"` (`src/policy/rule.ts`).
  `decider.ts` narrows it off the forwarding wire through a `satisfies Record<SessionGrantedBy, true>` table, so a new member is a compile error until added.
- `evaluateWithSessionLayer` (`rule.ts`) makes a composed `deny` final; otherwise session rules apply last-match-wins after the composed rules ([#1120]).
  It already handles a session `ask` or `deny` correctly: last-match-wins picks whatever the session rule says.

### What assumes a session rule is an allow

Six reads ask whether the session layer decided a check (`check.source === "session"`):

| Site                                          | Guards `state === "allow"` first        |
| --------------------------------------------- | --------------------------------------- |
| `handlers/gates/runner.ts:149` fast path      | yes                                     |
| `handlers/gates/bash-command.ts:330`, `:413`  | yes (`state !== "allow"` short-circuit) |
| `handlers/gates/external-directory-policy.ts` | yes (the `else` of `state !== "allow"`) |
| `policy/serving-policy.ts` `honorChildFloor`  | yes                                     |
| `handlers/gates/bash-path.ts:85`              | **no**                                  |

Measured: a disposable test drove the real `PermissionManager`, `PermissionResolver`, and `describeBashPathGate` over `cat /test/project/secret.txt`, with config `path: {"*": "allow"}` and a hand-built session ruleset holding one `path_read` rule on that file.
The session ruleset is synthetic, because no API can record a session `deny` yet.
With the rule's action set to `deny` and to `ask`, the resolver returned `deny/session` and `ask/session`, and the gate returned a `GateBypass` `allow` decided by `session_approval`.
`allSessionCovered` is cleared only for a non-session check, so a session-sourced deny is pushed to `uncovered` and then bypassed.
The Tidy-First assessor re-read every other site and confirmed that `bash-path.ts` is the only fail-open.

### The commands

- `src/config/config-modal.ts` registers `"permission-system"`: no arguments opens the `SettingsList` modal; `show` prints the knobs, auto-approve, and `formatRulesSummary(getActiveAgentConfigRules())`; `path`, `reset`, and `help` do what they say.
  `PermissionManager.getComposedConfigRules` is that summary's only consumer, and `isConfigRule` is its only consumer.
- `src/authority/auto-approve-command.ts` and `unrestricted-command.ts` each export a `*_COMMAND` constant under the prefix and copy the same single-word `getArgumentCompletions`.
- `@gotgenes/pi-subagents` set the namespace convention (`/subagents:settings`, `/subagents:sessions`).

### Pi surfaces the view uses (pinned `@earendil-works/pi-coding-agent` 1.6.1, `pi-tui` 1.6.1, read from the compiled source)

- `ctx.ui.select(title, options)` renders 10 rows at a time and has no type-to-filter (`extension-selector.js`).
- `SettingsList`'s `enableSearch` filters with `fuzzyFilter` over the label, and `fuzzyFilter` **re-sorts by match score**, so it would break evaluation order.
- `fuzzyFilter(items, query, getText)` splits the query on whitespace and `/`, requires every token to `fuzzyMatch`, and sorts ascending by total score.
  Pi's `/resume` (`session-selector-search.js`) filters with the same scorer and, in its "recent" mode, keeps date order: this view keeps evaluation order the same way.
- `Input` and the `tui.select.*` keybindings are exported; `permission-prompt-component.ts` already builds an `Input` inside a `ctx.ui.custom` factory.

### Constraints

- `src/session/` is a fallow zone that may import `policy`, `config`, `authority`, `path`, and others, but **not** `core` (`src/*.ts`) or `logging` (`pnpm --silent fallow guard`, run at planning time).
  The new session modules take a local `{ review(event, details) }` interface and read `PermissionState` as `Rule["action"]`.
- `handlers/` and `policy/` may both import `core`, where the shared predicate lands.
- Measured size: the operator's real global and project config compose to 39 config rules plus the default (32 global, 7 project; 28 allow, 4 ask, 7 deny; longest pattern 36 characters).

## Design Overview

### Command layout

| Command                           | Arguments                             | Behavior                                                                                                      |
| --------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `/permission-system:settings`     | none, `show`, `path`, `reset`, `help` | The settings modal, unchanged; `show` prints the knobs and auto-approve, no longer the rules                  |
| `/permission-system:rules`        | `[search]`                            | The rules view, the search line prefilled with the arguments; without a UI, the filtered listing via `notify` |
| `/permission-system:auto-approve` | unchanged                             | Gains whole-argument completions and a bare-run summary ([#1192])                                             |
| `/permission-system:unrestricted` | unchanged                             | Unchanged ([#1203])                                                                                           |

Bare `/permission-system` is no longer registered.
Each touched command's `description` leads with its argument syntax, the convention [#1192] introduces.
The PR's `· Tab→o` suffix is dropped: it describes the completion for one prefix only.

### The [#1192] convention for auto-approve

- `parseAutoApproveArgs("")` returns `{ kind: "summary" }`, and the handler notifies `auto-approve: <state>\nUsage: <syntax>` without touching the status bar; `status` stays the state alone.
- Completions are whole arguments: `on`, `off`, `on own`, `on forwarded`, `off own`, `off forwarded`, `status`, `help`, plus `off agent <name>` for each agent `AutoApproval.activeAgentNames()` reports.
  The prefix is matched case-insensitively with runs of whitespace collapsed; no match returns `null`.

### Session-rule identity and editing

A session rule is identified by `(surface, pattern)`.
Every write places the rule through one private helper that removes any rule with the same key and appends the new one:

```typescript
export class SessionRules implements SessionApprovalRecorder {
  approve(surface: string, pattern: string, grantedBy: SessionGrantedBy): void; // per family member, via place()
  /** Remove the rule keyed (surface, pattern); returns it, or undefined when absent. */
  remove(surface: string, pattern: string): Rule | undefined;
  /** Give the rule keyed (surface, pattern) a new action, moved last, origin grantedBy "command". */
  setAction(
    surface: string,
    pattern: string,
    action: Rule["action"],
  ): { before: Rule; after: Rule } | undefined;
  getRuleset(): Ruleset;
  clear(): void;
}
```

- A re-grant or an edit moves the rule to the end of the session layer, so the latest decision wins among session rules.
  This matches the rule [#1108] set for config scopes: a redefined key moves to the later position.
- De-duplicating `approve` changes no decision today, because every session rule is an `allow` and any match allows.
- A family grant (`path`) is stored as `path_read` and `path_write`, so the view lists two rows, and editing one leaves its sibling.
- An edited rule's origin is `{ layer: "session", grantedBy: "command" }`, the word `RuntimeModeSetter` already uses for an in-session command.
  An older requesting node narrowing a forwarded `rule` decider rejects the unknown value and records the answer without its decider; the decision itself is honored, which is the skew [#1124] accepted.
- A session `ask` that the human then answers "for this session" records an `allow` under the suggested pattern; when that pattern is the same key, it replaces the `ask`.

### Rules in effect

The policy owns the listing because it owns composition:

```typescript
// src/policy/rules-in-effect.ts
export interface RuleInEffect {
  /** 1-based position in evaluation order: composed rules, then session rules. */
  position: number;
  rule: Rule;
  /**
   * For a session rule that is not a deny: the config deny patterns that
   * outrank it on a value it names (ADR 0016 §7), by `denyPatternsCoveredBy`.
   */
  shadowingDenies: readonly string[];
}

export function listRulesInEffect(
  composedRules: Ruleset,
  sessionRules: Ruleset,
  flavor: PathFlavor,
): RuleInEffect[];
```

- `PermissionManager.rulesInEffect(sessionRules, agentName?)` resolves the composed ruleset (default, baseline, config, with the fail-closed floor applied) and calls the pure function; it joins `ScopedPermissionManager`, mirroring `check(intent, sessionRules)`.
- `PermissionResolver.rulesInEffect(agentName?)` supplies its own session ruleset, as `resolve` does, so no caller threads it.
- A session `allow` or `ask` is marked when a config deny covers its pattern; a session `deny` is never marked, since a covering config deny agrees with it.
  The probe inherits `denyPatternsCoveredBy`'s documented miss of a wildcard-led deny (`* --force *`); the deny still outranks the session rule.

### The view

`src/session/rules-view.ts` is pure:

- `originLabel(origin)`: `default` (plus the scope that set `"*"`), `baseline`, the config scope (`global`, `project-local`, …), or `session (prompt|forwarded|serving|command)`.
- `ruleRowText(row)`: position, action, surface, pattern, origin label, and markers (`fail-closed` for a floored rule, `shadowed by deny "<pattern>"` for a shadowed session rule); the text the filter searches and the row renders.
- `filterRulesInEffect(rows, query)`: `fuzzyFilter(rows, query, ruleRowText)` re-sorted by `position`; an empty query returns every row.

`src/session/rules-command.ts` is the shell:

- `RulesViewComponent` (a `ctx.ui.custom` component): an `Input` search line over the filtered rows, `tui.select.up`/`down`/`pageUp`/`pageDown` move the highlight, `tui.select.confirm` resolves the highlighted row, `tui.select.cancel` resolves `undefined`, and any other key edits the query.
  It mounts as an overlay, the settings modal's precedent.
- The handler loops: mount the view with the current query; on a config row, notify its detail (origin file, reason, floor) and reopen; on a session row, `ctx.ui.select` offers `Remove` plus the two actions the rule does not hold; apply, review-log, notify, reopen with the same query; on cancel, return.
- Without a UI, it notifies the filtered listing, one `ruleRowText` per line, and edits nothing.

Its controller is narrow, and the composition root binds the active agent:

```typescript
interface RulesCommandController {
  listRules(): readonly RuleInEffect[];
  sessionLayer: Pick<SessionRules, "remove" | "setAction">;
  log: { review(event: string, details: Record<string, unknown>): void };
}

// index.ts
registerRulesCommand(pi, {
  listRules: () => resolver.rulesInEffect(session.lastKnownActiveAgentName ?? undefined),
  sessionLayer: sessionRules,
  log: logger,
});
```

The edit, at the call site:

```typescript
const change = sessionLayer.setAction(rule.surface, rule.pattern, action);
if (change) {
  log.review("session_rule.changed", {
    surface: rule.surface,
    pattern: rule.pattern,
    before: { action: change.before.action, origin: change.before.origin },
    after: { action: change.after.action, origin: change.after.origin },
  });
}
```

A removal logs `session_rule.removed` with `before` only.
The records go through `logger.review`, so `writeLine`'s width cap and key-name redaction apply, and the `permissionReviewLog` knob gates them like every review record.

### The docked mount (folded in from [#1205])

After steps 1–11 landed, the operator compared the view with `/subagents:sessions` and adopted that pattern, filed as [#1205] and folded into this issue because #1103 had not shipped.
The view as steps 8–9 built it is a centered overlay (`anchor: "center"`, `width: "90%"`) with a rounded box, a fixed 12 rows, and hard-coded hints.
In regular mode pi-tui composites an overlay into the buffer that backs scrollback before it stores the frame (`compositeOverlays`, then `previousLines = newLines`, in the pinned 1.6.1 `dist/tui-main-screen.js` and on Pi's `main`), so a row that scrolls off in one frame while the view is open is committed with the box in it; pi-subagents measured the mechanism in its ADR 0007.
The template is `packages/pi-subagents/src/ui/session-navigator.ts`:

- **Mount.**
  `{ overlay: false }` in regular mode: Pi swaps the view in for the editor and restores the editor and its text on close, and nothing is composited.
  In fullscreen mode, an overlay anchored `bottom-center` at `width: "100%"`, `maxHeight: "70%"`, `margin: { bottom: 2 }`, because Pi's fullscreen viewport claims the paging keys before a docked component (pi-subagents ADR 0012).
  The mode comes from a probe: a `ui.custom` factory that calls `done(tui.mode)` and returns an empty component, so Pi never mounts it; a UI that runs no factory resolves `undefined`, read as regular.
  The probe runs once per command invocation, not per reopen.
- **Chrome.**
  Two labeled rules in the style of Pi's editor border, painted with the theme's `border` color: the top carries `Rules in effect · N of M`, the bottom the position (`rows a–b of N`) on the left and the key hints on the right, each label dropping to a shorter fallback before it truncates.
  No box and no side borders: docked, the view already sits between the conversation and Pi's footer.
  Every line still spans exactly the width, so the fullscreen overlay hides what is beneath it.
- **`labeledRule`.**
  A copy of `packages/pi-subagents/src/ui/labeled-rule.ts` (about 50 lines) at `src/session/labeled-rule.ts`, beside its one consumer.
  `presentation/` already imports `session/` (`pattern-suggest.ts`, `rule-save-summary.ts`), so putting it in `presentation/` would need a zone edge back the other way (`pnpm --silent fallow guard`, run while folding in).
  A shared package is the rule-of-three answer and is not taken here.
- **Height.**
  The row list sizes to its content, capped at 70% of `tui.terminal.rows` less the chrome lines, with a floor of 3; paging moves by that height, replacing the fixed `VISIBLE_ROWS`.
- **Key hints.**
  The first bound key of each selection action, read through `keybindings.getKeys(…)` and shown in Pi's display style (`pageUp` → `PageUp`), so a remap is named as bound; a wholly unbound action drops its segment.

The search line, the fuzzy filter, evaluation order, and the edit flow are unchanged.
The steps are `refactor:`: no released version had the floating view, so nothing a user can observe changes against the last release, and the step-8 `feat:` line already names the command.

### Search and details (operator feedback on the docked view)

Trying the docked view, the operator found two defects.

- **The search was too fuzzy.**
  `fuzzyFilter` matched each token against the whole row, so a query's letters could straddle columns: `tmp` matched `external_directory_read  ~/development/pi/pi  global` (t, m, p from three fields) and `git commit*-F -*  project`.
  Pi's `/resume` fixed the same defect by matching each field on its own, with a case-insensitive substring hit ranked above a scattered subsequence (`session-selector-search.ts`, in every Pi release since v1.5.0).
  Measured with pi-tui 1.6.1's `fuzzyMatch` over a 12-row sample, 10 of them from the operator's screenshot: per-field matching cut `tmp` from 10 rows to 4 and `ext write tmp` from 8 to 1, and kept `bsh dny` and `pkg`, which substring matching drops.
  Operator decision: per-field fuzzy matching, plus a key that switches the order between evaluation order and best match.
  The key is Pi's own `app.session.toggleSort` (`Ctrl+S` by default), the binding `/resume` toggles its sort with; the order survives an edit's reopen, as the query does.
- **Enter on a config row only flashed.**
  `notify` writes a dim status line into the chat above the docked view, and the handler reopened the view at once.
  Operator decision: a config row's detail opens in `ctx.ui.select` with one `Back` option, the dialog a session row's detail already titles, so it waits to be dismissed.

These steps are `refactor:` too, for the same reason.

### Edge cases stated as behavior

| Edge case                                                           | Test (step)                    |
| ------------------------------------------------------------------- | ------------------------------ |
| Session `deny` / `ask` on a bash path token is not bypassed         | `bash-path.test.ts` (3)        |
| Re-approving the same key leaves one rule, moved last               | `session-rules.test.ts` (4)    |
| A family grant stores per member; editing one leaves the sibling    | `session-rules.test.ts` (5)    |
| `remove` / `setAction` on an absent key return `undefined`          | `session-rules.test.ts` (5)    |
| A config deny stays final over a session `ask`                      | `rule.test.ts` (5)             |
| A session `deny` is never marked shadowed                           | `rules-in-effect.test.ts` (6)  |
| A filtered list keeps evaluation order where `fuzzyFilter` reorders | `rules-view.test.ts` (7)       |
| No UI: the filtered listing is notified and nothing is edited       | `rules-command.test.ts` (8)    |
| The action select omits the action the rule already holds           | `rules-command.test.ts` (9)    |
| A cancelled action select changes and logs nothing                  | `rules-command.test.ts` (9)    |
| A label that does not fit drops to its fallback before it truncates | `labeled-rule.test.ts` (12)    |
| A short list is not padded out to the cap                           | `rules-command.test.ts` (14)   |
| A remapped key is named as bound; an unbound action drops its hint  | `rules-command.test.ts` (15)   |
| A UI that runs no factory mounts docked                             | `rules-command.test.ts` (16)   |
| Reopening after an edit does not probe the mode again               | `rules-command.test.ts` (16)   |

## Module-Level Changes

### Source

- `src/authority/auto-approve-command.ts` — `summary` request kind, whole-argument completer, syntax-first description (step 1).
- `src/authority/auto-approval.ts` — `activeAgentNames()` (step 1).
- `src/types.ts` — `isSessionGrant(check)`: `source === "session" && state === "allow"`, with the invariant in its doc comment (step 2).
- `src/handlers/gates/runner.ts`, `bash-command.ts` (local `isSessionGrant` deleted), `external-directory-policy.ts`, `src/policy/serving-policy.ts` — call the shared predicate; stale comments at `runner.ts:145-147`, `descriptor.ts:155-156`, `bash-command.ts:358-359` rewritten (step 2).
- `src/handlers/gates/descriptor.ts` — comment only (step 2).
- `src/handlers/gates/bash-path.ts` — `allSessionCovered` cleared unless `isSessionGrant(check)` (step 3).
- `src/session/session-rules.ts` — keyed placement (step 4); `remove`, `setAction`, class doc comment no longer says every rule is an `allow` (step 5).
- `src/policy/rule.ts` — `SessionGrantedBy` gains `"command"` (step 5).
- `src/authority/decider.ts` — the `SessionGrantedBy` narrowing table gains `command` (step 5).
- `src/policy/rules-in-effect.ts` — new (step 6).
- `src/policy/permission-manager.ts` — `rulesInEffect` on the class and `ScopedPermissionManager` (step 6); `getComposedConfigRules` deleted, `check`'s comments untouched, line-264 comment gone with it (step 10).
- `src/policy/permission-resolver.ts` — `rulesInEffect(agentName?)` (step 6).
- `src/session/rules-view.ts` — new (step 7).
- `src/session/rules-command.ts` — new (steps 8, 9); labeled-rule chrome (step 13), content-sized height (step 14), key hints from the bindings (step 15), the mode probe and docked mount (step 16).
- `src/session/labeled-rule.ts` — new, copied from pi-subagents (step 12).
- `src/index.ts` — `registerRulesCommand` wiring (step 8); the settings registration loses `getActiveAgentConfigRules` (step 10).
- `src/config/config-modal.ts` — `SETTINGS_COMMAND = "permission-system:settings"`, usage and no-UI text, `show` without rules (`formatRulesSummary`, the `ConfigRule` import, and `getActiveAgentConfigRules` deleted), `pi` narrowed to `Pick<ExtensionAPI, "registerCommand">`, syntax-first description (step 10).
- `src/policy/rule.ts` — `isConfigRule` deleted with its only consumer; the `ConfigRule` type stays (`rule-saver.ts` uses it) (step 10).
- `src/config/config-store.ts:53`, `src/config/extension-config.ts:56`, `src/session/permission-session.ts:202` — comments naming `/permission-system` or `getComposedConfigRules` (step 10).

Predicted unchanged, each a falsifiable claim:

- `src/authority/unrestricted-command.ts` — [#1203] owns its convention.
- `src/policy/rule.ts`'s `evaluateWithSessionLayer` — already correct for session `ask`/`deny`; step 5 pins it.
- `src/authority/forwarded-request-server.ts` — `recordSessionApproval(approval, "serving")` keeps its signature; keyed placement is internal to `SessionRules`.
- `src/handlers/gates/bash-external-directory.ts` — reads `sessionCovered` only when nothing is uncovered.
- `src/exposure/*` — exposure does not read the session layer.

### Tests

- `test/authority/auto-approve-command.test.ts`, `test/authority/auto-approval.test.ts` (step 1).
- `test/types.test.ts` (step 2).
- `test/handlers/gates/bash-path.test.ts` (step 3).
- `test/session/session-rules.test.ts` (steps 4, 5).
- `test/policy/rule.test.ts`, `test/authority/decider.test.ts` (step 5).
- `test/policy/rules-in-effect.test.ts` (new), `test/policy/permission-manager.test.ts`, `test/policy/permission-resolver.test.ts`, `test/helpers/session-fixtures.ts` (the fake manager's `rulesInEffect` stub) (step 6).
- `test/session/rules-view.test.ts` (new) (step 7).
- `test/session/rules-command.test.ts` (new), `test/composition-root.test.ts` (step 8, 9); the frame tests rewritten for labeled rules (13), height (14), hints and a `getKeys` on the keybindings stub (15), mount options and the probe (16); the composition-root `custom` fake answers the probe (16).
- `test/session/labeled-rule.test.ts` (new, ported from pi-subagents' 8 tests) (step 12).
- `test/config/config-modal.test.ts` (name, usage, no-UI text, rules-suffix tests removed, the `rules` option of `captureCommand` dropped, the `as never` cast at line 146 gone), `test/policy/permission-manager.test.ts` (`composed config rules` describe deleted; its "lists a pattern two scopes define once" case was carried to `rulesInEffect` in step 6), `test/composition-root.test.ts` (step 10).

### Docs (step 11)

- `packages/pi-permission-system/README.md` — line 142 and 241 (modal name), line 223 (`grantedBy` list), the feature list and Quick Start where session approvals are described, and a new `### The major after <N>.x` entry under `## Upgrading` naming both commands, `show` losing rules, and `grantedBy: "command"`; `<N>` is the then-current published major (`pnpm view @gotgenes/pi-permission-system version`).
- `docs/configuration.md` — lines 36, 178, 507 (modal and `reset` naming), line 1604 (`/permission-system show` → `/permission-system:rules`).
- `docs/session-approvals.md` — a new `## Managing session rules` section (the view, the edits, the `command` origin, the shadowed marker) and the two review-log events in `## Review Log Entries`.
- `docs/glossary.md` — `### Session rule` (may hold `ask`/`deny` through the rules view; `grantedBy` gains `command`; the uniqueness of `(surface, pattern)`) and a new `### Rules view` entry.
- `docs/cross-extension-api.md` — lines 525 and 529, the `grantedBy` union and its prose.
- `docs/architecture/architecture.md`:
  - the module tree: `config-modal.ts` (line 995), `session-rules.ts` (line 1017), new `rules-in-effect.ts`, `rules-view.ts`, `rules-command.ts`, and `types.ts`'s predicate;
  - line 255 (`/permission-system show lists it once` → the rules view);
  - line 838 (`getComposedConfigRules` among the display surfaces);
  - the Phase 16 step: `✅` on the `#### [#1103]` heading and its Mermaid node, plus a `Landed:` note.
- `.pi/skills/package-pi-permission-system/SKILL.md` — line 13 (no upstream identity is preserved now; the commands share the `/permission-system:` namespace), line 47 (keep every command under the namespace; renaming one is breaking), and an upstream-assumptions row for `Input`, `fuzzyFilter`'s all-tokens contract, and `ctx.ui.select`.
- ADR 0016 is a decision record and is not edited; its line 119 describes `show` as it was when the record was written.

## Test Impact Analysis

1. **New tests the change enables:** `listRulesInEffect` and `filterRulesInEffect` are pure, so position, shadowing, labels, and order-preserving fuzzy filtering are value tests over literals.
   The component is tested through `render`/`handleInput` with a stub keybindings `matches`, the way `permission-prompt-component.test.ts` drives the prompt.
2. **Tests that become redundant:** `config-modal.test.ts`'s rules-suffix cases (lines 211-254) and `permission-manager.test.ts`'s `composed config rules` describe, removed in step 10 once `rulesInEffect` carries the scope-redefinition case.
3. **Tests that stay as they are:** the `evaluateWithSessionLayer` and `session rules` describes in `rule.test.ts` and `permission-manager.test.ts` keep pinning [#1120]'s precedence; the session-grant fast-path tests in `runner.test.ts` and the bash-command floor tests keep pinning the four already-guarded sites through step 2's refactor.

## Invariants at risk

| Invariant (source)                                                                | Constituency                           | Pinned by                                                                               |
| --------------------------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------- |
| A config `deny` is final over every session rule ([#1120] Landed)                 | Every operator with a config deny      | `rule.test.ts` `evaluateWithSessionLayer`; step 5 adds the session-`ask` case           |
| A session grant is never floored, and its fast path takes only an `allow` (#1033) | Bash chains with a granted unit        | existing `bash-command.test.ts` and `runner.test.ts` cases, unchanged through step 2    |
| A whole-session grant is recorded on the serving node only (ADR 0006)             | Parents serving subagents              | `forwarded-request-server.test.ts`, untouched; keyed placement does not change the call |
| A session rule's origin names how it was granted ([#1124] Landed)                 | Review-log readers, decision consumers | step 5's `setAction` origin test and `decider.test.ts` round-trip                       |
| Session rules do not leak across same-cwd session switches                        | Every session switch                   | `composition-root.test.ts` "session approvals do not leak…", untouched                  |

## TDD Order

1. **feat: auto-approve completes whole arguments and shows its usage when run bare.**
   - Surface: `test/authority/auto-approve-command.test.ts` (`parseAutoApproveArgs` table: `""` → `summary`; `handleAutoApproveCommand` notifies state plus usage and leaves the status bar alone; `registerAutoApproveCommand` completions: every whole argument for `""`, `on` → `on own`/`on forwarded`, collapsed whitespace, case-insensitive, `off agent <name>` per enabled agent, `null` for `bogus` and `on agent `), and `test/authority/auto-approval.test.ts` (`activeAgentNames`).
   - Killing mutations: make `parseAutoApproveArgs` map `""` to `{ kind: "status" }` (the summary cases go red); make the completer return `null` when the prefix contains a space (the `on` case goes red); make `activeAgentNames` return `[]` (the `off agent` case goes red).
   - Commit: `feat(pi-permission-system): auto-approve completes whole arguments and shows its usage when run bare (#1103)`, with the trailer `Co-authored-by: Idris Gadi <85882535+IdrisGit@users.noreply.github.com>` in the final paragraph, below `Refs #1192`.
2. **refactor: one `isSessionGrant` predicate names a session-sourced allow.**
   Prepares step 5: once the session layer holds `ask`/`deny`, the four sites that guard the state inline must keep agreeing, and step 3 needs the same predicate.
   - Surface: `test/types.test.ts` (session `allow` → true; session `deny` and `ask` → false; config `allow` → false).
   - Moves `isSessionGrant` from `bash-command.ts` to `src/types.ts`; `runner.ts`, `bash-command.ts`, `external-directory-policy.ts`, and `serving-policy.ts` call it; the three stale comments are rewritten.
     No decision changes: every site already guarded the state.
   - Killing mutation: make `isSessionGrant` return `check.source === "session"` (the session-`deny` case goes red).
   - Commit: `refactor(pi-permission-system): one isSessionGrant predicate names a session-sourced allow (#1103)`.
3. **refactor: the bash path gate bypasses only when every token is a session grant.**
   Prepares step 5 by closing the measured fail-open before any session `deny` or `ask` can exist.
   No production path produces either before step 5, so nothing observable changes and the commit stays out of the changelog.
   - Surface: `test/handlers/gates/bash-path.test.ts`, beside "returns GateBypass when session rule covers the path": a session-sourced `deny` and a session-sourced `ask` each yield a gate descriptor carrying that check, not a bypass.
   - Killing mutation: restore `if (check.source !== "session") allSessionCovered = false;` (both new cases go red).
   - Commit: `refactor(pi-permission-system): the bash path gate bypasses only when every token is a session grant (#1103)`.
4. **refactor: a session rule is keyed by surface and pattern.**
   - Surface: `test/session/session-rules.test.ts`: approving the same `(surface, pattern)` twice leaves one rule; re-approving it with another `grantedBy` moves it last with the new origin; approving a bare family stores one rule per member, keyed per member.
   - A private `place(rule)` helper removes any same-key rule and appends; `approve` calls it per member.
   - Killing mutation: delete the same-key removal in `place` (the single-rule case goes red).
   - Commit: `refactor(pi-permission-system): a session rule is keyed by surface and pattern (#1103)`.
5. **refactor: a session rule can be removed or given any action.**
   No consumer calls the new methods until step 9.
   - Surface:
     - `test/session/session-rules.test.ts`: `remove` returns the removed rule and drops it, `undefined` for an absent key; `setAction` returns `{ before, after }`, `after` carrying the new action and `grantedBy: "command"`, moved last; `undefined` for an absent key; editing `path_read` leaves `path_write`.
     - `test/policy/rule.test.ts` (`evaluateWithSessionLayer`): a session `deny` overrides a composed `allow`; a session `ask` overrides a composed `allow`; a composed `deny` stays final over a session `ask`.
       These pass on arrival, as pins of behavior the new actions now reach.
     - `test/authority/decider.test.ts`: a rule decider whose origin is `{ layer: "session", grantedBy: "command" }` narrows off the wire intact.
   - Killing mutations: make `setAction` keep `before.origin` (the origin case goes red); make `setAction` replace in place instead of through `place` (the moved-last case goes red); drop `composed.rule.action === "deny" ||` from `evaluateWithSessionLayer` (the session-`ask` precedence pin goes red); make `isSessionGrantedBy` reject `"command"` (the decider case goes red).
   - Commit: `refactor(pi-permission-system): a session rule can be removed or given any action (#1103)`.
6. **refactor: the policy lists every rule in effect in evaluation order.**
   - Surface:
     - `test/policy/rules-in-effect.test.ts`: positions run 1..n over composed rules and then session rules; a session `allow` `systemctl restart *` under a config deny `systemctl restart trader` lists that deny in `shadowingDenies`; a session `ask` is marked the same way; a session `deny` never is; a floored rule keeps its `floor`.
     - `test/policy/permission-manager.test.ts` (new `rules in effect` describe): the default, a baseline rule, the config rules, and the session rules, in order; floored rules when a non-global scope is invalid; the carried case, a pattern two scopes define listed once at the later scope's position.
     - `test/policy/permission-resolver.test.ts`: `rulesInEffect` includes the resolver's own session ruleset.
   - `test/helpers/session-fixtures.ts`'s fake `ScopedPermissionManager` gains a `rulesInEffect` stub.
   - Killing mutations: list session rules before composed rules (the position case goes red); return `shadowingDenies: []` always (the shadow cases go red); have the resolver pass `[]` instead of its session ruleset (the resolver case goes red).
   - Commit: `refactor(pi-permission-system): the policy lists every rule in effect in evaluation order (#1103)`.
7. **refactor: the rules view renders rows and fuzzy-filters them in evaluation order.**
   - Surface: `test/session/rules-view.test.ts`:
     - `originLabel` for every origin shape (default with and without a scope, baseline, each config scope, each `grantedBy`);
     - `ruleRowText` with the `fail-closed` and `shadowed by deny` markers;
     - `filterRulesInEffect`: an empty query returns every row; `bsh dny` keeps only bash deny rows; a query that `fuzzyFilter` alone would reorder (a scattered-subsequence match at a lower position than an exact match; confirm the reorder with `fuzzyFilter` directly in the test) returns the rows in position order.
   - Killing mutations: drop the position re-sort (the order case goes red); make `originLabel` omit `grantedBy` (the session-label cases go red).
   - Commit: `refactor(pi-permission-system): the rules view renders rows and fuzzy-filters them in evaluation order (#1103)`.
8. **feat: `/permission-system:rules` lists every rule in effect, filtered as you type.**
   - Surface:
     - `test/session/rules-command.test.ts`, component: typing narrows the rendered rows; down then confirm resolves the second visible row; cancel resolves `undefined`; an initial query prefills the search line.
     - `test/session/rules-command.test.ts`, handler: with no UI, the arguments filter the notified listing; a config row's selection notifies its detail and reopens the view; a session row's selection does the same until step 9.
     - `test/composition-root.test.ts`: `permission-system:rules` is registered, and with no UI it lists the default rule.
       Hoist the duplicated `runCommand(pi, ctx, commandName, args)` helper from the auto-approve and unrestricted sections to the file's top level first, in this step, so the new section is its third caller rather than its third copy.
   - Killing mutations: make the component ignore typed input (the narrowing case goes red); make the no-UI path ignore the arguments (the filtered-listing case goes red); delete the `registerRulesCommand` call in `index.ts` (the composition-root case goes red).
   - Commit: `feat(pi-permission-system): /permission-system:rules lists every rule in effect, filtered as you type (#1103)`.
9. **feat: a session rule can be removed or changed to allow, ask, or deny from the rules view.**
   - Surface:
     - `test/session/rules-command.test.ts`: choosing a session `allow` offers exactly `Remove`, `Ask`, `Deny`; `Deny` calls `setAction` and logs `session_rule.changed` with the before and after action and origin; `Remove` logs `session_rule.removed` with `before`; a cancelled select calls neither method and logs nothing; the view reopens with the same query after an edit.
     - `test/composition-root.test.ts`: a session grant recorded through the gate (as the existing session-approval tests record one), changed to `deny` through `/permission-system:rules`, blocks the next identical `tool_call`, and the review log holds the `session_rule.changed` record.
   - Killing mutations: log `after` as the `before` rule (the before/after case goes red); offer all three actions (the options `toEqual` goes red); skip the `setAction` call (the composition-root case goes red).
   - Commit: `feat(pi-permission-system): a session rule can be removed or changed to allow, ask, or deny from the rules view (#1103)`.
10. **feat!: the settings command is `/permission-system:settings`.**
    - Surface:
      - `test/config/config-modal.test.ts`: the command registers as `permission-system:settings`; usage and no-UI text name it; `show` prints the knobs and auto-approve and no rules; the rules-suffix cases are deleted.
      - `test/composition-root.test.ts`: `pi.commands.has("permission-system")` is `false` and `permission-system:settings` is registered.
    - Deletes `getComposedConfigRules`, its `composed config rules` describe, `isConfigRule`, `formatRulesSummary`, and `getActiveAgentConfigRules`; narrows `registerPermissionSystemCommand`'s `pi` parameter; rewrites the source comments listed in Module-Level Changes; rewrites the package skill's lines 13 and 47 in the same commit, since they state the rule this commit changes.
    - Killing mutations: register under `"permission-system"` (both registration cases go red); restore the rules suffix in `show` (the exact `show` text case goes red).
    - Commit: `feat(pi-permission-system)!: the settings command is /permission-system:settings (#1103)`, with the footer `BREAKING CHANGE: /permission-system is now /permission-system:settings, with no alias; its show no longer lists rules, which /permission-system:rules now shows with the session layer. A session rule edited in the rules view reports grantedBy "command".`
11. **docs: the rules view, session-layer editing, and the command namespace.**
    - Every doc in Module-Level Changes § Docs, including the architecture `✅` heading, Mermaid node, and `Landed:` note for this issue.
    - Load the `mermaid` skill before editing the dependency diagram's node.
    - Verify: `pnpm exec rumdl check` on each touched file; `rg -n '/permission-system[^:-]' packages/pi-permission-system --glob '!**/plans/**' --glob '!**/retro/**' --glob '!**/history/**' --glob '!**/v3-architecture.md' --glob '!CHANGELOG.md'` prints only ADR 0016 line 119 and any `extensions/pi-permission-system` path.
    - Commit: `docs(pi-permission-system): document the rules view, session-layer editing, and the command namespace (#1103)`.

12. **refactor: a labeled rule spans the width with its labels embedded.**
    - Surface: `test/session/labeled-rule.test.ts`, ported from `packages/pi-subagents/test/ui/labeled-rule.test.ts`: the result spans exactly `width`; the right label drops before the left falls back; the last left candidate truncates with `…`; `paint` colors only the rule's characters.
    - `src/session/labeled-rule.ts`: the copy, its header naming where it came from.
    - Killing mutations: drop the `undefined` right-label fallback from the inner loop (the drop-the-right-label case goes red); fill with one fewer dash (the exact-width cases go red).
    - Commit: `refactor(pi-permission-system): a labeled rule spans the width with its labels embedded (#1103)`.
13. **refactor: the rules view's chrome is two labeled rules instead of a box.**
    - Surface: `test/session/rules-command.test.ts`: the first line is a rule carrying `Rules in effect · 4 of 4`; the last carries the position and hints; no line holds `│`, `╭`, or `╰`; every line spans exactly the width; `framedContent` becomes "the lines between the two rules".
    - `RulesViewComponent.render` draws `labeledRule` top and bottom with `theme.fg("border", …)` and pads each line between them to the width.
    - Killing mutations: drop the padding (the exact-width case goes red); drop the top rule (the title case goes red).
    - Commit: `refactor(pi-permission-system): the rules view's chrome is two labeled rules instead of a box (#1103)`.
14. **refactor: the rules view's row list sizes to its content up to a share of the terminal.**
    - Surface: `test/session/rules-command.test.ts`, with a fake `terminal.rows`: a 4-row list renders 4 rows, not 12; a 45-row list on a 30-row terminal renders the cap; page-down moves by the cap; the bottom rule names `rows a–b of N`.
    - The component takes `Pick<TUI, "requestRender" | "terminal">` in place of the `requestRender` callback; `VISIBLE_ROWS` goes.
    - Killing mutations: ignore the cap (the 30-row case goes red); page by 1 (the page-down case goes red).
    - Commit: `refactor(pi-permission-system): the rules view's row list sizes to its content up to a share of the terminal (#1103)`.
15. **refactor: the rules view's key hints name the operator's bindings.**
    - Surface: `test/session/rules-command.test.ts`: the keybindings stub gains `getKeys`; default bindings show `↑/↓ move · Enter details · Escape close` (copy the exact text from the implementation once written); a remapped confirm key is named; an unbound action drops its segment.
    - `RulesViewKeybindings` becomes `Pick<KeybindingsManager, "matches" | "getKeys">`; a `displayKey` copy beside it.
    - Killing mutations: hard-code the default hints (the remap case goes red); keep an unbound segment (the unbound case goes red).
    - Commit: `refactor(pi-permission-system): the rules view's key hints name the operator's bindings (#1103)`.
16. **refactor: the rules view docks in place of the editor, and floats at the bottom only in fullscreen.**
    - Surface: `test/session/rules-command.test.ts`: the `custom` fake records options and answers a probe with a configurable `tui.mode`; regular mode mounts `{ overlay: false }`; fullscreen mounts the bottom overlay; a fake that runs no factory mounts docked; an edit and reopen probes once in all.
      `test/composition-root.test.ts`: its `custom` fake answers the probe (a factory that calls `done` before returning, whose returned component has no `handleInput`) without consuming a key run.
    - `RulesCommandContext.custom` widens to carry the probe's result type and optional mount options; keep the double cast-free, as step 8 did, by narrowing to the two shapes the command mounts rather than taking the SDK's generic.
    - Killing mutations: always mount `{ overlay: true, … }` (the regular-mode case goes red); probe on every reopen (the probe-count case goes red).
    - Commit: `refactor(pi-permission-system): the rules view docks in place of the editor, and floats at the bottom only in fullscreen (#1103)`.
17. **docs: the docked rules view.**
    - `docs/architecture/architecture.md`: the `rules-command.ts` and new `labeled-rule.ts` module-tree entries; the #1103 step's `Remaining:` line becomes part of `Landed:`; `✅` back on the `#### [#1103]` heading and its Mermaid node (`grep -cE '✅.*#1103\b'` reports 2).
    - `.pi/skills/package-pi-permission-system/SKILL.md`: an upstream-assumptions row for overlay compositing into scrollback in regular mode and `tui.mode`.
    - Live check before `/ship`: open `/permission-system:rules` in a real session in regular mode and in fullscreen mode.
    - Commit: `docs(pi-permission-system): document the docked rules view (#1103)`.
18. **refactor: a search token matches one field of a rule, never a span across fields.**
    - Surface: `test/session/rules-view.test.ts`: `tmp` does not match a row whose t, m, and p fall in three fields; it matches a row whose pattern holds `tmp`; `bsh dny` still matches by abbreviation within the surface and action fields.
    - `ruleFields(row)` lists a row's fields (position, action, surface, pattern, origin label, markers); `ruleRowText` joins them; `filterRulesInEffect` keeps a row when every whitespace-separated token matches some field, by substring or by `fuzzyMatch`.
    - Killing mutation: match the token against the joined row text (the straddling case goes red).
19. **refactor: the rules view can order its matches by best match.**
    - Surface: `test/session/rules-view.test.ts`: in `best-match` order, a row with a substring hit comes before a row with only a scattered subsequence, though the scattered row's position is earlier; equal scores keep position order; evaluation order stays the default.
    - Killing mutation: drop the substring tier (the literal-first case goes red).
20. **refactor: a key switches the rules view between evaluation order and best match.**
    - Surface: `test/session/rules-command.test.ts`: the toggle key reorders the rendered rows and the title names the order; the hints name the bound key, and a narrow rule drops the sort hint with the paging hint; the order survives an edit's reopen.
    - Killing mutation: ignore the toggle key (the reorder case goes red); reopen in evaluation order (the survives-reopen case goes red).
21. **refactor: a config rule's detail waits in a dialog until it is dismissed.**
    - Surface: `test/session/rules-command.test.ts`: confirming a config row calls `select(detail, ["Back"])` and notifies nothing, then reopens the view with the same query.
    - Killing mutation: notify instead of selecting (the dialog case goes red).
22. **docs: per-field search, the order toggle, and the detail dialog.**
    - `docs/architecture/architecture.md`: the `rules-view.ts` and `rules-command.ts` module-tree entries and the #1103 `Landed:` note.
    - `.pi/skills/package-pi-permission-system/SKILL.md`: the rules-view upstream row names `fuzzyMatch` per field and `app.session.toggleSort`.
    - `docs/session-approvals.md` § Managing session rules, where it describes the search or a config row's detail.

Re-read each new or moved module against the `code-design` skill before its commit; steps 6 through 9 create four modules, and step 12 a fifth.

## Risks and Mitigations

| Risk                                                                                       | Mitigation                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A session `deny`/`ask` fails open somewhere besides `bash-path.ts`                         | The assessor re-read every `source === "session"` read; step 2 routes them all through one predicate, and step 9's composition-root test drives a real edited `deny` through the gate. |
| `fallow dead-code` flags a member no production code calls until a later step (steps 5–7)  | Tests call each new member on the concrete class; if a gate still flags one, fold that step into the step that wires it and record the deviation.                                      |
| The overlay mount bakes chrome into scrollback, as pi-subagents' ADR 0007 found for a pane | Steps 12–16 dock the view in regular mode; only fullscreen mode, which has no scrollback behind it, keeps an overlay. Try both modes once in a real session before shipping.           |
| `fuzzyFilter` changes its token rules upstream                                             | The upstream-assumptions row names it; step 7's order test calls `fuzzyFilter` directly, so a contract change surfaces there.                                                          |
| An older requesting node drops a `grantedBy: "command"` decider                            | The decision is still honored; the README upgrade note says so, matching [#1124]'s accepted skew.                                                                                      |
| A user scripted `/permission-system show` or `reset`                                       | The `BREAKING CHANGE:` footer and the README upgrade entry name the new command; ADR 0016 accepts hard renames under the namespace, as pi-subagents did.                               |

## Open Questions

- Whether the view should also offer `Allow` on a config `ask` row as a shortcut to recording a session grant.
  ADR 0016 §8 names suspension as the view's one config action, so this waits for a request.
- Whether `/permission-system:settings show` should stay at all, now that the modal shows every knob and the rules have moved; it stays for a session without a UI.

[#1108]: https://github.com/gotgenes/pi-packages/issues/1108
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1123]: https://github.com/gotgenes/pi-packages/issues/1123
[#1124]: https://github.com/gotgenes/pi-packages/issues/1124
[#1192]: https://github.com/gotgenes/pi-packages/pull/1192
[#1201]: https://github.com/gotgenes/pi-packages/issues/1201
[#1202]: https://github.com/gotgenes/pi-packages/issues/1202
[#1203]: https://github.com/gotgenes/pi-packages/issues/1203
[#1205]: https://github.com/gotgenes/pi-packages/issues/1205
