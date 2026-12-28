---
issue: 1231
issue_title: "pi-subagents: children get the parent's skills list twice since pi added the <model> prompt section"
---

# Cut the parent's skills list and model name when Pi renders a `<model>` section

## Release Recommendation

**Release:** ship independently

The package has no open improvement phase (no `docs/architecture/roadmap.md`), so the issue belongs to no release batch.
The change is a non-breaking `fix:`.

## Problem Statement

On Pi 1.9.1 or later, every child is given its parent's skills list and model name, then its own.
The duplicate costs tokens in every child, and a child on another model is told two model names.
A built-in `Explore` child runs on Haiku, so on a parent using any other model the two names disagree by default.

Pi 1.9.1 added a `<model>` section between `<skills>` and `<cwd>`.
`skillsSectionWrapperStart` in `src/session/prompts.ts` accepts `</skills>` only as the last non-blank line above `<cwd>`.
It finds `</model>` there, reports no skills section, and the cut lands on `<cwd>`.

The same missed cut has a second effect the issue does not mention.
`projectContextStart` looks for `</project_context>` directly above the cut, so it finds nothing either.
A child in its own workspace then inherits the parent's `<project_context>`, which names files in the parent's checkout: the defect [#918] fixed.

The issue was reported by @Nithin745, who traced the cause and proposed the mechanism this plan adopts.
The maintainer confirmed the direction on the issue, and the 2026-12-26 triage puts it first in this package.

## Goals

- A child inherits neither the parent's `<skills>` section nor its `<model>` section, whether or not the parent resolved any skills.
- A child in another directory again inherits no `<project_context>` from its parent.
- A parent prompt from a Pi without the `<model>` section produces the same child prompt as today, byte for byte.
- The fix is non-breaking: it restores what `docs/configuration.md` already says a child inherits.

## Non-Goals

- Selecting the parent's sections by name instead of searching its text.
  That removes this class of defect and is filed as [#1239] (operator decision at the planning gate).
- Raising the Pi floor or the devDependency pins.
  The step-over is needed at any floor, and [#1146] owns the bump.
- `unanchoredCatalogueStart`, the search used when an extension replaced the whole prompt.
  When it finds a catalogue it cuts from there to the end, so a `<model>` section below goes too.
  When it finds none, the replaced prompt is inherited whole, as today.
- A child without `@gotgenes/pi-permission-system` stating its own tools ([#901]).

## Background

- `buildAgentPrompt` embeds `inheritedIdentity(...)` of the parent's assembled prompt (`docs/decisions/0006-inherited-prompt-is-identity-only.md`).
- `cwdAnchoredTailStart` finds the parent's `<cwd>` section, then asks `skillsSectionWrapperStart` for the start of the skills section above it.
- `sessionResolvedTailStart` moves the cut up to `<project_context>` for a child in another directory (`docs/decisions/0010-project-context-is-directory-resolved.md`).
- `withoutToolSurface` then removes `<tools>` and `<rules>` from what is kept (`docs/decisions/0011-tool-surface-sections-are-session-resolved.md`).
- Pi's order in `buildSystemPromptSections` at `v1.9.1` is `skills`, `model`, `cwd`, then any section an extension adds.
  At `v1.9.0` there is no `model` section.
- The package pins Pi 1.0.0 for development, so the installed SDK renders no `<model>`.
  The test fixture for it has to be hand-written.
- Other writers of the prompt: pi-nocd, pi-permission-system, and Pi's own `codemode` and `mcp` extensions add sections after `<cwd>`, which the cut already drops.
  An extension can also replace the content of `model` in place through `systemPromptOptions.sections`.

## Design Overview

Step over a `<model>` section directly above `<cwd>`, then look for the skills section above that.

```typescript
// cwdAnchoredTailStart
const modelAt = modelSectionStart(lines, cwdAt);
return { at: skillsSectionWrapperStart(lines, modelAt), shape: "section" };
```

```typescript
function modelSectionStart(lines: readonly string[], cwdAt: number): number {
  const closeAt = lastNonBlankLineAbove(lines, cwdAt);
  if (closeAt === -1 || lines[closeAt] !== MODEL_SECTION_CLOSE) return cwdAt;
  const openAt = lines.lastIndexOf(MODEL_SECTION_OPEN, closeAt);
  return openAt === -1 ? cwdAt : openAt;
}
```

Each function returns the start of its section, or the line it was given when the section is absent.
A parent with no skills is therefore cut at `<model>`, and a parent with neither is cut at `<cwd>` as before.

### Edge cases

| Parent prompt                                              | Cut lands at                               | Test                                  |
| ---------------------------------------------------------- | ------------------------------------------ | ------------------------------------- |
| `<skills>`, `<model>`, `<cwd>`                             | `<skills>`                                 | step 2, same-directory child          |
| the same, child in another directory                       | `<project_context>`                        | step 2, relocated child               |
| `<model>`, `<cwd>`, no skills                              | `<model>`                                  | step 2, no skills                     |
| a context file quoting a `<model>` section, then Pi's own  | Pi's own `<model>`                         | step 2, quoted section                |
| a line `</model>` above `<cwd>` with no `<model>` above it | `<cwd>`                                    | step 2, stray closing tag             |
| `<skills>`, `<cwd>`, no `<model>`                          | `<skills>`                                 | existing `skills-section anchor`      |

The section's content is not checked.
An extension can replace it, and Pi can reword its sentence, so a content check would bring this defect back silently.

The cost is one narrow false positive, which the doc comment states.
On a Pi without the section, a custom system prompt whose last line is `</model>`, with no addendum, context files, or skills after it, loses the text from its nearest `<model>` line.

### Evidence

All of it uses real prompts except where noted.

- **Real child sessions.**
  All 94 child transcripts under `~/.pi/agent/sessions/` with a `<model>` section hold two `<available_skills>` and two `<model>` sections.
  The inherited `<skills>`-to-`</model>` span has a median of 13,177 characters.
  These sessions ran with this repository's extensions loaded, and the parent and child models matched in all 94.
- **Real parent prompts through `buildAgentPrompt`.**
  A disposable test read the first `system` message of each parent transcript, joined its stored sections with a blank line as Pi does, and ran the current code and a prototype over it.
  The function is deterministic, so each prompt was run once per condition.
  The 324 prompts without `<model>` are the control: the output was identical in both directories.

| 56 prompts with `<model>`   | `<available_skills>` | `<model>` | parent `<project_context>` |
| --------------------------- | -------------------- | --------- | -------------------------- |
| same directory, current     | 1                    | 1         | kept (52 of 52)            |
| same directory, prototype   | 0                    | 0         | kept (52 of 52)            |
| other directory, current    | 1                    | 1         | inherited (52 of 52)       |
| other directory, prototype  | 0                    | 0         | none                       |

- **A live run with no other extension.**
  The command in step 4, on Pi 1.12.0 and current code, gave the parent one of each section and the `Explore` child two of each, naming Sonnet 5.6 and Haiku 5.5.
- **Synthetic.**
  No recorded parent lacked skills while having `<model>`, so that case rests on a hand-written fixture.

## Module-Level Changes

- `packages/pi-subagents/src/session/prompts.ts`
  - Add `lastNonBlankLineAbove`, below its callers, and use it in `skillsSectionWrapperStart` and `projectContextStart`.
  - Add `MODEL_SECTION_OPEN`, `MODEL_SECTION_CLOSE`, and `modelSectionStart`; call it from `cwdAnchoredTailStart`.
  - Rename `skillsSectionWrapperStart`'s `cwdAt` parameter to `tailAt`, the name `projectContextStart` uses.
  - Add `<model>` to `SECTIONS_BELOW_RULES` between `<skills>` and `<cwd>`, and to its comment.
    This records Pi's order; it changes no output for a prompt Pi rendered, because the section is already cut when the set is read.
  - Correct the comments that describe the old order: `inheritedIdentity` ("then a `<cwd>` section"), `cwdAnchoredTailStart` ("immediately above the `<cwd>` section"), and `skillsSectionWrapperStart`, which also says "below the cwd section" where it means above.
- `packages/pi-subagents/test/session/prompts.test.ts`
  - `parentPrompt()` gains `model?: string`, rendered between skills and cwd.
    Its doc comment says the shapes are verified against the pinned 1.0.0 dist; state that `<model>` is the exception, taken from Pi 1.9.1.
  - New `describe("model section")` inside `describe("inherited session-resolved tail")`, where the builders are local.
  - Correct the comment "Pi writes `<cwd>` directly after its own `<skills>` section".
- `packages/pi-subagents/docs/configuration.md`, "What a child inherits from the parent's prompt"
  - Add the model section to the layer list, and a `<model>` row to the table: rebuilt by Pi for the child's own model.
- `packages/pi-subagents/docs/decisions/0006-inherited-prompt-is-identity-only.md`
  - Dated note under Status: from Pi 1.9.1 a `<model>` section sits between the catalogue and `<cwd>`, so the catalogue is no longer the section directly above it; the cut steps over it.
- `packages/pi-subagents/docs/decisions/0011-tool-surface-sections-are-session-resolved.md`
  - Same kind of dated note for the section order it lists.
- `.pi/skills/package-pi-subagents/SKILL.md`
  - The paragraph on how the cut is anchored.
  - The `buildSystemPromptSections` row in Upstream assumptions: add `<model>` to the order.
  - A new row for the assumption that broke: nothing but `<model>` sits between `<skills>` and `<cwd>`, and nothing between `<project_context>` and `<skills>`.
    It breaks as Behavioral-silent: children inherit the parent's skills, model, and, when relocated, project context.

Predicted unchanged:

- `src/session/session-config.ts`, `src/lifecycle/parent-snapshot.ts`, and their tests: `buildAgentPrompt`'s signature does not change.
- `packages/pi-subagents/README.md`: it says a child inherits what Pi assembled ahead of the skills catalogue, which stays true.
- `docs/architecture/architecture.md`: it does not describe the section order (searched for `inherited`, `catalogue`, and `skills` beside `cwd`).

## Test Impact Analysis

The change adds a case to an existing function chain, so no test becomes redundant and none moves.
The existing `skills-section anchor`, `project-context anchor`, `Pi's tool surface`, and `shared prefix with the parent` tests stay as they are: they pin the output for a Pi without `<model>`.

The planned tests and mutations were run against a prototype at planning time, then reverted.
Before the fix 4 of the 5 new tests failed and the stray-closing-tag test passed, since it pins behavior that must not change.
With the prototype all 75 tests in the file passed, and the package type-checked.

## Invariants at risk

| Invariant                                                                                          | Pinned by                                                                                   |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| A child carries one skills list, its own ([#801])                                                  | `skills-section anchor`, `the assembled child prompt`; step 2 adds the `<model>` shape      |
| A relocated child inherits no parent project context ([#918])                                      | `project-context anchor`; step 2 adds the `<model>` shape                                   |
| What precedes the cut is kept byte for byte, for local engines that reuse a shared prefix ([#180]) | `shared prefix with the parent`; the new tests assert the whole kept text with `startsWith` |
| The parent's `<tools>` and `<rules>` are dropped                                                   | `Pi's tool surface`                                                                         |

These tests call `buildAgentPrompt` directly and mock nothing in the chain.

On Pi's default prompt the shared prefix does not shrink: `<tools>` follows the preamble, so a child and its parent already diverge there, above the sections this change removes.
A parent whose prompt has no `<tools>` section goes back to the prefix it had before Pi 1.9.1, ending where the skills section begins.

## TDD Order

1. `refactor:` extract the walk over blank lines.
   - Add `lastNonBlankLineAbove(lines, at)`, returning the line index or -1, and call it from `skillsSectionWrapperStart` and `projectContextStart`.
     Extract only the walk: each caller keeps its own closing-tag check, opening rule, and return value for "absent".
   - It prepares step 2, whose new function would otherwise be a third copy of the loop.
   - No new tests; the existing file covers both callers.
     Mutation: delete the `while` line in the helper (22 of 75 tests failed on the prototype).
   - Commit: `refactor(pi-subagents): share the walk to the line above a prompt section`

2. `fix:` step over `<model>`.
   - Red: add the `model` layer to `parentPrompt()` and the five tests from the edge-case table.
     Assert each with ``prompt.startsWith(`${identity}\n\n<active_agent`)``, which fails if anything extra survives between the identity and the agent tag.

   - Green: the constants, `modelSectionStart`, the call in `cwdAnchoredTailStart`, the parameter rename, the `SECTIONS_BELOW_RULES` entry, and the corrected comments.

   - Killing mutations, with the result each gave on the prototype:

     | Edit                                                                       | Tests killed                                                    |
     | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
     | `const modelAt = cwdAt;`                                                   | the four tests other than the stray closing tag                 |
     | `lines.indexOf(MODEL_SECTION_OPEN)` for the `lastIndexOf` call             | the quoted section only                                         |
     | `return openAt;` as the last line of `modelSectionStart`                   | the stray closing tag only                                      |
     | `return { at: modelAt, shape: "section" };`                                | 15, including the same-directory and relocated tests            |

     No mutation covers the `SECTIONS_BELOW_RULES` entry, which changes no output for a prompt Pi rendered.

   - Commit: `fix(pi-subagents): stop giving a child its parent's skills list and model name on Pi 1.9.1 and later`

   - Body: say that a child in its own workspace also stops inheriting the parent's project context, then `Refs #1231`, and in the final paragraph:

     ```text
     Co-authored-by: Nithin745 <85417614+Nithin745@users.noreply.github.com>
     ```

3. `docs:` the configuration guide, the two ADR notes, and the package skill.
   - Commit: `docs(pi-subagents): describe the model section a child does not inherit`

4. Live check, no commit.
   - From the repo root, run Pi with only this extension and a throwaway session directory:

     ```bash
     S=$(mktemp -d)
     pi -p --no-extensions -e ./packages/pi-subagents --session-dir "$S" --model anthropic/claude-sonnet-5-6 "Use the subagent tool once, with subagent_type Explore and run_in_background false, prompt: 'Reply with the single word ok. Use no tools.' Then reply done."
     ```

   - In the child transcript under `$S/<parent>/tasks/`, join the `sections` of the first `system` message and count the whole lines `<available_skills>` and `<model>`.
     On current code both counts are 2 and the two model names differ.
     After the fix both must be 1, and the name must be the child's model.

## Risks and Mitigations

- **The next section Pi adds above `<cwd>` breaks the cut again, silently.**
  This change does not prevent it.
  The new Upstream assumptions row makes `/upstream-impact` check the order, and [#1239] removes the dependence on it.
- **The hand-written `<model>` fixture drifts from Pi.**
  Only the tag lines and the position matter to the code, and step 4 checks both against the installed Pi.
- **Someone relied on the inherited copy.**
  A child always gets its own skills and model sections from Pi when it has them, so the inherited copy was at best a duplicate.
  A child that cannot read files gets no skills section from Pi, and stops seeing a list of skills it could not open.

## Open Questions

None for this change.
The open questions about selecting sections by name are listed on [#1239].

[#180]: https://github.com/gotgenes/pi-packages/issues/180
[#801]: https://github.com/gotgenes/pi-packages/issues/801
[#901]: https://github.com/gotgenes/pi-packages/issues/901
[#918]: https://github.com/gotgenes/pi-packages/issues/918
[#1146]: https://github.com/gotgenes/pi-packages/issues/1146
[#1239]: https://github.com/gotgenes/pi-packages/issues/1239
