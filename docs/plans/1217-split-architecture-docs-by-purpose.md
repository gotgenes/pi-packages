---
issue: 1217
issue_title: "Split the architecture docs by purpose, and stop burying constraints in the module tree"
---

# Split the architecture docs by purpose

## Release Recommendation

**Release:** ship independently

The issue is in no package roadmap.
It is expected to cut no release by itself: `docs/architecture/` is outside every package's release scope, and Part 2's source commits are `refactor:` and `test:`, which `cliff.toml` skips.

## Problem Statement

`packages/pi-permission-system/docs/architecture/architecture.md` is 394,017 bytes and holds three kinds of content that change at different rates: the intended design, the live roadmap, and a description of what every source file does.
The third kind is the largest, and it is where rules go missing: 115 passages labelled `Constraint:` or `Constraints:` sit inside 194 module entries, the longest of them 8,633 characters.

Issue [#601] slimmed the document in July.
The module tree has since grown from about 33 KB to 192 KB, so slimming without changing where the text belongs does not hold.

## Goals

- `architecture.md` holds the intended design and a module tree of one line per file.
- The live roadmap is `docs/architecture/roadmap.md`, present only while a phase is open.
- The completed-phase tables of both packages are in `docs/architecture/history/README.md`.
- A rule that binds one module is a comment labelled `Constraint:` in that module's source.
- A rule that spans modules is an entry in `docs/architecture/constraints.md`, stating the rule, what breaks without it, and what enforces it.
- Every constraint in the old tree is accounted for in a committed ledger.
- `pnpm run lint` rejects a `pi-permission-system` module-tree line over 160 characters.

Non-breaking: documentation, repo tooling, source comments, and tests only.

## Non-Goals

- **`pi-subagents`' module tree and its `## Current structural analysis` section, and all of `pi-colgrep`'s document.**
  The issue scopes them out.
  The `pi-subagents` tree has 15 lines over 160 characters, so the lint limit covers `pi-permission-system` alone for now.
- **Giving the five score-less Phase 16 steps their scores** ([#1172], [#1174], [#1176], [#1178], [#1194]).
  They landed without an `Impact / Risk / Priority` line, and a score written afterwards would be invented.
- **Removing the ordinal step-heading support** (`Step N: … ([#N])`) from the roadmap parser.
  No live document reaches it, before or after this change, and removing it widens the diff into three otherwise untouched files.
- **Rewriting frozen records.**
  Archived phase files, old plans, retros, and ADRs keep their wording.
- **Changing any behavior in `packages/pi-permission-system/src/`.**
  A rule that turns out to be false in the code is a finding to file, not a fix to fold in.

## Background

### Why the tree holds rules at all

The audit follow-up [#942] moved mechanism prose out of the package skill and into module-tree entries, because `architecture.md` was the only destination on offer.
Its lasting trace is 12 lines in `.pi/skills/package-pi-permission-system/SKILL.md` that send the reader to a named tree entry.
The reason for that move (keep the skill small) still holds, so those pointers are repointed rather than turned back into prose.

`markdown-conventions` § Architecture docs, generalized by [#607], limits what provenance a tree entry may cite.
It says nothing about length or about where a rule belongs, which is the gap this change closes.

### Measurements (2026-12-22, at `d71077677`)

| What                                                     | Value                                                                      |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `architecture.md` today                                  | 394,017 bytes                                                              |
| After moving the roadmap out (prototype)                 | 289,875 bytes, plus a 104,138-byte `roadmap.md`                            |
| Reference-link definitions used by roadmap, by the rest  | 138 and 25, with 1 in both                                                 |
| Tree entries over 160 characters                         | 184 of 208 (194 files plus directories)                                    |
| Longest tree prefix plus file name                       | 41 characters, which leaves at least 119 for the description               |
| `Constraint` in `packages/pi-permission-system/src/`     | 0 occurrences                                                              |
| Pilot: the 10 labelled constraints of `logging/`         | 10 already stated in the source comments, without the label                |
| Pilot: enforcement of "mask before capping the width"    | Enforced: swapping the two stages fails one test in `logging.test.ts`      |
| `./scripts/roadmap-check.mjs` today                      | Exit 1, 30 steps, 5 findings, all of them missing scores on landed steps   |

The pilot is one directory of twelve, chosen because it is security-relevant.
It shows the work is mostly labelling and deleting; it does not show that every directory is as well commented.
`value-guards.ts` is a known counterexample: the tree says `isPlainRecord` is shared so the width cap and the command mask cannot disagree, and the function's own comment does not.

## Design Overview

### Roadmap file

`roadmap.md` takes the shape the archived phase files already have, one heading level above today's section:

```markdown
# Phase 16: Policy channels

## Findings (planned 2026-11-19)

### Open-issue sweep dispositions

## Health metrics

## Steps

### ✅ [#1133] Group the manager test by concern

## Step dependency diagram

## Parallel tracks

## Release batches
```

Archiving is then `git mv` plus rebasing relative links, instead of copying the section, promoting its headings, and pruning orphaned link definitions.
An open phase is detected by the file's existence.

`parseRoadmap(document)` keeps its signature and result.
Its heading constants move up one level, steps split on `### `, and `sliceSection` goes away.

Two cases need care, both found by the Tidy-First assessment:

- **Link definitions must not count as mentions.**
  Today's section ends before the file's `[#N]:` definitions.
  In `roadmap.md` they follow `## Release batches`, and `collectStepMentions` would read each one as naming its step, which silences the "named in no release batch" warning.
  Measured on the prototype: dropping [#1110] from the batches reports nothing with the definitions in place, and warns once `parseRoadmap` removes them.
- **A malformed `roadmap.md` is not a missing one.**
  A missing file means no open phase: skipped in a sweep, exit 2 when the package was named.
  A file that exists and does not parse exits 2 in both modes, with its own message.

### Where a rule goes

| The rule                                                            | Goes to                                                                                                               |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Breaks when someone edits one module                                | A `Constraint:` sentence in the comment on the function, constant, or statement that would be edited                  |
| Holds only while two or more modules agree                          | An entry in `constraints.md`, plus one `Constraint:` line in each participating module that names the entry's heading |
| Explains a decision or carries a measurement no ADR records         | The ADR that governs it, as a dated note under its existing text                                                      |
| Is already stated in the source                                     | Label the existing sentence; never add a second copy                                                                  |
| Restates what the code does                                         | Dropped, after checking it against the code                                                                           |

The rule goes where it would be broken, not under the module the tree happened to file it under.
For example, the tree lists "`reload()` must not reset the baseline" under `tool-surface-baseline.ts`, and the source already states it inside `PermissionSession.reload()`.

A `constraints.md` entry has three fixed fields, so an unenforced rule is visible:

```markdown
### Both nodes judge a self-protected action the same way

The requesting node's gate and the serving node's policy both clamp through `floorToHumanOnlyAsk`.

- **Without it:** a forwarded request could be approved where the local gate would refuse.
- **Enforced by:** `<test file> > <test name>`, a lint or boundary rule, the type system, or "nothing yet".
```

`Enforced by:` names a test only after a mutation breaking the rule turned that test red.

### Tree entries

An entry says what the file is for, in one line of at most 160 characters:

```text
├── logging/              The JSONL writer and every bound on what it may write
│   ├── logging.ts            Review and debug log writer: masks, bounds, and redacts every line
│   ├── command-redaction.ts  Masks secrets bound to sensitive names inside a bash command
```

### The ledger

`docs/plans/1217-constraint-ledger/<batch>.md` holds one table row per rule: module, the rule in brief, whether the tree labelled it, its destination, and what enforces it.
A dropped rule says why.
One file per batch means no two agents write the same file.

### Division of labor

Part 1 is one session's work.
Part 2 runs in five batches, sized by source bytes because the source is what each agent must read:

| Batch | Directories                                                                  | Source | Files | Labelled constraints |
| ----- | ---------------------------------------------------------------------------- | ------ | ----- | -------------------- |
| A     | `access-intent/bash/`                                                        | 336 KB | 26    | 32                   |
| B     | `authority/`                                                                 | 320 KB | 40    | 24                   |
| C     | `handlers/`, `config/`                                                       | 308 KB | 41    | 22                   |
| D     | `access-intent/` outside `bash/`, `policy/`, `session/`, `path/`             | 221 KB | 44    | 16                   |
| E     | `presentation/`, `exposure/`, `tool-input/`, `service/`, the five root files | 208 KB | 34    | 11                   |

`logging/` (10 constraints) is done first by the main session as the worked example the agents follow.

Each batch goes to a `general-purpose` subagent, run in the background in parallel.
A subagent may edit comments in its own directories and write its own ledger file, and nothing else.
It returns its one-line tree entries, its cross-module rules, and the rules it found unenforced.
The main session alone edits `architecture.md`, `constraints.md`, the ADRs, the package skill, and any test.

The main session commits nothing until every running subagent has finished: the pre-commit hooks stash unstaged changes, which would pull files out from under an agent mid-edit.

### Proving a batch changed only comments

This script prints a digest of a file's code tokens with comments removed.
Run it over `git ls-files packages/pi-permission-system/src` before the agents start and again after, and diff the two outputs.

```javascript
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(
  `${process.cwd()}/packages/pi-permission-system/package.json`,
);
const ts = require("typescript");

function codeTokens(text) {
  const file = ts.createSourceFile("x.ts", text, ts.ScriptTarget.ES2024, true);
  const tokens = [];
  const walk = (node) => {
    if (
      node.kind >= ts.SyntaxKind.FirstJSDocNode &&
      node.kind <= ts.SyntaxKind.LastJSDocNode
    )
      return;
    if (node.kind === ts.SyntaxKind.EndOfFileToken) return;
    const children = node.getChildren(file);
    if (children.length === 0) tokens.push(node.getText(file));
    else children.forEach(walk);
  };
  walk(file);
  return tokens.join("\u0000");
}

for (const path of process.argv.slice(2)) {
  const digest = createHash("sha256").update(codeTokens(readFileSync(path, "utf8")));
  console.log(digest.digest("hex").slice(0, 16), path);
}
```

Dry run on copies of `logging.ts`: appended comments and rewritten doc comments keep the digest; an added export and a changed import string change it.
It does not see a deleted directive comment (`eslint-disable`, 16 such lines in `src/`), which `pnpm run lint` catches instead.

## Module-Level Changes

### Part 1

- `scripts/roadmap/parse-roadmap.mjs` — heading constants up one level, `sliceSection` removed, link definitions stripped, module and function comments updated.
- `scripts/roadmap-check.mjs` — reads `roadmap.md`; separates a missing file from a malformed one; header comment and messages updated.
- `test/roadmap/parse-roadmap.test.mjs`, `test/roadmap/roadmap-check.test.mjs` — fixtures at the new levels, including the quoted `#### ✅ Step 9` decoy, plus the new cases.
- `test/roadmap/validate-roadmap.test.mjs` — the one `phaseTitle` fixture spelling the old title.
- `scripts/roadmap/validate-roadmap.mjs`, `scripts/roadmap/step-references.mjs` — predicted unchanged: they read the parsed model, never a heading.
- `packages/pi-permission-system/docs/architecture/roadmap.md` — new, from the live section.
  Its Findings call `## Composed ruleset` the section "above"; that becomes a link to `architecture.md#composed-ruleset`.
- `packages/pi-permission-system/docs/architecture/architecture.md` — loses the roadmap, the phase table, and the definitions only they used.
- `packages/pi-permission-system/docs/architecture/history/README.md` — new, from `## Refactoring history`.
- `packages/pi-subagents/docs/architecture/history/README.md` — new, from `## Refactoring history` and its `### Structural refactoring issues` table; `architecture.md` loses both.
- `packages/pi-permission-system/docs/architecture/README.md` — rows for `roadmap.md` and `constraints.md`.
- `packages/pi-subagents/README.md` — the Architecture row stops promising the improvement roadmap.
- `.pi/prompts/finish-phase.md` — Steps 1, 2, 4, 5, and 6: locate `roadmap.md`, archive with `git mv` and a link rebase, write the table row in `history/README.md`, and stage those paths.
  The phase-window fallback becomes the commit that last added `roadmap.md`.
- `.pi/prompts/plan-improvements.md` — the previous-phase gate checks for `roadmap.md`; Output writes the new file at the new heading levels; the commit stages it.
- `.pi/prompts/plan-issue.md` (line 86), `.pi/prompts/ship.md` (lines 80, 226, 299), `.pi/prompts/retro.md` (line 243), `.pi/prompts/triage-backlog.md` (line 58) — read `roadmap.md`.
  The `^#{3,4}` patterns in `ship.md` already match the new level.
- `.pi/prompts/sync-worktree.md` (line 76) — heading level only.
- `.pi/skills/improvement-discovery/SKILL.md` — the step template, the four structural anchors, and the dispositions heading move up one level.
- `.pi/skills/roadmap-fit/SKILL.md` — open-phase detection, the append site, the link-definition site, and the `git add` path.
- `.pi/skills/package-pi-permission-system/SKILL.md` (line 22) and `.pi/skills/package-pi-subagents/SKILL.md` (lines 68, 108, 188) — name the new homes.
- `.pi/prompts/build-plan.md`, `.pi/prompts/tdd-plan.md`, `.pi/agents/pre-completion-reviewer.md` — their roadmap lines name the `docs/architecture/` directory, not the file; predicted unchanged in Part 1.

### Part 2

- `packages/pi-permission-system/src/**/*.ts` — comments only.
- `packages/pi-permission-system/docs/architecture/constraints.md` — new.
- `packages/pi-permission-system/docs/architecture/architecture.md` — every tree entry down to one line.
  `### Directory vocabulary` stays as it is.
- `packages/pi-permission-system/docs/decisions/*.md` — a dated note where a measurement has no other home, such as the 255 extra prompts cited in the self-protection gate's entry.
- `packages/pi-permission-system/test/**` — tests for unenforced security rules.
- `.pi/skills/package-pi-permission-system/SKILL.md` — the 12 lines that cite tree entries (60, 81, 88, 139, 143, 197, 207, 293, 300, 303, 311, 320) cite the source module or a `constraints.md` heading.
- `.pi/skills/markdown-conventions/SKILL.md` § Architecture docs — the placement table above, and one line per tree entry.
- `.pi/prompts/finish-phase.md` Step 4 and `.pi/agents/pre-completion-reviewer.md` (line 127) — hold touched entries to the new rule.
- `scripts/lint/module-tree.mjs`, `test/lint/module-tree.test.mjs` — new.
- `package.json` (`lint`) and `README.md` (the lint-check paragraphs) — the new check.
- `docs/plans/1217-constraint-ledger/*.md` — the ledger.

## Test Impact Analysis

1. New tests: the malformed-roadmap case, the link-definition case, and the module-tree limit.
   Part 2 adds one per unenforced security rule.
2. Redundant: the assertion that `batchesText` excludes "Refactoring history" loses its subject, and the link-definition test replaces it.
3. Unchanged: the validator's tests, which work on the parsed model.
4. The prompts' shell commands are testable, and each is dry-run when its prompt changes.
   The archive recipe is dry-run on a scratch copy of `roadmap.md`: `rumdl check` is clean once in place, and the step count is 30.

## Invariants at risk

- **The checker still reports a step missing from tracks or batches** ([#894]).
  Pinned today only by fixtures without link definitions; step 2 adds the case that matters.
- **`/ship` finds a phase's last step** ([#893]).
  Its pattern accepts three or four hashes; step 3 re-runs it against `roadmap.md` and expects 5 open steps ([#1201], [#1204], [#1202], [#1110], [#780]).
- **The same roadmap report before and after.**
  30 steps and the same 5 findings, measured on the prototype.
  The issue asks for the check to "pass"; it exits 1 today for the score-less steps, so an unchanged report is the criterion.
- **No rule is lost.**
  The ledger has at least 115 rows across its files, one per labelled passage, and each source destination it names contains a `Constraint:` label.
- **No code changes.**
  The token digest of all 194 files is identical before and after each batch.

## TDD Order

### Part 1: roadmap and history

1. **Separate "has a roadmap" from "has none" in the checker's fixtures.**
   Add `givenPackageWithoutRoadmap(pkg)` to `test/roadmap/roadmap-check.test.mjs` and move the three no-roadmap tests onto it.
   It prepares step 2, where those tests would otherwise exercise a malformed file instead of a missing one.
   Commit: `test: name the no-roadmap fixture in the roadmap checker's tests`.

2. **Read the live roadmap from its own file.**
   Red: move the fixtures up one heading level and point `givenPackage` at `roadmap.md`; add tests that a step named only by a link definition is reported as missing from the batches, and that an unparseable `roadmap.md` exits 2 both named and in a sweep.
   Green: the parser and checker changes, with the `pi-permission-system` roadmap moved in the same commit so the checker never reads a file that is not there.
   Killing mutations:
   - set `STEPS_HEADING` back to `"\n### Steps"`: the step tests fail;
   - remove the link-definition strip: the link-definition test fails (seen on the prototype);
   - make the malformed branch `continue` in a sweep: the sweep test fails;
   - read `architecture.md` again: the exit-status tests fail.

   Verify: `./scripts/roadmap-check.mjs` reports 30 steps and the same 5 findings, and `pnpm run lint` is clean.
   Commit: `refactor: read the live improvement roadmap from roadmap.md (#1217)`.

3. **Point the workflow at `roadmap.md`.**
   Every prompt and skill listed under Part 1 except the phase-table passages.
   Verify: run each changed `grep` against the real files, and check that no line still pairs the roadmap with `architecture.md`.
   Commit: `docs: point the roadmap prompts and skills at roadmap.md (#1217)`.

4. **Move the phase tables and simplify the archive.**
   Both `history/README.md` files, the two package docs, and the rest of `finish-phase.md`.
   Verify: the archive dry run above, and `pnpm run lint` after clearing the `rumdl` cache, since files moved.
   Commit: `docs: index completed phases in history/README.md (#1217)`.

Part 1 can ship by itself if Part 2 has to wait.

### Part 2: constraints and module tree

5. **Add the entry-length check, not yet wired in.**
   `findLongEntries(text)` returns each over-long line of the `text` fence under `## Module structure`, and `run()` prints it with the advice to move the text to a `Constraint:` comment or `constraints.md`.
   The script reads one fixed document and has no `--fix`, so it copies nothing from its siblings that `fallow audit` would report as a clone.
   A document without the heading or the fence is an error, not a pass.
   Tests: a line of 160 passes and 161 fails, a long line outside the fence is ignored, and a missing tree fails.
   Killing mutations: `>` to `>=` fails the 160 case; scanning the whole document fails the outside-the-fence case; returning no findings for a missing tree fails the last.
   Commit: `feat: check the length of module-tree entries (#1217)`.

6. **Settle the convention and do `logging/` as the worked example.**
   The placement table in `markdown-conventions`, `constraints.md` with its field definitions, the ledger's first file, `Constraint:` labels on the ten rules already in source, one-line entries for the nine files, and the skill's `logging` pointer.
   Commit: `refactor(pi-permission-system): label the log writer's constraints in source (#1217)`.

7. **Run batches A to E.**
   Record the token digest, dispatch the five subagents, wait for all of them, then compare the digest.
   For each batch the main session then:
   - opens every destination the ledger gives for a security rule, and one in four of the rest;
   - checks that the batch's `Constraint:` count in source matches the ledger rows that point there;
   - merges cross-module rules reported from both sides into one `constraints.md` entry;
   - writes the tree entries and repoints the skill lines naming that batch's modules.

   A wrong "already in source" claim in the sample means checking that batch in full.
   Commit per batch: `refactor(pi-permission-system): move <directories> constraints out of the module tree (#1217)`.

8. **Enforce the unenforced security rules.**
   A security rule is one whose breach lets a call run that policy would have stopped, or writes a secret.
   For each one marked "nothing yet", write a test and prove it with `mutate`, using a mutation that breaks exactly that rule.
   If the test fails against today's code, the rule is already broken: file the issue through `roadmap-fit` and record its number in the ledger.
   One candidate is known from the pilot: nothing enforces that `writeLine` is the only place a log line is written (one `appendFileSync` call in `src/` today).
   Commit per area: `test(pi-permission-system): pin <rule> (#1217)`.

9. **Turn the limit on.**
   Wire the script into `pnpm run lint` and describe it in `README.md`, then update `finish-phase.md` Step 4 and the reviewer's checklist.
   Verify: `pnpm run lint` passes, and fails after padding one entry past 160 characters.
   Commit: `build: reject over-long module-tree entries in lint (#1217)`.

10. **Close the ledger.**
    Every one of the 115 labelled passages has a row, `architecture.md` has no `Constraint:` left in its tree, and no skill line cites a tree entry for a rule.
    Commit: `docs: account for every module-tree constraint (#1217)`.

## Risks and Mitigations

- **A subagent reports a rule as already in source when it is not, and the rule is lost.**
  The ledger names the exact symbol, every security row is opened, the rest are sampled, and a miss triggers a full check of that batch.
- **An agent changes code while editing comments.**
  The token digest covers all 194 files, and the full test suite runs before each batch commit.
- **Conflicts with Phase 16.**
  Five steps are open, and each will edit `architecture.md` and its modules.
  No peer worktree exists today; run Part 1, and each batch, while none is open, and land it before one starts.
- **Open pull requests touch `architecture.md`** (#675, #1114, #1136, #1162, #1169).
  This repo reimplements adopted pull requests, so nobody has to rebase them.
- **The tree grows back.**
  The lint limit rejects a long entry, and its message says where the text goes.
- **Rules in comments drift like rules in docs.**
  They sit beside the code they bind, and a rule with a test fails when it stops being true.
  An unenforced rule that is not about security remains prose, visible in the ledger as "nothing yet".

## Open Questions

- Should the length limit cover `pi-subagents` too?
  It would need 15 entries shortened first; decide after this lands.
- Once Phase 16 closes, `roadmap.md` is the first file archived by the new recipe.
  `/finish-phase` may need a correction then.

[#601]: https://github.com/gotgenes/pi-packages/issues/601
[#607]: https://github.com/gotgenes/pi-packages/issues/607
[#780]: https://github.com/gotgenes/pi-packages/issues/780
[#893]: https://github.com/gotgenes/pi-packages/issues/893
[#894]: https://github.com/gotgenes/pi-packages/issues/894
[#942]: https://github.com/gotgenes/pi-packages/issues/942
[#1110]: https://github.com/gotgenes/pi-packages/issues/1110
[#1172]: https://github.com/gotgenes/pi-packages/issues/1172
[#1174]: https://github.com/gotgenes/pi-packages/issues/1174
[#1176]: https://github.com/gotgenes/pi-packages/issues/1176
[#1178]: https://github.com/gotgenes/pi-packages/issues/1178
[#1194]: https://github.com/gotgenes/pi-packages/issues/1194
[#1201]: https://github.com/gotgenes/pi-packages/issues/1201
[#1202]: https://github.com/gotgenes/pi-packages/issues/1202
[#1204]: https://github.com/gotgenes/pi-packages/issues/1204
