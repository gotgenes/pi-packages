---
issue: 1185
issue_title: "pi-subagents: a child allowlist can resolve to edit/write with no read tool, letting a subagent overwrite a file it cannot read"
---

# Retro: #1185 — pi-subagents: a child allowlist can resolve to edit/write with no read tool, letting a subagent overwrite a file it cannot read

## Stage: Planning (2027-01-01T20:03:12Z)

### Session summary

Planned #1185 and #1189 as one breaking change, as the 2026-12-26 triage decided.
A child that asked for a reading tool, holds none, and can still write is refused before its first turn.
The tool lists this package supplies use `powershell` where the parent uses it instead of `bash`.

### Observations

- The defect was reproduced with the published `pi-lean-ctx` 3.12.17 tarball through Pi's SDK, on 1.0.0 and 1.12.0.
  The issue says the built-in is removed in the child; it is only deactivated, in `session_start`, and stays in `getAllTools()`.
  Only the active list after `bindExtensions` shows the loss.
- Pi registers `powershell` in every ordinary session, so "the parent has it" must also come from the active list.
  The existing `listParentToolNames` reads the registered list and would have been wrong for this.
- Operator decisions at the gate: a tool outside Pi's own set counts as able to read, so the `read` plus `ctx_read` workaround keeps running; the shell rule covers the default agents and files with no `tools:` line.
- The tidy-first assessor caught two things: `agent-file-sweep.test.ts` would have gone vacuous once an omitted `tools:` became undefined, and a foreground child that lists `notify_parent` would have been refused.
- #1189 was not reproduced on Windows; its reporter should be asked to confirm after the release.
- On a switched host, `permission:` rules written for `bash` do not cover the child's `powershell` (#891 is open).
  The parent there is in the same position; the breaking-change note says so.
- `/ship` should close #1189 as well as #1185.
- The live check in Step 8 can load the tarball from `/tmp`; a copy under `/var/folders` was denied by the permission policy.

#### Deferred tidyings

- `packages/pi-subagents/test/lifecycle/create-subagent-session.test.ts`: flat sibling `createSubagentSession — …` describes, which the `testing` skill would nest under one.
- `packages/pi-subagents/src/config/default-agents.ts`: Explore and Plan repeat the same "Tool Usage" text.
