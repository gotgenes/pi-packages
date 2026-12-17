---
status: accepted
date: 2026-11-28
---

# 0017 — Mirroring the ask prompt to an operator-named prompt responder

## Status

Accepted.
This decision lets a sibling extension mirror the ask prompt to another surface and answer it, and records what the operator's opt-in does and does not guarantee.
It adds a registration to the cross-extension service beside `registerAuthorizer` (ADR 0007 §4) without changing the chain, the delegation envelope, or the terminal selection (ADR 0007 §7).

## Context

In a TUI session the ask prompt is the inline `ctx.ui.custom` dialog.
A remote-control extension relaying a session's dialogs to another device (un-bien relays `select`, `confirm`, `input`, and `editor` to a phone) never sees `ctx.ui.custom`, so an ask could not be answered away from the terminal.

Three mechanisms were available:

- **Force the `select`/`input` fallback in the TUI.**
  It is relayed today, but it costs the inline dialog's keybinds, expansion, notification, and blocked status.
- **A chain link.**
  A link runs before the dialog and is awaited, so it cannot race the dialog; its `allow` on `external_directory` and `path` is capped to `defer` (ADR 0007), so a remote approval of exactly the asks an operator most wants to answer away from the terminal would prompt again; and it cannot answer with a session grant.
  Those limits are correct for an automated judge, and a remote human is not one.
- **Mirror the dialog.**
  The dialog still shows, a registered responder is handed the same prompt, and the first answer wins.

## Decision

### 1. A responder mirrors the dialog and races it

`PermissionsService.registerPromptResponder(name, { present(prompt, signal) })` registers a responder on the node that presents prompts.
For every prompt that node shows, each configured responder's `present` runs concurrently with the local surface; the first local answer, or the first valid remote answer, decides, and every close (a local answer, a remote answer, the answer window, the session ending) aborts the signal so the losing surfaces dismiss.
A responder resolving `undefined`, throwing, or answering with an option the prompt did not offer withdraws without deciding.

### 2. The answer carries the whole decision

The prompt offers the dialog's options by their stable `PromptAction` ids, with the dialog's labels, plus the forwarded scope choice when the dialog offers one.
The options are the `select` fallback's roster, the same one the local prompt is built from, so a prompt shown again deny-only offers a responder only the denials, and one shown again after an edit names the edited patterns and carries them as `sessionGrants`, which a session answer grants as `narrowedGrants`.
The edit and save steps (ADR 0016) are never offered: editing is a step on the local prompt, not a decision, and a save is private to this node's own prompt.
An answer is `{ optionId, scope?, reason? }` and is read all-or-nothing against the options as built, never against the responder's copy (each responder is handed its own deep copy, since `readonly` is erased at run time), so a remote surface can grant exactly what the dialog could and nothing it could not.
A remote deny reason is kept to one line of plain text, as the single-line local editor keeps it.
A remote answer is the operator's answer given elsewhere: it is attributed `{ kind: "user", via: "responder", responder: name }` and resolves like a dialog answer.
It is answered at the terminal, after the chain and auto-approve have already passed the ask on, so neither sees it.

### 3. The operator names the responders it trusts

A responder is shown nothing until the operator names it in `promptResponders`, the opt-in model `authorizerChain` uses.
A registration the config does not name is accepted and recorded `prompt_responder_unconfigured`; one on a relaying node is recorded `prompt_responder_vacant` (ADR 0012 decision 4).

### 4. The allowlist is consent, not a security boundary

No API in one Pi process can bind a registration to a particular extension against another extension loaded beside it: they share a heap, and any of them can already wrap `ctx.ui.custom`, register a chain link under a configured name, or write a forwarding response file.
So `promptResponders` guarantees consent and prevents an accident — a stray or misnamed registration is never presented a prompt, and a name has one holder (a duplicate registration throws) — and the review log names the responder behind every remote answer.
It does not authenticate the registrant.
Pinning a name to a package source through the call stack was considered and declined: it adds configuration and fragility, and it stops only an accident the allowlist already stops.

### 5. No event-bus answer channel

`pi.events` carries no sender identity, so an inbound answer event would let any loaded extension approve any ask, bypassing the opt-in.
The responder is a function on the session-keyed service, called by this package, so only a registered and configured responder can answer.

## Consequences

- An operator can answer an ask from a phone without losing the inline dialog.
- A headless node presents no prompt, so it mirrors none; un-bien's headless sessions still rely on auto-approve or forwarding.
- The review log gains `prompt_responder_unconfigured`, `prompt_responder_vacant`, and `prompt_responder_withdrew`.
- The answer window is the dialog's: a remote answer still in progress loses to `promptTimeoutMs`, because only a local keystroke stops the clock.
- A release now closes the dialog it releases, for every session, not only one with a responder.
