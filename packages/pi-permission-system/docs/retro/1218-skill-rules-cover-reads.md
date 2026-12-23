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
