---
issue: 1161
issue_title: "pi-permission-system: let an operator answer an ask prompt from another device without losing the inline dialog"
---

# Mirror the ask prompt to an operator-named prompt responder

## Release Recommendation

**Release:** ship independently, as a minor (additive service method and config field).

## Problem Statement

In a TUI session the ask prompt is the inline `ctx.ui.custom` dialog.
A remote-control extension that relays a session's dialogs to another device (un-bien relays `select` / `confirm` / `input` / `editor` to a phone) never sees `ctx.ui.custom`, so a permission ask cannot be answered away from the terminal.
The `select` / `input` fallback the dialog uses outside the TUI would be relayed, but choosing it costs the inline dialog's keybinds, expansion, and session-width options.

## Goals

- A sibling extension can **mirror** an ask: it is handed the prompt as structured data while the inline dialog shows, and the first answer — local or remote — decides.
- A remote answer covers every answer the dialog offers: approve, approve for the session (both widths), the forwarded scope choice, deny, and deny with a reason.
- Opt-in by the operator: a responder answers nothing until its name is in `promptResponders`.
- The decision is attributed to the responder that answered.

## Non-Goals

- **Identity of the registrant.**
  In one Pi process no API can bind a registration to a particular extension against another extension that runs in the same heap: any extension can already wrap `ctx.ui.custom`, call `registerAuthorizer`, or write a forwarding response file.
  The allowlist is operator consent and accident prevention, not a security boundary; the ADR says so.
- A headless node (`DenyingAuthorizer`) does not present prompts, so it presents none to a responder either.
- No event-bus answer channel: `pi.events` carries no sender, so an inbound answer event would let any extension approve any ask.

## Design Overview

```text
ask ─► chain ─► LocalUserAuthorizer ─► requestPermissionDecision
                                         ├─ inline dialog / select fallback ─┐
                                         └─ each configured responder ───────┤ first answer wins
                                                                              ▼
                                                  winner's decision, attributed to its surface
                                                  losers dismissed via AbortSignal
```

### Registration

`PermissionsService.registerPromptResponder(name, responder)` stores `{ present(prompt, signal) }` in a factory-owned `PromptResponderRegistry` (one per name, duplicate throws, identity-guarded disposer — the `AuthorizerRegistry` shape).
An `ObservedPromptResponderRegistrar` records `prompt_responder_vacant` when the node relays its asks (it never presents one) and `prompt_responder_unconfigured` when the name is not in `promptResponders` at registration time.

### Selection

`LocalUserAuthorizer` reads `getPromptResponders()` at prompt time: `promptResponders` (config order) resolved against the registry; an unregistered name is skipped.

### The race

`requestPermissionDecision` composes one dismissal signal from the answer window, the dialog queue's release, and the race itself.
The local surface asks against that signal; each responder's `present` runs concurrently with the race's own signal.
The first local answer, or the first valid remote answer, wins; every close aborts the race signal, so a responder dismisses its remote card.
A responder resolving `undefined`, throwing, or answering invalidly withdraws without deciding (logged `prompt_responder_withdrew` with the cause).

### The prompt and the answer

`PromptForResponder` = `{ version: 1, requestId, title, message, request, requester, options[{ id, label, needsReason? }], scopeChoice? }`; `message` is the fallback's rendered text; option ids are the dialog's `PromptAction` values, offered exactly as the dialog offers them.
`PromptResponderAnswer` = `{ optionId, scope?, reason? }`; an option not offered, a scope on an ask with no scope choice, or a non-string reason is invalid.

### Attribution

`DecisionSource` gains `{ kind: "user"; via: "responder"; responder: string }`; `asDecisionSource` narrows it, so it survives the forwarding hop.

### Shutdown

`AskDialogQueue.run` hands `present` a per-ask signal aborted by `releaseAll`, so a session end dismisses the dialog and every responder card.

## Module-Level Changes

- `config/config-schema.ts`, `config/extension-config.ts`, `config/config-loader.ts`: `promptResponders: string[]` (bounded, override-wins); regenerate `schemas/permissions.schema.json`.
- `authority/prompt-responder.ts` (new): types, registry, observing registrar, prompt builder, answer → decision.
- `authority/permission-prompt-component.ts`: the race in `requestPermissionDecision`; `PermissionPromptView.responders`, `.dismissed`.
- `authority/ask-dialog-queue.ts`: per-ask release signal.
- `authority/local-user-authorizer.ts`, `authority/authorizer.ts`: thread responders and the request id.
- `authority/decision-source.ts`: the `responder` variant.
- `service.ts`, `service/permissions-service.ts`, `index.ts`: the service method and wiring.
- Docs: `docs/cross-extension-api.md`, `docs/configuration.md`, ADR 0017.

## TDD Order

1. `decision-source`: narrow `{ kind: "user", via: "responder", responder }`.
2. `prompt-responder`: registry (duplicate throws, disposer identity), prompt builder (options as offered, scope choice), answer validation.
3. `ask-dialog-queue`: `releaseAll` aborts the in-flight ask's signal.
4. `requestPermissionDecision`: remote answer wins and closes the dialog; local answer aborts responders; window expiry aborts responders; invalid / `undefined` / throwing responder withdraws; release dismisses both.
5. Config: `promptResponders` accepted, bounded, override-wins.
6. Composition root: a responder registered through the service and named in config answers an ask; an unnamed one is never presented.
7. Docs and ADR.

## Risks and Mitigations

- **A responder approving silently.**
  Only a configured name is consulted, and the answer is attributed by name in the review log.
- **A dangling remote card.**
  Every close path aborts the race signal, release included.
- **A dangling local dialog after a remote win.**
  The race signal is chained into the dialog's own dismissal, which closes it through the host's idempotent `done`.
