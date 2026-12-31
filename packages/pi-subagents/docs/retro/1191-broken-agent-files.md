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

## Stage: Implementation — TDD (2026-12-31T04:52:10Z)

### Session summary

Completed all nine steps of the plan: four preparatory commits, four behavior commits, and one docs commit.
The `pi-subagents` suite went from 2283 to 2327 tests, and every mutation the plan named was killed.

### Observations

- **Live check: run, in Pi 1.12.0, in a temporary project with one valid and one broken agent file.**
  `pi -p` started, wrote one warning to stderr, refused `reviewer` with the file and reason, and ran the valid agent.
  Interactive `pi` showed the warning once and nothing more when a child ran.
  A probe extension confirmed that the child loaded project extensions, so its silence was not for want of the package.
- **One more mutation than planned.**
  Keying the registry's overlay by `config.name` left two of the three case tests green, because `explore` is already lowercase.
  Keying the built-in side by `config.name` kills those two.
- **Parser message.**
  Pi's parser reports an unquoted `*` key as `Unexpected scalar at node end`, so the tests pin only how each message opens and that the offending line is quoted.
- **Environment.**
  A `brew upgrade` during step 5 removed `node` for a moment, and the checks that failed then passed unchanged when re-run.

#### Pre-completion reviewer, round 1: WARN, settled

The operator chose to fix all three findings, in `fix(pi-subagents-worktrees): isolate a listed agent whatever the case of its name` and `fix(pi-subagents)!: refuse an agent file whose frontmatter is misplaced or tagged as another type`.
The first adds a second package to release with this change.
Issue #1248 holds the matching gap in `pi-permission-system`, and its roadmap disposition is open.
As found:

1. **Worktree isolation can be lost.**
   `packages/pi-subagents-worktrees/src/workspace-provider.ts` compares `worktreeAgents` with the agent's name exactly.
   With `worktreeAgents: ["Explore"]` and a user `explore.md`, a call to `Explore` now resolves to `explore`, misses the list, and runs in the parent's directory without a notice.
   The case-insensitive names commit introduces this.
2. **A block that does not start the file is ignored.**
   A blank line or a space before the opening `---` still loads the agent with all seven tools, because Pi reads such a file as having no frontmatter.
   This was so before the change, and it has the same effect as #1196.
3. **Tagged YAML roots pass the mapping check.**
   A root tagged `!!omap`, `!!set`, `!!binary`, or `!!timestamp` is an object but not a plain one, so it loads with all seven tools.

The reviewer also noted two smaller things.
A queued agent whose file is deleted, not broken, before it starts still runs as `general-purpose`, as it did before.
`---tools: read` loads with all seven tools, because Pi drops the character after the opening `---`; the second fix covers it.

#### Pre-completion reviewer, round 2: WARN, open

This round covered the two fixes.
The `pi-subagents` suite is now at 2339 tests, and `pi-subagents-worktrees` went from 74 to 76.

1. **A global agent's permission rules can be lost on a case-sensitive file system.**
   `AgentFileLocator` in `pi-permission-system` opens `<name>.md` in both agent directories, using the spelling the agent reports.
   With a global `Explore.md` and a project `explore.md`, a call to `Explore` now runs as `explore`, so the global file's `permission:` block is not found.
   Read from the code, not run.
2. **A `---` line inside the block ends it early.**
   A `tools:` line below a divider such as `--- # tools` becomes prompt text, and the agent gets all seven tools.
   Reproduced through the real loader.
   None of the 1,426 frontmatter blocks checked has anything but whitespace after its closing `---`.
3. **Smaller points.**
   The docs row for a misplaced `---` does not say to remove a rule that opens a prompt.
   The breaking-change note says "invisible characters", but only whitespace and Unicode format characters are covered.
   Auto-approval scoped to an agent by name in `pi-permission-system` compares case exactly, which can only leave an ask in place.
