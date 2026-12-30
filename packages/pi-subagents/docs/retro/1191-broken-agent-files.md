---
issue: 1191
issue_title: "pi-subagents: one agent file with invalid YAML frontmatter stops every custom agent from loading"
---

# Retro: #1191 — pi-subagents: one agent file with invalid YAML frontmatter stops every custom agent from loading

## Stage: Planning (2026-12-30T21:28:07Z)

### Session summary

Planned one breaking change covering #1191, #1196, and agent names that differ only in case.
A name whose file cannot be loaded is refused, with the file and reason, until the file is fixed.
The plan has four preparatory commits, four behavior commits, and one docs commit.

### Observations

- **The defect is worse than the issue says.**
  Pi itself exits 1 in `pi -p` and interactive mode, and the message does not name the agent file.
- **Why skipping was rejected.**
  An unknown type runs as `general-purpose` with every built-in tool, so skipping a restricted custom agent gives its callers more access, not less.
  The operator chose refusal for every broken name, not only those that replace another agent.
- **Scope added.**
  Frontmatter that is not a mapping (`tools:read`) and an unreadable file get the same treatment, and an unknown type is refused when `general-purpose` is disabled or broken.
  The operator saw these listed at the gate and did not object.
- **Found by the assessor.**
  A queued agent resolves its config again when it starts, so a file broken in between would have run with no prompt or tools; `assembleSessionConfig` now refuses it.
  Pi also sets `parentSession` on user forks, as a file path where this package stores a session ID, so the child check tells the two apart.
- **Credit.**
  Steps 5, 7, and 8 carry a `Co-authored-by:` trailer for Evgeny Grigorenko, whose commits are in PRs #1226, #1227, and #1228.
- **At ship time.**
  Close #1196 along with #1191.
  The three PRs are already closed.

#### Deferred tidyings

- `packages/pi-subagents/src/config/agent-types.ts`: `AgentTypeRegistry.DEFAULT_AGENT_NAMES` has no `src/` consumer, only tests.
