---
audit: 2026-12-15
corpus: docs
---

# Agent-doc audit — 2026-12-15 (docs)

Always loaded before: 2522 words (AGENTS.md 1770 + skill descriptions 682 + agent descriptions 70).
Always loaded after: 2510 words (AGENTS.md 1758 + skill descriptions 682 + agent descriptions 70), 12 fewer, all from AGENTS.md.
Invocation volume before: 1030756 words (skills 1030756, 2026-11-15 to 2026-12-15).
Invocation volume after: 996993 words (skills 996993, 2026-11-15 to 2026-12-15), 33763 fewer (3.3%).

Prior audit of this corpus: `docs/agent-docs-audit/2026-11-22/inventory-docs.md`; its two `offload` rows are carried forward below, and it left no `keep (revisit)` row.

A row is a passage — a sentence or a tightly bound run of sentences making one claim.
`keep` rows are listed only where the passage looked cuttable; a section with no row is `keep` throughout.

## Rules applied

- **Q1 deletes and the recurrence heuristic.**
  Every Q1 `delete` was grepped against `docs/retro` and `packages/*/docs/retro`; none of them appears in any retro, so the rationale says "no retro mentions it".
- **Generic "Test X" and "Before implementing, understand" lists.**
  A package skill's bullet that names a subject to test without naming an assertion, a fixture, or a trap fails question 1: a current model tests what it changes.
  A bullet that names the assertion (`permission-system`'s prompt-options pass) is `keep`.
- **Authored counts.**
  A count, range, or list a command produces (a module count, a phase range, a zone's allow list) is `compress`, accurate or not.
- **Cross-skill duplicates.**
  The copy kept is the one in the skill whose description names the trigger the rule fires at; a copy of an always-loaded `AGENTS.md` line is the one cut.
- **Live issue pointers.**
  A `#N` naming an open issue that encodes a known gap or a pending change is kept as data (#1186, #1140 are both open).

## Summary

| File                                             | Passages | keep | offload | compress | delete |
| ------------------------------------------------ | -------- | ---- | ------- | -------- | ------ |
| AGENTS.md                                        | 4        | 3    | 0       | 0        | 1      |
| .pi/skills/package-pi-permission-system/SKILL.md | 19       | 2    | 0       | 8        | 9      |
| all other skills                                 | 48       | 6    | 3       | 8        | 31     |

Carried-forward rows closed as `moved` (not counted above): 2.
The `keep` column for other skills includes two `keep (revisit)` rows.

## Assessment

`delete` dominated (41 rows against 16 `compress` and 3 `offload`), and as at the last audit almost none of it is an obsolete rule.
Twenty-six of the 41 are duplicates (`grep -c 'dup of'` over the delete rows): a skill restating an always-loaded `AGENTS.md` line (`delegation` twice over Principle 2, `releasing` and `roadmap-fit` over § Releases), one skill restating another (`code-design`'s Scattered resets and Parameter relay against `design-review`), or a skill restating itself (`improvement-discovery`'s Structural preferences against its own smell tables, `worktrees`' Guardrails against its Convergence list).
The growth is still restatement, which no `/retro` step checks for when it appends a rule.

Duplication is not one of the three questions, and it out-cut all of them.
Question 1 fired on nine rows (the ones whose rationale says "no retro mentions"), mostly through one shape: the generic "Test X" and "Before implementing, understand" lists in three package skills, none of which any retro mentions.
Question 3 did the compressing (`package-pi-permission-system` 8 of its 19 rows, nearly all a "no longer", a rename story, or an authored count), and the cut there is provenance by count and small by word.
Question 2 fired three times, every one a passage in a skill whose description did not name its trigger while another skill's did; all three destinations existed, so all three landed.

Two passages were kept for want of a change this audit may not make, not for want of a destination: `pi-extension-lifecycle`'s loop diagram says tool calls run "SEQUENTIALLY" where its own § Tool call sequencing says parallel by default, and its empirical turn data predates parallel batches.
Both are `keep (revisit)` for a rewrite.
Two drifts outside the admission test were seen on the way past and left alone: `improvement-discovery`'s step list still says "Category A–F" beside a Category G, and `package-pi-subagents`' root-module sentence omits `layered-settings.ts`.
No `offload` row is left open.

## Inventory

### Carried forward from 2026-11-22

| File                                             | Section            | Passage                                | Verdict           | Rationale                                          |
| ------------------------------------------------ | ------------------ | -------------------------------------- | ----------------- | -------------------------------------------------- |
| AGENTS.md                                        | Monorepo structure | "Repo-level work — build, CI, tooling" | moved (7afdd7dea) | now `roadmap-fit` § Before filing                  |
| .pi/skills/package-pi-permission-system/SKILL.md | intro              | "A dated `Baseline (<date>)` column"   | moved (7afdd7dea) | now `improvement-discovery` § Output format item 1 |

### AGENTS.md

| File      | Section          | Passage                                         | Verdict | Rationale                                                                                        |
| --------- | ---------------- | ----------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------ |
| AGENTS.md | Tooling          | "A `commit-msg` hook (`committed`, via `prek`)" | keep    | environment fact; `git-workflow`'s restatement is the copy cut                                   |
| AGENTS.md | Releases         | "A package's `docs/plans`, `docs/retro`"        | keep    | environment fact; `releasing` and `roadmap-fit` restatements are the copies cut                  |
| AGENTS.md | Worktrees        | "A peer session runs in its own worktree"       | keep    | environment fact a peer session needs before `/sync-worktree` loads `worktrees`                  |
| AGENTS.md | Working an issue | "Each template also names the session"          | delete  | dup of each template's own `set_session_name` step (12 of 14 templates; the other two name none) |

### .pi/skills/package-pi-permission-system/SKILL.md

| File                                             | Section                                | Passage                                                       | Verdict  | Rationale                                                                                                                           |
| ------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| .pi/skills/package-pi-permission-system/SKILL.md | intro                                  | "It began as a config-layout divergence"                      | delete   | fork history that changes no action; the next line states the one constraint it leaves                                              |
| .pi/skills/package-pi-permission-system/SKILL.md | Where a module goes                    | "The directories are `config/` (read and hold configuration)" | delete   | restates § Directory vocabulary, which the section's first line names canonical                                                     |
| .pi/skills/package-pi-permission-system/SKILL.md | Where a module goes                    | "Each directory is also a fallow boundary zone"               | compress | drop the parenthetical allow-list exceptions, which `fallow guard` prints (the next line) and which needed hand edits as zones grew |
| .pi/skills/package-pi-permission-system/SKILL.md | Implementation Priorities              | "A pattern-first command's pattern behind a wrapper"          | keep     | `(#1186)` points at an open known gap                                                                                               |
| .pi/skills/package-pi-permission-system/SKILL.md | Single source of truth for tool policy | "Pi-subagents removed its `disallowed_tools`"                 | delete   | history; the next line states the rule                                                                                              |
| .pi/skills/package-pi-permission-system/SKILL.md | Jiti isolation                         | "**Module-scoped state no longer resets per session.**"       | compress | "no longer" narrates a past Pi change; state the current fact                                                                       |
| .pi/skills/package-pi-permission-system/SKILL.md | Jiti isolation                         | "So module-scoped mutable state (top-level `let`"             | compress | drop "now … instead of being reborn each session", the before/after narration                                                       |
| .pi/skills/package-pi-permission-system/SKILL.md | Jiti isolation                         | "The locator's `sessionId` is required"                       | compress | drop "a consumer built against the pre-rename `*ForSession` major reaches that path"; rename history                                |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "Import them instead of redefining local manager factories."  | delete   | dup of "Import from these instead of redefining factories inline." below the list                                                   |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "`gate-fixtures.ts` — `makeDescriptor`"                       | compress | drop "now" from "the resolver is now a separate"; migration residue                                                                 |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "`gate-fixtures.ts` — `makeDescriptor`" (`makeTcc`)           | compress | drop "passing `{ input: … }` explicitly is redundant and can be omitted"; fails Q1                                                  |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "This resolver-internal boundary is a deliberate"             | compress | drop `#506`; the ADR cited by path carries the constraint                                                                           |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "Test permission resolution (allow/deny/ask"                  | delete   | Q1; no retro mentions it                                                                                                            |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "Test wildcard matching (bash patterns"                       | delete   | dup of Implementation Priorities' "Wildcard matching must be explicit and tested"                                                   |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "Test policy merge precedence: global → project"              | delete   | stale (omits both local scopes) and dup of § Configuration's merge order                                                            |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "Test config loading, validation issues"                      | delete   | Q1; no retro mentions it                                                                                                            |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "Test the prompt-options pass"                                | keep     | names the assertions the "Never return `systemPrompt`" rule needs                                                                   |
| .pi/skills/package-pi-permission-system/SKILL.md | Testing                                | "When a change reads a **new** `ExtensionContext` field"      | compress | drop "(18 files cast …)"; an authored count, already 19                                                                             |
| .pi/skills/package-pi-permission-system/SKILL.md | Notes for Agents                       | "Before implementing, understand:" (+ list)                   | delete   | Q1; no retro mentions it; item 2 restates § Configuration                                                                           |

### Other skills

| File                                        | Section                              | Passage                                                                       | Verdict                     | Rationale                                                                                                                            |
| ------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| .pi/skills/testing/SKILL.md                 | Operator semantics                   | "When `prefer-nullish-coalescing` flags" (section)                            | offload → code-design       | a lint workaround; `code-design`'s description names Biome/ESLint workarounds                                                        |
| .pi/skills/testing/SKILL.md                 | Exploration before planning          | "When a TDD plan extracts a locally-declared type that shadows an SDK type"   | delete                      | dup of `code-design` § Pi SDK boundaries "Before redeclaring a Pi SDK type locally"                                                  |
| .pi/skills/code-design/SKILL.md             | Scattered resets                     | "When the same set of fields is reset"                                        | delete                      | dup of `design-review` check 4                                                                                                       |
| .pi/skills/code-design/SKILL.md             | Parameter relay                      | "When a new parameter must flow through a callback chain"                     | delete                      | dup of `design-review` check 5, whose description names this trigger                                                                 |
| .pi/skills/code-design/SKILL.md             | Preparatory refactoring (tidy first) | "Before planning or landing a refactor as one atomic commit"                  | delete                      | dup of the `tidy-first` skill and § Existing code's "land the conversion as its own `refactor:` … commits ahead"                     |
| .pi/skills/code-design/SKILL.md             | TypeScript                           | "Avoid `any` unless absolutely necessary."                                    | keep                        | ESLint and Biome both turn `no-explicit-any` off, so this line is the only statement of the choice                                   |
| .pi/skills/git-workflow/SKILL.md            | Conventional Commits                 | "A `commit-msg` hook runs [`committed`]"                                      | delete                      | dup of AGENTS.md § Tooling, loaded every session                                                                                     |
| .pi/skills/git-workflow/SKILL.md            | Numbers a command produces           | "Do not name an unreleased version in docs"                                   | keep                        | anchors the section's "The same applies" chain; `markdown-conventions`' copy covers docs only, not a commit footer                   |
| .pi/skills/git-workflow/SKILL.md            | Rebase, reset, amend, and revert     | "`git checkout <ref> -- <path>` to revert any probe" (+ "Back both sides up") | offload → edit-tool         | `edit-tool`'s description names "swapping a file against a git ref", and its body lacks the rule                                     |
| .pi/skills/git-workflow/SKILL.md            | `gh` commands that mutate state      | "To check a GitHub issue/PR's state"                                          | offload → reading-artifacts | a read, not a mutation; `reading-artifacts`' description names citing a PR's status                                                  |
| .pi/skills/releasing/SKILL.md               | What cuts a release                  | "Commits that only touch excluded paths do not trigger releases"              | delete                      | dup of AGENTS.md § Releases                                                                                                          |
| .pi/skills/releasing/SKILL.md               | What cuts a release                  | "A package's own `CHANGELOG.md` is excluded too"                              | delete                      | dup of AGENTS.md § Releases                                                                                                          |
| .pi/skills/worktrees/SKILL.md               | Guardrails                           | "A worktree branch still needs both halves"                                   | delete                      | dup of § Convergence steps 1–2                                                                                                       |
| .pi/skills/worktrees/SKILL.md               | Guardrails                           | "Whoever lands second rebases first"                                          | delete                      | dup of § Convergence step 2's ff-merge recovery                                                                                      |
| .pi/skills/package-pi-subagents/SKILL.md    | intro                                | "See `docs/architecture/architecture.md` for the full decomposition plan"     | compress                    | drop the superseded ADR 0001 pointer; provenance                                                                                     |
| .pi/skills/package-pi-subagents/SKILL.md    | intro                                | "The fork carries two original patches"                                       | compress                    | one patch remains once the peer-dep item goes                                                                                        |
| .pi/skills/package-pi-subagents/SKILL.md    | intro                                | "**Peer-dep rename**"                                                         | delete                      | stale: every package peers on `@earendil-works/*`; nothing to preserve                                                               |
| .pi/skills/package-pi-subagents/SKILL.md    | Domain organization                  | table `Modules` column                                                        | compress                    | drop authored counts (accurate today; each new module drifts them)                                                                   |
| .pi/skills/package-pi-subagents/SKILL.md    | Module dependency flow               | whole diagram                                                                 | delete                      | stale: names a `memory` module that no longer exists; the architecture doc carries the maintained diagrams                           |
| .pi/skills/package-pi-subagents/SKILL.md    | Implementation Priorities            | "Follow the phased plan in `docs/architecture/architecture.md`."              | delete                      | dup of Notes for Agents item 1 and § Architectural direction                                                                         |
| .pi/skills/package-pi-subagents/SKILL.md    | Architectural direction              | "The target architecture is documented"                                       | compress                    | drop "(14 through 18)", an authored range                                                                                            |
| .pi/skills/tidy-first/SKILL.md              | intro                                | "Planning is the right moment" (+ next line)                                  | delete                      | Q1: the description fixes the moment, and the rationale changes no step; no retro mentions it                                        |
| .pi/skills/design-review/SKILL.md           | intro                                | "Use this skill to audit a module"                                            | delete                      | self-introduction restating the description                                                                                          |
| .pi/skills/design-review/SKILL.md           | When to invoke                       | whole list                                                                    | keep                        | names triggers the description lacks (factory past 8 fields, repeated discriminators); widening the description is a separate change |
| .pi/skills/delegation/SKILL.md              | Scope bounds                         | "Only add `eslint-disable` comments"                                          | delete                      | superseded by `code-design` § Design direction ("fix the design it points at"); no retro mentions it                                 |
| .pi/skills/delegation/SKILL.md              | Reading the report                   | "A subagent's universal claim"                                                | delete                      | dup of AGENTS.md Principle 2                                                                                                         |
| .pi/skills/delegation/SKILL.md              | Reading the report                   | "The mirror holds for a claim **you** supply"                                 | delete                      | dup of AGENTS.md Principle 2                                                                                                         |
| .pi/skills/delegation/SKILL.md              | Pre-completion reviewer              | "The `pre-completion-reviewer` agent"                                         | delete                      | dup of AGENTS.md § Working an issue step 3                                                                                           |
| .pi/skills/delegation/SKILL.md              | Pre-completion reviewer              | "The `pre-completion` skill ("                                                | delete                      | dup of AGENTS.md's Index row for finishing `/tdd-plan`                                                                               |
| .pi/skills/delegation/SKILL.md              | Craftsmanship subagents              | "Two read-only subagents carry" (+ both bullets)                              | delete                      | dup of the `tidy-first` skill, `improvement-discovery` step 7, and each agent's own definition                                       |
| .pi/skills/delegation/SKILL.md              | Craftsmanship subagents              | "Both use the same `provider/id` model-alias rule"                            | compress                    | name the two agents, whose bullets go                                                                                                |
| .pi/skills/roadmap-fit/SKILL.md             | Step 4                               | "A package's `docs/architecture` is excluded"                                 | delete                      | dup of AGENTS.md § Releases                                                                                                          |
| .pi/skills/improvement-discovery/SKILL.md   | Lessons from prior phases            | "**Testability friction is a boundary probe.**" (worked example)              | compress                    | drop the "Worked example: pushing pi-subagents" line; the heuristic and its limit stand                                              |
| .pi/skills/improvement-discovery/SKILL.md   | Structural preferences               | "**Dissolve bags ≤ 4 fields"                                                  | delete                      | dup of Category E's `deps.` row                                                                                                      |
| .pi/skills/improvement-discovery/SKILL.md   | Structural preferences               | "**Keep bags ≥ 5 fields"                                                      | delete                      | dup of Category E's `deps.` row                                                                                                      |
| .pi/skills/improvement-discovery/SKILL.md   | Structural preferences               | "**Push platform types"                                                       | delete                      | dup of Category C's "Platform type threading" row                                                                                    |
| .pi/skills/improvement-discovery/SKILL.md   | Structural preferences               | "**Pure function > method on wide class**"                                    | delete                      | dup of Category D's "Untestable pure logic" row                                                                                      |
| .pi/skills/improvement-discovery/SKILL.md   | Structural preferences               | "**Lifecycle object > method extraction**"                                    | delete                      | dup of Category C's "Mutable closure state" row                                                                                      |
| .pi/skills/improvement-discovery/SKILL.md   | Structural preferences               | "**Behavior on domain object > orchestration"                                 | delete                      | dup of Category C's "Anemic domain model" row                                                                                        |
| .pi/skills/fallow/SKILL.md                  | Proving "nothing else calls this"    | "`--symbol-impact` used to miss consumers" (+ "On 3.46.0")                    | compress                    | version history; the run-both rule and its reason stand                                                                              |
| .pi/skills/fallow/SKILL.md                  | Architecture boundaries              | "No zone sets `publicFiles`"                                                  | keep                        | `#1140` is open and the line says what it changes                                                                                    |
| .pi/skills/fallow/SKILL.md                  | Key gotchas                          | "Re-export chains through barrel files are resolved correctly."               | delete                      | Q1: a reassurance, not a gotcha; no retro mentions it                                                                                |
| .pi/skills/package-pi-autoformat/SKILL.md   | Testing                              | "Test formatter resolution" (+ four "Test …" bullets)                         | delete                      | Q1; no retro mentions them                                                                                                           |
| .pi/skills/package-pi-autoformat/SKILL.md   | Testing                              | "The split keeps those child-process spawns off"                              | compress                    | drop "where they used to time out under load …"; the rule stands                                                                     |
| .pi/skills/package-pi-autoformat/SKILL.md   | Notes for Agents                     | "Before implementing, understand:" (+ list)                                   | delete                      | Q1; no retro mentions it                                                                                                             |
| .pi/skills/package-pi-github-tools/SKILL.md | Testing                              | "Test backoff timing, progress formatting"                                    | delete                      | Q1; no retro mentions it                                                                                                             |
| .pi/skills/pi-extension-lifecycle/SKILL.md  | Agent loop structure                 | "Execute tool calls SEQUENTIALLY" (diagram box)                               | keep (revisit)              | contradicts § Tool call sequencing (parallel by default); a correction is a rewrite, not a cut                                       |
| .pi/skills/pi-extension-lifecycle/SKILL.md  | Empirical session data patterns      | whole section                                                                 | keep (revisit)              | the measurement predates parallel-by-default batches; re-measuring is a separate change                                              |
