---
issue: 1194
issue_title: "pi-permission-system: an agent file whose frontmatter has no closing --- loads no rules and reports nothing"
---

# Retro: #1194 — pi-permission-system: an agent file whose frontmatter has no closing --- loads no rules and reports nothing

## Stage: Planning (2026-12-19T17:30:29Z)

### Session summary

Planned the Phase 16 step that makes an agent file whose frontmatter opens with `---` and never closes fail closed with `Failed to read config: the frontmatter opened with '---' has no closing '---'`.
The plan is a `refactor:` (delimit once, three-outcome `delimitFrontmatter`), a `test:` hoist of `failClosedNotice`, the `fix(pi-permission-system)!:` branch with unit and acceptance tests, and two docs commits.
Filed [#1196] for pi-subagents' reading of the same file.

### Observations

- Operator decisions: the opener test is Pi's own `startsWith("---")` (option A), not a first-line-exactly-`---` test, accepting that a no-frontmatter body opening with a thematic break now floors; file a pi-subagents follow-up ([#1196]) rather than widen [#1191].
- Measured: Pi 1.6.1's compiled `extractFrontmatter` matches the `../pi` checkout; 0 of 465 local agent-directory Markdown files are unclosed or open with anything but exactly `---`; a spike inserting the check left the package suite green (7337 passed, 2 expected fail).
- Prior art read from published tarballs: `gray-matter` opens on `---` but not `----` and parses an unclosed block to end of file; `front-matter` requires a first line of exactly `---` and treats unclosed as none.
  Reading to end of file was rejected because it draws rules from what pi-subagents uses as the prompt.
- The Tidy-First assessor recommended the delimit-once refactor (verified the `none` early return is equivalent to Pi's `{}`), offered the `failClosedNotice` hoist (accepted), and rejected swapping the notice's other inline copies and replacing Pi's parse with `yaml.parse`.
- [#1196] carries `pkg:pi-subagents`, which has no open improvement phase, so `roadmap-fit` recorded no disposition.

#### Deferred tidyings

- `packages/pi-permission-system/test/policy/permission-manager.test.ts`: the fail-closed notice is still pasted inline in the `"policy issues"` block and the in-memory fail-closed tests.

## Stage: Implementation — TDD (2026-12-19T18:39:04Z)

### Session summary

Implemented all five plan steps as five commits, plus one docs fix for a reviewer finding: the delimit-once `refactor:`, the `failClosedNotice` hoist, the `fix(pi-permission-system)!:` that fails closed on an unclosed agent frontmatter, user docs, and the roadmap `✅`/`Landed:` marks.
The package suite went from 7337 to 7347 passing (+10: nine unit cases and one acceptance test), 2 expected fail unchanged.

### Observations

- No deviations from the plan's design or test list; the plan's `UNCLOSED_FRONTMATTER` constant was written inline, since the message has one use.
- Every named killing mutation killed exactly the predicted tests: the branch (7 unit + the acceptance test), the opener (`----` and `--- title` only), the BOM strip (the BOM + CRLF case), the closer (`----`-closed), and the closer's offset (closed-empty).
  The two closing-side pins stayed green during Red, as planned, and the mutations proved them.
- The step-2 hoist was checked by mutating the notice's producer in `permission-manager.ts`, which killed both rewired tests.
- Pre-completion reviewer: round 1 WARN, with two minor findings: the roadmap step's `Target:` line still named `frontmatterText` (fixed by the operator's choice in `docs(pi-permission-system): name delimitFrontmatter in the #1194 step's target`), and the deferred notice-string test cleanup had no issue (kept as a retro-only deferral by the operator's choice).
  Round 2 (delta) PASS.
  The reviewer's differential fuzz of `delimitFrontmatter` against Pi 1.6.1's compiled `extractFrontmatter` (about 2M random strings plus every short string) found 0 mismatches.
- Live check: not run.

[#1191]: https://github.com/gotgenes/pi-packages/issues/1191
[#1196]: https://github.com/gotgenes/pi-packages/issues/1196
