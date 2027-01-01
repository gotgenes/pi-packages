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

## Stage: Implementation — TDD (2027-01-01T21:53:20Z)

### Session summary

All seven committed steps of the plan landed, and Step 8's live check was run.
A child that asked for a reader, can reach none once its extensions have started, and still holds `edit` or `write` is refused; supplied tool lists use `powershell` where the parent does and has no `bash`.
The package's tests went from 2349 to 2395.

### Observations

- Pre-completion reviewer: FAIL, then WARN, then PASS.
- The FAIL was a gap in the plan: it exempted only `mcp__` names from the check, but MCP also registers `read_mcp_resource`, `list_mcp_resources`, and `list_mcp_resource_templates` after `session_start`.
  `builtin-extensions.ts` already held the full rule, so both now share `isMcpTool`.
- The same round found that `getCallableToolNames()` names `codemode`- and `deferred`-exposure tools even in a child with neither `codemode` nor `tool_search`, so a blind writer could still run.
  The plan took that getter at its name; `reachableToolNames` now counts those tools only when one of the two is active.
- The operator chose to fix both, and the fixes were folded into the unpushed refusal and docs commits.
- The WARN was two doc sentences that were too broad; both are corrected, and no finding is open.
- Deviation: the sentence in `docs/configuration.md` that the issue quotes was about Pi's built-in extensions, and true of them, so it was made specific and a sentence on replaced tools was added beside it.
- Live check: run in fresh `pi -p` sessions (Pi 1.12.0) with this package and `pi-lean-ctx` 3.12.17 in `replace` mode, before the two review fixes.
  `general-purpose` was refused with the expected message and the file was unchanged; with an agent file listing `ctx_read, ctx_shell, edit, write` it ran.
  With `defaultTools` naming `powershell` and not `bash`, `general-purpose` and `Plan` got `powershell`; `Explore` kept `bash` because the operator's global `Explore.md` names it.
  After the fixes, the reviewer ran the real factory against Pi 1.0.0 in-memory sessions over 4608 cases with no mismatch.
- Not checked: a child running a PowerShell command.
  Pi's tool refuses to run anywhere but Windows, so installing `pwsh` on macOS does not help; ask the reporter of #1189 to confirm after the release.

## Stage: Sync (worktree) (2027-01-01T21:53:57Z)

### Session summary

Root lint and `pnpm fallow dead-code` passed before the rebase.
The plan's marker is `**Release:** ship independently`, and both `fix!` commits make it a major.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1185--/2027-01-01T20-08-48-692Z_01a2d2de-8734-736f-8c23-5bb8036d59d1.jsonl` (read with `read_session_file({ path: "/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1185--/2027-01-01T20-08-48-692Z_01a2d2de-8734-736f-8c23-5bb8036d59d1.jsonl" })`) for message-level verification at land/retro time.

### Observations

- `/ship` closes #1189 as well as #1185, and asks #1189's reporter to confirm a PowerShell command runs in a child on Windows.
- No reviewer finding or operator decision is open.
