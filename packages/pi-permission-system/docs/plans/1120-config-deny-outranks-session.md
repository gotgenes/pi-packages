---
issue: 1120
issue_title: "pi-permission-system: a config deny outranks the session layer, and session suggestions say when they cover one"
---

# A config deny outranks the session layer

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap step for this issue carries `Release: independent` and belongs to no batch.
The change is breaking (`fix!:`), and the README's policy is that each breaking change ships in its own release.

## Problem Statement

Session rules are appended after every config rule (`[...composedRules, ...sessionRules]` in `PermissionManager.check`), and the last match wins.
So a session `allow` beats a config `deny` whenever its pattern happens to cover the denied value.
With config `bash: { "*": "ask", "systemctl restart trader": "deny" }`, the agent runs `systemctl restart nginx`, and the prompt offers `Yes, allow bash "systemctl restart *" for this session`.
If the human takes it, a later `systemctl restart trader` is allowed, with `origin: session`.
The over-broad pattern is the package's own suggestion: `suggestBashPattern` turns `systemctl restart nginx` into `systemctl restart *` and `rm -rf build` into `rm *`.
ADR 0016 §7 decides both halves: a config `deny` outranks the session layer, and a session suggestion says when it would cover one.

## Goals

- `PermissionManager.check` resolves the composed rules first, and a `deny` there is final; otherwise session rules apply as today.
  This holds for every intent kind `check` dispatches (`tool`, `path-values`, `bash-command`).
  It reaches every caller of `check`, because the gates, `LocalPermissionsService`, and `ResolverServingPolicy` all go through `PermissionResolver.resolve`.
- **Breaking:** a session `allow` that overrode a config `deny` no longer does.
  The fix commit is `fix(pi-permission-system)!:` with a `BREAKING CHANGE:` footer.
- On the `bash` surface, before a session pattern is offered, each reachable config `deny` pattern on the surface is probed as a value against the suggestion.
  When one is covered, the session option grants the exact command, and its label names the covered deny(s).
  This applies to a single asking unit and to each unit of a chain.
- Design principle 3 in `docs/architecture/architecture.md` is amended: session rules rank below every config `deny`.

## Non-Goals

