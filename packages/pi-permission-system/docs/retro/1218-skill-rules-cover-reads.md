---
issue: 1218
issue_title: "pi-permission-system: a skill deny does not stop the agent reading the skill's files"
---

# Retro: #1218 — pi-permission-system: a skill deny does not stop the agent reading the skill's files

## Stage: Planning (2026-12-23T05:11:41Z)

### Session summary

Reproduced both reported gaps through the real extension factory and planned the fix in twelve steps: four tidyings, five behavior fixes (three breaking), the `preResolved` removal, and two docs commits.
The session will store plain skill names and files, a new `SkillFiles` value object in `src/path/` will answer which skills own a path, and the gate will resolve the rule at the call.

### Observations

- Operator decisions: a skill rule also covers `disable-model-invocation` skills and a symlinked skill read by its real path; a single-file skill (not named `SKILL.md`) covers only its own file; the universal `"*": "deny"` blocks skill reads too, with `"skill": "allow"` as the documented way back.
- The issue's proposed fix alone is unsafe: with only the deny filter dropped, a deny on `./single.md` blocked `read` of `src/index.ts` (measured), because a single-file skill claims its parent folder.
  Step 5 must land before step 8.
- `docs/configuration.md`, the #955 migration guide, and a comment in `external-directory.ts` all promise that deny-by-default "keeps its skill and package reads".
  That is true of the `external_directory` bypass only; the Tidy-First assessor found it, not the initial doc grep.
- The composition-root "Pi infrastructure reads" tests never fire `before_agent_start`, so they cannot notice a skill read being blocked.
- `bash cat` and `grep` of a skill's files stay outside the `skill` surface; the plan documents a `path` deny for them instead of adding a mechanism, and no follow-up was filed.
- OpenCode's docs describe a skill deny as hiding the skill and rejecting loading, and Claude Code's skill docs describe `Skill(name)` denials; neither page was found to mention direct file reads.
- No prototype of the full change exists, so the plan's killing-mutation outcomes are predictions.

#### Deferred tidyings

- `packages/pi-permission-system/src/handlers/gates/descriptor.ts`: `preCheck` could become required and the runner's `resolve` fallback go, but many `runner.test.ts` cases rely on the fallback.

## Stage: Implementation — TDD (2026-12-23T06:09:44Z)

### Session summary

All twelve plan steps landed: four tidyings, five fixes (three breaking), the `preResolved` removal, and the docs.
A `read` of a skill's files is now decided by the skill's rule at the call, for hidden, symlinked, and single-file skills too.
The package suite went from 7773 to 7795 passing tests.

### Observations

- Pre-completion reviewer: FAIL three times, then WARN three times; the last round has no failure.
  Every failure was in `SkillFiles` (`src/path/skill-files.ts`), and rounds 2 and 3 found defects in the previous round's fix.
  1. A skill whose own file links into another skill's folder hid that other skill, and a hand-listed `file://` location matched nothing.
     The operator chose to fix both.
  2. The `file://` fix sent every location through Pi's resolver, which rewrites Unicode spaces, so a project folder holding one lost all its skills.
     A link to a file in the same folder was still missed.
  3. A folder name ending in a quote or a space was cleaned twice and lost its last character.
- The fixes were folded into the unpushed symlink commit, so the changelog names no defect that never shipped.
- What ended the loop was a random sweep against an oracle built on Node's `realpath` and `lstat`, not more hand-picked rows: 14,396 reads with no miss and no wrong owner, where the round-3 version had 380 misses.
  The first sweep used odd names for the project folder only, and round 3's defect was in skill folder names.
- Reviewer warning, fixed by operator decision: a skill in a folder whose name holds a Unicode space also claimed a sibling folder spelled with a plain space.
  An absolute location that names an existing entry is no longer interpreted a second way.
  The first version of that fix accepted any existing entry, so an agent could create `<cwd>/file:/...` and switch off the rule of a skill hand-listed by `file://` URL; round 5 found it, and only absolute locations count now.
- Reviewer warnings after round 6, all three accepted by the operator as limitations.
  Listing a skill by its real absolute path avoids the first two.
  Each of the first two needs a skill listed by hand in the operator's own prompt text, under a spelling that is not its real folder.
  1. When the listing and the folder differ by a curly quote or a Unicode space, creating the listed path hides the real skill from its rule.
  2. A relative listing with a Unicode space also claims the plain-space sibling folder, which loosens a read only when a denied skill holds both.
  3. An allowed skill whose folder links into a denied skill answers alone when read through the link, as any nested skill does.
- Plan deviation: the plan says a `path` deny on the skill's folder covers every tool.
  Measured, it misses a search of a parent folder, a shell glob, a path built from a shell variable, and a symlinked skill's real path; `docs/configuration.md` says so.
- Plan deviation: the plan says the review log now names the matched pattern.
  The decision event does, but the log entry is written from the payload, where `skill-ask-payload.ts` sets `matchedPattern` to `null`, as it does for `/skill:`.
- Plan deviation: `tool-call-gate-pipeline.test.ts` needed a real path in one test, because the gate no longer reads the skills for a call with no path.
- Live check: run on Pi 1.11.0 with this checkout's extension and a scratch agent directory, before the Unicode-space warning was fixed.
  An allowed skill was read, a denied one was blocked with its configured reason, and a denied `disable-model-invocation` skill was blocked.
