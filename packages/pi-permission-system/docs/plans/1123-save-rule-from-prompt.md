---
issue: 1123
issue_title: "pi-permission-system: persist an approval or a denial from the prompt into config.local.json"
---

# Save an approval or a denial from the prompt into `config.local.json`

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap step for this issue (`#### [#1123] An approval or a denial can be saved from the prompt`) carries `Release: independent`, and no release batch names it.
Its `feat:` commits cut a minor release; the two `fix:` commits for the modal's writer ride the same release.

## Problem Statement

A human's ruling at the prompt lives for one request or one session, never longer, so design principle 8's third lifetime ("Persistence determines lifetime (once / session / config)") has no writer.
A user who approves the same safe command in every session must rebuild the surface and the wildcard by hand and find the right file to edit, outside the decision context, where the proposed pattern is no longer visible.
ADR 0016 (`docs/decisions/0016-policy-channels.md`) §4 admits durable rulings from the prompt, reshaped from [#691] and PR [#692]: only the human at this node's own prompt may save, for `allow` and for `deny`, and only into the machine-local `config.local.json` files [#1122] introduced.
§7 also makes the session pattern editable at the prompt ([#604]), so a human widens or narrows a grant when they mean to, looking at it.

The same section binds every extension write to one seven-point integrity contract.
[#1102] landed points 1–4 (refuse an invalid file, a JSONC-preserving edit, validate the result, an atomic owner-only write) in `src/config/config-file-writer.ts`; points 5 (refuse a symlinked or out-of-place destination), 6 (restore the original when the reload fails), and 7 (show a changed action as a replacement) were left to this issue by operator decision in [#1102]'s plan and [#1122]'s.

## Goals

- A local ask with a session suggestion offers two new dialog rows: **Edit pattern** and **Save as a rule…**.
- Edit pattern walks the proposed patterns one grant at a time; the edited proposal is what both the session choice and a save use (§7, [#604]).
  A forwarded ask's session choice uses the edited patterns too.
- Save as a rule… opens a sub-step offering, for the (possibly edited) proposal: allow in this project, allow everywhere, deny in this project, deny everywhere.
  The project rows appear only in a trusted project; a forwarded ask, a judge's verdict, and an auto-approval never offer a save.
- A project save writes the project `config.local.json`; a global save writes the global `config.local.json`; no `config.json` is ever written.
- Before writing, a summary shows each exact rule (surface, pattern, action), the scope, and the destination file, and shows a changed action on an existing pattern as a replacement (`deny → allow`).
  The global summary is always shown; the project summary can be turned off with a new `projectSaveSummary` setting (default on).
- After a save, an always-shown notice names the `.local.json` file and says how to share the rule: move it into the scope's `config.json`, by hand or by asking the agent.
- A failed save re-shows the prompt with the error at its head.
  After a failed `deny` save the re-shown prompt offers only outcomes that deny (save again, deny, deny with a reason), so a human who chose to deny cannot be walked into an approval.
- The write contract gains points 5–7, and points 5–6 bind the `/permission-system` modal's knob writes too.
- Every save is review-logged with the request id, scope, surface, pattern, action, file, and outcome.
- The `select`/`input` fallback (RPC and other frontends) offers the same edit and save (operator decision: parity).
- Non-breaking: no default changes, and no existing configuration behaves differently on upgrade (see Design Overview § Breaking-change classification).

## Non-Goals

- Saving from a forwarded ask, a judge's verdict, or an auto-approval (ADR 0016 §4: they stay live-only).
- Saving at the both-directions width: a save writes each grant on the surface the gate proved; the width option stays a session choice.
- Persisting a denial reason: a saved `deny` is written as the bare action string, and the reason a human types (if any) still reaches the agent for this request only.
- A deny-aware warning in the save summary when a saved `allow` would shadow a config `deny` in another scope.
  ADR 0016 §4 point 7 names only a same-pattern replacement in the target file; this stays an Open Question.
- Offering the broad pattern a deny-aware suggestion withheld ([#1120]'s retro: "until #1123's editor lands, a covering broad pattern is not offered").
  The editor makes it one edit away, as ADR 0016 §7 puts it; prefilling or hinting it is not part of this change.
- Saving from a prompt responder: open PR [#1162] / issue [#1161] would add one; whichever lands second reconciles.
- Self-protection of the policy files ([#1121]): it gates an *agent's* tool call that edits them, and this change's writes are the extension's own filesystem writes, not tool calls.
- Git-tracking detection or a typed acknowledgement (ADR 0016 §4 declines both).

## Background

The pieces this change composes, as they are on `main`:

- **The prompt.**
  `LocalUserAuthorizer` (`src/authority/local-user-authorizer.ts`) is the terminal for a node with a UI; it renders local and forwarded asks, emits `permissions:ui_prompt` once, and calls `requestPermissionDecision` inside the session's `AskDialogQueue` region (`dialogs.run`), which serializes every presentation this session owns ([#965]).
  `requestPermissionDecision` (`src/authority/permission-prompt-component.ts`) dispatches on mode: the inline `ctx.ui.custom` dialog (`PermissionPromptComponent`, a thin adapter over the pure reducer `reducePrompt` in `src/authority/permission-prompt-decision.ts`) in TUI mode, and `requestPermissionDecisionFromUi` (`src/authority/permission-dialog.ts`, `select`/`input`) otherwise.
  It opens an `AnswerWindow` per call and attributes the answer to a `user` decider.
- **The proposal.**
  A gate's session suggestion reaches the authorizer as `details.sessionApproval.grants: ApprovalGrant[]` (`{ surface, pattern }`, `src/session/approval-grant.ts`).
  A directory approval is two grants (`D` and `D/*`); a bash chain is one per unit; grants may name different surfaces (#810).
- **Edited grants already have a carrier.**
  `PermissionPromptDecision.narrowedGrants` names the grants a session answer covers when they differ from the gate's suggestion.
  `applyPermissionGate` (`src/policy/permission-gate.ts`) hands them to the runner, which records `SessionApproval.forGrants(...)`; `withNarrowedGrants` (`src/authority/authorizer-chain.ts`) keeps a terminal's own list; the forwarded response carries the field (`forwarded-request-server.ts`, `forwarding-io.ts`), so an older child already reads it.
- **The write contract.**
  `writeConfigValues(path, values)` (`src/config/config-file-writer.ts`) is the one write path; `ConfigStore.save()` (`src/config/config-store.ts`) calls it for the modal's knobs, into `getGlobalLocalConfigPath(agentDir)`.
  The policy reads each file through the shared `ConfigFileReader`, re-read when its mtime stamp changes, so a rule written to a local file is in effect at the next tool call (ADR 0016 K7, [#1125]).
- **Trust.**
  `ctx.isProjectTrusted()` is the trust oracle; `selectAuthorizer` (`src/authority/authorizer.ts`) holds `ctx` when it builds `LocalUserAuthorizer` per activation.
- **Dialog keys.**
  `src/config/dialog-keys.ts` owns `PromptAction`, `DEFAULT_DIALOG_KEYS`, and `resolveDialogKeys`, which refuses a colliding override and keeps that action's default.

Constraints that apply (AGENTS.md and the package skill):

- `src/config/` may import `logging/` and `policy/` but not `session/` or `authority/` (fallow zones, checked with `pnpm --silent fallow guard`); `authority/` may import `config/` and `presentation/`.
- Log writes go through `writeLine`; the review log is written through the injected `ReviewLogger`.
- A config field is added in `config-schema.ts`, carried through `PermissionSystemExtensionConfig`, merged via `OVERRIDE_WINS_KEYS`, and the schema regenerated with `pnpm run gen:schema`.
- Never `npm`/`npx`; write package paths out in full.

## Design Overview

### The flow

```text
ask ─► LocalUserAuthorizer.authorize ─► dialogs.run(present(signal))
          emit ui_prompt (once)
          loop:
            choice ← requestPermissionDecision(view, …, options{ proposal, saves, banner?, restriction? })
            ├─ a decision (once / session / deny)            → return it
            └─ a save { scope, action, grants }
                 preview ← rules.preview(save)              (file + each rule's previous action)
                 summary needed? (global: always; project: unless projectSaveSummary is off)
                   confirmRuleSave(view, summary) → back    → loop with proposal = save.grants
                 signal.aborted?                            → stop: the ask was released; write nothing
                 outcome ← rules.save(save, requestId)
                 ├─ written  → ui.notify(notice); return approved (allow) / denied (deny)
                 └─ refused / failed / restored
                              → loop with banner = error,
                                restriction = deny-only when save.action is deny
```

The dialog model stays pure: it never touches a file; it returns a save *choice*, and the authorizer, the imperative shell, does the I/O.
This follows PR [#692]'s split (the durable choice is private to the local dialog, and only `LocalUserAuthorizer` turns it into a decision once the write succeeded); the public `Authorizer` verdict and the forwarding wire are unchanged.

### The roster (operator decision: one "Save as a rule…" row)

```text
Permission Required
<the ask>

▶ (y) Yes
  (s) Yes, for this session: git push *
  (n) No
  (r) No, provide reason
  (e) Edit pattern
  (p) Save as a rule…

── after p ──
Save git push * as:
▶ Allow in this project
  Allow everywhere
  Deny in this project
  Deny everywhere
↑/↓ move · enter confirm · esc back
```

- `editPattern` and `saveRule` are new `PromptAction`s, defaults `e` and `p`.
  Edit is offered when the ask has a proposal (`grants.length > 0`); save when it also has at least one save row.
  Both open a step rather than commit, so a first press acts even with `doublePressToConfirm` on.
- The save sub-step's rows come from `rules.destinations()` (`["project", "global"]` in a trusted project, `["global"]` otherwise) crossed with the actions the restriction allows.
- A row reads "Allow in this project"/"Allow everywhere"/"Deny in this project"/"Deny everywhere"; the header names the proposal's targets (`grantTargets`).

### Editing the proposal

- The edit step walks the grants in order: "Pattern 1 of 2 (`path_read`):" above a pi-tui `Input` prefilled with the grant's pattern (`setValue`, present at the `>=1.0.0` floor; the cursor is placed at the end).
  Enter keeps the edited text and moves to the next grant; the last submit returns to the decision step with the edited proposal.
  Esc returns to the decision step with the proposal unchanged.
- An emptied pattern drops that grant (so a deny save can leave out the commands of a chain it should not deny); dropping the last remaining grant is refused with "At least one pattern is required."
  Surrounding whitespace is trimmed.
  The surface is shown and never editable.
- After an edit, the session row's label becomes `Yes, for this session: <targets>` built from the edited grants (a pure helper in `src/presentation/pattern-suggest.ts`); the gate's label, and the covered-deny names it carried, described the unedited suggestion.
  The both-directions row stays offered when it was, and widens the edited grants.
- A session choice carries the edited grants on `narrowedGrants` **only when the proposal changed**; an unedited choice leaves the field absent, which keeps meaning "the gate's suggestion".
  This holds on a forwarded ask too, where the field already crosses the wire.

### Saving

`src/config/rule-saver.ts` owns the save; `LocalUserAuthorizer` sees it through a narrow role:

```typescript
/** What a local prompt may save, and the saving itself (ADR 0016 §4). */
export interface RuleSaving {
  /** Where a save may go now: global always; project only in a trusted project. */
  destinations(): readonly SaveScope[];
  /** The file a save would write, and each rule's action there today. */
  preview(save: RuleSave): RuleSavePreview;
  /** Write the rules; re-checks trust, writes one review-log record. */
  save(save: RuleSave, requestId: string): RuleSaveOutcome;
}

export type SaveScope = "project" | "global";

export interface RuleSave {
  readonly scope: SaveScope;
  readonly action: "allow" | "deny";
  readonly rules: readonly { readonly surface: string; readonly pattern: string }[];
}

export type RuleSavePreview =
  | {
      readonly kind: "ready";
      readonly file: string;
      readonly rules: readonly SavedRulePreview[];
    }
  | { readonly kind: "refused"; readonly file: string; readonly issues: readonly string[] };

export interface SavedRulePreview {
  readonly surface: string;
  readonly pattern: string;
  readonly action: "allow" | "deny";
  /** The action the file holds for this exact (surface, pattern) today, when it differs. */
  readonly replaces?: "allow" | "deny" | "ask";
}

export type RuleSaveOutcome =
  | { readonly kind: "written"; readonly file: string }
  | {
      readonly kind: "refused" | "failed" | "restored";
      readonly file: string;
      readonly message: string;
    };
```

- `RuleSaver` is constructed per activation in `selectAuthorizer` with `{ agentDir, cwd: ctx.cwd, isProjectTrusted: () => ctx.isProjectTrusted(), logger }`; `AuthorizerSelectionDeps` gains `agentDir` (it already carries `logger`).
  Its rule shape is its own (`config/` may not import `session/`), which `LocalUserAuthorizer` maps from `ApprovalGrant` (ISP: it reads only `surface` and `pattern`).

- `destinations()` reads trust when the prompt opens; `save()` reads it again, and a project save in a session whose project is no longer trusted is refused with "This project is no longer trusted; nothing was saved."

- The call site in `LocalUserAuthorizer` tells the role what to do and acts on the outcome; it never inspects the file:

  ```typescript
  const preview = this.deps.rules.preview(save);
  if (preview.kind === "refused") return this.represent(failureBanner(preview), save);
  if (needsSummary(save.scope) && !(await confirmRuleSave(view, describeSave(save, preview)))) {
    return this.represent(undefined, save);
  }
  const outcome = this.deps.rules.save(save, details.requestId);
  ```

- **Review log.**
  A written save records `permission_rule.saved`; any other outcome records `permission_rule.save_failed`.
  Both carry `{ requestId, scope, file, rules: [{ surface, pattern, action, replaces? }], outcome }`, plus `message` on a failure.
  The pair follows the `forwarded_permission.approved`/`.denied` convention.

- **The decision.**
  A written `allow` save returns `{ approved: true, state: "approved" }`; a written `deny` save returns the plain denial (`createDeniedPermissionDecision()`); both are attributed to the surface the human answered on.
  No `PermissionDecisionState` is added: the wire reader rejects an unrecognized state, and a save is never forwarded.
  The prompter's `permission_request.approved`/`.denied` entry and the save record join on `requestId`.
  The saved rule decides the next request at the next tool call, through the per-check file stamp.

- **The notice**, always shown after a written save (`ui.notify(…, "info")`): `Saved allow bash "git push *" to <file>. To share it with everyone who uses this project, move it into <config.json>, by hand or by asking the agent.` The global wording names the global `config.json` and drops "with everyone who uses this project".

- **The summary**, shown before writing (global always; project unless `projectSaveSummary` is `false`): each rule as `allow  bash  git push *`, with `(replaces deny)` when `replaces` is set, then the scope and the destination file, then `enter save · esc back`.
  It is a second presentation (`confirmRuleSave` in `permission-prompt-component.ts`, which dispatches on mode like `requestPermissionDecision`): an inline component in TUI mode, a `select` with "Save to <file>"/"Back" otherwise.
  Back re-presents the prompt with the save's grants as the proposal, so an edit survives.

### Failure

- A refused preview, a refused/failed/restored save, all re-present the prompt with a banner at its head: `Could not save to <file>: <message>` (for a refusal, the issues joined).
- After a failed `allow` save the full roster returns.
- After a failed `deny` save the re-shown prompt is **deny-only** (operator decision): `deny`, `denyWithReason`, `editPattern`, and `saveRule` whose sub-step lists only the deny rows.
  Esc already denies, and an expired answer window denies, so every way out denies.
- A re-presentation emits no second `permissions:ui_prompt` and rings no second terminal notification: the cross-extension contract pairs one `ui_prompt` with one `permissions:decision` per `requestId` (`docs/cross-extension-api.md`), and the prompt is still the same one.
  Each re-presentation opens its own `AnswerWindow`; the summary opens none (the human has engaged).
- A re-presentation and the summary run inside the same `dialogs.run` region, so no other ask can mount over them ([#965]).

### A released ask writes nothing

`AskDialogQueue.releaseAll` (session shutdown) settles an ask whose presentation is still pending and discards the late answer, but a summary confirmed after the release would still write the file.
`AskDialogAdmission.run` therefore hands the presentation an `AbortSignal` that aborts on release (an additive parameter: `run`'s one caller is `LocalUserAuthorizer`), and the authorizer checks it before `rules.save`.

### The write contract, points 5–7

The writer becomes one pipeline with pluggable edits (the Tidy-First split, step 1), so each point lands once:

```typescript
/** Where a write may land: the file, and the directory it must resolve inside. */
export interface ConfigWriteTarget {
  readonly path: string;
  readonly root: string;
}

writeConfigValues(target, values, readBack): ConfigWriteResult   // the modal's knobs (top-level, inserted at index 0)
writeConfigRules(target, rules, readBack): ConfigWriteResult     // permission.<surface>.<pattern>, appended last
previewConfigRules(target, rules): RulePreviewResult             // pure read: each rule's current action
```

- **Point 5, destination.**
  Refuse when `lstat(path)` is a symbolic link, or when `realpath(dirname(path))` is not inside `realpath(root)`; both sides go through `realpath`, because a test's `tmpdir()` on darwin is `/var/…` → `/private/var/…`, and a user may symlink `~/.pi`.
  The project root is `cwd`: a trusted repository's `.pi/extensions/pi-permission-system` that resolves outside it is refused.
  The global root is the global config directory itself (`getGlobalConfigDir(agentDir)`), so only the file-level symlink check bites there: a user who symlinks that directory into a dotfiles repository keeps a working modal, and the operator owns everything under `agentDir`.
  For the modal this replaces a silent defect rather than a working behavior: `renameSync` over a symlinked `config.local.json` replaces the link itself with a regular file, leaving the link's target unchanged.
- **Point 6, read-back.**
  After the rename, `readBack(path)` (production passes `loadUnifiedConfig`, the parser the policy reader uses, uncached) must report no issues; otherwise the original text is written back atomically (or a newly created file is unlinked) and the result is `{ kind: "restored", message }`.
  The read is uncached on purpose: `ConfigFileReader` caches by mtime stamp, and a write landing on the same stamp would hand back the pre-write parse.
  It is injected so a test can make it fail; nothing organic makes a validated candidate fail to read back except a concurrent writer.
- **Point 7, replacement.**
  `previewConfigRules` reads the target (refusing an invalid file, as point 1 does) and reports, per rule, the file's current action for that exact `(surface, pattern)` key, reading a `{ action, reason }` object value's `action`.
- **The rule edit.**
  For each rule: a string surface value (`"bash": "ask"`) is first expanded to `{ "*": "ask" }`; an existing key is removed and the rule re-added, so the saved rule is the **last** entry of its surface map and last-match-wins gives it the final say in that file.
  Insertion uses `jsonc-parser`'s default (append), not the knob edit's `getInsertionIndex: () => 0`.
  The verify step checks the parsed result equals the original plus the rules **and** that each rule's key is the last of its surface map, since `isDeepStrictEqual` ignores key order.
  Duplicate `(surface, pattern)` pairs in one save collapse to one.

### Dialog keys that yield

`editPattern` (`e`) and `saveRule` (`p`) join `PromptAction`, `ACTION_ORDER`, and `permissionDialogKeys`.
Today a user override that collides with another action's default is refused, and that action reverts to its default; applied to the new rows, a user who bound `deny` to `e` would lose that binding on upgrade.
So the two new actions **yield**: when an override of one of the five shipped actions takes a new action's default letter, the new action is left unbound (reachable with ↑/↓, rendered without a `(x)` marker) and the override stands.
`DialogKeyBindings` types the two new actions' bindings as optional; the component's `boundKey` and the hint skip an unbound action.
An override *of* a new action that collides is refused exactly as today.

### The `projectSaveSummary` setting

A boolean runtime knob, default `true`, carried like `doublePressToConfirm`: `unifiedConfigSchema`, `PermissionSystemExtensionConfig`, `DEFAULT_EXTENSION_CONFIG`, `normalizePermissionSystemConfig`, `OVERRIDE_WINS_KEYS`, `RUNTIME_KNOB_KEYS`, the modal's knob table, `PromptPreferences` (read live at prompt time in `index.ts`).
The global summary has no setting.

### The fallback

- Edit: one `select` per grant, `["Keep <pattern>", "Edit…", "Drop"]` (`Drop` absent for the last remaining grant); `Edit…` opens `ui.input(title, placeholder = <pattern>)`, where an empty answer keeps the pattern.
  `ui.input` has no prefill (`types.d.ts`, `input(title, placeholder?, opts?)` at 1.0.0 and 1.6.1), and `ui.editor` prefills but takes no `signal`, so the answer window could not dismiss it.
- Save: a `select` listing the save rows plus `Back`; the summary is `confirmRuleSave`'s `select` branch.
- The banner prefixes the `select` title.

### Breaking-change classification

Non-breaking.

- With no save chosen, every ask resolves exactly as today; the roster gains rows but no existing row changes key or meaning.
- The new hotkeys yield to every existing `permissionDialogKeys` override, so no user's remap is refused on upgrade.
- The modal's new symlink refusal replaces a write that destroyed the link (see point 5); the out-of-place refusal applies only to project saves, which are new.
- `narrowedGrants` is present on a session answer only when the human edited the proposal, which no prior version could do.

### Import edges

All edges stay inside allowed zones (checked with `pnpm --silent fallow guard` on `local-user-authorizer.ts`, `config-file-writer.ts`, and `pattern-suggest.ts`): `authority/` → `config/` (`rule-saver.ts`), `authority/` → `presentation/` (`rule-save-summary.ts`, the edited-label helper), `config/` → `logging/` (the review logger type).
`rule-saver.ts` → `config-file-writer.ts` and `config-paths.ts` are same-directory, and neither imports `rule-saver.ts`.

## Module-Level Changes

### `src/config/`

- `config-file-writer.ts`: the write pipeline split (step 1); `ConfigWriteTarget`; point 5 guard; point 6 read-back and restore with a `restored` result kind; `writeConfigRules`; `previewConfigRules`.
- `config-store.ts`: `save()` passes `{ path: getGlobalLocalConfigPath(agentDir), root: getGlobalConfigDir(agentDir) }` and `loadUnifiedConfig`; a `restored` result is reported like `failed`.
- `rule-saver.ts` (new): `RuleSaver` implementing `RuleSaving`, plus the types above.
- `config-paths.ts`: unchanged (it already exports every path the saver needs); predicted unchanged on that claim.
- `dialog-keys.ts`: two yielding actions.
- `config-schema.ts`: `permissionDialogKeys` gains `editPattern` and `saveRule`; `projectSaveSummary`.
- `extension-config.ts`: `projectSaveSummary` through the type, defaults, normalization, `RUNTIME_KNOB_KEYS`; `runtimeKnobValues` derived from `RUNTIME_KNOB_KEYS` (step 18).
- `config-loader.ts`: `OVERRIDE_WINS_KEYS` gains `projectSaveSummary`.
- `config-modal.ts`: a knob-table row "Project save summary".

### `src/authority/`

- `ask-dialog-queue.ts`: `run`'s presentation receives an `AbortSignal` aborted by `releaseAll`.
- `permission-prompt-decision.ts`: `isOffered` availability filter and `returnToDecision` (step 7); steps `"edit"` and `"save"`; `PromptModelConfig` gains `proposal`, `saveRows`, `banner?`, `restriction?`; `PromptViewState` gains the current proposal, edit index and draft error, and save highlight; `PromptOutcome` gains `{ kind: "save", save }`.
- `permission-prompt-component.ts`: a line editor per step and `renderOptionRows` (step 8); the edit and save steps; the banner; `confirmRuleSave`; `PermissionPromptUi` adds `notify`; `PromptPreferences` adds `projectSaveSummary`; `requestPermissionDecision` returns `PermissionPromptDecision | AttributedSaveChoice` (a bare decision stays a member, so the mocks in `bash-chain-session-approval.test.ts`, `forwarded-request-server.test.ts`, and `authorizer-fixtures.ts` keep compiling).
- `permission-dialog.ts`: one exported session-approval constructor (step 6); `RequestPermissionOptions` gains `proposal`, `saves`, `banner`, `restriction`; the fallback split into helpers (step 20) and its edit and save arms (step 21); `narrowedGrants`'s doc comment broadened to "narrowed by a link, or edited at the prompt".
- `local-user-authorizer.ts`: the loop; `buildRequestOptions` adds the proposal (local and forwarded) and the save rows (local only); deps gain `rules: RuleSaving`.
- `authorizer.ts`: `AuthorizerSelectionDeps` gains `agentDir`; `selectAuthorizer` builds the `RuleSaver`.
- Predicted unchanged: `authorizer-selection.ts` (it passes its deps through to `selectAuthorizer`, so the new field arrives by type), `authorizer-chain.ts`, `forwarded-request-server.ts`, `forwarding-io.ts` (they already carry `narrowedGrants`), `permission-prompter.ts` (it brackets the ask; the save record is the saver's).

### `src/presentation/`

- `rule-save-summary.ts` (new): save-row labels, the sub-step header, summary lines, the notice, the failure banner.
- `pattern-suggest.ts`: the edited-session label helper.

### `src/` elsewhere

- `index.ts`: passes `agentDir` to `AuthorizerSelection`; `getPromptPreferences` adds `projectSaveSummary`.
- Predicted unchanged: `src/policy/permission-gate.ts`, `src/handlers/gates/runner.ts`, `src/session/session-rules.ts` (an edited grant arrives on `narrowedGrants`, the path a narrowed ask already takes), `src/config/policy-loader.ts` (a saved rule is read through the existing per-check stamp).

### Generated and examples

- `schemas/permissions.schema.json` (regenerated), `config/config.example.json` (`projectSaveSummary`).

### Tests

- `test/config/config-file-writer.test.ts`, `test/config/config-store.test.ts`, `test/config/rule-saver.test.ts` (new), `test/config/dialog-keys.test.ts`, `test/config/config-schema.test.ts`, `test/config/extension-config.test.ts`, `test/config/config-loader.test.ts` (the override-wins table row), `test/config/config-modal.test.ts`.
- `test/authority/ask-dialog-queue.test.ts`, `test/authority/permission-prompt-decision.test.ts`, `test/authority/permission-prompt-component.test.ts`, `test/authority/permission-dialog.test.ts`, `test/authority/local-user-authorizer.test.ts`, `test/authority/authorizer.test.ts`.
- `test/presentation/rule-save-summary.test.ts` (new), `test/presentation/pattern-suggest.test.ts`.
- `test/helpers/prompt-view-fixtures.ts` (`projectSaveSummary`), `test/helpers/authorizer-fixtures.ts` (`agentDir`), `test/composition-root.test.ts` (the acceptance tests).

### Docs

- `docs/configuration.md`: the inline-dialog section (the two rows, the save sub-step, the summary, the notice, the failure re-prompt), the `permissionDialogKeys` key list, `projectSaveSummary`, and the machine-local-files section (the prompt also writes them; the integrity contract's new points).
- `README.md`: lines 67–68 and 75 (the dialog's options), and the "durable approvals" sentence at line 277.
- `docs/session-approvals.md`: the editable pattern, and a pointer from "never persisted" to saving a rule.
- `docs/glossary.md`: `### Session rule` (the pattern is editable), a new `### Saved rule` entry, `### Local config file` (written by the modal and the prompt).
- `docs/architecture/architecture.md`: the dialog diagram (line ~441, `(future: "Always")`), the "Durable persistence … is anticipated" sentence (line ~77) and "a future "always" writes" (line ~691), module-tree entries for `config-file-writer.ts`, `config-store.ts`, `dialog-keys.ts`, `ask-dialog-queue.ts`, `local-user-authorizer.ts`, `permission-dialog.ts`, `permission-prompt-decision.ts`, `permission-prompt-component.ts`, `pattern-suggest.ts`, and new entries for `rule-saver.ts` and `rule-save-summary.ts`; the roadmap's `✅` on `#### [#1123]`, its `Landed:` note, and the `S1123` Mermaid node.
- `.pi/skills/package-pi-permission-system/SKILL.md`: the Machine-local files bullet ("the only file the package writes (the modal's knobs)" → the modal's knobs and the prompt's saved rules).

## Test Impact Analysis

1. **New tests the change enables.**
   The rule writer and preview are pure file functions over a real temp directory; the saver is testable with a fake trust oracle and a review-logger double; the edit and save steps are reducer value tests; the summary, notice, and banner are pure renders.
2. **Tests made redundant.**
   None: the change adds paths and keeps every existing one.
3. **Tests that must stay as-is.**
   The `writeConfigValues` and `ConfigStore.save()` suites (the [#1102] and [#1142] outcomes) stay green unchanged through step 1 and gain cases in steps 2–3.
   The narrowing tests on the wire (`forwarded-request-server.test.ts` "narrowedGrants", `forwarding-io.test.ts` "readForwardedPermissionResponse — narrowedGrants field", `authorizer-chain.test.ts`) pin the carrier edited grants reuse.
   Seven local-ask assertions in `local-user-authorizer.test.ts` pin the whole options object; step 9 reshapes them to a field projection before the options gain fields.

## Invariants at risk

| Invariant (step that set it)                                                                             | Constituency                                | Pinned by                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| A save over an invalid file is refused and leaves it byte-identical ([#1102])                            | modal users                                 | `config-file-writer.test.ts` "an existing file that fails to read, parse, or validate"; `config-store.test.ts` "when the existing file is invalid" |
| A save keeps the file's comments, layout, and unrelated keys ([#1102])                                   | anyone hand-editing a local file            | `config-file-writer.test.ts` "a JSONC file"                                                                                                        |
| A toggle writes only its knob, to the global local file ([#1142], [#1122])                               | users with a trusted project setting a knob | `config-store.test.ts` "save()" › "when the write lands", "against real files" › "after a save"                                                    |
| Written owner-only and atomically ([#1102])                                                              | anyone sharing a host                       | `config-file-writer.test.ts` "is owner-only…", "is written past a stale temporary file…"                                                           |
| One dialog at a time ([#965])                                                                            | anyone with subagents forwarding asks       | `local-user-authorizer.test.ts` "one dialog at a time"; step 16 adds "presents no second ask while the summary is open"                            |
| One `ui_prompt` per request, answered by one decision                                                    | notification consumers                      | step 17 adds "a re-shown prompt emits no second ui_prompt"                                                                                         |
| A config `deny` outranks every session rule ([#1120])                                                    | operators with protective denies            | `test/policy/permission-manager.test.ts` session-layer precedence tests (an edited grant is an ordinary session rule)                              |
| An unedited session answer carries no `narrowedGrants` ([#1174]'s "absence means the gate's suggestion") | narrowed chain asks                         | step 11 adds "an unedited session choice names no grants"                                                                                          |

No invariant here is quantitative.

## TDD Order

Each step is red → green → verify (`pnpm --filter @gotgenes/pi-permission-system exec vitest run <file> && pnpm --filter @gotgenes/pi-permission-system run check`) → commit.
Run the full package suite after steps 1, 6–8, 10, 16, and 21, which touch shared helpers or wiring.
Re-read moved code against the `code-design` skill before committing an extraction.

### Preparation: the writer

1. **`refactor(pi-permission-system): give config writes one pipeline with pluggable edits`**.
   In `src/config/config-file-writer.ts`, extract a private `writeEdit(path, edit: { apply(text): string; verify(before, after): boolean })` holding read/validate existing → candidate → validate → verify → `replaceFile`; `writeConfigValues` becomes a call with the top-level edit; rename `EDIT_OPTIONS` to `TOP_LEVEL_EDIT_OPTIONS`.
   Stays a free function; step 3's read-back is an injected function, not a reader dependency.
   No new test: `test/config/config-file-writer.test.ts` stays green unchanged.
   Prepares steps 2–4, which each land once in the pipeline instead of beside it.

2. **`fix(pi-permission-system): a /permission-system save refuses a symlinked config.local.json`** (ADR 0016 §4 point 5).
   Red, in `test/config/config-file-writer.test.ts` under a new `describe("a destination")`: a symlinked target is refused and the link and its target are left as they were; a target whose directory resolves outside `root` (a symlinked parent) is refused; a target under a symlinked `root` itself is written (both sides realpath'd; build the temp root with and without `realpathSync` so darwin's `/var` → `/private/var` is exercised).
   In `test/config/config-store.test.ts` "against real files": a modal save over a symlinked global local file is refused with a notice naming the file.
   Green: `ConfigWriteTarget`, the guard in the pipeline, `ConfigStore.save()` passes `root: getGlobalConfigDir(agentDir)`.
   Killing mutations: delete the `isSymbolicLink()` check (the symlinked-target tests go red); compare `realpath(dirname)` against the raw `root` (the symlinked-root test goes red on darwin, and the escape test still discriminates the containment check).

3. **`fix(pi-permission-system): a config save that does not read back restores the original file`** (point 6).
   Red, in `config-file-writer.test.ts` `describe("a write that does not read back")`, with an injected `readBack` reporting an issue: an existing file is restored byte-identical and the result is `{ kind: "restored" }`; a newly created file is removed.
   A control test: a `readBack` reporting nothing leaves the new content.
   In `config-store.test.ts`: a `restored` result notifies like a failure and `save()` returns `false`.
   Green: `writeConfigValues(target, values, readBack)`; `ConfigStore.save()` passes `loadUnifiedConfig`.
   Killing mutations: skip the restore write (the byte-identical test goes red); skip the unlink of a new file (the created-file test goes red).

4. **`refactor(pi-permission-system): write and preview permission rules in a config file`**.
   Red, in `config-file-writer.test.ts` `describe("writeConfigRules")` and `describe("previewConfigRules")`, over real temp files:
   - an absent file is created holding `{ "permission": { "bash": { "git push *": "allow" } } }`;
   - a rule is appended as the last key of an existing surface map, the file's comments and other surfaces kept;
   - an existing key with another action is removed and re-added last (a later broad rule in the same map no longer outranks it);
   - a string surface `"bash": "ask"` becomes `{ "*": "ask", "git push *": "deny" }`;
   - an invalid file is refused, byte-identical;
   - two rules on different surfaces in one write; a duplicated pair collapses to one;
   - the preview reports `replaces: "deny"` for a changed action, reads an object value's `action`, reports nothing for a new key, and refuses an invalid file.
   Green: `writeConfigRules`, `previewConfigRules`, the rule edit and its order-aware verify.
   Killing mutations: insert at index 0 (the last-key test goes red); skip the remove before re-add (the replacement test goes red, since `modify` changes the value in place and keeps its position); skip the shorthand expansion (the string-surface test goes red); make `replaces` always `undefined` (the preview test goes red).
   Typed `refactor:` because nothing calls it until step 16.
   Commit trailer: `Co-authored-by: Adam Spiers <100738+aspiers@users.noreply.github.com>` (the remove-then-append position and the shorthand expansion are PR [#692]'s).

5. **`refactor(pi-permission-system): a rule saver for the prompt's save choice`**.
   Red, in `test/config/rule-saver.test.ts` over a real temp `agentDir` and `cwd`:
   - `destinations()` is `["project", "global"]` when trusted and `["global"]` when not;
   - a global save writes `getGlobalLocalConfigPath(agentDir)`, a project save `getProjectLocalConfigPath(cwd)`;
   - a project save after trust was withdrawn is `refused` and writes nothing;
   - a project directory symlinked outside `cwd` is `refused`;
   - each outcome writes one review-log record: `permission_rule.saved` with `{ requestId, scope, file, rules, outcome: "written" }`, or `permission_rule.save_failed` with the outcome and `message` (assert the whole record with `toEqual`);
   - `preview` returns the file and each rule's `replaces`.
   Green: `src/config/rule-saver.ts`.
   Killing mutations: make `destinations()` ignore trust (the untrusted test goes red); skip the trust re-read in `save()` (the withdrawn-trust test goes red); log `permission_rule.saved` for every outcome (the failure-record test goes red).

### Preparation: the dialog

6. **`refactor(pi-permission-system): one session-approval constructor for the dialog and the fallback`**.
   Export `sessionApproval` from `src/authority/permission-dialog.ts`; delete `sessionDecision` from `permission-prompt-decision.ts` and call the export.
   No new test; the decision and dialog suites stay green.
   Prepares step 11, which attaches edited grants in one place.

7. **`refactor(pi-permission-system): offer the dialog's rows by a per-action check, and return to the decision step in one place`**.
   In `permission-prompt-decision.ts`, `visibleActions` filters `OPTION_ORDER` by `isOffered(action, config)` (the `widthLabel` case moves into it; `NARROW_OPTION_ORDER` goes); `returnToDecision(state)` replaces the cancel resets in `reduceReasonStep` and `reduceScopeStep`.
   No new test: "walks five options…" and the width-option tests pin it.
   Killing mutation (to confirm the pins): make `isOffered` return `true` for `approveSessionBoth` unconditionally; the four-option roster tests go red.
   Prepares steps 11, 14, and 17.

8. **`refactor(pi-permission-system): one line editor per dialog step, and one option-row renderer`**.
   In `permission-prompt-component.ts`, `createReasonEditor` becomes `createLineEditor({ initial?, onSubmit })`; `handleInput` routes to the current step's editor; the editor is rebuilt when its key (step, plus the grant index once step 11 adds one) changes; `renderOptionRows` replaces the marker/accent loops in `renderDecision` and `renderScope`.
   No new test: the reason-step and paste tests pin it.
   Prepares steps 11 and 15.

9. **`test(pi-permission-system): assert the session-label options by field`**.
   In `test/authority/local-user-authorizer.test.ts`, one file-level reader of the fourth `requestPermissionDecision` argument; the seven local-ask assertions (the "session label for a path ask that proves no direction" group, "passes the sessionLabel option when present", and the covered-denies `expectOptionsFor` helpers) assert `{ sessionLabel, sessionWidth, sessionScope }` picked from it with `toEqual`, and the "no label" case asserts those three are absent.
   The forwarded cases stay as they are.
   Prepares steps 11 and 16, which add `proposal` and `saves` to a local ask's options.

10. **`refactor(pi-permission-system): two dialog actions that yield their default key to an override`**.
    Red, in `test/config/dialog-keys.test.ts`: `DEFAULT_DIALOG_KEYS` binds `editPattern: "e"`, `saveRule: "p"`; an override `deny: "e"` stands and leaves `editPattern` unbound, with no issue; an override `editPattern: "n"` is refused and keeps `e`; the existing collision tests still hold.
    Green: `dialog-keys.ts`; `permissionDialogKeys` gains the two keys in `config-schema.ts`; `pnpm run gen:schema`.
    Killing mutation: drop the yield branch so a collision with a new default refuses the shipped action's override (the `deny: "e"` test goes red).
    Typed `refactor:` because no row renders until step 11.

### The editable pattern

11. **`feat(pi-permission-system): the session pattern is editable at the prompt`** ([#604]).
    Red, in order:
    - `test/authority/permission-prompt-decision.test.ts`, `describe("edit step")`: `e` is offered iff the config has a proposal; it opens the edit step at grant 0 even with double-press on; submitting walks the grants and returns with the edited proposal; an emptied pattern drops its grant; emptying the last remaining grant renders "At least one pattern is required."; esc returns with the proposal unchanged; a session choice after an edit carries `narrowedGrants` equal to the edited grants, and the label reads the edited targets; `describe("unedited")`: a session choice names no grants.
    - `test/authority/permission-prompt-component.test.ts`: the edit step renders "Pattern 1 of 2 (`path_read`):" and an editor prefilled with the pattern, cursor at the end; typing and enter advance.
    - `test/authority/local-user-authorizer.test.ts`: a local ask and a forwarded ask both pass `proposal` equal to their grants; an ask without grants passes none.
    - `test/presentation/pattern-suggest.test.ts`: the edited-session label.
    Green: the edit step in the reducer and component, the proposal in `buildRequestOptions`, the label helper.
    Killing mutations: attach `narrowedGrants` to every session choice (the unedited test goes red); let an empty submit through as a pattern (the drop test goes red); omit `proposal` for a forwarded ask (that test goes red).
    Commit trailers:

    ```text
    Co-authored-by: Adam Spiers <100738+aspiers@users.noreply.github.com>
    Co-authored-by: rienkim <8125647+rienkim@users.noreply.github.com>
    ```

    The per-grant editor is PR [#692]'s, and the editable suggested pattern goes back to PR [#73], which PR [#692] credits.

### Saving

12. **`refactor(pi-permission-system): tell a dialog presentation when its ask was released`**.
    Red, in `test/authority/ask-dialog-queue.test.ts` under `releaseAll`: the presentation's signal is live while it runs and aborted after `releaseAll`; a presentation admitted after a release gets a live signal.
    Green: `run(present: (signal: AbortSignal) => Promise<T>, …)`.
    Killing mutation: never abort the controller (the aborted-signal test goes red).

13. **`refactor(pi-permission-system): render a rule save's rows, summary, notice, and failure banner`**.
    Red, in `test/presentation/rule-save-summary.test.ts`: the four row labels; the header naming the targets; summary lines for two rules, one with `(replaces deny)`, then the scope and the file; the project and global notices with the exact wording in Design Overview; the banner for a refusal (issues joined) and for a failure.
    Green: `src/presentation/rule-save-summary.ts`.
    Killing mutation: drop the `(replaces …)` suffix (the replacement test goes red).

14. **`refactor(pi-permission-system): a save step, a banner, and a deny-only roster in the dialog model`**.
    Red, in `permission-prompt-decision.test.ts` `describe("save step")`: `p` is offered iff the config has save rows; it opens the save step listing the rows the config names, in order; enter on a row commits `{ kind: "save", save: { scope, action, grants } }` with the current (edited) proposal; esc returns to the decision step; `describe("deny-only roster")`: only `deny`, `denyWithReason`, `editPattern`, `saveRule` are offered and the save step lists only deny rows; `describe("banner")`: the state carries the config's banner until the first keystroke.
    Green: the save step, `restriction`, `banner`.
    Killing mutations: list every row under the deny-only restriction (that test goes red); commit the gate's proposal instead of the edited one (the edited-save test goes red).

15. **`refactor(pi-permission-system): render the save step and confirm a save in the dialog component`**.
    Red, in `permission-prompt-component.test.ts`: the save step renders its header and rows through `renderOptionRows`; the banner renders above the title; `confirmRuleSave` in TUI mode renders the summary lines and resolves `true` on enter and `false` on esc, declaring itself `blocked` like the prompt; an unbound new action renders without a `(x)` marker.
    Green: the component steps and `confirmRuleSave`.
    Killing mutation: resolve `true` on esc (the back test goes red).

16. **`feat(pi-permission-system): save an approval or a denial from the prompt into config.local.json`**.
    Red, outside in:
    - `test/composition-root.test.ts`, `describe("saving a rule from the prompt")`, using the existing `makeTuiCtx` harness under a `PI_CODING_AGENT_DIR` temp dir with `bash: { "*": "ask" }`: an ask for `git push origin main` → `p` → "Allow everywhere" → enter → summary → enter allows the call, writes `{ "permission": { "bash": { "git push *": "allow" } } }` to the global `config.local.json`, notifies the notice, and a second identical tool call is allowed with no dialog; the same flow choosing "Deny in this project" in a trusted cwd denies the call and the next one, writing the project file.
    - `test/authority/local-user-authorizer.test.ts` `describe("saving a rule")` with a `RuleSaving` double: a local ask passes `saves` from `destinations()`; a forwarded ask passes none; an untrusted session offers only global rows; a written allow save returns `{ approved: true, state: "approved" }` attributed to the human, and a written deny save the plain denial; the summary is shown for a project save and for a global save; back re-presents with the save's grants as the proposal; a release while the summary is open leaves `rules.save` uncalled; a second ask is not presented while the summary is open.
    - `test/authority/authorizer.test.ts`: `selectAuthorizer` builds a terminal whose `destinations()` follow `ctx.isProjectTrusted()`.
    Green: the loop, `buildRequestOptions`' save rows, `RuleSaver` wiring in `selectAuthorizer`, `agentDir` through `AuthorizerSelectionDeps` and `index.ts`, `notify` on `PermissionPromptUi`, fixture updates (`makePromptUi` gains `notify`, `makeAuthorizerSelectionDeps` gains `agentDir`).
    Killing mutations: offer save rows on a forwarded ask (that test goes red); skip the `signal.aborted` check (the release test goes red); return `state: "approved_for_session"` for a saved allow (the decision test goes red, and the composition test records a session rule it should not).
    Commit trailers: as step 11 (the save loop inside `LocalUserAuthorizer` is PR [#692]'s).

17. **`feat(pi-permission-system): a failed save shows the prompt again with the error`**.
    Red, in `local-user-authorizer.test.ts` `describe("a failed save")`: a `refused` preview and each of `refused`/`failed`/`restored` from `save` re-present with the banner at the head; after a failed allow save the options carry no restriction; after a failed deny save they carry `restriction: "deny-only"`; the re-presentation emits no second `permissions:ui_prompt` and passes no prompt notifications; a successful retry from the re-shown prompt writes and returns.
    Green: the loop's failure arm.
    Killing mutations: drop the restriction after a deny failure (that test goes red); emit `ui_prompt` on every presentation (the single-emit test goes red).

18. **`refactor(pi-permission-system): derive the runtime knob values from the knob list`**.
    `runtimeKnobValues` in `src/config/extension-config.ts` maps over `RUNTIME_KNOB_KEYS`.
    No new test; `extension-config.test.ts` and `config-modal.test.ts` pin it.
    Prepares step 19, so the new knob is one list entry.

19. **`feat(pi-permission-system): the project save summary can be turned off`**.
    Red: `test/config/config-schema.test.ts` accepts `projectSaveSummary: false` and rejects a string; `test/config/extension-config.test.ts` defaults it to `true`; the `describe("override-wins keys")` table in `test/config/config-loader.test.ts` gains a row; `test/config/config-modal.test.ts` toggles it and saves only that knob; `local-user-authorizer.test.ts`: with the preference off a project save writes without the summary and a global save still shows it.
    Green: the knob through every site in Design Overview § The `projectSaveSummary` setting; `pnpm run gen:schema`; `config/config.example.json`; `makePromptPreferences` gains it.
    Killing mutation: skip the summary for a global save when the preference is off (the global test goes red).

### The fallback

20. **`refactor(pi-permission-system): one helper per follow-up question in the select fallback`**.
    Extract `askSessionScope` and `askDenialReason` from `requestPermissionDecisionFromUi`, sharing the `dismissed`/dialog-options helper.
    No new test; `test/authority/permission-dialog.test.ts` pins it.

21. **`feat(pi-permission-system): the select fallback offers edit and save`**.
    Red, in `permission-dialog.test.ts`: "Edit pattern" and "Save as a rule…" appear iff the options carry a proposal and save rows; edit asks `Keep`/`Edit…`/`Drop` per grant (no `Drop` for the last), an empty `input` keeps the pattern, and the session choice carries the edited grants; save lists the rows plus `Back`; a dismissal at any follow-up answers `undefined`; the banner prefixes the title; the deny-only restriction holds.
    `permission-prompt-component.test.ts`: `confirmRuleSave` in RPC mode is a `select` of "Save to <file>"/"Back".
    `composition-root.test.ts`: the step-16 global allow flow driven through `select` answers.
    Green: the fallback arms and `confirmRuleSave`'s `select` branch.
    Killing mutations: offer `Drop` for the last grant (that test goes red); treat an empty `input` as a drop (the keep test goes red).

### Docs

22. **`docs(pi-permission-system): document saving a rule from the prompt`**.
    Every doc in Module-Level Changes § Docs, including the roadmap `✅`, its `Landed:` note, and the Mermaid node.
    Verify: `pnpm exec rumdl check` on each touched file; `rg -n 'future: "Always"|a future "always"|modal.s knobs\)' packages/pi-permission-system/docs .pi/skills` returns nothing.

## Risks and Mitigations

- **PR [#1162] edits the same four files.**
  Whichever lands second rebases; the save loop lives inside `LocalUserAuthorizer.present`, and a responder racing the inline dialog would need to return the same choice union.
  Mitigation: keep the choice union in `permission-prompt-component.ts` beside `requestPermissionDecision`, the seam #1162 extends.
- **The roster grows to six or seven rows.**
  The ask's row budget (`promptMaxRows`) bounds the ask text, not the options, so a short terminal shows fewer ask rows only through its own height; the save options sit in a sub-step to keep the main roster small (operator decision).
- **A saved `allow` overrides a lower scope's `deny`.**
  A project-local allow at slot 2.5 outranks a global deny, as ADR 0001 permits a trusted project to loosen global.
  Mitigation: the summary names the exact rule and file; a cross-scope deny warning is an Open Question.
- **The point-6 read-back can never fail organically in a test.**
  Mitigation: the reader is injected, and a control test pins the passing path.
- **A human walks away from an open summary.**
  The summary has no answer window, so the ask waits.
  Mitigation: the human has already engaged the prompt (a keystroke stopped its window); a session shutdown releases the ask, and step 12's signal stops the write.
- **The cursor lands at the start of a prefilled editor.**
  pi-tui's `setValue` keeps the cursor at `min(cursor, length)`, which is 0 on a fresh `Input`.
  Mitigation: step 11 places it at the end (feed `ctrl+e`, or construct the value before focusing) and its component test asserts the position.

## Open Questions

- Should the save summary name a config `deny` in another scope that a saved `allow` would shadow?
  The data exists for the unedited suggestion (`coveredDenies`) but not for an edited pattern; not filed until someone asks.
- Should a saved `deny` carry the reason a human types?
  The schema allows `{ action: "deny", reason }`; deferred until requested.

[#73]: https://github.com/gotgenes/pi-packages/pull/73
[#604]: https://github.com/gotgenes/pi-packages/issues/604
[#691]: https://github.com/gotgenes/pi-packages/issues/691
[#692]: https://github.com/gotgenes/pi-packages/pull/692
[#965]: https://github.com/gotgenes/pi-packages/issues/965
[#1102]: https://github.com/gotgenes/pi-packages/issues/1102
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1121]: https://github.com/gotgenes/pi-packages/issues/1121
[#1122]: https://github.com/gotgenes/pi-packages/issues/1122
[#1125]: https://github.com/gotgenes/pi-packages/issues/1125
[#1142]: https://github.com/gotgenes/pi-packages/issues/1142
[#1161]: https://github.com/gotgenes/pi-packages/issues/1161
[#1162]: https://github.com/gotgenes/pi-packages/pull/1162
[#1174]: https://github.com/gotgenes/pi-packages/issues/1174
