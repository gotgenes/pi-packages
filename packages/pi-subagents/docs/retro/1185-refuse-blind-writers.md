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

## Stage: Final Retrospective (2027-01-01T22:10:07Z)

### Session summary

The change was planned, built, and synced in a worktree, then shipped from the root as a major release that closed #1185 and #1189.
The plan's check had two gaps that the pre-completion reviewer found before anything was pushed.
This retro found that the #1185 close comment claims more than the live check showed.

### Observations

#### What went well

- Planning ran the published `pi-lean-ctx` tarball through Pi's own session code on two Pi versions.
  That showed the tools are turned off in `session_start` and stay registered, which put the check after `bindExtensions` and ruled out reading `getAllTools()`.
- The reviewer ran the real factory over 4608 generated cases on Pi 1.0.0 once the two gaps were fixed, and found no mismatch.

#### What caused friction

- `judgment` (reviewer-caught): planning's reasoning noted that `codemode` tools need `codemode` active and `deferred` ones need `tool_search`, and that the MCP resource tools can read.
  The plan carried neither point: it counted every callable tool as held, and exempted only `mcp__` names.
  It also listed `builtin-extensions.ts`, which holds the full list of MCP names, as unchanged.
  Impact: a FAIL, a fix folded into two unpushed commits, and two more review rounds.
- `rule-ignored` (self-identified, in this retro): the #1185 close comment says the `ctx_read, ctx_shell` workaround "does work" and that the refusal was seen "with your setup".
  The live check had no `lean-ctx` binary, so `ctx_read` failed with `spawn lean-ctx ENOENT` and the child read the file with `cat` through the shell.
  It also ran before the two review fixes, which the comment does not say.
  The TDD stage note says only that the child "ran", and `/ship` wrote the comment from that note without opening the run.
  `AGENTS.md` principle 2 (state what you checked, not what you conclude) covers it.
  Impact: a published claim to the reporter that needs correcting.
- `rule-unloaded` (operator-caught): planning made its scratch directory with a bare `mktemp -d`, and the operator denied the read under `/var/folders`.
  The `shell-traps` skill already says to use `/tmp`, added by the #1191 retro, but planning never read the skill and `/plan-issue` does not list it.
  Impact: one denied call and a second download.
- `rule-ignored` (mechanism fired): `cd packages/…` was denied once in planning and three times in one TDD message, a package path in a variable once in sync, and a search pattern holding `=packages/` once in this retro.
  `ask_user` was blocked once in TDD for a briefing that was only in reasoning.
  Impact: added friction but no rework.
- `rule-ignored` (self-identified): `/ship` says to ask the operator about a check the stage notes say has not run.
  The ship session instead read the peer transcript, where the operator had been offered a Windows check and moved on, and treated that as the answer.
  Impact: none; the check cannot run on this machine.

#### What the operator steered

- `steer:fact`: "/var/folders doesn't match a temp path like /tmp does.", denying planning's read of the unpacked tarball.
  `packages/pi-subagents/docs/retro/1191-broken-agent-files.md` records the same steer as a `steer:choice` ("Use /tmp as the path.").
- `steer:choice`: "opaque command.", denying a planning call that joined eight commands, a path variable, and nested `git log` substitutions.
  Reach unstated, and no earlier `steer:choice` states it.
- Both planning gate answers and the reviewer-FAIL answer ("A") took the recommended option.

### Diagnostic details

- **Model-performance correlation:** both peer sessions, the tidy-first assessor, and the reviewer ran on `claude-opus-5-6`; no mismatch.
- **Feedback-loop gap analysis:** tests, types, and mutations ran at every step.
  The live check ran once, before the review fixes, and was not repeated after them.

### Changes made

1. The #1185 close comment was edited to say what the live check covered: no `lean-ctx` binary, run before the two review fixes, and `ctx_read` not shown to work.
2. `.pi/prompts/plan-issue.md`, `.pi/prompts/tdd-plan.md`, and `.pi/prompts/build-plan.md`: each load list names the `shell-traps` skill.
