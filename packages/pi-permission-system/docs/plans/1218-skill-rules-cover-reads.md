---
issue: 1218
issue_title: "pi-permission-system: a skill deny does not stop the agent reading the skill's files"
---

# A skill rule decides every read of that skill's files

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap's sweep records this issue as out of scope for the roadmap and worked from the triage lane, so it belongs to no batch.

## Problem Statement

An operator writes `"skill": { "librarian": "deny" }`.
The skill disappears from the catalogue the agent is shown and `/skill:librarian` is refused, but a `read` of `librarian/SKILL.md` runs with no block and no prompt.
With `ask` in the same place the read prompts, so `deny` is the weaker rule.

The entries the skill-read gate matches a path against are filtered of denied skills when they are stored at `before_agent_start`, so the gate never sees the one skill it should block.
The same stored entries carry the state each skill resolved to at that moment, so a rule edited while the agent is running is not seen until the next prompt.

## Goals

- A `read` of a skill's files is decided by the skill's rule as it stands when the call is made: `deny` blocks, `ask` prompts, `allow` runs.
- A rule also reaches skills Pi loads but does not list (`disable-model-invocation: true`), and a symlinked skill read by its real path (operator decision).
- A rule on a single-file skill (a `.md` that is not `SKILL.md`) covers only that file, not the folder around it (operator decision).
  Without this, enforcing a deny on `./single.md` would block `read` across the whole project.
- The universal `"*": "deny"` reaches skill reads like any other skill deny (operator decision): the same answer `/skill:` and the catalogue already give.
- **Breaking** (`fix(pi-permission-system)!:` with `BREAKING CHANGE:` footers): on upgrade, with no config edit, reads that ran can now block, or prompt under `ask`.

## Non-Goals

- **Reaching a skill's files through `bash` or another file tool.**
  `cat`, `grep`, `find`, and `ls` stay outside the `skill` surface, for `ask` as for `deny`.
  A `path` deny on the skill's folder covers every tool, and this change documents that rather than adding a mechanism.
