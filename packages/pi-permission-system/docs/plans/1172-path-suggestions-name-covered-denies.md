---
issue: 1172
issue_title: "pi-permission-system: path-family session suggestions say when they cover a config deny"
---

# Path-family session suggestions name the config denies they cover

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap step for this issue carries `Release: independent`, and the roadmap's `### Release batches` section says there is no batch.
The change is a `feat:`, so it is a release vehicle by itself.

## Problem Statement

A path ask offers a directory-level session grant that `PathNormalizer.approvalPatternsFor` derives: a write to `/proj/src/a.ts` offers `Yes, allow writes to "/proj/src/*" for this session`.
With config `path_write: { "/proj/src/secrets/*": "deny" }`, that grant covers the deny and the dialog does not say so.
Since [#1120] a config `deny` outranks the session layer, so this is not a bypass: the grant cannot override the deny.
But the label is wrong about what the grant reaches.
[#1120] made the `bash` suggestion deny-aware (ADR 0016 §7) and scoped the path family out to this issue.

The path family has two features the bash surface lacks:

- **Five producers.**
  Path session grants come from `path.ts`, `external-directory.ts`, `bash-path.ts`, `bash-external-directory.ts`, and the per-tool gate's path branch (derived in `tool-call-gate-pipeline.ts`, labeled in `tool.ts`).
- **The label is rebuilt downstream.**
  For the four path gates, `LocalUserAuthorizer.buildRequestOptions` rebuilds the dialog's label from the grants (`buildDirectionalSessionLabels`, `buildPathAccessSessionLabel`).
  It also builds the both-directions width row ([#813]).
  So the covered denies have to travel to the authorizer.

## Goals

- Every path-family session suggestion is probed against the config `deny` patterns on its surface before it is offered.
- When the directory grant covers a deny, the default grant becomes the exact path (`AccessPath.value()`), and the dialog label names the deny with the `(config denies "…")` suffix bash uses.
- The probe also covers cwd-relative denies (`src/secrets/*`): it tries the grant's cwd-relative spelling too (operator decision, option B).
- The both-directions width row ([#813]) names the denies its grant covers on the bare family surface.
  It keeps the proven row's patterns, because widening changes the surface and never the pattern (`widenGrant`), as the operator decided.
- A bare-family query (`path`, `external_directory`) on `DenyCoverage` folds over both directional members.
  This serves an unproven-direction ask (`edit`, an unproven bash token) and the widened row.
- **Not breaking.**
  No rule, default, or decision changes; only the session option the prompt offers changes, and it gets narrower.
  This matches [#1120]'s bash half, which shipped as `feat:`, and the roadmap step's `Commit type: feat:`.

## Non-Goals

- **Wildcard-led path denies** (`*.env`, `*/secrets/*`, the shapes `docs/configuration.md` uses) stay an accepted residual of ADR 0016 §7.
  The operator declined the glob-intersection test (option C).
  The deny still outranks the grant.
  One case the relative spelling does catch: a grant on the cwd itself (`/proj/*`, relative spelling `*`) names `*.env`.
- **The label on a forwarded ask.**
  The forwarded request carries no `sessionLabel` and gains no covered-deny field.
  So a serving node's dialog keeps the label it builds from the grants today, which matches bash.
  The child's exact-path fallback still travels, because grants are on the wire.
- **Cross-surface denies.**
  An `external_directory_write` grant is not probed against a `path_write` deny.
  Most-restrictive-wins across surfaces already keeps that deny final, and the issue scopes the probe to the surface.
- **An editable session pattern** ([#1123]): until it lands, a covering directory grant is not offered, as for bash.
- **Narrowed chain asks** ([#1174]) and **MCP suggestions** ([#1173]) have their own issues.
- **Third-party PR [#1106]** touches `tool-call-gate-pipeline.ts` and `index.ts` for operation-purpose annotations.
  It does not touch session approvals; if it lands first, rebase over it.

## Background

- `denyPatternsCoveredBy(surface, pattern, rules, flavor)` (`src/policy/rule.ts`) probes each `deny` rule's home-expanded pattern as a value.
  A deny is covered when the session pattern matches that value and the composed rules still resolve it to `deny`.
  `PermissionManager.denyPatternsCoveredBy` runs it over the composed rules of the named agent.
  `PermissionResolver` serves it as the `DenyCoverage` role (`src/policy/permission-resolver.ts`).
  `ToolCallGatePipeline` already holds that role as `options.denyCoverage`, wired in `index.ts`, and today passes it only to `describeToolGate`.

- **Measured** (a disposable Vitest test through `createInMemoryGlobalManager`, since deleted; cwd `/proj`, session pattern `/proj/src/*`):

  | Deny                                                       | Surface queried            | Covered today   |
  | ---------------------------------------------------------- | -------------------------- | --------------- |
  | `/proj/src/secrets/*`                                      | `path_write`               | yes             |
  | `/proj/src/config.json`                                    | `path_write`               | yes             |
  | `~/.ssh/*` (pattern `$HOME/*`)                             | `path_write`               | yes             |
  | `/tmp/keep/*` (pattern `/tmp/*`)                           | `external_directory_write` | yes             |
  | `/proj/src/secrets/*` on the per-tool surface              | `write`                    | yes             |
  | `src/secrets/*`                                            | `path_write`               | **no**          |
  | `src/secrets/*`, probed with the relative spelling `src/*` | `path_write`               | yes             |
  | `*.env`                                                    | `path_read`                | no              |
  | `*/secrets/*`                                              | `path_write`               | no              |
  | bare `path: { "/proj/src/secrets/*": "deny" }`             | `path` (bare)              | **no**          |
  | same                                                       | `path_write`               | yes             |
  | `/proj/src/secrets/*` then `/proj/src/*: allow`            | `path_write`               | no (shadowed)   |
  | `path_write` deny only                                     | `path_read`                | no (other axis) |

  The same spike measured that a relative deny is real: `src/secrets/*` denies an access to `/proj/src/secrets/k.txt` through `PermissionResolver.resolve`, because `AccessPath.matchValues()` carries the cwd-relative alias `src/secrets/k.txt`.
  The bare-surface miss happens because `expandDirectionalSugar` rewrites a bare key into its two members at load, so no composed rule names `path`.

- `PermissionResolver.resolve` already folds a bare family over `surfaceFamilyMembers`, most-restrictive.
  The coverage fold is a different combiner (an ordered, deduped union), so the two stay separate.

- `cwdRelativePolicyValues(absolute, cwd, flavor)` (`src/access-intent/path-normalization.ts`) is the relative-alias producer `AccessPath` uses.
  It expects an absolute value: a relative one would go through `flavor.isWithin`/`impl.relative` against `process.cwd()`.

- Labels:
  - The four path gates set no `sessionLabel`.
  - `buildRequestOptions` (`src/authority/local-user-authorizer.ts`) picks `widths?.sessionLabel ?? details.sessionLabel ?? buildPathAccessSessionLabel(grants)`, and adds `sessionWidth` only when `provenDirectionOf(grants)` is non-null.
  - The per-tool path branch labels in the gate (`suggestPathSessionPattern`).
    Its per-tool surfaces (`read`, `write`, `edit`, …) carry no direction and are not path-family grants, so its gate label is the one shown.

- `PromptPermissionDetails` (`src/authority/permission-prompter.ts`) reaches the review log only through the allowlist in `writeReviewEntry`, and reaches the wire only through the explicit facts in `ParentAuthorizer.authorize`.
  A new field therefore leaks into neither.

- Zones (`pnpm --silent fallow guard`): `handlers/` may import `path/`, `policy/`, `session/`, and `presentation/`; `presentation/` and `authority/` may import `session/`; `path/` may import `access-intent/`.
  No new cross-zone edge.

- Package skill: wildcard matching must be explicit and tested, since silent over-matching is a permission bypass.
  `PathNormalizer`/`PathFlavor` own separator semantics (#655); never read `node:path` ambiently.

## Design Overview

### The policy half: spellings and the family fold

`denyPatternsCoveredBy` takes the **spellings** of one session pattern:

```typescript
/**
 * The `deny` patterns on `surface` that a session pattern would cover, given
 * its spellings (ADR 0016 §7). A deny is covered when any spelling matches its
 * home-expanded pattern and the rules still resolve that value to `deny`.
 * On a path surface a relative spelling probes only relative deny values: it
 * names a path inside the cwd, where an absolute value names one anywhere.
 */
export function denyPatternsCoveredBy(
  surface: string,
  spellings: readonly string[],
  rules: Ruleset,
  flavor: PathFlavor,
): string[];
```

The absoluteness check runs on the home-expanded probe value (`flavor.impl.isAbsolute(probeValueOf(rule))`), so `~/.ssh/*` counts as absolute.
Otherwise a cwd-root grant's relative spelling `*` would report it.
Non-path surfaces skip the check, so bash, which passes `[pattern]`, is unchanged.
`ScopedPermissionManager`, `PermissionManager`, `DenyCoverage`, and `PermissionResolver` take `spellings` too.

`PermissionResolver.denyPatternsCoveredBy` folds a bare family over its members: a union in member order, each pattern once.

`PathNormalizer.approvalPatternSpellings(pattern)` returns `[pattern, ...cwdRelativePolicyValues(pattern, cwd, flavor)]` for an absolute pattern and `[pattern]` otherwise, as the assessor advised.
Without that guard, a literal-only pattern such as `./*` (a bash token with an unknown base) would resolve against `process.cwd()`.
The result is not deduped.

### The gate half: `PathSessionSuggester`

A new collaborator in `src/handlers/gates/path-session-suggester.ts` owns "the session grant for these accessed paths, deny-aware":

```typescript
/** One accessed path and the surface its grant is proven on. */
export interface PathGrantRequest {
  readonly surface: string;
  readonly path: AccessPath;
}

export interface PathSessionSuggestion {
  readonly approval: SessionApproval;
  /** Per width, the config denies its directory grant would cover. */
  readonly coveredDenies: CoveredDeniesByWidth;
}

export class PathSessionSuggester {
  constructor(
    private readonly normalizer: Pick<PathNormalizer, "approvalPatternsFor" | "approvalPatternSpellings">,
    private readonly denyCoverage?: DenyCoverage,
    private readonly agentName?: string,
  ) {}

  suggest(requests: readonly PathGrantRequest[]): PathSessionSuggestion;
}
```

`CoveredDeniesByWidth` lives in `src/session/approval-grant.ts`, beside the `SessionGrantWidth` it is keyed by:

```typescript
/** The config denies each session width's grant would cover (ADR 0016 §7). */
export type CoveredDeniesByWidth = Readonly<Record<SessionGrantWidth, readonly string[]>>;
```

`suggest` handles each request in turn:

1. Set `broad = approvalPatternsFor(path)`.
2. Set `proven` to the union, over `broad`, of `covered(surface, p)`.
   `covered(s, p)` is `denyCoverage?.denyPatternsCoveredBy(s, normalizer.approvalPatternSpellings(p), agentName) ?? []`.
3. Set `family = covered(surfaceFamilyOf(surface), ·)` over `broad`; this is `proven` when the surface is already its family.
4. The patterns are `[path.value()]` when `proven` is non-empty, and `broad` otherwise.

The approval records one grant per pattern on the request's surface.
`coveredDenies` holds each width's denies across all requests, in first-seen order, each once.

Each width's denies are those its *broad* patterns cover:

- `proven` explains why the default row went exact.
- `family` names what the both-directions row reaches.

The widened row always records the proven row's final patterns on the family surface, because `atWidth("family")` changes surfaces, not patterns.

A gate's call site reads:

```typescript
const { approval, coveredDenies } = suggester.suggest([{ surface, path: accessPath }]);
// descriptor:
sessionApproval: approval,
promptDetails: { ...details, ...coveredDeniesFact(coveredDenies) },
```

`coveredDeniesFact` returns `{}` when both lists are empty, so every existing `promptDetails` assertion keeps its shape.
It is a small exported helper in the suggester module.

The pipeline builds one suggester per `evaluate` (`new PathSessionSuggester(normalizer, this.options.denyCoverage, tcc.agentName ?? undefined)`), the way it builds the `ToolPreviewFormatter`.
It hands that suggester to the four gates and uses it in `resolvePerToolCheck`.
`ToolPathAccess` carries the suggestion (`{ path, suggestion }`), and `pathSessionOption` uses its approval and labels it with `suggestPathSessionPattern(surface, patterns, coveredDenies.proven)`.
A per-tool surface is its own family, so `proven` and `family` are equal there.

### The presentation half: the authorizer appends the suffix

`PromptPermissionDetails` gains `coveredDenies?: CoveredDeniesByWidth`.
The rule: whoever builds the label names the denies.

- `buildRequestOptions` passes `details.coveredDenies` into the labels it builds:
  - `buildDirectionalSessionLabels(direction, target, coveredDenies?)` suffixes `sessionLabel` with `proven` and `widenedLabel` with `family`;
  - `buildPathAccessSessionLabel(grants, denies?)` suffixes with `proven`.
- A gate-supplied `details.sessionLabel` (bash, per-tool) is used as-is; those gates bake their own suffix.
- The private `withCoveredDenies` (`pattern-suggest.ts`) stays the one suffix renderer.

Example labels:

```text
// path_write: { "*": "ask", "src/secrets/*": "deny" }, write to <cwd>/src/a.ts
(s) Yes, allow writes to "<cwd>/src/a.ts" for this session (config denies "src/secrets/*")
(b) Yes, allow reads and writes to "<cwd>/src/a.ts" for this session (config denies "src/secrets/*")

// path_write deny only, a read under <cwd>/src/: the narrow row covers nothing
(s) Yes, allow reads to "<cwd>/src/*" for this session
(b) Yes, allow reads and writes to "<cwd>/src/*" for this session (config denies "src/secrets/*")
```

### Edge cases, each stated as behavior

| Edge case                                                                                                         | Tested in                   |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Nothing covered: patterns, labels, and `promptDetails` unchanged                                                  | 5, 6 (existing tests)       |
| A directory access (`[D, D/*]`) whose contents glob covers a deny falls back to `[D]`                             | 6 (suggester)               |
| A multi-path bash external-directory ask: only the covering path falls back; the others keep their globs (#810)   | 6 (suggester + gate)        |
| A cwd-relative deny is caught through the relative spelling                                                       | 4, 6, 6 (composition)       |
| A relative spelling never reports an absolute or `~` deny (`*` from a cwd-root grant vs `/etc/*`, `~/.ssh/*`)     | 4                           |
| A bash deny that is home-led is still reported (bash skips the absoluteness check)                                | 4                           |
| An unproven-direction ask (bare family surface) sees both members' denies through the fold; `proven` = `family`   | 4, 6                        |
| The widened row names other-direction denies without changing patterns                                            | 5, 6                        |
| No `denyCoverage` (a unit test, an unwired pipeline): nothing covered, which is safe because the deny stays final | 3, 6                        |
| A deny a later allow shadows is not reported                                                                      | existing `rule.test.ts` row |
| A literal-only pattern gets one spelling                                                                          | 4                           |

### Design-review notes

- `DenyCoverage` stays a role separate from the single-method `ScopedPermissionResolver` ([#478]); `PermissionResolver` already `implements` both.
- No relay: `agentName` is bound once, where the pipeline builds the suggester, and the gates tell the suggester what to suggest.
- `bash-path.ts` reads its `normalizer` only for `approvalPatternsFor`, so step 3 replaces that parameter with a required `suggester`, not an extra one.
  The other three gates keep `normalizer` for `forToolPath`, the boundary checks, and `namesNothingBelowRoot`.
- ISP: the suggester's `normalizer` is a two-method `Pick`, so its unit tests use a literal fake and need no filesystem stat.

## Module-Level Changes

- `src/policy/rule.ts`: `denyPatternsCoveredBy` takes `spellings` (step 1), and gains the path-surface absoluteness check (step 4).
- `src/policy/permission-manager.ts`: `ScopedPermissionManager.denyPatternsCoveredBy` and `PermissionManager.denyPatternsCoveredBy` take `spellings` (step 1).
- `src/policy/permission-resolver.ts`: `DenyCoverage` takes `spellings` (step 1); `PermissionResolver.denyPatternsCoveredBy` folds a bare family (step 4).
- `src/path/path-normalizer.ts`: add `approvalPatternSpellings` (step 4).
- `src/session/approval-grant.ts`: add `CoveredDeniesByWidth` (step 5).
- `src/handlers/gates/path-session-suggester.ts` (new): `PathGrantRequest`, `PathSessionSuggestion`, `PathSessionSuggester` (step 3, no coverage), coverage and `coveredDeniesFact` (step 6).
- `src/handlers/gates/path.ts`, `external-directory.ts`: the trailing `extractors?` becomes `{ extractors?, suggester? }` (step 2 for `extractors`, step 3 for `suggester`, which defaults to `new PathSessionSuggester(normalizer)`); the grant comes from the suggester (step 3); `promptDetails` spreads `coveredDeniesFact` (step 6).
- `src/handlers/gates/bash-path.ts`: `normalizer` is replaced by a required `suggester` (step 3); `coveredDeniesFact` (step 6).
- `src/handlers/gates/bash-external-directory.ts`: gains a trailing `{ suggester? } = {}` and one `suggest(...)` over every uncovered path (step 3); `coveredDeniesFact` (step 6).
- `src/handlers/gates/tool-call-gate-pipeline.ts`: builds the suggester and passes it to the four gates (step 3 without coverage, step 6 with `denyCoverage` and `agentName`); `resolvePerToolCheck` builds `ToolPathAccess` from it (step 6).
- `src/handlers/gates/tool.ts`: the bash binding passes `[pattern]` (step 1); `ToolPathAccess` carries the suggestion and `pathSessionOption` labels it with the covered denies (step 6).
- `src/presentation/pattern-suggest.ts`: `buildDirectionalSessionLabels`, `buildPathAccessSessionLabel`, and `suggestPathSessionPattern` take optional covered denies (step 5).
- `src/authority/permission-prompter.ts`: `PromptPermissionDetails.coveredDenies?` (step 5).
- `src/authority/local-user-authorizer.ts`: `buildRequestOptions` passes it to the label builders (step 5).
- Tests:
  - `test/helpers/gate-fixtures.ts`: `makeDenyCoverage(table)`, a `DenyCoverage` double keyed by surface and spelling (step 1); it replaces `tool.test.ts`'s two inline fakes (lines ~557, ~630).
  - `test/helpers/session-fixtures.ts`: the `makeFakePermissionManager` stub's signature (step 1).
  - `test/policy/rule.test.ts` (6 calls), `permission-manager.test.ts` (2), `permission-resolver.test.ts` (1 call, 1 `toHaveBeenCalledWith`): signature in step 1, new cases in step 4.
  - `test/path/path-normalizer.test.ts` (step 4).
  - `test/handlers/gates/path-session-suggester.test.ts` (new; steps 3 and 6).
  - `test/handlers/gates/path.test.ts` (1 call passes extractors, line ~411), `external-directory.test.ts` (the `gateUnderTest` wrapper, line ~42): step 2; one covered-deny case each in step 6.
  - `test/handlers/gates/bash-path.test.ts` (helper at line ~69), `bash-effect-invariants.test.ts`, `test/handlers/filesystem-alias-acceptance.test.ts`: the `bash-path` signature (step 3).
  - `test/handlers/gates/bash-external-directory.test.ts`: covered-deny cases, single and multi-path (step 6).
  - `test/handlers/gates/tool.test.ts`: step 1 (`toHaveBeenCalledWith` at line ~583 becomes `["systemctl restart *"]`) and the per-tool path case in step 6.
  - `test/handlers/gates/tool-call-gate-pipeline.test.ts`: `denyCoverage` reaches a path gate and the per-tool path branch (step 6).
  - `test/presentation/pattern-suggest.test.ts`, `test/authority/local-user-authorizer.test.ts` (step 5).
  - `test/composition-root.test.ts`: the end-to-end path case (step 6).
- Docs (step 7):
  - `docs/session-approvals.md`: `### When a suggestion would cover a deny` covers the path family (directory → exact path, the widened row, the relative spelling, the wildcard-led residual, the forwarded label), with a path example; and the `When a path ask proves no read/write direction…` sentence.
  - `docs/glossary.md`: the `Session rule` entry's "For bash, the suggested pattern…" sentence gains the path family.
  - `docs/architecture/architecture.md`:
    - module-tree entries for `rule.ts`, `permission-resolver.ts`, `path-normalizer.ts`, `approval-grant.ts`, the new `path-session-suggester.ts`, the four path gates, `tool.ts`, `tool-call-gate-pipeline.ts`, `pattern-suggest.ts`, `permission-prompter.ts`, and `local-user-authorizer.ts`;
    - the roadmap's `✅` on the `#### [#1172]` heading and on Mermaid node `S1172`, plus a `Landed:` bullet;
    - this issue (`feat:`) added to the `### Release batches` independently-releasable list, where it is missing today.
    - Re-read every Mermaid block a step 7 edit touches (load the `mermaid` skill first; [#1120]'s retro records a semicolon that broke every block).
- Predicted unchanged, and why:
  - `src/index.ts`: it already passes `denyCoverage: resolver` to the pipeline.
  - `src/authority/forwarded-request-schema.ts`, `permission-forwarding.ts`, `approval-escalator.ts`: the covered denies are local label facts and are not added to the wire.
  - `src/authority/ask-narrowing.ts`: bash only; it calls neither changed function's path arm.
  - `src/session/session-approval.ts`, `session-rules.ts`: grants keep their `{ surface, pattern }` shape.
  - `README.md`: grep `session` at step 7; it documents no suggestion shape.
  - `docs/cross-extension-api.md`: `PromptPermissionDetails` is not `PromptRequestFacts`, so no row is added.

## Test Impact Analysis

1. New unit tests the change makes possible:
   - `PathSessionSuggester` is tested on a two-method normalizer fake and a `DenyCoverage` table, so the fallback rules get a value-level grid without a filesystem or a gate.
   - The family fold and the absoluteness check are pure over rulesets.
2. Redundant tests: none.
   The gate tests keep asserting their descriptors, and step 6 adds one covered-deny case per gate to pin each gate's wiring, not the rules.
3. Tests that stay as-is:
   - every gate test whose path covers no deny (their `promptDetails` `toEqual`s pin the absent-when-empty key);
   - the `#813` width tests in `local-user-authorizer.test.ts`;
   - [#1120]'s bash suggestion tests in `tool.test.ts` and `composition-root.test.ts`.

## Invariants at risk

| Invariant (prior step)                                                             | Constituency       | Pinned by                                                                                                                                         |
| ---------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| A bash suggestion covering a deny grants the exact command and names it ([#1120])  | prompt users       | `tool.test.ts` session-option tests; `composition-root.test.ts` "the bash session suggestion reads the policy's denies" (re-run at steps 1, 4, 6) |
| Widening changes the surface, never the pattern ([#813], `widenGrant`)             | prompt users       | `test/session/approval-grant.test.ts`; step 6's suggester test asserts the widened approval's patterns equal the proven row's                     |
| A directory is granted as `[D, D/*]`, not its parent ([#989])                      | prompt users       | `test/path/path-normalizer.test.ts` / approval-pattern tests (unchanged); the suggester passes `broad` through when nothing is covered (step 3)   |
| A bash external-directory ask records each path on its own proven surface ([#810]) | prompt users       | `bash-external-directory.test.ts` per-path surface tests, kept green at steps 3 and 6                                                             |
| Approval patterns come from the injected flavor, never an ambient `sep` ([#655])   | win32 hosts        | step 4's `approvalPatternSpellings` win32 case (`win32PathFlavor` on a POSIX host)                                                                |
| `PromptPermissionDetails` facts reach the review log only through the allowlist    | review-log readers | `permission-prompter.test.ts` review-entry tests (re-run at step 5)                                                                               |
| A config deny is final against every session rule ([#1120])                        | everyone           | `rule.test.ts` `evaluateWithSessionLayer` and the per-intent `check` tests (untouched; re-run)                                                    |

## TDD Order

1. **`refactor(pi-permission-system): denyPatternsCoveredBy takes a session pattern's spellings`.**
   This prepares step 4 by moving the signature through all five layers while bash is the only caller.
   - `rule.ts`, `ScopedPermissionManager`, `PermissionManager`, `DenyCoverage`, and `PermissionResolver` take `spellings: readonly string[]`, and a deny is covered when any spelling matches.
   - `tool.ts` passes `[pattern]`.
   - Add `makeDenyCoverage` to `test/helpers/gate-fixtures.ts` and replace `tool.test.ts`'s two inline fakes with it.
   - Update the 6 + 2 + 2 test call sites and the session-fixtures stub (re-count with `grep -rn "denyPatternsCoveredBy" packages/pi-permission-system/test`).
   - No behavior change, so no killing mutation.
     Verify with the full suite and `pnpm run check`.
2. **`refactor(pi-permission-system): pass the path and external-directory gates' extractors in an options bag`.**
   `{ extractors? }` replaces the trailing positional on `describePathGate` and `describeExternalDirectoryGate`, which prepares step 3's `suggester` key.
   That is 4 edits: the pipeline (2), `path.test.ts` line ~411, and `external-directory.test.ts`'s `gateUnderTest`; re-count with `grep -rn -A6 "describePathGate(\|describeExternalDirectoryGate(" packages/pi-permission-system/test`.
3. **`refactor(pi-permission-system): route the path gates' session grants through PathSessionSuggester`.**
   - New `path-session-suggester.ts` holding a `normalizer`-only suggester: `suggest(requests)` returns `{ approval }`, recording each request's `approvalPatternsFor` on its surface.
   - The four gates take it:
     - `path.ts` and `external-directory.ts` through the bag, defaulting to `new PathSessionSuggester(normalizer)`;
     - `bash-path.ts` replaces `normalizer` with a required `suggester`;
     - `bash-external-directory.ts` gets a trailing `{ suggester? } = {}`.
   - The pipeline builds one per `evaluate`.
   - `forPatterns(s, ps)` equals `forGrants` over the same pairs, so every gate test stays green.
   - New `path-session-suggester.test.ts`:
     - one request, file → its parent glob on its surface;
     - one request, directory pair (fake returns `[D, D/*]`) → both;
     - two requests on two surfaces → one grant per pattern on its own surface.
   - Killing mutation: make `suggest` record every pattern on the first request's surface, which kills the two-surface case and `bash-external-directory.test.ts`'s mixed-direction test.
     Delete the pipeline's suggester argument to `describeBashPathGate` (the required one): `tsc` fails, so the relocated wiring is pinned at compile time.
4. **`refactor(pi-permission-system): let the deny probe read a path grant's cwd-relative spelling and fold a bare family`.**
   This is `refactor:` because no gate passes coverage until step 6.
   - `rule.test.ts` `describe("denyPatternsCoveredBy") > describe("on a path surface")`:
     - the spellings `["/proj/src/*", "src/*"]` report `src/secrets/*` and `/proj/src/secrets/*`;
     - the relative spelling `*` reports neither `/etc/*` nor `~/.ssh/*` but does report `*.env`;
     - the absolute spelling alone does not report `src/secrets/*` (the measured miss, kept as the control).
   - `describe("on the bash surface")`: `["~/bin/tool *"]` still reports the deny `~/bin/tool *`, since bash skips the absoluteness check.
   - `permission-resolver.test.ts`:
     - a bare `path` query returns `path_read`'s and then `path_write`'s denies, each once, delegating per member;
     - a directional or non-family surface delegates once.
   - `path-normalizer.test.ts` `approvalPatternSpellings`:
     - inside cwd → `[abs, rel]`;
     - outside cwd → `[abs]`;
     - the cwd itself → `[abs]`;
     - the contents glob of the cwd (`/proj/*`) → `["/proj/*", "*"]`;
     - a literal relative pattern → itself only, using a normalizer whose cwd is `process.cwd()` and pattern `sub/*`, expecting exactly `["sub/*"]`;
     - a win32 drive path under `win32PathFlavor`.
   - Killing mutations:
     - drop the absoluteness check, which kills the `/etc/*` and `~/.ssh/*` rows;
     - make it check the raw pattern instead of the home-expanded value, which kills `~/.ssh/*` only;
     - apply it on every surface, which kills the bash row;
     - make the resolver delegate the bare surface unchanged, which kills the fold test;
     - drop the `isAbsolute` guard in `approvalPatternSpellings`, which kills the literal case (two spellings).
5. **`refactor(pi-permission-system): let the session labels the authorizer builds name covered denies`.**
   This is `refactor:` because no gate sets the field until step 6.
   - Add `CoveredDeniesByWidth`, `PromptPermissionDetails.coveredDenies?`, the label builders' optional denies, and `buildRequestOptions` passing them.
   - `pattern-suggest.test.ts`:
     - the directional labels with distinct `proven` and `family` lists;
     - an empty list leaves the label unchanged;
     - `buildPathAccessSessionLabel` with denies;
     - `suggestPathSessionPattern` with denies.
   - `local-user-authorizer.test.ts` `describe("covered denies")`, each asserting the full `RequestPermissionOptions`:
     - a directional ask's two rows carry their own width's suffix;
     - an undirected path ask's label carries `proven`;
     - a gate-supplied `sessionLabel` is used verbatim;
     - absent `coveredDenies` → today's options.
   - Killing mutations:
     - swap `proven` and `family` in `buildDirectionalSessionLabels`, which kills the two-row test;
     - drop the denies argument in `buildRequestOptions`, which kills every authorizer case except the absent one.
6. **`feat(pi-permission-system): a path session suggestion that would cover a config deny names it and grants the exact path`.**
   - The suggester takes `(normalizer, denyCoverage?, agentName?)` and computes `proven`, `family`, and the exact fallback.
     Add `coveredDeniesFact`.
   - The four gates spread it into `promptDetails`.
   - The pipeline passes `this.options.denyCoverage` and `tcc.agentName`.
   - `resolvePerToolCheck` builds `ToolPathAccess` from the suggester, and `pathSessionOption` labels it.
   - `path-session-suggester.test.ts` `describe("covered denies")`, with `makeDenyCoverage`:
     - covered → `[path.value()]`, plus both lists;
     - a directory pair → `[D]`;
     - uncovered → `broad`, with empty lists;
     - the relative spelling is what reports a relative deny (the table keyed on `src/*` only);
     - a bare surface → `proven` equal to `family`;
     - a read-surface request whose family probe reports a write deny → the narrow row unchanged and `family` naming it;
     - two requests where one covers → only that one is exact;
     - no `denyCoverage` → nothing covered;
     - the widened approval (`atWidth("family")`) keeps the final patterns.
   - Gate tests: one case per gate (`path`, `external-directory`, `bash-path`, `bash-external-directory` multi-path), each asserting `sessionApproval.grants` and `promptDetails.coveredDenies`.
   - `tool.test.ts`: a per-tool `write` ask whose suggestion covers a deny carries the exact grant and the suffixed label.
   - `tool-call-gate-pipeline.test.ts`: with a `denyCoverage` double, the path gate's descriptor and the per-tool path descriptor both carry the exact grant.
   - `composition-root.test.ts`, under a new `describe("a path session suggestion reads the policy's denies")`:
     - config `{ "*": "allow", path_write: { "*": "ask", "src/secrets/*": "deny" } }`, using a relative deny on purpose so the real normalizer's spelling is exercised;
     - a `write` to `<cwd>/src/a.ts` captures the `select` options;
     - assert the full list, both session rows ending `(config denies "src/secrets/*")` and granting `<cwd>/src/a.ts`.
   - Killing mutations, one per class:
     - make `suggest` always return `broad`, which kills the exact-fallback cases, the gate and pipeline cases, and the composition test;
     - set `family = proven`, which kills the other-direction case;
     - drop the relative spelling (pass `[p]`), which kills the relative-deny case and the composition test;
     - delete `coveredDeniesFact` from `bash-external-directory.ts`, which kills that gate's case only;
     - delete `this.options.denyCoverage` from the pipeline's construction, which kills the pipeline and composition tests and leaves the suggester tests green.
   - Run the full suite, `pnpm run check`, and `pnpm fallow dead-code`.
     Then try the change once in a fresh Pi session against a `path_write` deny.
7. **`docs(pi-permission-system): document deny-aware path session suggestions`.**
   Apply the Docs entries in Module-Level Changes, including the roadmap `✅`, `Landed:`, and the release-batches row.
   Load the `mermaid` skill before touching node `S1172`.
   Run `pnpm exec rumdl check` on each touched file.

## Risks and Mitigations

- **The relative spelling over-reports.**
  Its absoluteness check runs on the home-expanded value; step 4 pins both the `/etc/*` and `~/.ssh/*` refusals and the `*.env` acceptance.
- **A wildcard-led deny under a subdirectory grant goes unnamed** (`*.env` under `/proj/src/*`, measured).
  This is the accepted residual (ADR 0016 §7, operator decision), and the deny still outranks the grant.
  `docs/session-approvals.md` says so.
- **The exact path holds `*` or `?`, so the "exact" grant is still a glob.**
  This is unchanged from bash's exact fallback, and the deny remains final.
- **Exact-path fallback costs prompts** under a deny that a directory's glob covers.
  That is the issue's stated default; [#1123]'s editor is where a wider grant comes back.
- **A future pipeline forgets the suggester's coverage.**
  The deny stays final, so the cost is label accuracy only; the composition-root test pins the wiring.
- **[#1106] lands first and conflicts in `tool-call-gate-pipeline.ts`.**
  Its edit sits in the formatter/annotation wiring, not the gate producers; rebase over it.

## Open Questions

- Whether a serving node should label a forwarded ask with its own covered denies.
  It would need its resolver in `LocalUserAuthorizer`, a dependency it does not hold today; this is deferred until someone asks, the same as for bash.

[#478]: https://github.com/gotgenes/pi-packages/issues/478
[#810]: https://github.com/gotgenes/pi-packages/issues/810
[#813]: https://github.com/gotgenes/pi-packages/issues/813
[#989]: https://github.com/gotgenes/pi-packages/issues/989
[#655]: https://github.com/gotgenes/pi-packages/issues/655
[#1106]: https://github.com/gotgenes/pi-packages/pull/1106
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1123]: https://github.com/gotgenes/pi-packages/issues/1123
[#1173]: https://github.com/gotgenes/pi-packages/issues/1173
[#1174]: https://github.com/gotgenes/pi-packages/issues/1174
