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