- **Editing text Pi did not render.**
  A denied skill an operator lists in their own `SYSTEM.md` stays visible (ADR 0015's accepted residual); this change makes the gate behind it hold.
- **The `external_directory` infrastructure-read bypass.**
  It keeps auto-allowing Pi's own folders under a catch-all deny; only the prose that promises skill reads from it is corrected.
- **Hand-written catalogue entries with no `<description>`.**
  The parser skips them, as today.
  A skill Pi also loaded is now covered through Pi's own list, so what remains is a skill Pi does not know, listed by hand without a description.
- **Making `GateDescriptor.preCheck` required.**
  Every gate sets it once this lands, but many runner tests rely on the runner's fallback.

## Background

- `src/exposure/skill-prompt-sanitizer.ts`: `visibleSkillPromptEntries` parses `<available_skills>` blocks, resolves each skill, normalizes its paths, and drops denied ones; `findSkillPathMatch` picks the owning entry; `withoutDeniedSkills` narrows the list Pi renders.
- `src/handlers/before-agent-start.ts`: `AgentPrepHandler.handle` stores those entries, then narrows `options.skills`.
- `src/handlers/gates/skill-read.ts`: `describeSkillReadGate` matches the typed path and stamps the entry's stored state as `preResolved`, a field with no other producer.
- `src/session/permission-session.ts`: holds the entries, reset on a new session, a shutdown, and a reload.
- `src/path/protected-paths.ts`: `ProtectedPaths` is the precedent for "which of these roots contains this path", built per call from plain data and comparing lexical with lexical and canonical with canonical.
- Pi 1.6.1 (read in the installed package): `emitBeforeAgentStart` copies the options on every prompt, so narrowing `options.skills` does not carry into the next one.
  `formatSkillsForPrompt` omits `disableModelInvocation` skills.
  The loader treats a folder holding `SKILL.md` as one skill and also loads loose `.md` files, giving each its parent folder as `baseDir`.
- Constraints that apply: `exposure/` may not import `access-intent/`, and `path/` may not import `exposure/` (`.fallowrc.json` zones); policy is enforced deterministically; a check that relieves an ask names what it must still refuse.

## Design Overview

### Reproduction

A disposable Vitest spike booted the real extension factory with `makeFakePi`, over skills written to a temporary directory and loaded by the pinned Pi's own `loadSkills`.
The prompt was Pi's `formatSkillsForPrompt` over that list; `before_agent_start` was fired, then `tool_call`.
The files and policies were synthetic; the loader, catalogue text, policy loading, and gates were the real ones.
The path is deterministic, so each row ran once.
The `ask` column is the control showing the gate is reachable.

| `read` of (rest of policy `"*": "allow"`)              | `ask` today | `deny` today | `deny`, filter dropped only | After this plan (predicted) |
| ------------------------------------------------------ | ----------- | ------------ | --------------------------- | --------------------------- |
| a listed skill's `SKILL.md`, or a file beside it       | prompts     | runs         | blocks                      | blocks                      |
| the same, rule edited `allow` → `deny` mid-run         | n/a         | runs         | runs                        | blocks                      |
| a `disable-model-invocation` skill's `SKILL.md`        | runs        | runs         | runs                        | blocks                      |
| a symlinked skill, by its real path                    | runs        | runs         | runs                        | blocks                      |
| `single.md`, a single-file skill in the project root   | prompts     | runs         | blocks                      | blocks                      |
| `src/index.ts` in that project                         | prompts     | runs         | **blocks**                  | runs                        |
| `bash cat` or `grep` of a listed skill's `SKILL.md`    | runs        | runs         | runs                        | runs (Non-Goal)             |

An `ask` → `allow` edit mid-run was measured too: the read still prompts today, and will run.
Under `{"*": "deny", "read": "allow"}` the skills are hidden and `/skill:` is refused while the read runs; with the filter dropped it blocks, and adding `"skill": "allow"` restores the read and the catalogue.

### Where each fact lives

What the session stores becomes plain data with no policy and no path interpretation in it.
Policy is asked at the call, and path matching belongs to a value object in `path/`.

```typescript
// src/path/skill-files.ts
/** A skill and the file it was loaded from; Pi's `Skill` satisfies it. */
export interface SkillLocation {
  readonly name: string;
  readonly filePath: string;
}

export class SkillFiles {
  constructor(normalizer: PathNormalizer, skills: readonly SkillLocation[]);
  /** The names of the skills whose files include `path`; empty for none. */
  ownersOf(path: AccessPath): string[];
}
```

The gate's use of it:

```typescript
const path = normalizer.forToolPath("read", typedPath);
const verdicts = new SkillFiles(normalizer, getActiveSkillEntries())
  .ownersOf(path)
  .map((name) => ({ name, check: resolver.resolve(skillIntent(name)) }));
const worst = pickMostRestrictive(verdicts.map(({ check }) => check));
const decisive = verdicts.find(({ check }) => check === worst);
if (!decisive) return null; // else a descriptor for decisive.name, preCheck: decisive.check
```

`pickMostRestrictive` followed by a `find` on the winning check is the pattern `bash-path.ts` already uses.

### Ownership rules

- **What a skill owns.**
  Its own file; and, only when that file is named `SKILL.md`, everything under its folder.
  The name is tested on the raw `filePath`, because `AccessPath.value()` is lowercased on win32 and would match nothing there.
- **Which skill owns a path.**
  An exact file match first, else the longest containing folder, so an allowed skill nested in a denied one keeps its own rule.
- **Two spellings.**
  The typed path is compared with each skill's lexical file and folder, the resolved path with their resolved forms.
  Both answers count, and the most restrictive rule decides, so a link inside one skill to a file of another cannot loosen either rule.
- **The resolved folder is the resolved form of the folder**, never the folder of the resolved file.
  A `SKILL.md` that is itself a link into `~/dotfiles/` must not make the skill own all of `~/dotfiles/`.
- **Ties.**
  Two entries equally specific for one path (a hand-written catalogue naming Pi's file under another name) are both owners.

### Where the skills come from

`AgentPrepHandler` stores `options.skills`, read before it is narrowed, followed by the skills parsed from the rendered prompt.
Pi's list adds the unlisted skills, and the turn on which `read` returns from a full denial, when the prompt has no catalogue.
The prompt still contributes skills only an operator's own text names.
Without `systemPromptOptions` (a non-Pi host) only the prompt is read.
A skill named by both sources is stored twice, and `ownersOf` deduplicates names.

### Behavior that follows

- The descriptor carries `preCheck`, the full result, so the review log and decision event now name the matched pattern and a deny's configured `reason` reaches the agent; `preResolved` dropped both.
- `resolver.resolve` applies session rules, as every other tool-call gate does, where the stored state did not.
  No skill gate offers a session grant today, so no session rule sits on `skill`.
- Unrestricted mode is unaffected: the runner allows a resolved deny while the mode covers the node.
- Building the read path with `forToolPath` matches the file Pi opens (Unicode spaces, `read`'s fallback spellings) instead of a cleaned-up form of the typed text.
- Cost: resolving file and folder for all 33 skills this repo has on disk took 0.74 ms per read (measured, 100 rounds, warm filesystem cache), paid only by `read`.

## Module-Level Changes

### Source

- `src/path/skill-files.ts` (new): `SkillLocation`, `SkillFiles`.
- `src/exposure/skill-prompt-sanitizer.ts`: `visibleSkillPromptEntries` → `listedSkills(prompt): SkillLocation[]`; remove `SkillPromptEntry`, `createResolvedSkillEntry`, `findSkillPathMatch`, the per-name cache, and the `dirname` and `PathNormalizer` imports.
  `withoutDeniedSkills` and `SkillPermissionChecker` stay.
- `src/handlers/gates/skill-read.ts`: takes the resolver; resolves at the call; returns `preCheck`.
- `src/handlers/gates/tool-call-gate-pipeline.ts`: `getActiveSkillEntries(): readonly SkillLocation[]`; passes `this.resolver` to the gate.
- `src/handlers/gates/descriptor.ts`: remove `preResolved` and `preResolvedCheckOf`; `isUnconditionalDeny` reads `preCheck`.
- `src/handlers/gates/runner.ts`: `descriptor.preCheck ?? this.resolver.resolve(…)`.
- `src/handlers/before-agent-start.ts`: stores the union described above.
- `src/session/permission-session.ts`: holds `readonly SkillLocation[]`; the three resets are unchanged.
- `src/presentation/skill-ask-payload.ts`: `buildSkillPathAskPayload(skillName, …)`.
- `src/path/path-normalizer.ts`: remove `comparableValue`, which loses its last callers.
- `src/handlers/gates/external-directory.ts`: comment only; "keeps its skill and package reads" describes the bypass, not the whole policy.
- `.fallowrc.json`: drop `exposure` from the `presentation` zone's allow list, whose only such import goes.

### Tests

- New: `test/path/skill-files.test.ts`.
- Changed: `test/exposure/skill-prompt-sanitizer.test.ts`, `test/handlers/gates/{skill-read,descriptor,runner,skill-input}.test.ts`, `test/handlers/{before-agent-start,tool-call}.test.ts`, `test/session/permission-session.test.ts`, `test/presentation/skill-ask-payload.test.ts`, `test/path/path-normalizer.test.ts`, `test/helpers/gate-fixtures.ts`, `test/composition-root.test.ts`.
- `test/handlers/gates/skill-input.test.ts` asserts `descriptor.preResolved` is undefined, a type error once the field goes.
- Predicted unchanged: `test/handlers/gates/tool-call-gate-pipeline.test.ts` and `test/helpers/handler-fixtures.ts`, whose skill-entry stubs are empty arrays or untyped passthroughs.

### Docs

- `docs/configuration.md`: `### skill Surface` says what a rule covers (the file, the folder of a `SKILL.md`, unlisted and symlinked skills, `read` only) and gives the `path` deny for other tools; the infrastructure-read section's "keeps its skill and package reads" sentence; the "Additional behaviors" bullet on denied skills.
- `docs/migration/0955-pi-infrastructure-read-narrowed.md`: the same sentence, narrowed to the bypass.
- `docs/decisions/0015-prompt-changes-through-system-prompt-options.md`: a dated note under the skill-entries bullet and the accepted residual.
- `docs/architecture/architecture.md`: a `skill-files.ts` line in the `path/` tree; the `skill-prompt-sanitizer.ts` line; `## Two-phase checking` gains the skill case.
- `.pi/skills/package-pi-permission-system/SKILL.md`: the skills-catalogue row of Upstream assumptions gains `options.skills` carrying every loaded skill, the `SKILL.md` folder rule, and "a denied skill's files become readable" as a way it breaks.
- `docs/architecture/roadmap.md`: predicted unchanged; its sweep entry names no step.

## Test Impact Analysis

1. **Newly possible.**
   Ownership becomes testable with two-field literals and no policy: single-file scope, nesting, symlinks, win32 folding.
   The gate's tests can state the rule as a resolver answer.
2. **Redundant.**
   On `visibleSkillPromptEntries`, the state, origin, floor, delegation, agent-name, and cache tests lose their subject, since parsing no longer consults policy.
   The two `REGRESSION:` tests at the end of that file and `before-agent-start.test.ts` "stores only the visible skills for path matching" assert the defect and are replaced by their opposite.
3. **Stay.**
   The `withoutDeniedSkills` tests, the `parseAllSkillPromptSections` test, and the handler's catalogue-narrowing tests cover what the agent is shown, which does not change.

## Invariants at risk

- **The agent is never shown a denied skill** (ADR 0015): `before-agent-start.test.ts` "still drops a denied skill under an operator's custom prompt" and its siblings.
  Step 9 reads `options.skills` in the same function, so they must stay green.
- **The handler never returns `systemPrompt`** ([#999]): "returns no override, so sections later handlers add still reach the provider".
- **An unconditional deny runs before an ask suspends the call** ([#899]): `descriptor.test.ts` pins `isUnconditionalDeny` on `preCheck` as well as `preResolved`; the `preResolved` cases go with the field.
- **Unrestricted mode overrides every deny**: nothing drives a denied skill's `read` under it today, so step 8 adds that case.
- **The infrastructure bypass under a catch-all deny** ([#955]): `composition-root.test.ts` "Pi infrastructure reads" never fires `before_agent_start`, so no skill is stored and it stays green.
  That also means it says nothing about skill reads under `"*": "deny"`; step 8 adds the case.

## TDD Order

The mutation outcomes below are predictions; no prototype of the full change was built.

1. **Tidy: the skill-read payload takes the skill's name.**
   It prepares step 4, where the gate stops holding a whole entry.
   `buildSkillPathAskPayload(skillName, readPath, agentName)`, its one caller, its two test calls, the `skillEntry` builder in `skill-ask-payload.test.ts`, and the `.fallowrc.json` edge.
   Commit: `refactor(pi-permission-system): build the skill-read payload from the skill's name`

2. **Tidy: one `describeRead` helper in `skill-read.test.ts`.**
   It prepares step 6, whose new `resolver` parameter would otherwise touch all 16 calls in the commit that moves the verdict.
   Commit: `test(pi-permission-system): route the skill-read gate tests through one helper`

3. **Tidy: `tool-call.test.ts`'s skill-read block states its deny as policy.**
   Share the duplicated entry and `makeHandler` setup, and add `checkPermission: makeSurfaceCheck({ skill: { state: "deny" } })`.
   Without it, step 6 turns the first test red and leaves the second proving nothing.
   Commit: `test(pi-permission-system): state the denied skill as policy in the tool-call tests`

4. **Tidy: move path matching into `SkillFiles`.**
   It prepares steps 5 and 10, which both change matching.
   This is a pure move: lexical comparison only, every skill still claims its folder, `ownersOf` returns at most one name, and the gate finds the stored entry by that name.
   Build the read path with `normalizer.forPath(path)`, whose `value()` is the computation `comparableValue` did.
   Entries become `{ name, filePath, state, origin, ruleFloor? }`; `comparableValue` and its two tests go; the `findSkillPathMatch` tests move to `test/path/skill-files.test.ts`.
   Killing mutation: make `ownersOf` keep the first containing folder instead of the longest; the nested-skill test fails.
   Commit: `refactor(pi-permission-system): give skill path matching its own value object`

5. **Fix: a single-file skill covers only its file.**
   Red in `skill-files.test.ts`: a sibling of `/p/single.md` has no owner; the file itself has one; a sibling of a single-file skill inside another skill's folder belongs to the outer skill; a win32 `C:\Skills\X\SKILL.md` still owns its folder.
   The `REGRESSION:` path-matching test's `entry.ts` fixtures become `SKILL.md` here.
   Killing mutations: drop the `SKILL.md` test (the sibling cases fail); test the name on the lowercased value (the win32 case fails).
   Commit: `fix(pi-permission-system): a rule on a single-file skill no longer covers the folder around it`

6. **Fix: a skill rule edited mid-run decides the next read.**
   The gate takes the resolver, resolves each owner, and returns `preCheck`; stored entries shrink to `SkillLocation`; the deny filter stays for now.
   Red in `skill-read.test.ts`: the descriptor carries the resolver's result, reason and matched pattern included; the resolver is asked for `{ kind: "tool", surface: "skill", input: { name }, agentName }`.
   Red in `composition-root.test.ts`: with real files, Pi's `loadSkills` and `formatSkillsForPrompt`, and `advanceStamp`, an `allow` → `deny` edit blocks the next read and an `ask` → `allow` edit stops the prompt.
   Killing mutation: return `preCheck: { ...check, state: "allow" }`; the deny cases fail.
   Commit: `fix(pi-permission-system): a skill rule edited mid-run decides the next read of the skill's files`

7. **Refactor: remove `preResolved`.**
   Inline `preCheck` at `preResolvedCheckOf`'s two uses, and drop the field's tests in `descriptor.test.ts`, `runner.test.ts`, and `skill-input.test.ts`, first checking that each `preResolved` case has a `preCheck` twin.
   Killing mutation: make `isUnconditionalDeny` return `false`; the deny-first tests fail.
   Commit: `refactor(pi-permission-system): drop the pre-resolved state no gate produces`

8. **Fix: a denied skill's files are blocked.**
   `visibleSkillPromptEntries` becomes `listedSkills(prompt)`, with no policy.
   Red in `composition-root.test.ts`: `deny` blocks `SKILL.md` and a file beside it, and the configured reason reaches the agent; `{"*": "deny", "read": "allow"}` blocks, and adding `"skill": "allow"` runs; a project file beside a denied `single.md` runs; under unrestricted mode the denied read runs.
   Replace the tests Test Impact Analysis names, and flip `before-agent-start.test.ts` to "stores denied skills for path matching" while the catalogue still omits them.
   Killing mutation: filter `state === "deny"` again before `setActiveSkillEntries`; the block cases fail.
   Commit: `fix(pi-permission-system)!: a skill deny blocks reading the skill's files`

   ```text
   BREAKING CHANGE: a `read` of a file belonging to a denied skill is now blocked,
   where it ran before. A deny from the universal `"*"` counts: a policy such as
   {"*": "deny", "read": "allow"} now blocks reading skill files. Add
   "skill": "allow", or an allow for the skill's name, to read them.
   ```

9. **Fix: a rule reaches skills Pi does not list.**
   `AgentPrepHandler` stores `options.skills` ahead of the listed ones.
   Red in `before-agent-start.test.ts`: an unlisted skill is stored; a denied one is stored though the handler then removes it from `options.skills`; a prompt with no catalogue still stores Pi's list.
   Update "normalizes array prompts…", whose skill is now stored from both sources.
   Red in `composition-root.test.ts`: a `disable-model-invocation` skill blocks under `deny` and prompts under `ask`.
   Killing mutation: read `options.skills` after the narrowing; the denied-skill case fails.
   Commit: `fix(pi-permission-system)!: a skill rule covers skills hidden from the model`

   ```text
   BREAKING CHANGE: a skill rule now also decides a `read` of a skill with
   disable-model-invocation: true. Under ask such a read prompts, and under deny
   it is blocked; both ran silently before.
   ```

10. **Fix: a rule reaches a symlinked skill by its real path.**
    `ownersOf` adds the owners of the canonical form and returns ties; the gate builds the path with `forToolPath("read", …)`.
    Red in `skill-files.test.ts`, over a temporary directory: a linked skill folder read by its real path; a `SKILL.md` that is itself a link owns its target file but not the target's folder; a link inside one skill to another skill's file reports both; two names for one file report both.
    Red in `skill-read.test.ts`: of two owners the more restrictive decides and is the one named; a path spelled with a no-break space matches the file Pi opens.
    Red in `composition-root.test.ts`: the real-path row of the reproduction table.
    Killing mutations: drop the canonical comparison (the real-path cases fail); take the folder of the canonical file (the linked-`SKILL.md` case fails); take the first owner instead of the most restrictive (the two-owner case fails); return to `forPath` (the no-break-space case fails).
    Commit: `fix(pi-permission-system)!: a skill rule covers a symlinked skill read by its real path`

    ```text
    BREAKING CHANGE: a skill rule now also decides a `read` that reaches the skill
    through a symlink's target. Under ask such a read prompts, and under deny it is
    blocked; both ran silently before.
    ```

11. **Docs: what a skill rule covers.**
    The package docs listed above, with the `external-directory.ts` comment in its own `refactor:` commit.
    Commit: `docs(pi-permission-system): say what a skill rule covers`

12. **Docs: the package skill's upstream assumptions.**
    Commit: `docs: record what the skill-read gate assumes of Pi's skill list`

## Risks and Mitigations

- **A deny-by-default policy loses skill reads it relied on.**
  The operator chose this; the `BREAKING CHANGE:` footer and `docs/configuration.md` give `"skill": "allow"`.
- **A broad `skill` deny blocks work on the skills themselves**, such as reading `.pi/skills/x/SKILL.md` to edit it.
  That is what the rule says; the denial names the skill, so the rule to change is visible.
- **An `ask` rule prompts more**, for unlisted and symlinked skills.
  Steps 9 and 10 are separate breaking commits, so the changelog lists each cause.
- **Narrowing single-file skills relieves an ask.**
  Step 5 pins what it must still catch: the file itself, and an enclosing skill's claim on its siblings.
- **Another extension removes a skill from `options.skills` before this handler runs.**
  The rendered prompt then omits it too, so the gate does not know it, as today.

## Open Questions

- Whether hand-written catalogue entries with no `<description>` should be gated; defer until someone has one.

[#899]: https://github.com/gotgenes/pi-packages/issues/899
[#955]: https://github.com/gotgenes/pi-packages/issues/955
[#999]: https://github.com/gotgenes/pi-packages/issues/999
