---
issue: 1123
issue_title: "pi-permission-system: persist an approval or a denial from the prompt into config.local.json"
---

# Retro: #1123 — pi-permission-system: persist an approval or a denial from the prompt into config.local.json

## Stage: User Note (2026-12-13T22:00:15Z)

A `codemode` overflow file triggered an `external_directory_read` permission prompt during planning.

- The planning session loaded nine skills in one `codemode` call; the output was truncated and `codemode` saved the full text to `/var/folders/l1/cy4wtp2n7s38fd06kdhrzc0w0000gn/T/pi-codemode-<hash>.txt`.
- Reading that file back (`grep -n "^=== " …` in bash, plus `Read` with offsets) reached a path outside the cwd.
- The global policy's `external_directory_read` falls back to `"*": "ask"` and allow-lists `/tmp` and `/private/tmp`, but `codemode` writes to `os.tmpdir()`, which on macOS is the per-user `$TMPDIR` under `/var/folders/…/T/`, not `/tmp`.
- The `model-judge` authorizer link did not approve it, so the ask reached the operator.
- The gate behaved correctly; the trigger was the agent's workflow: one oversized `codemode` batch, then reading its overflow file instead of re-reading the in-repo sources in smaller batches.
- Candidate fixes: keep `codemode` batches under the truncation limit (or re-read in-repo files rather than the overflow file); or allow-list the `$TMPDIR` path in `external_directory_read`, which widens reads to every process's temp files; or have `codemode` write overflow files somewhere already allow-listed.

## Stage: Planning (2026-12-13T22:22:55Z)

### Session summary

Planned the prompt's edit and save rows, the rule writer, and ADR 0016 §4 write-contract points 5–7 in `packages/pi-permission-system/docs/plans/1123-save-rule-from-prompt.md` (22 TDD steps: 10 preparatory, 9 behavior, 2 fallback, 1 docs).
The design follows PR #692's split, where the dialog returns a private save choice and `LocalUserAuthorizer` owns the I/O, now reshaped by ADR 0016.

### Observations

