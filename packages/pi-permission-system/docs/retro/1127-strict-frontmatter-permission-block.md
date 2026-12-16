---
issue: 1127
issue_title: "pi-permission-system: validate an agent's frontmatter permission block strictly"
---

# Retro: #1127 — pi-permission-system: validate an agent's frontmatter permission block strictly

## Stage: Planning (2026-12-15T15:57:31Z)

### Session summary

Planned strict validation of an agent's frontmatter `permission:` block (ADR 0016 K3), with [#1147] folded in and the roadmap's locator/reader ride-along, as a nine-step TDD order: four preparatory steps, one `fix:`, three `fix!:`, and one `docs:`.
The operator chose at the gate to switch agent-frontmatter parsing to Pi's `parseFrontmatter` (real YAML) instead of validating the hand-rolled `parseSimpleYamlMap` output.
Filed [#1191] against pi-subagents (one unparseable agent file stops every custom agent loading; measured with a disposable test).

### Observations

- The gate's deciding evidence was a two-parser probe over the same inputs.
  The line splitter misreads the docs' own "locked" example (`"*": deny # comment` becomes `"deny # comment"`, so the documented lock enforces nothing today), the documented `exa:*` MCP pattern, and flow maps.
  It also accepts an indentation slip (`permission:` then `bash: deny` at column 0) as a valid empty block, which real YAML reads as `null`, which the schema rejects.
- Options put to the operator: (a) strict over the simple parser, (b) Pi's `parseFrontmatter` then strict (chosen), (c) (a) now with (b) as a follow-up.
- `parseFrontmatter` is not new: Pi `ce7e73b50` (2026-01-15), first released in v0.47.0, exported in 1.0.0, so the `>=1.0.0` peer floor stands.
  The only other frontmatter parse in our packages is pi-subagents', which already uses it.
- The Tidy-First assessor reshaped the ride-along: the reader is the existing `ConfigFileSource` port, and agent scopes get a private `ConfigFileReader(parseAgentFrontmatter)` once `ConfigFileReader` takes its parser.
  That removes the two sources' caching difference instead of bridging it, and it makes the EISDIR issue (step 5) fall out of `unreadableConfig`.
- The assessor found two breakages the design summary missed: `managerWith`'s agent fixture writes an empty `bash:` key (real YAML reads `null`, which floors under strict validation; step 1 fixes it), and the `"*"` row of `config-schema.test.ts`'s pattern-map table.
  It also found a compile break in `universalFallbackOf` after the `"*"` narrowing (`Object.hasOwn` does not narrow out `undefined`), checked with an in-memory `tsc` run.
- Per-issue messages for an agent scope travel on a new `ScopeConfig.issues`, carried only by agent scopes; config scopes keep withholding theirs so [#953]'s single-report invariant holds.
- The phase metric row (`normalizeFlatPermissionValue` in `policy-loader.ts`) reads 0 from step 3, before strict validation lands.
- The roadmap-fit check for [#1191] exited at Step 1: pi-subagents has no open improvement phase.

#### Deferred tidyings

- `test/config/policy-loader.test.ts`: the two agent `describe` blocks ("agent scope", "agent frontmatter") could merge into one nested tree.

## Stage: Implementation — TDD (2026-12-16T05:37:47Z)

### Session summary

All nine planned TDD steps landed as planned (one `test:`, three `refactor:`, one `fix:`, three `fix!:`, one `docs:`), then seven review-driven rounds hardened the new frontmatter guard (five `fix:`, one `test:`, one `build:`, five `docs:`).
Agent frontmatter is now YAML read with Pi's `parseFrontmatter`, its `permission:` block is validated against the config schema, a malformed block or unparseable frontmatter fails the agent scope closed with `'<file>': <issue>` notices, and a pattern map under the universal `"*"` is rejected ([#1147]).
Test blocks: +22 net (`agent-frontmatter.test.ts` +29 new, `yaml-frontmatter.test.ts` −16 removed, small changes elsewhere), counted as `it`/`test` declarations in the changed files.

### Observations

- The plan's steps fit the tree as written; the predicted `"*"` map message held (`Invalid config value at 'permission.*': Invalid input`).
- Step 4 relocated the agent read into `ConfigFileReader`, which changed an absent agent file from `{}` to `{ permission: undefined }`; every assertion was `toEqual`, so nothing broke.
- Deviation: `docs/troubleshooting.md`'s "Per-agent override not applied" row was rewritten (not in Module-Level Changes); `docs/configuration.md`'s heading became "Frontmatter Format" (no inbound anchor links existed).
- Deviation, from review: `yaml` became a direct dependency, pinned exactly to Pi's `2.9.0` (operator decision; recorded here, not in the plan).
  YAML strips a tag or anchor from the value it returns, so an unquoted `!important: allow` as a surface's only pattern read as `bash: allow` with no issue; the guard reads the block's syntax tree with `parseDocument` and fails closed on any tag, anchor, or alias inside `permission:`.
- The guard took five rounds to close because each fix named one more spelling of a shadowing `permission` key (alias key alone, alias after a literal key, `!!binary` key).
  The round-5 operator decision replaced spelling checks with an outcome check: the tree's node is inspected only when its value equals the `permission` value Pi's parse returned, key order included (round 6 found `isDeepStrictEqual` ignores key order, and order is policy since the last match wins).
  Lesson: when a guard re-derives which input another parser chose, compare against that parser's output instead of re-implementing its selection rules.
- Accepted by the operator, not fixed: a frontmatter with no closing `---` loads no rules and raises no issue (pre-existing; pi-subagents reads it the same way); an explicit core tag is reported by its resolved name (`tag:yaml.org,2002:str`, not `!!str`); a literal block whose value, order included, equals a shadowing tagged block's stripped value loads that value (nothing beyond what was written literally).
- Not flagged: `!!omap`/`!!pairs`/`!!set` roots hide the block from Pi's frontmatter and load no rules (pre-existing, consistent with Pi); JS orders integer-like pattern keys ascending in any block, as `JSON.parse` does for config files.
- `yaml` writes a `YAMLWarning` to stderr for an ambiguous alias or unresolved tag during tests; expected (plan's Risks).
- Process slip: one mutation script and one probe bound package paths to a shell variable and `cd`'d into the package, which the permission gate denied; reruns used full paths.
- Pre-completion reviewer: round 1 WARN (tag/anchor widening, quoting docs, BOM/CRLF test, unclosed `---`), rounds 2–6 WARN (alias key, `yaml` version split, alias shadow, over-rejection, `!!binary` shadow, key order), round 7 PASS.

[#953]: https://github.com/gotgenes/pi-packages/issues/953
[#1147]: https://github.com/gotgenes/pi-packages/issues/1147
[#1191]: https://github.com/gotgenes/pi-packages/issues/1191
