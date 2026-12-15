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

[#953]: https://github.com/gotgenes/pi-packages/issues/953
[#1147]: https://github.com/gotgenes/pi-packages/issues/1147
[#1191]: https://github.com/gotgenes/pi-packages/issues/1191
