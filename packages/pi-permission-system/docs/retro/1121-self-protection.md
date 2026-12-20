---
issue: 1121
issue_title: "pi-permission-system: only a human approves an agent's edit to the policy files or the forwarding tree"
---

# Retro: #1121 — only a human approves an agent's edit to the policy files or the forwarding tree

## Stage: Planning (2026-12-20T20:57:21Z)

### Session summary

Planned ADR 0016 §9's self-protection as a seventh gate that floors any non-deny result to a human-only ask, with a `selfProtection` marker on `ForwardedAccessFacts` that the envelope, `terminalFor`, and the serving policy each read.
The operator settled three gates (every protected write asks with no session option; parent-directory tokens excluded; cross-directory node trees deferred) and deferred the filed follow-up [#1198] to a later phase.
The plan has eleven steps: five preparatory `refactor:` steps, two `refactor:` consumer steps, one `feat!:`, one end-to-end `test:`, and one `docs:`.

### Observations

- The serving node answers a forwarded request from its own rules (`ResolverServingPolicy`), so without the wire marker a parent's catch-all `allow` would auto-approve a child's protected write; this is the design's load-bearing finding, not the local gate.
- Measured with a disposable vitest spike over 943 pi-packages session files (since deleted): 120 `write`/`edit` calls and 110 parsed bash calls (all unproven, none proven writes) would prompt; a parent-directory rule would add 255; one relaxed `pi` launch.
  A per-file session grant would have saved 32 of 120 prompts.
- Verified in Pi 1.6.1's compiled `dist/cli/args.js` and `agent-session-services.js`: a boolean extension flag is set `true` for `--flag=anything`, so the launch detector treats `--auto-approve=false` as relaxing.
- The tidy-first assessor corrected four design points before the plan recorded them: an `argv` field on every `BashCommand` would break ~112 exact-shape assertions (now a sparse `relaxedPiLaunch?: true`); `buildToolAskPayload` over a path-resolved check yields `value: "path_write"` (path targets use `buildPathAskPayload`); the session zone cannot import `src/types.ts` (`ProtectedRoot` is exported from `config/`); `PermissionSession` declares `implements ToolCallGateInputs`.
- The flag names move to `src/config/launch-flags.ts` so the bash analysis and `pi.registerFlag` read one table, instead of a drift test.
- [#1156] (a reported `write`/`edit` deny bypass under the agent-dir roots) is a sibling; its reporter ran 45.1.0, before [#1120], so a session grant overriding the deny is a lead for that issue.
- PR [#983] (`authorizerTrust`) is still open; the cap is placed ahead of the license check so its lift cannot reach a protected ask.

#### Deferred tidyings

- `src/handlers/gates/path.ts` and `external-directory.ts`: the `getToolInputPath` → `forToolPath` pair, repeated a third time by the new gate (assessor Optional, about two lines per site).
- `src/handlers/gates/tool-call-gate-pipeline.ts`: build the tool's `AccessPath` once per call, as `BashProgram` is parsed once, rather than in each gate.

[#983]: https://github.com/gotgenes/pi-packages/pull/983
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1156]: https://github.com/gotgenes/pi-packages/issues/1156
[#1198]: https://github.com/gotgenes/pi-packages/issues/1198