- **Path-family suggestions**: the four path gates, the per-tool gate's path branch, and the authorizer's directional labels ([#1172], a new Phase 16 step after this one).
- **MCP suggestions** ([#1173], deferred with the one-MCP-call-identity group [#1014]).
  `check.target` is the candidate the winning rule matched, not the call's exact target, and a one-value probe misses an MCP call's other spellings.
  Precedence still protects MCP denies.
- **Narrowed chain asks** ([#1174], a new Phase 16 step after this one).
  `narrowAsk` (`src/authority/ask-narrowing.ts`) rebuilds the remaining units' patterns from command text, on a node that may not hold the child's rules.
  It keeps its pre-change suggestion here: it passes an explicit "no covered denies" lookup that names [#1174].
- **An editable session pattern.**
  That is [#1123] (it also closes [#604]).
  Until it lands, the broad pattern is not offered when it would cover a deny (operator decision).
  The exact command is offered, and the label names the deny.
- **Suspending a specific deny, and marking a session allow a deny shadows** ([#1103]; ADR 0016 §8).
- **Unrestricted mode** ([#1119]).
  This plan only corrects that step's roadmap `Target:`.
  Unrestricted cannot be "a final rule after the session layer" once a config deny is checked first, so it has to bypass the pre-check.
- **A dedicated `floor` key** (comment 1's proposal on [#799]).
  ADR 0016 declined it: it protects only the rules sorted into it.
- `evaluateMostRestrictive` (`src/policy/rule.ts`) has no `src/` caller.
  It is dead code this change does not touch.
- Sibling defects in the same suggestion module, each with its own issue: [#1063] (a grant for an interpreter covers its `-c` forms) and [#1065] (a non-breaking space fuses a wrapper to its command).

## Background

- `PermissionManager.check` (`src/policy/permission-manager.ts`) builds `fullRules` and dispatches three intent kinds.
  All three reach the module-private `evaluateCheck`, the `tool` and `path-values` branches through its thin wrapper `buildCheckResult`, and `evaluateCheck` calls `evaluateAnyValue(surface, values, fullRules, flavor)` (`src/policy/rule.ts`).
  `evaluate` is reached on the check path only through `evaluateAnyValue`'s no-match fallback.
  Comment 1 on [#799] found three resolvers (`evaluate`, `evaluateAnyValue`, `evaluateFirst`) at v27; they have since collapsed into one.
  So the issue's "a `check` test per resolver" becomes, verified by `grep`, a `check` test per intent kind, since each kind takes a different route into the one evaluator.
- `composedRules` is `synthesizeDefaults` + `synthesizeBaseline` + the config band (`src/policy/synthesize.ts`), floored `allow`→`ask` when a scope is invalid.
  The built-in universal default is `ask`, so a `default`-layer `deny` always comes from a policy file's `"*"`, and the baseline emits only `allow` rules.
  So "a deny in the composed rules" and "a config deny" name the same set.
- `isSurfaceFullyDenied` / `probeValuesForSurface` (`rule.ts`) probe each configured pattern, home-expanded, as a representative value through `evaluate`, which honors last-match-wins shadowing.
  The new suggestion probe uses the same technique, as ADR 0016 §7 prescribes.
- Session suggestions for a value-shaped gate are built in `src/handlers/gates/tool.ts` (`valueSessionOption`, `suggestValueSessionPattern`) from `src/presentation/pattern-suggest.ts`.
  The label travels as `promptDetails.sessionLabel` (forwarded asks included), and `LocalUserAuthorizer.buildRequestOptions` uses it for every non-path ask.
- Zones (`pnpm --silent fallow guard`): `presentation/` may not import `policy/`, so the covered-deny lookup reaches `pattern-suggest.ts` as a function parameter.
  `handlers/` may import `policy/` and `presentation/`.
- The package skill: "Wildcard matching must be explicit and tested — silent over-matching is a permission bypass."
  An exact command has no escape for `*` or `?` (`wildcard-matcher.ts` turns `*` into `.*` and `?` into `.`), so an "exact" pattern holding either is still a glob.
- ADR 0001: a trusted project may loosen a global deny.
  That happens inside the config band, before the session layer is consulted, so this change leaves it alone.

## Design Overview

### Part 1: precedence

A pure function in `rule.ts` owns the one precedence rule:

```typescript
/**
 * Evaluate `values` against the composed rules, then the session layer: a
 * `deny` the composed rules resolve to is final, and only otherwise do
 * session rules take part, last-match-wins as before.
 */
export function evaluateWithSessionLayer(
  surface: string,
  values: string[],
  composedRules: Ruleset,
  sessionRules: Ruleset,
  flavor: PathFlavor,
): { rule: Rule; value: string } {
  const composed = evaluateAnyValue(surface, values, composedRules, flavor);
  if (composed.rule.action === "deny" || sessionRules.length === 0) {
    return composed;
  }
  return evaluateAnyValue(surface, values, [...composedRules, ...sessionRules], flavor);
}
```

The short-circuit on an empty session layer is behavior-neutral: it returns what the concatenation would have.
After the preparatory refactor (TDD step 2), `check` holds a local `resolveMatch(surface, values)` closure.
The fix swaps that closure's body from `evaluateAnyValue` over the concatenation to `evaluateWithSessionLayer`, and `fullRules` disappears.
The result shape is unchanged, so three behaviors keep working: `matchedSpelling` (the `bash-command` branch compares `matchedValue` with `values[0]`), the MCP `target` rewrite, and the `origin`/`source` derivation.
When the composed deny wins, the check result is byte-identical to the no-session-rules result: the config rule's `origin`, `matchedPattern`, and `source`.

Edge cases, each stated as behavior and each tested in step 3:

- A universal `"*": "deny"` (`default` layer, file-stamped) is final against a session rule.
- A fail-closed floored rule (`allow` rewritten to `ask`) is not a deny, so a session `allow` still wins over it, as today.
- A `bash-command` intent whose deny matches a spelling while the session rule matches the typed text resolves `deny`, reported under `matchedSpelling`.
- With a config `ask` and a session `allow`, the session rule still wins, `origin: { layer: "session", grantedBy }` (the [#1124] attribution).
- On a serving node, a whole-session grant does not override the serving node's own config deny (`ResolverServingPolicy`, over a real manager).

### Part 2: deny-aware bash suggestions

The probe is a pure function in `rule.ts`:

```typescript
/**
 * The config `deny` patterns on `surface` that a session `pattern` would
 * cover: each deny rule's pattern, home-expanded and taken as a value, that
 * `pattern` matches and that the composed rules still resolve to `deny`
 * (so a deny a later allow shadows is not reported). In rule order, deduped.
 */
export function denyPatternsCoveredBy(
  surface: string,
  pattern: string,
  rules: Ruleset,
  flavor: PathFlavor,
): string[];
```

It does not reuse `probeValuesForSurface`.
That helper adds `"*"` and collapses the patterns into a `Set`, which loses each rule's identity and action, and the label needs the deny's pattern as written.
The two share only the home-expansion step: a private `probeValueOf(rule)` extracted from `probeValuesForSurface`, which carries the rationale for expanding the pattern side.

`PermissionManager.denyPatternsCoveredBy(surface, pattern, agentName?)` runs the probe over `resolvePermissions(agentName).composedRules`.
It joins `ScopedPermissionManager`, and `PermissionResolver` delegates it, as it does `isToolFullyDenied`.

The gate's view is a narrow role owned by its consumer, in `src/handlers/gates/tool.ts`:

```typescript
/** What the per-tool gate needs to make a session suggestion deny-aware. */
export interface DenyCoverage {
  denyPatternsCoveredBy(surface: string, pattern: string, agentName?: string): readonly string[];
}
```

`PermissionResolver` satisfies it structurally.
`index.ts` passes the same resolver into `ToolCallGatePipeline`'s options bag as `denyCoverage`, and the pipeline hands it to `describeToolGate`'s options bag.
The consumer's call site in `tool.ts` binds surface and agent once and tells the suggestion module what to use:

```typescript
const coveredDenies: CoveredDenies = (pattern) =>
  denyCoverage?.denyPatternsCoveredBy("bash", pattern, tcc.agentName ?? undefined) ?? [];
const suggestion = suggestBashSessionPattern(command, coveredDenies);
```

`pattern-suggest.ts` stays policy-free:

```typescript
/** The config deny patterns a session pattern would cover, on one surface. */
export type CoveredDenies = (pattern: string) => readonly string[];

/** For a caller that cannot see the policy (a narrowed ask, #1174). */
export const NO_COVERED_DENIES: CoveredDenies = () => [];

export function suggestBashSessionPattern(command: string, coveredDenies: CoveredDenies): SessionApprovalSuggestion;
export function suggestBashChainSessionPatterns(commands: readonly string[], coveredDenies: CoveredDenies): SessionPatternsSuggestion;
```

Per unit, the broad `suggestBashPattern(command)` is probed.
If it covers any deny, that unit's pattern becomes `exactBashCommand(command)`: the comment-stripped text the matcher's `normalizeBashCommand` also uses, extracted in step 7 so a recorded rule matches the unit again.
The covered patterns are collected for the label.
The label is the existing `buildLabel` output plus `(config denies "<p1>", "<p2>")`, the denies deduped in first-seen order:

```text
Yes, allow bash "systemctl restart nginx" for this session (config denies "systemctl restart trader")
Yes, allow bash "git status *", "rm -rf build" for this session (config denies "rm -rf /srv/*")
```

Edge cases, each stated as behavior and each tested in step 8:

- The broad pattern covers nothing, so the suggestion and label are unchanged from today.
- The exact form equals the broad form (a single token, or an unproven wrapper whose pattern is already the whole command), so the pattern is unchanged and the label still names the deny.
- The exact command holds a `*` (`rm -rf build/*`), so the exact pattern is still a glob and may itself cover the deny; the label names the deny either way.
- In a chain, only the unit whose broad pattern covers a deny falls back to exact; patterns are deduped after the per-unit choice.
- A deny a later config `allow` shadows is not reported (the probe's `evaluate` check).
- A wildcard-led deny (`* --force *`) is missed, an accepted residual of ADR 0016.

### How the probe numbers were produced

The covered/missed table below was **measured** at planning time with a disposable Vitest test (since deleted), running the real `suggestBashPattern` and `wildcardMatch`:

| Command                        | Suggestion                 | Deny                            | Covered |
| ------------------------------ | -------------------------- | ------------------------------- | ------- |
| `systemctl restart nginx`      | `systemctl restart *`      | `systemctl restart trader`      | yes     |
| `rm -rf build`                 | `rm *`                     | `rm -rf /srv/*`                 | yes     |
| `git push origin main`         | `git push *`               | `git push --force *`            | yes     |
| `docker rm web`                | `docker rm *`              | `docker rm db`                  | yes     |
| `sudo systemctl restart nginx` | `sudo systemctl restart *` | `sudo systemctl restart trader` | yes     |
| `git push origin main`         | `git push *`               | `* --force *`                   | no      |
| `npm run build`                | `npm run build*`           | `npm publish`                   | no      |

The Part 1 breakage count was also **measured**: a spike of the precedence change, run against the full suite and reverted, failed exactly 7 tests, all in `test/policy/permission-manager.test.ts` (listed in Test Impact Analysis).

### Forwarded asks

The suggestion is made where the gate runs, which for a forwarded ask is the child, so it probes the child's denies.
A whole-session grant recorded on the serving node is still bounded by the serving node's own config denies (Part 1), so nothing is allowed that should not be.
The label then names the child's denies rather than the parent's, an accepted residual stated in Risks.

### Design-review notes

- `DenyCoverage` is a one-method role owned by its consumer.
  `ScopedPermissionResolver` stays single-method (`resolve`), which keeps the [#478] false-green guard.
- No relay: the agent name is already on `tcc`, and the surface is bound at the one call site.
- The pipeline's coverage is an optional options-bag key, so an omitted key means "no covered denies".
  That is safe: Part 1 already makes a covered deny final, so a missing wiring costs label accuracy, never a bypass.
  A composition-root test pins the `index.ts` wiring (step 9).
- New edges: `handlers/gates/tool.ts` → `presentation/pattern-suggest.ts` and `policy/permission-manager.ts` → `rule.ts` already exist.
  `index.ts` imports both zones today.
  No new cross-zone edge.

## Module-Level Changes

- `src/policy/rule.ts`: add `evaluateWithSessionLayer` and `denyPatternsCoveredBy`; extract the private `probeValueOf` from `probeValuesForSurface`.
- `src/policy/permission-manager.ts`:
  - `evaluateCheck` takes the evaluated `{ rule, value }`, and `buildCheckResult` is folded into it (step 2);
  - `check` resolves through `evaluateWithSessionLayer` (step 3);
  - add `denyPatternsCoveredBy(surface, pattern, agentName?)` and add it to `ScopedPermissionManager` (step 9).
- `src/policy/permission-resolver.ts`: `PermissionResolver.denyPatternsCoveredBy` delegates (step 9).
- `src/presentation/pattern-suggest.ts`:
  - extract the private `exactBashCommand` (step 7);
  - add `CoveredDenies`, `NO_COVERED_DENIES`, and `suggestBashSessionPattern`;
  - `suggestBashChainSessionPatterns` takes `coveredDenies`;
  - the label gains the covered-deny suffix (step 8).
  - `suggestSessionPattern`'s `bash` arm stays for any other caller; grep at step 8 and drop the arm if `tool.ts` was its only bash caller.
- `src/handlers/gates/tool.ts`: `describeToolGate`'s trailing `pathAccess?, shell?` become an options bag (step 5); add `DenyCoverage`; the bash arms of `valueSessionOption` and `suggestValueSessionPattern` go through the deny-aware functions (step 8).
- `src/handlers/gates/tool-call-gate-pipeline.ts`: the trailing `customFormatters?, customExtractors?` become an options bag (step 4); it gains `denyCoverage?` and passes it to `describeToolGate` (step 9).
- `src/authority/ask-narrowing.ts`: passes `NO_COVERED_DENIES` to `suggestBashChainSessionPatterns`, with a comment naming [#1174] (step 8).
- `src/index.ts`: the pipeline's options bag, then `denyCoverage: resolver` (steps 4 and 9).
- Tests:
  - `test/policy/rule.test.ts` (hoisted `rule` helper; `evaluateWithSessionLayer`; `denyPatternsCoveredBy`);
  - `test/policy/permission-manager.test.ts` (7 flipped tests, new precedence and probe tests);
  - `test/policy/serving-policy.test.ts`;
  - `test/policy/permission-resolver.test.ts`;
  - `test/presentation/pattern-suggest.test.ts`;
  - `test/handlers/gates/tool.test.ts`;
  - `test/handlers/gates/tool-call-gate-pipeline.test.ts` (only the line ~480 site passes the tail);
  - `test/authority/ask-narrowing.test.ts`, if its calls hit the new signature;
  - `test/helpers/prompt-details-fixtures.ts` (one `describeToolGate` call; unchanged unless it passes the tail);
  - `test/helpers/session-fixtures.ts` (`makeFakePermissionManager` gains a `denyPatternsCoveredBy` stub returning `[]`);
  - `test/composition-root.test.ts`.
- Docs (step 10):
  - `docs/architecture/architecture.md`:
    - principle 3, reworded to ADR 0016's "Session approvals are just more rules: no separate matching engine; they rank below every config `deny`.";
    - the `### Ruleset` precedence paragraph;
    - the `## Composed ruleset` text diagram's footer line and the "Session rules are concatenated after config rules…" sentence;
    - the rule-composition Mermaid flowchart (the `Concat` and `evaluate` nodes show one concatenated evaluation);
    - the cache-miss sequence diagram's `composedRules incl. session` line;
    - the module-tree entries for `rule.ts`, `permission-manager.ts`, `permission-resolver.ts`, `pattern-suggest.ts`, `tool-call-gate-pipeline.ts`, `tool.ts`, and `ask-narrowing.ts`;
    - the roadmap's `✅` mark on this issue's heading and its Mermaid node, plus a `Landed:` note;
    - the [#1119] step's `Target:` and a `Constraint:`: unrestricted must bypass the config-deny pre-check, not be a rule after the session layer.
  - `docs/glossary.md`: the `Session rule` entry ("in the session layer after every config rule" → ranks below every config deny), the `Composed policy` entry ("a later layer overrides an earlier one" gains the session-layer exception), and the bash-suggestion sentence.
  - `docs/session-approvals.md`: a `### When a suggestion would cover a deny` subsection under `## Suggested Patterns`, and a sentence that a config deny outranks every session rule.
  - ADR 0016: unchanged; it already records the decision.
- Predicted unchanged:
  - `README.md`: line 143's "last matching rule wins" is scoped to a surface map, and line 178 reports the session origin shape, both still true.
  - `docs/domain-model.md`: its worked example's session rule covers no deny.
  - `docs/configuration.md`: line 718's "the parent's `deny` still denies, a grant for the whole parent session still approves" stays true.
  - The package skill: it states no session-after-config claim; re-grep `session` at step 10.

## Test Impact Analysis

1. New unit tests the change enables: `evaluateWithSessionLayer` and `denyPatternsCoveredBy` are pure over rulesets, so the precedence rule and the probe each get a value-level table in `rule.test.ts` without a manager.

2. Existing tests that break and flip in step 3 (measured by the spike):
   - `session rules > over a config rule > session rule wins over config`;
   - `… > session rules override config deny for external_directory`;
   - `… > session rule for specific path overrides config deny`;
   - `… > session approval on path surface overrides config deny`;
   - `surfaces > a tool intent > applies session rules via the tool intent`;
   - `mcp > last-match-wins across candidates > session grants > honors a session grant matching a later candidate than the config rule`;
   - `paths > a path-values intent > applies session rules via the path-values intent`.

   Each is rewritten to assert `deny` with the config rule's attribution, and renamed for what it now claims (for example, "a config deny outranks a session rule covering it").
   The tool-intent and path-values tests are rewritten to keep their purpose, session rules reaching the check through that intent: they use a config `ask` the session rule overrides, and a sibling asserts the deny.

3. Tests that stay as-is because they exercise the layer being changed: every `session rules > over the default` test, and the surface-isolation and attribution tests, since none involves a config deny; and the `scope composition > precedence between scopes` tests, which pin ADR 0001's loosening inside the config band.

## Invariants at risk

| Invariant (prior step)                                                                            | Constituency                                 | Pinned by                                                                                                                           |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| A session rule reports `{ layer: "session", grantedBy }` ([#1124])                                | review log, `permissions:decision` consumers | `session rules > attribution > session rule: origin is 'session'`; step 3's config-ask + session-allow case asserts the full origin |
| A trusted project loosens a global deny (ADR 0001, [#1108] order)                                 | project configs                              | `scope composition > precedence between scopes` (unchanged; re-run in step 3)                                                       |
| The fail-closed floor never weakens a deny and lets a session grant answer a floored ask ([#646]) | invalid-config users                         | new step 3 case: floored `allow`→`ask` plus a session `allow` resolves `allow`                                                      |
| A bare family surface folds most-restrictive over its directions ([#712])                         | serving nodes, the service                   | `test/policy/permission-resolver.test.ts` family-fold tests (unchanged; re-run)                                                     |
| `matchedSpelling` names the spelling a rule matched                                               | review log                                   | new step 3 `bash-command` case, deny on a spelling                                                                                  |
| A bash chain's session option grants one pattern per asking unit                                  | prompt users                                 | `tool.test.ts` `a bash chain's session option` tests, kept green through step 8                                                     |

## TDD Order

1. **`test(pi-permission-system): hoist the rule builder in rule.test.ts to module scope`.**
   Move `rule(surface, pattern, action)` out of `describe("isSurfaceFullyDenied")` and give it an `origin` parameter (default config).
   This prepares steps 3 and 9, whose tables need session-origin and config-origin rules without inline literals.
   No behavior change, so no killing mutation.
2. **`refactor(pi-permission-system): hand evaluateCheck the evaluated match`.**
   In `check`, add a local `resolveMatch(surface, values)` closure over `fullRules` and `this.flavor`.
   `evaluateCheck` takes `{ rule, value }` instead of `fullRules, flavor`, and `buildCheckResult` is folded into `evaluateCheck(...).result` at its two sites.
   This prepares step 3, whose fix then swaps one closure body instead of threading two rulesets through two seven-parameter helpers.
   Verify: the full `permission-manager.test.ts` stays green, and `pnpm run check`.
3. **`fix(pi-permission-system)!: a config deny outranks every session rule`.**
   - `rule.test.ts` `describe("evaluateWithSessionLayer")`, a value table:
     - composed deny plus a covering session allow → the composed rule;
     - composed ask plus session allow → the session rule;
     - empty session layer → equals `evaluateAnyValue`;
     - universal `default`-layer deny → final;
     - a floored ask plus session allow → session.

   - `permission-manager.test.ts`, a new `describe("a config deny")` under `session rules`, one `check` test per intent kind:
     - `tool` (the issue's `systemctl restart *` case);
     - `bash-command` (deny on a spelling, asserting `matchedSpelling`);
     - `path-values` (`path_write` deny, session `path_write` allow);
     - each asserting the full `PermissionCheckResult`, equal to the no-session result.

   - Flip the 7 measured tests (Test Impact Analysis 2).

   - `serving-policy.test.ts`: a whole-session grant on the serving node does not override its config deny.

   - Implement `evaluateWithSessionLayer` and swap `resolveMatch`'s body.

   - Killing mutations, one per class:
     - make `evaluateWithSessionLayer` skip the deny check (always return the concatenated evaluation), which kills the composed-deny rows and every per-intent `check` test;
     - make it return `composed` unconditionally, which kills the config-ask/session-allow rows and the rewritten tool-intent and path-values tests;
     - revert `resolveMatch` to `evaluateAnyValue` over `[...composedRules, ...sessionRules]` (deleting the wiring at its new site), which kills the per-intent `check` tests and leaves the `rule.test.ts` table green.

   - Commit footer, in order:

     ```text
     BREAKING CHANGE: a session allow that overrode a config deny no longer does; a config deny is final against every session rule.

     Refs #1120

     Co-authored-by: stanley <70442355+stanleytejakusuma@users.noreply.github.com>
     ```

     The trailer credits comment 1 on [#799]: its diagnosis and its mechanism, a deny checked before the last-match scan, which ADR 0016 §7 adopted in this form.
     It also credits the per-resolver test hazard.

   - Run the full suite and `pnpm run check`.
4. **`refactor(pi-permission-system): pass ToolCallGatePipeline's optional collaborators as an options bag`.**
   `{ formatters?, extractors? }` replaces the positional tail.
   Update `index.ts` and the one test site that passes the tail (`tool-call-gate-pipeline.test.ts`, line ~480; re-count with `grep -n "new ToolCallGatePipeline(" -r test src`).
   This prepares step 9's `denyCoverage` key without `undefined, undefined, coverage` at every new site.
5. **`refactor(pi-permission-system): pass describeToolGate's optional inputs as an options bag`.**
   `{ pathAccess?, shell? }` replaces the positional tail.
   Update `tool-call-gate-pipeline.ts` and the `tool.test.ts` calls that pass the tail (the assessor counted 8: lines ~110, 265, 287, 335, 353, 375, 535, 591; re-count with `grep -n "describeToolGate(" -r test src`).
   This prepares step 8.
6. **`test(pi-permission-system): group tool.test.ts's session-option tests under one describe`.**
   Move the scattered top-level session-option `it`s under `describe("session option")`, beside the existing `a bash chain's session option`.
   This prepares step 8's deny-aware cases so they sit in one grid.
7. **`refactor(pi-permission-system): name the exact bash command a suggestion falls back to`.**
   Extract the private `exactBashCommand(command)` (trim, then `stripBashCommentLines`, empty-safe) out of `suggestBashPattern`, which then uses it.
   This prepares step 8's exact fallback, so a `# comment`-prefixed command records the text the matcher sees.
   `pattern-suggest.test.ts` stays green; no new test.
8. **`refactor(pi-permission-system): let the per-tool gate make a bash session suggestion deny-aware`.**
   - Add `CoveredDenies`, `NO_COVERED_DENIES`, and `suggestBashSessionPattern`; `suggestBashChainSessionPatterns(commands, coveredDenies)`; the label suffix.
   - Add `DenyCoverage` and the `describeToolGate` option `denyCoverage?`; route the bash arms through the new functions; `ask-narrowing.ts` passes `NO_COVERED_DENIES` (citing [#1174]).
   - `pattern-suggest.test.ts`, with literal `coveredDenies` stubs, covers every Part 2 edge case:
     - covers nothing → unchanged;
     - covers → exact plus the named deny;
     - exact equals broad;
     - an exact command holding `*`;
     - a comment-prefixed command;
     - a chain where one unit falls back;
     - dedup after the choice;
     - several denies, deduped and ordered.
   - `tool.test.ts` under `session option`: with a `DenyCoverage` double, a bash single unit and a chain carry the exact approval and the deny label; without the option, today's suggestion is unchanged.
   - `refactor:`, because production does not pass coverage until step 9.
   - Killing mutations:
     - make `suggestBashSessionPattern` ignore `coveredDenies` (always the broad pattern), which kills the single-unit and `tool.test.ts` single cases;
     - make the chain variant ignore it, which kills the chain cases;
     - drop the label suffix, which kills the label assertions only.
   - If `fallow audit --staged` flags `DenyCoverage` or the new exports as unused before step 9 wires them, fold this step into step 9 rather than suppressing.
9. **`feat(pi-permission-system): a bash session suggestion that would cover a config deny names it and grants the exact command`.**
   - `rule.test.ts` `describe("denyPatternsCoveredBy")`:
     - the measured table's rows (covered and missed);
     - a deny shadowed by a later allow is not reported;
     - a `~`-prefixed deny is home-expanded;
     - another surface's deny is not reported;
     - an empty list when nothing is covered.
   - `permission-manager.test.ts`: `denyPatternsCoveredBy` reads the composed rules of the agent named (an agent-scoped deny is reported only for that agent).
   - `permission-resolver.test.ts`: delegation.
   - Add the manager method and interface member, the resolver delegation, the `makeFakePermissionManager` stub, the pipeline's `denyCoverage?` key passed to `describeToolGate`, and `index.ts` passing `resolver`.
   - `composition-root.test.ts`: boot the real extension with a global config holding the issue's `bash` rules.
     Fire a `tool_call` for `systemctl restart nginx` with a UI ctx whose `select` captures its options, and assert the session option reads `Yes, allow bash "systemctl restart nginx" for this session (config denies "systemctl restart trader")`.
   - Killing mutations:
     - make `denyPatternsCoveredBy` skip the `evaluate(...) === "deny"` reachability check, which kills the shadowed-deny row;
     - make it skip home expansion, which kills the `~` row;
     - delete `denyCoverage: resolver` from `index.ts`, which kills the composition-root test only.
   - Run the full suite and `pnpm run check`.
10. **`docs(pi-permission-system): session rules rank below every config deny`.**
    Apply the Docs entries in Module-Level Changes, including the roadmap's `✅` mark, the `Landed:` note, and the [#1119] correction.
    Re-read every Mermaid block named there, since a node label carries no symbol to grep.
    Run `pnpm exec rumdl check` on each touched file.

## Risks and Mitigations

- **A test pins a session override deliberately somewhere other than the manager file.**
  The spike ran the whole suite and found failures only in `permission-manager.test.ts`.
  The precedence is decided in `check`, so no other layer can re-introduce the override.
- **The suggestion probes the child's denies on a forwarded ask, not the serving node's.**
  Accepted residual: precedence on the serving node still blocks the parent's denied values, and only the label is child-centric.
  Noted in `docs/session-approvals.md`.
- **The exact fallback over-matches when the command holds `*` or `?`.**
  Unchanged from the unproven-wrapper suggestion today.
  The label still names the deny, and Part 1 keeps the deny final.
  Pinned by a step 8 case.
- **The probe misses a wildcard-led deny** (`* --force *`, measured).
  An accepted residual of ADR 0016; precedence still holds for it.
- **The optional `denyCoverage` key is forgotten in a future wiring.**
  This is safe by Part 1 and pinned by the composition-root test in step 9.
- **Unrestricted ([#1119]) lands later as a rule after the session layer and silently fails to override a deny.**
  Step 10 rewrites that step's roadmap `Target:` and adds a constraint saying it must bypass the pre-check.
- **A narrowed chain ask regresses to the broad pattern** ([#1174]).
  `NO_COVERED_DENIES` makes that explicit at the call site, so it is visible rather than silent.

## Open Questions

- Whether `/permission-system show` should mark a session rule a config deny shadows: deferred to [#1103] (ADR 0016 §8).
- Whether the six `check.source === "session"` comparisons collapse onto a predicate: the roadmap re-reads this at phase close, and this change adds no new comparison.

[#478]: https://github.com/gotgenes/pi-packages/issues/478
[#604]: https://github.com/gotgenes/pi-packages/issues/604
[#646]: https://github.com/gotgenes/pi-packages/issues/646
[#712]: https://github.com/gotgenes/pi-packages/issues/712
[#799]: https://github.com/gotgenes/pi-packages/issues/799
[#1014]: https://github.com/gotgenes/pi-packages/issues/1014
[#1063]: https://github.com/gotgenes/pi-packages/issues/1063
[#1065]: https://github.com/gotgenes/pi-packages/issues/1065
[#1103]: https://github.com/gotgenes/pi-packages/issues/1103
[#1108]: https://github.com/gotgenes/pi-packages/issues/1108
[#1119]: https://github.com/gotgenes/pi-packages/issues/1119
[#1123]: https://github.com/gotgenes/pi-packages/issues/1123
[#1124]: https://github.com/gotgenes/pi-packages/issues/1124
[#1172]: https://github.com/gotgenes/pi-packages/issues/1172
[#1173]: https://github.com/gotgenes/pi-packages/issues/1173
[#1174]: https://github.com/gotgenes/pi-packages/issues/1174
