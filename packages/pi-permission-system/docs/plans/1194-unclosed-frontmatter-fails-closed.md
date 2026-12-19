---
issue: 1194
issue_title: "pi-permission-system: an agent file whose frontmatter has no closing --- loads no rules and reports nothing"
---

# An agent file whose frontmatter never closes fails closed

## Release Recommendation

**Release:** ship independently

This issue's Phase 16 roadmap step is tagged `Release: independent`, and the roadmap's `Release batches` subsection lists no batch: every step releases on its own, and each breaking step ships in its own release.

## Problem Statement

An operator writes `~/.pi/agent/agents/coder.md` with a `permission:` block that denies bash, and forgets the closing `---`:

```markdown
---
name: coder
permission:
  bash: deny

You write code.
```

When `coder` runs, its `bash: deny` never applies, no policy notice appears, and the agent inherits every global and project `allow`.

The trigger is the agent scope's read: `FilePolicyLoader`'s agent `ScopeSource` resolves `<agentsDir>/<agent>.md` for the active agent and reads it through `ConfigFileReader(parseAgentFrontmatter)` (`src/config/policy-loader.ts`).
`parseAgentFrontmatter` (`src/config/agent-frontmatter.ts`) parses with Pi's `parseFrontmatter`, which reads a file that starts with `---` and has no later line starting with `---` as having no frontmatter, returning the whole file as the body.
So `parseAgentFrontmatter` returns `{ config: {}, issues: [] }`: a valid, empty scope with no floor and no issue.
[#1127] made every other malformed agent file fail closed; this is the one shape its strictness does not reach, because the delimiting happens before any of its checks run.

## Goals

- An agent file whose frontmatter opens and never closes yields the issue `Failed to read config: the frontmatter opened with '---' has no closing '---'`, so its scope is invalid, the composed policy floors `allow` → `ask`, and the policy notice names the file ahead of the fail-closed notice.
- "Opened" is Pi's own test (operator decision): after stripping a byte order mark and normalizing CR/CRLF line endings, the text starts with `---`.
  "Closed" is Pi's own test too: a later line starts with `---`.
  Our reading of which files have frontmatter therefore stays exactly Pi's, and the one test `frontmatterText` already mirrors is the only test.
- **Breaking** (`fix(pi-permission-system)!:` with a `BREAKING CHANGE:` footer): on upgrade, with no edit, an agent file that opens `---` and never closes now floors where it loaded with no rules.
  That includes a definition with no frontmatter whose body opens with a Markdown thematic break (`---`, `----`, `--- title`) and contains no later line starting with `---`; the operator accepted that cost to keep one test aligned with Pi's.

## Non-Goals

- **pi-subagents' reading of the same file** ([#1196], filed by this planning, operator decision).
  pi-subagents runs such an agent with default fields (all built-in tools, `description` falling back to the file name) and the frontmatter lines in its system prompt; that package decides its own handling beside [#1191].
- **Changing Pi's `parseFrontmatter`.**
  It is a general utility skills and prompt templates share, and a missing closing delimiter there is arguably "no frontmatter" by design.
- **A stricter opener** (first line exactly `---`, trailing whitespace trimmed).
  Considered and declined at the planning gate: it would add a second opener test used only for the unclosed case, since a *closed* `----` block is still frontmatter to Pi.
- **Reading an unclosed block to the end of the file as YAML** (`gray-matter`'s behavior).
  It would draw rules from text pi-subagents treats as the agent's prompt.
- **Replacing Pi's parse with a direct `yaml.parse` of the delimited text.**
  Reading the values through Pi keeps the package reading the file exactly as pi-subagents does; the double delimit stays.
- **The other inline copies of the fail-closed notice** in `test/policy/permission-manager.test.ts` (the `"policy issues"` block and the in-memory tests): left for an improvement round.

## Background

- `src/config/agent-frontmatter.ts` holds `parseAgentFrontmatter(markdown): UnifiedConfigLoadResult` (exported; one `src/` importer, `policy-loader.ts`, plus its test) and three private helpers:
  - `yamlMarkersInPermissionBlock(markdown, permission)`: the [#1127] tag/anchor/alias guard, which re-delimits the markdown via `frontmatterText` and returns `[]` on `null`, a branch that cannot be reached once Pi's parse returned a `permission` key.
  - `isSamePolicy` / `haveSameKeyOrder`: unchanged.
  - `frontmatterText(markdown): string | null`: mirrors Pi's `extractFrontmatter` (BOM stripped, `\r\n?` → `\n`, `startsWith("---")`, `indexOf("\n---", 3)`, `slice(4, end)`), collapsing "no opener" and "opened, never closed" into one `null`.
- `unreadableConfig(error: unknown)` (`src/config/config-loader.ts`, already imported) renders `Failed to read config: ${message}`, stringifying a non-`Error`.
- `ScopeSource.scope` (`src/config/policy-loader.ts`) marks a scope `invalid` on any issue and, for an agent scope (`issuesReportedElsewhere: false`), carries the issues; `getPolicyIssues` names the file with each and appends the fail-closed notice.
  No file outside `agent-frontmatter.ts` changes in `src/`.
- Pi's `parseFrontmatter`, verified in the pinned `@earendil-works/pi-coding-agent` 1.6.1 (`dist/utils/frontmatter.js`) and identical in the `../pi` checkout's `packages/coding-agent/src/utils/frontmatter.ts`: `extractFrontmatter` returns `yamlString: null` both when the text does not start with `---` and when no `\n---` follows, and `parseFrontmatter` returns `{}` for a `null` or empty `yamlString`.
- The package skill's Upstream assumptions table names `frontmatterText` in its `parseFrontmatter` row; the rename in step 1 updates it.

## Design Overview

### Reproduction

Measured at planning time with a Node script importing the pinned `parseFrontmatter` and applying both candidate opener tests; every shape reads `{}` from Pi today:

| Shape                               | Pi's frontmatter | Floors after this change |
| ----------------------------------- | ---------------- | ------------------------ |
| the issue's `coder.md` (unclosed)   | `{}`             | yes                      |
| `---` then a body (thematic break)  | `{}`             | yes                      |
| `----` then a body                  | `{}`             | yes                      |
| `---` (trailing space) then a block | `{}`             | yes                      |
| `--- title` then a body             | `{}`             | yes                      |
| a file that is only `---\n`         | `{}`             | yes                      |
| no `---` at all                     | `{}`             | no                       |
| `---\n---\nbody` (closed, empty)    | `{}`             | no                       |

A scan of the 465 Markdown files under an `agents/` directory in `~/.pi` and `~/development/pi` (excluding `node_modules`) found 0 unclosed and 0 whose first line is anything but exactly `---` (measured).
A spike inserting the check into `parseAgentFrontmatter` left the package suite green: 195 files, 7337 passed, 2 expected fail (measured), so no existing fixture relies on the unclosed reading.

### Shape

The delimiter distinguishes Pi's three outcomes rather than collapsing two into `null`:

```typescript
/** The frontmatter of an agent definition, delimited as Pi's `parseFrontmatter` delimits it. */
type DelimitedFrontmatter =
  | { kind: "none" } // the text does not open with `---`
  | { kind: "unclosed" } // it opens with `---`, and no later line opens with `---`
  | { kind: "closed"; yaml: string }; // the text between the delimiters

function delimitFrontmatter(markdown: string): DelimitedFrontmatter;
```

`parseAgentFrontmatter` delimits once, ahead of Pi's parse:

```typescript
const block = delimitFrontmatter(markdown);
if (block.kind === "unclosed") return unreadableConfig(UNCLOSED_FRONTMATTER);
if (block.kind === "none") return { config: {}, issues: [] };
// … Pi's parseFrontmatter, the permission-key check, unchanged …
const markers = yamlMarkersInPermissionBlock(block.yaml, record.permission);
```

`UNCLOSED_FRONTMATTER` is the message `the frontmatter opened with '---' has no closing '---'`, so the issue reads `Failed to read config: the frontmatter opened with '---' has no closing '---'`.
The `none` early return is behavior-preserving: Pi returns `{}` for that case, which has no `permission` key, so today's path ends at the same `{ config: {}, issues: [] }`.
After both early returns TypeScript narrows `block` to `closed`, so the guard receives the text and loses its unreachable `null` branch.
A closed but empty block (`---\n---`) still goes through Pi's parse and reads `{}`.

### Edge cases stated as behavior

- A body that opens with a thematic break and never has a later `---` line floors (step 3, the `----` and thematic-break tests).
- A file that is only the opener floors (step 3).
- BOM + CRLF and CR-only line endings are normalized before both tests (step 3).
- An opener closed by a line that merely *starts* with `---` (`----`, `--- end`) is closed, as Pi reads it, and its block loads (step 3).
- A closed empty block reads as no rules, not as unclosed (step 3; the `indexOf(…, 3)` offset is what finds it).

## Module-Level Changes

- `packages/pi-permission-system/src/config/agent-frontmatter.ts`: `frontmatterText` → `delimitFrontmatter` returning `DelimitedFrontmatter` (step 1); `parseAgentFrontmatter` delimits once and hands `block.yaml` to `yamlMarkersInPermissionBlock`, whose first parameter becomes the frontmatter text and whose `null` branch goes (step 1); the `unclosed` branch returns `unreadableConfig` (step 3).
  Update `parseAgentFrontmatter`'s JSDoc to name an unclosed block as a read failure (step 3), and the delimiter's and guard's JSDoc in step 1.
- `packages/pi-permission-system/test/config/agent-frontmatter.test.ts`: a new `describe("an unclosed frontmatter")` (step 3).
- `packages/pi-permission-system/test/policy/permission-manager.test.ts`: `failClosedNotice` hoisted from `describe("over real files")` to their shared parent `describe("an invalid non-global scope fails closed")` and used by the two existing `"over an agent definition file"` tests (step 2); one acceptance test there (step 3).
- `packages/pi-permission-system/README.md`: a new `### The major after 53.x — an agent file whose frontmatter never closes fails closed` Upgrading entry above the 52.x one (step 4).
- `packages/pi-permission-system/docs/configuration.md`: line 87 (Merge precedence) and line 1596 (Frontmatter Format) name an unclosed frontmatter among the shapes that fail closed (step 4).
- `packages/pi-permission-system/docs/troubleshooting.md`: the "Per-agent override not applied" row's cause names an unclosed frontmatter (step 4).
- `packages/pi-permission-system/docs/architecture/architecture.md`: the `agent-frontmatter.ts` module-tree entry (line 953) names the unclosed read failure and the delimiter; this issue's roadmap step heading and its Mermaid node `S1194` gain `✅`, and the step gains a `Landed:` note (step 5).
- `.pi/skills/package-pi-permission-system/SKILL.md`: the Configuration bullet listing what marks an agent scope invalid gains an unclosed frontmatter; the Upstream assumptions `parseFrontmatter` row names `delimitFrontmatter` instead of `frontmatterText` (step 5).

Predicted unchanged, with the claim each rests on:

- `src/config/policy-loader.ts`, `src/config/config-file-reader.ts`, `src/config/config-loader.ts`: any issue already marks the scope invalid and an agent scope already carries its issues.
- `test/config/policy-loader.test.ts`: every agent fixture there either has no `---` opener or a closing line (grep and the spike's green run).
- `test/helpers/manager-harness.ts`: writes caller-supplied content; no unclosed fixture reaches it (spike).
- `docs/guides/permission-frontmatter-for-subagent-extensions.md`: says nothing about delimiting (grep for `delimit`, `closing`).

## Test Impact Analysis

- Step 1 is a pure refactor: the existing `agent-frontmatter.test.ts` suite pins it, notably the BOM/CRLF and CR-only tag tests (the guard must still read the text Pi parsed) and "reads a file with no frontmatter as empty" (the `none` early return).
- Step 3's unit tests live in `agent-frontmatter.test.ts`, which calls `parseAgentFrontmatter` directly with no mocks; the acceptance test runs the real `FilePolicyLoader` over a real file through `createManagerFromPaths`, so it pins the scope wiring the unit tests cannot see.
- No existing test becomes redundant or changes expectation (spike: suite green with the check in place).

## Invariants at risk

[#1127]'s `Outcome:`/`Landed:` bullets, each with the test that pins it:

- A YAML tag, anchor, or alias inside the block is an issue, read over the text Pi parsed, including BOM/CRLF and CR-only files: `agent-frontmatter.test.ts` "finds a YAML tag in a file with a byte order mark and CRLF line endings" and "… with CR line endings".
  Step 1 moves where that text is delimited; these two tests are its check.
- A `permission` key spelled another way, shadowing or standing in for the literal one, counts every marker: the "rejects a permission key written as an alias…", "rejects an alias key that shadows…", and "rejects a binary key that shadows…" tests, untouched by this change.
- An agent scope names its file with each issue ahead of the fail-closed notice: `permission-manager.test.ts` "floors and names the file when its frontmatter is not valid YAML", which runs the real loader over a real file.

The constituency is the operator writing agent files: the change only adds an issue for a shape that produced none, so no file that loads today with rules loses them.

## TDD Order

1. **Refactor: delimit an agent's frontmatter once.**
   Rename `frontmatterText` to `delimitFrontmatter` returning `DelimitedFrontmatter`; call it first in `parseAgentFrontmatter` with a single early return for anything but `closed` (`if (block.kind !== "closed") return { config: {}, issues: [] };`), and pass `block.yaml` to `yamlMarkersInPermissionBlock`, dropping its `null` branch.
   Update both helpers' JSDoc.
   Prepares: step 3's behavior change becomes one branch split, with no return-type change or guard rewiring in the commit that changes behavior.
   Verify: `pnpm --filter @gotgenes/pi-permission-system exec vitest run test/config/agent-frontmatter.test.ts test/config/policy-loader.test.ts && pnpm --filter @gotgenes/pi-permission-system run check`.
   No new tests; the existing suite is the pin.
   Commit: `refactor(pi-permission-system): delimit an agent's frontmatter once`.
2. **Test: share the fail-closed notice across the agent-file tests.**
   Hoist `failClosedNotice(named)` from `describe("over real files")` to the parent `describe("an invalid non-global scope fails closed")`, and replace the inline notice string in the two `"over an agent definition file"` tests with `failClosedNotice("agent")`.
   Prepares: step 3's acceptance test would otherwise paste the notice a third time in that block.
   Commit: `test(pi-permission-system): share the fail-closed notice across the agent-file tests`.
3. **Fix: fail closed on an agent file whose frontmatter never closes.**
   - Acceptance, in `permission-manager.test.ts` `"over an agent definition file"`: `it("floors and names the file when its frontmatter never closes")`, with `managerWithAgent({ bash: { "*": "allow" } }, <the issue's coder.md>)`, asserts `checkTool(manager, "bash", { command: "git status" }, "coder")` is `state: "ask"`, `ruleFloor: "fail-closed"`, and `getPolicyIssues("coder")` is exactly `` [`'${agentFile}': Failed to read config: the frontmatter opened with '---' has no closing '---'`, failClosedNotice("agent")] ``.
   - Unit, a new `describe("an unclosed frontmatter")` in `agent-frontmatter.test.ts`, each `toStrictEqual`: `{ config: {}, issues: ["Failed to read config: the frontmatter opened with '---' has no closing '---'"] }` for the issue's `coder.md`; a thematic-break body `"---\n\nYou write code.\n"`; a `"----\n\nYou write code.\n"` body; `"--- title\nYou write code.\n"`; a file that is only `"---\n"`; a BOM + CRLF file `"\uFEFF---\r\nname: coder\r\npermission:\r\n  bash: deny\r\n"`; a CR-only file `"---\rpermission:\r  bash: deny\r"`.
   - Unit, the closing side, same `describe`: `"---\npermission:\n  bash: deny\n----\nbody\n"` loads `{ config: { permission: { bash: "deny" } }, issues: [] }` (a line starting with `---` closes the block, as Pi reads it), and `"---\n---\nbody\n"` reads `{ config: {}, issues: [] }`.
   - Green: split step 1's early return into `if (block.kind === "unclosed") return unreadableConfig("the frontmatter opened with '---' has no closing '---'");` ahead of `if (block.kind === "none") return { config: {}, issues: [] };`; update `parseAgentFrontmatter`'s JSDoc.
   - Killing mutations, one per class:
     - The branch: change `block.kind === "unclosed"` to `false` in `parseAgentFrontmatter`; kills the acceptance test and every unclosed unit test.
     - The opener: in `delimitFrontmatter`, replace `normalized.startsWith("---")` with `normalized.split("\n", 1)[0] === "---"`; kills the `----` and `--- title` tests only.
     - The normalization: drop `.replace(/^\uFEFF/, "")` from `delimitFrontmatter`; kills the BOM + CRLF unclosed test (and the existing BOM tests).
     - The closer: replace `indexOf("\n---", 3)` with `indexOf("\n---\n", 3)`; kills the `----`-closed test.
     - The closer's offset: replace `indexOf("\n---", 3)` with `indexOf("\n---", 4)`; kills the closed-empty test.
   - Verify: the two test files, then the full package suite, then `pnpm --filter @gotgenes/pi-permission-system run check`.
   - Commit: `fix(pi-permission-system)!: fail closed on an agent file whose frontmatter never closes`, with the footer `BREAKING CHANGE: an agent definition file that opens with '---' and has no later line starting with '---' now makes the agent's scope invalid and floors 'allow' to 'ask', where it loaded with no rules; that includes a file with no frontmatter whose body opens with a Markdown thematic break.`
4. **Docs: document that an unclosed agent frontmatter fails closed.**
   README Upgrading entry (the shape, the thematic-break consequence, the fix: add the closing `---` or remove the opening line), `docs/configuration.md` lines 87 and 1596, and the `docs/troubleshooting.md` row.
   Commit: `docs(pi-permission-system): document that an unclosed agent frontmatter fails closed`.
5. **Docs: mark the roadmap step landed.**
   `architecture.md`: the `agent-frontmatter.ts` entry, `✅` on this issue's roadmap heading and Mermaid node `S1194`, and a `Landed:` note; the package skill's Configuration bullet and Upstream assumptions row.
   Commit: `docs(pi-permission-system): mark #1194 landed`.

## Risks and Mitigations

- **A legitimate definition with no frontmatter and a leading thematic break now floors.**
  Measured frequency on this machine is zero of 465; the notice names the file and the problem, and the README entry gives both fixes.
  The operator accepted this cost for one Pi-aligned opener test.
- **Pi changes its delimiting.**
  The Upstream assumptions row already watches `frontmatter.ts`; a divergence would make the `none` early return or the unclosed check disagree with Pi's parse.
  The row's rename in step 5 keeps it pointing at the live symbol.
- **The `none` early return skips Pi's parse.**
  Verified equivalent against the pinned 1.6.1 compiled source: Pi returns `{}` for a text not opening with `---`, so no `permission` key could be found.

## Open Questions

None.

[#1127]: https://github.com/gotgenes/pi-packages/issues/1127
[#1191]: https://github.com/gotgenes/pi-packages/issues/1191
[#1196]: https://github.com/gotgenes/pi-packages/issues/1196
