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

[#1191]: https://github.com/gotgenes/pi-packages/issues/1191
[#1196]: https://github.com/gotgenes/pi-packages/issues/1196
