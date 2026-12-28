# 0017. Compose an optional decision display at the extension factory

Status: Proposed.

## Context

A native frontend needs the actual actions and prompt evidence, not an authorizer verdict or a notification.
Granting this to every event listener would widen the disclosure boundary.
See [the request](https://github.com/gotgenes/pi-packages/issues/1242).

## Decision

An operator explicitly chooses an extension factory with a trusted presenter.
The factory binds it to the same instance as the inline dialog.
It receives a copy of the bounded rendered request and currently offered rows while on the decision step.
It may acknowledge display or request cursor movement, never supply a decision.
Only host input can authorize, and externally selected grants return to full local review before Enter can commit them.

## Consequences

No second admission queue, timer, rule writer, input parser or decision identity is introduced.
A disconnected display must withdraw its acknowledgement.
The host remains usable throughout and can always expand the request.
This is deliberately not an unattended or remote approval protocol.