- Operator decisions at the gate (all recommended): a single "Save as a rule…" row opening an allow/deny × project/global sub-step, rather than flat rows or per-scope rows; after a failed `deny` save, a deny-only re-prompt (save again, deny, deny with a reason) reconciles the issue's two sentences ("re-shows the prompt" and "still denies"); the `select`/`input` fallback offers edit and save (parity).
- Decided without a gate, stated in the gate's substance:
  - edited grants ride the existing `narrowedGrants` field, which is present only when the human edited, so forwarded asks get the editable session pattern with no wire change;
  - saves write the proven surfaces, not the both-directions width;
  - the new `e`/`p` hotkeys yield to an existing override (the current collision rule would otherwise refuse a user's `deny: "e"` remap on upgrade);
  - a `projectSaveSummary` knob, default on;
  - `permission_rule.saved` / `permission_rule.save_failed` review-log records.
- Point 5 scoping (a plan decision, not gated): the project root is `cwd`; the global root is the global config dir itself, so a dotfiles-symlinked extension directory keeps a working modal, and only the file-level symlink refusal reaches the modal.
  That refusal is classified as a `fix:`: `renameSync` over a symlinked `config.local.json` replaces the link with a regular file today.
- Point 6 reads back uncached with `loadUnifiedConfig`, injected for tests, because `ConfigFileReader` caches by mtime stamp (assessor finding).
- A re-presented prompt emits no second `permissions:ui_prompt` and rings no second terminal notification, which keeps the one-`ui_prompt`-per-`requestId` pairing that `docs/cross-extension-api.md` documents.
- `AskDialogAdmission.run` gains a release `AbortSignal` so a summary confirmed after `releaseAll` writes nothing (assessor finding).
- The Tidy-First assessor's seven recommended tidyings became steps 1 and 6–9 (writer pipeline split, shared session-approval constructor, `isOffered` + `returnToDecision`, line editor + `renderOptionRows`, field-projection assertions) and step 20 (fallback helpers); its optional `runtimeKnobValues` derivation is step 18.
  It also caught a gap: `ui.input` has no prefill, so the fallback edits through a per-grant `Keep`/`Edit…`/`Drop` select.
- Trailers resolved: `Co-authored-by: Adam Spiers <100738+aspiers@users.noreply.github.com>` (PR #692) on steps 4, 11, 16; `Co-authored-by: rienkim <8125647+rienkim@users.noreply.github.com>` (PR #73, credited by #692) on steps 11 and 16.
- Open PR #1162 (prompt responders) edits the same four `authority/` files; whichever lands second rebases.
- No follow-up issues filed; the two Open Questions (a cross-scope deny warning in the summary, saving a deny reason) are speculative.

#### Deferred tidyings

- `src/authority/authorizer.ts`: `AuthorizerSelectionDeps` (10+ fields) could group its local-prompt fields into one parameter object; rewires `index.ts` and fixtures, too wide for this change.

## Stage: Implementation — TDD (2026-12-14T00:29:28Z)

### Session summary

Implemented the plan's 22 steps as 21 commits plus docs (step 18 dropped): the write contract's points 5–7, the rule saver, the edit and save rows in the inline dialog and the `select` fallback, the save loop in `LocalUserAuthorizer`, and the `projectSaveSummary` knob.
The `pi-permission-system` suite grew from 7178 to 7307 passing tests (+129); `check`, root `lint`, `test`, and `fallow dead-code` are green.

### Observations

- Deviations, each recorded in its commit body:
  - step 3's read-back is a `readBack` parameter defaulting to `loadUnifiedConfig` rather than passed by `ConfigStore`;
  - steps 14 and 15 split differently: the reducer's new `save` outcome does not compile without the component's handling, so the save-step render and the `UnattributedChoice`/`PromptChoice` union landed in step 14, and step 15 kept `confirmRuleSave` and the banner; the banner is config the component renders, with no reducer state;
  - step 16 carried the failure arm too (the retry is the same method), so step 17 became a `test:` commit pinning it;
  - step 18 (derive `runtimeKnobValues` from the knob list) was dropped because it needed an `as` cast;
  - a re-shown prompt needed `editedProposal` on the options and the model, so the gate's `proposal` stays the comparison base and a session choice after Back or a retry still carries the edit.
- Step 10's third mutation (`accepted.has(action) ||` removed) survived: the settle loop already makes an accepted override of a yielding action collision-free, so the clause was dead and was removed.
- The planned composition-root kill for "a saved allow records a session rule" survived (the next call is allowed either way); the acceptance test now asserts the second call's decision `origin` is the `global-local` config rule, which kills it.
- The `index.ts` `projectSaveSummary` wiring survived every unit test; a composition-root test with the knob off now pins it.
- `fallow audit` (pre-commit) rejected step 21's first commit: the fallback reached cyclomatic 41 / cognitive 34.
  It became a roster value (`fallbackRoster`) plus a dispatch (`answerFallback`).
- A composition-root helper returning the decision promise from an `async` function flattened it, so `await askToPush(...)` waited on the decision itself and hung; it returns `{ decision }` now.
- A hand-built gate-test ctx lacked `isProjectTrusted` (the package skill's named hazard); the terminal now reads it on every local ask with grants.
- Pre-completion reviewer: WARN.
  All eight re-derived invariants hold (human-only saves, trust at offer and write, no write outside the target, deny-only re-prompt, unedited choices carry no `narrowedGrants`, one `ui_prompt` per request, no write after release, modal behavior kept).
- Reviewer warnings (open, for the operator):
  - `src/config/dialog-keys.ts`: the two yielding actions give way to the five decisions but not to each other, so `{ editPattern: "p" }` binds both rows to `p` with no issue (the save row's marker is dead; nothing approves through it);
  - `docs/architecture/architecture.md`: the `permission-prompt-component.ts` entry joined two sentences, so the `app.tools.expand` clause reads as part of `confirmRuleSave` and is stale (expand also works on the save step and is blocked on the edit step); the `config-store.ts` entry does not mention the `restored` outcome or the root guard;
  - optional: a `details.forwarding` guard at the top of `LocalAsk.save` as defense in depth; `confirmRuleSave` imported directly in `authorizer.ts` while `requestPermissionDecision` is injected; the modal's symlink refusal reuses the invalid-file wording ("has problems a save would overwrite"); some tests assert through `mock.calls[N]?.[k]`.

#### Reviewer warnings: operator decision

The operator chose to fix all of the following in a new session, since this one ran high on context; `/ship` waits for them and a delta re-review.

1. `fix`: the edit and save rows yield to each other too, so no override binds both to one key (a `dialog-keys.test.ts` case for `{ editPattern: "p" }` and `{ saveRule: "e" }`).
2. `docs`: split and correct the architecture doc's `permission-prompt-component.ts` entry (`app.tools.expand` works on the decision, scope, and save steps, never while an editor is open), and add the `restored` outcome and the destination guard to the `config-store.ts` entry.
3. A `details.forwarding` guard at the top of `LocalAsk.save`, refusing the save without writing.
4. Inject `confirmRuleSave` through `AuthorizerSelectionDeps`, as `requestPermissionDecision` is.
5. Give the modal's symlink refusal its own notice wording instead of `refusalNotice`'s invalid-file text.

The `mock.calls[N]?.[k]` assertion style was not selected.

## Stage: Implementation — TDD, reviewer warnings (2026-12-14T04:26:05Z)

### Session summary

Resolved the five operator-chosen reviewer warnings in six commits (two `fix:`, two `refactor:`, one `docs:`, one `test:`), each with a red and a killing mutation where it changed code.
The `pi-permission-system` suite grew from 7307 to 7315 passing tests (+8); `check`, root `lint`, `test`, and `fallow dead-code` are green.

### Observations

- Warning 1 (`dialog-keys.ts`): an accepted override of a yielding action now joins the `taken` set, so the other yielding action's default gives way to it; a yielding action with an override always keeps it, since the settle loop already refused one that collides.
  `docs/configuration.md` and the `dialog-keys.ts` architecture entry say the rows yield to each other too.
- Warning 3: the `details.forwarding` guard at the top of `LocalAsk.save` re-shows the prompt with `FORWARDED_SAVE_BANNER` (deny-only after a deny save) rather than deciding the ask; `retry` now takes the banner instead of a file and message.
  Typed `refactor:`, since the dialog offers no save row on a forwarded ask, so no user can reach it.
- Warning 4: `confirmRuleSave` arrives through `AuthorizerSelectionDeps` like `requestPermissionDecision`.
  The shared fixture's default backs out (resolves `false`), so no test writes through the real `RuleSaver` into `/tmp/agent` by accident.
- Warning 5: a design choice made without a gate.
  The writer reports a misplaced destination as its own `misplaced` result kind (with a `message`) instead of `refused` with issues, so `ConfigStore.save()` picks its notice from the kind, not by matching the text.
  `RuleSaver` folds `misplaced` into its `refused` outcome through `issuesOf`, so the prompt's banner and the `permission_rule.save_failed` record are byte-for-byte unchanged (pinned by `rule-saver.test.ts`).
- Delta pre-completion reviewer: PASS; it re-derived the binding invariant over its own inputs, swaps and cascades included.
  Its three minor test-hygiene notes landed in the closing `test:` commit after the PASS, which was not re-reviewed since it is test-only: a pin for two yielding overrides on one character (its mutation kills it), a typed `vi.fn<typeof confirmRuleSave>()` fixture default, and temp-dir cleanup in `authorizer.test.ts`.
