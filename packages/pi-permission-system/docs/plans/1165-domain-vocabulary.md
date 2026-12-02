---
issue: 1165
issue_title: "pi-permission-system: settle the domain vocabulary — policy, rule origin, decider, check"
---

# Write down the domain vocabulary

## Release Recommendation

**Release:** ship independently

This issue's roadmap step is tagged `Release: independent`, and Phase 16 has no release batches.
`docs/glossary.md`, the new `docs/domain-model.md`, and the README's docs table are inside the package's release scope, so the `docs:` commits cut a Documentation release; the ADR 0016 amendment and the roadmap mark sit under `docs/decisions/` and `docs/architecture/`, outside it.

## Problem Statement

This plan is written in retrospect: the decisions it records were made interactively during what began as [#1124]'s planning session, which stopped at its first design gate because the package's words for its own units overlap.

`origin` holds three different things in one string: a scope name (`global`, `project-local`, …), a layer (`builtin`, `baseline`, `session`), and a rewrite (`fail-closed`, which overwrites the scope a floored rule came from).
"Source" names four different things in code (`PermissionCheckResult.source`, `DecisionSource`, `PermissionUiPromptSource`, the review log's `source`), "scope" names a config precedence slot and auto-approve's coverage, and "policy" is used in three senses with no glossary entry.
The glossary also never defines a *check* or a *request*, though its own entries for *channel* and *gate* lean on both.
[#1124]'s design (which rule origin a decision reports, and which decider) could not be stated until those words were chosen.

## Goals

- `docs/glossary.md` defines the settled terms, rewrites the entries that use a word in more than one sense, and lists what is not yet settled under a new `## Open questions` section.
- A new `docs/domain-model.md` walks from the fundamental units to their compositions through one worked example, indexed by the question each term answers, and compares the vocabulary with AWS IAM, Cedar, XACML, and OPA.
- ADR 0016 K5 is amended: the published `origin` string is replaced by a structured rule origin, implemented in [#1124].
- Every doc that links a renamed glossary anchor (`#origin`, `#ruleset`) links the new one.
- Not breaking: no code, config, schema, or published shape changes here.

## Non-Goals

- **Code renames.**
  The structured `RuleOrigin`, dropping `Rule.layer`, the `floor` marker, `default` replacing the `builtin` origin value, and `DecisionSource` → `Decider` land in [#1124], which updates the entries this plan writes when it changes what they describe.
  The `state`/`PermissionState` → action alignment and the `effectiveRules` local rename wait for whichever change next touches that code.
- **Describing the settled-but-unbuilt shapes as current behavior.**
  The glossary and the domain model describe what ships today (the `origin` string and its values); the structured shape lives in the K5 amendment and [#1124].
- **The open questions themselves.**
  Channel versus the outcome-changing settings, splitting "runtime knob", auto-approve's `scope` and "mode", session rule versus session approval versus grant, the four bare `source`s, whether `ruleset` stays, and unrestricted's place ([#1119]) are recorded, not answered.
- **An architecture-doc vocabulary sweep.**
  `docs/architecture/architecture.md` uses "ruleset" and "origin" throughout, including its `## Composed ruleset` heading; only its links to renamed glossary anchors change here, and the rest is phase-close doc hygiene.
- **The review log's missing session id** ([#1166]) and **the wrapper's executed command** ([#1164]), both filed from the same session.

## Background

The vocabulary was settled with the operator in this order; the reasoning is in this issue's retro (`docs/retro/1165-domain-vocabulary.md`).

| Term            | Meaning                                                                                        | Today in code                                    |
| --------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| rule key        | a rule's surface plus its pattern (`bash` + `git *`)                                           | `ruleKey()` in `src/policy/scope-composition.ts` |
| action          | what a rule specifies: `allow`, `ask`, `deny`                                                  | `PermissionState`, `state`                       |
| decision        | the final `allow` or `deny` for a request                                                      | the event's `result`                             |
| policy          | one policy source's rules (the global policy, the session policy, the default policy, …)       | no type                                          |
| policy source   | where a policy comes from: a policy file filling a scope, the session's grants, or the package | —                                                |
| layer           | a band of the composed policy: `default`, `baseline`, `config`, `session`                      | `Rule.layer`                                     |
| composed policy | every policy in layer order for one agent at one moment, rewrites included                     | `composedRules` in `resolvePermissions`          |
| rule origin     | the policy source a rule came from                                                             | the `origin` string                              |
| floor           | a rewrite that raises `allow` to `ask`                                                         | `floorAllowsToAsk`, origin `fail-closed`         |
| matched rule    | the rule a check resolved to under last-match-wins                                             | `matchedPattern`, `origin` on a check result     |
| decider         | what decided a request                                                                         | `decidedBy`, type `DecisionSource`               |

"Origin" and "source" are used only in a phrase (rule origin, policy source), never bare.
"Effective policy" stays undefined; "command unit" is specific to bash.

These were proposed in the same session and not yet confirmed: access, check (one access resolved against the composed policy), check result, resolved action, request (what one gate raises, identified by `requestId`), candidate value, compound unit, nested unit, wrapper unit, executed command, and combining rule as an umbrella over last-match-wins, most-restrictive-wins, inner-replaces-outer, and the wrapper's rule.

Constraints that apply:

- The package skill: the glossary defines the package's vocabulary, other docs link an entry by its heading anchor, and a new term of art earns an entry in the change that introduces it.
- `markdown-conventions`: one sentence per line, reference-style issue links, and the em-dash corruption scans after writing prose.
- Docs describe current behavior; provenance belongs in git.

## Design Overview

### Glossary placement

Entries go under the existing topic headings, so the anchor scheme stays one heading per term:

- **Decisions:** Action (rewritten to say `PermissionState`/`state` name it in code), Decision (rewritten to name the event's `result` and to link Decider), Decider (new).
- **Policy:** Rule (rewritten around the rule key), Rule key (new), Policy (new), Policy source (new), Policy file (new), Scope (rewritten: a policy file fills a scope), Layer (new), Composed policy (replaces Ruleset), Rule origin (replaces Origin), Default and baseline (rewritten as the default and baseline policies, noting the origin spelling `builtin`), Fail-closed floor (rewritten: today the floor overwrites the rule origin with `fail-closed`), Session rule (rewritten: the session policy, and the three places a grant is made).
- **Checking:** Check, Check result, Resolved action, Request, Access, Candidate value, Command unit, Compound unit, Nested unit, Wrapper unit, Executed command, Combining rule, Matched rule (new, each subject to the confirmation gate in step 2); Access intent (fixed: one check concerns one path, not "a set of paths"); Gate (links Check and Request).
- **Open questions** (new, last `##` section): one numbered item per unsettled term, each naming the competing meanings and the issue that will settle it when one exists.

Renamed anchors: `#origin` → `#rule-origin`, `#ruleset` → `#composed-policy`.
No stub heading keeps the old anchors alive; every linker is updated instead.

### The domain model doc

`docs/domain-model.md` is a walkthrough, not a second glossary: every term it uses links its glossary entry, and it defines nothing the glossary does not.

1. **The questions** — a table from question to term ("Which accesses does this rule apply to?" → rule key; "Where did this rule come from?" → rule origin; "Who decided this request?" → decider; …).
2. **Fundamental units** — rule (rule key → action), policy source, access, and the decider's kinds.
3. **Compositions** — policy → layer → composed policy; tool call → gate → request → check → candidate value; the chain; a combining rule at each level.
4. **A worked example** — two policy files (global `config.json` with `bash: {"*": "ask", "git *": "allow"}`, project `config.local.json` with `bash: {"git push *": "deny"}`), one session grant (`npm test`), and auto-approve; four commands (`git status`, `git push origin`, `npm test`, `rm build`) with their matched rule, rule origin, and decider; the floor case; and one bash command's tree of requests, checks, and candidate values, including a wrapper unit.
5. **Comparison with other systems** — IAM, Cedar, XACML, and OPA mapped onto our terms, with the two collisions called out (IAM's *Action* is the operation; IAM's and XACML's *Effect* is allow/deny, where ours is read/write), each row citing the system's own documentation.

The worked example uses the `origin` strings the code reports today, so it stays true until [#1124], which updates it.

### ADR 0016 K5 amendment

Following the §3 precedent (`#### Amendment (2026-11-28, [#1126])`):

- an `#### Amendment (<date>, [#1165]): the published origin is a structured rule origin` subsection directly under the K5 bullet's section (§1), stating that the published `origin` string is replaced by a structured rule origin (layer; scope and file for a config rule; how a session rule was granted), that a floored rule keeps its origin and carries a floor marker, and that [#1124] implements it as a breaking change;
- the `## Status` paragraph gains an "Amended <date> under §1" sentence, and the frontmatter's `amended:` date moves;
- the `Breaking on upgrade` table gains a row (`The published origin becomes a structured rule origin` / `a consumer matching an origin string no longer matches`);
- the original K5 text stays, as the §3 amendment left §3's.

## Module-Level Changes

| File                                                                   | Change                                                                                                                                                               |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/pi-permission-system/docs/glossary.md`                       | new and rewritten entries per Design Overview; `## Open questions` section; header sentence linking `domain-model.md`                                                |
| `packages/pi-permission-system/docs/domain-model.md`                   | new                                                                                                                                                                  |
| `packages/pi-permission-system/README.md`                              | a row for `docs/domain-model.md` in the docs table, beside the glossary row                                                                                          |
| `packages/pi-permission-system/docs/decisions/0016-policy-channels.md` | the K5 amendment, the Status sentence, the `amended:` date, one `Breaking on upgrade` row                                                                            |
| `packages/pi-permission-system/docs/architecture/architecture.md`      | line ~687's `../glossary.md#origin` link and its sentence ("becomes an origin") → rule origin; this issue's step: its `✅` heading, Mermaid node, and `Landed:` note |
| `packages/pi-permission-system/docs/cross-extension-api.md`            | the `origin` row's "see the glossary's Origin entry" → Rule origin                                                                                                   |
| `.pi/skills/package-pi-permission-system/SKILL.md`                     | the glossary sentence gains `docs/domain-model.md` as the walkthrough of how the terms compose                                                                       |

Predicted unchanged, and the claim each rests on:

- `docs/configuration.md`, `docs/session-approvals.md`, `docs/subagent-integration.md`: no link to `glossary.md#origin` or `#ruleset` (grepped: the only cross-file glossary anchors in the package outside plans and retros are `#channel` ×2, `#origin` ×1, `#scope` ×1, `#surface` ×1).
- ADR 0016's own `docs/glossary.md#channel` reference: the Channel entry keeps its heading.
- Every `src/` and `test/` file: no code changes.

## Test Impact Analysis

Docs only; the verification surface is the commands below, each dry-run at planning time on the current tree.

1. Lint: `pnpm exec rumdl check <file>`, `node scripts/lint/invisible-characters.mjs <file>`, `node scripts/lint/unicode-escapes.mjs <file>` on every edited markdown file — expected clean.

2. Em-dash split scan: `rg -n --multiline ' \n [a-z]' <file>` — expected no match; then read each edited region, since `pi-autoformat` can rejoin a split before the scan sees it.

3. In-file glossary anchors resolve (dry-run today: 29 links, 0 unresolved):

   ```bash
   F=packages/pi-permission-system/docs/glossary.md
   comm -23 <(rg -o '\]\(#([a-z0-9-]+)\)' -r '$1' $F | sort -u) \
            <(rg '^#{2,4} (.*)' -r '$1' $F | tr 'A-Z' 'a-z' | sed -e 's/[^a-z0-9 -]//g' -e 's/ /-/g' | sort -u)
   ```

   Expected: no output.

4. No linker to a removed anchor: `rg -n 'glossary\.md#(origin|ruleset)\b|\]\(#(origin|ruleset)\)' packages/pi-permission-system .pi/skills --glob '!**/plans/**' --glob '!**/retro/**'` — dry-run today: 1 cross-file hit (`architecture.md`) plus in-file hits in the glossary; expected after: none.

5. No bare "origin" or "source" in glossary prose: `rg -n -i '\borigins?\b' docs/glossary.md | rg -v -i 'rule origin'` (dry-run today: 4 lines) and `rg -n -i '\bsources?\b' docs/glossary.md | rg -v -i 'policy source'` (dry-run today: 3 lines); expected after: only code spans quoting a field (`origin`, `decidedBy`) and the `## Open questions` item that names the four `source`s.

6. Every term `domain-model.md` uses links a glossary heading: check 3's command run with `F` set to `domain-model.md` and the glossary's headings, expected no output.

## Invariants at risk

- **Glossary anchors are a linking contract** (the package skill tells every doc to link an entry by its heading anchor).
  Pinned by checks 3, 4, and 6; a renamed heading with a missed linker fails check 4.
- **Docs describe current behavior.**
  The settled `RuleOrigin` shape, the `floor` marker, and the `grantedBy` values are not built; an entry that states them as today's behavior is wrong until [#1124] lands.
  Pinned by review in step 6, against the Non-Goal above.
- **ADR 0016 stays the record of what was decided.**
  The amendment adds to K5 rather than rewriting it, as the §3 amendment did.

## TDD Order

Docs only, so these are `/build-plan` steps; each ends with checks 1–2 on the files it touched and a commit.

1. **Policy-side glossary entries.**
   Rewrite Rule, Action, Decision, Scope, Default and baseline, Fail-closed floor, and Session rule; add Rule key, Policy, Policy source, Policy file, Layer, Composed policy (replacing Ruleset), Rule origin (replacing Origin), and Decider; update the in-file `#origin`/`#ruleset` links and the two cross-file linkers (`architecture.md`'s origin sentence, `cross-extension-api.md`'s `origin` row).
   Verify: checks 3, 4, 5.
   Commit: `docs(pi-permission-system): define policy, policy source, and rule origin in the glossary`.
2. **Confirm, then write, the checking-side entries.**
   Put the proposed checking terms (access, check, check result, resolved action, request, candidate value, the four unit kinds, executed command, combining rule, matched rule) to the operator in one `ask_user` gate, with a one-line definition and an example for each, before writing them; then write the confirmed ones, fix Access intent's "a set of paths", and link Check and Request from Gate.
   Verify each entry against the code it names (`AccessIntent` kinds in `src/access-intent/`, `GateRunner.run` minting `requestId`, `evaluateAnyValue`, `resolveWrapperUnit` in `src/handlers/gates/bash-command.ts`).
   Verify: checks 3, 5.
   Commit: `docs(pi-permission-system): define check, request, and command unit in the glossary`.
3. **Open questions.**
   Add the `## Open questions` section: channel and its `debugLog` example; "runtime knob" (the six settings that change an outcome versus the ten that change presentation or logging); auto-approve's `scope` and "mode"; session rule, session approval, and grant; the four bare `source`s; whether `ruleset` stays; unrestricted's place ([#1119]); inline shell payloads not enumerated into command units; and any step-2 term the operator declined or deferred.
   Commit: `docs(pi-permission-system): list the glossary's open questions`.
4. **The domain model doc.**
   Verify each external-system row against that system's documentation first, and cite it; drop a row that cannot be confirmed rather than keep it from memory.
   Then write `docs/domain-model.md` per Design Overview, add its README docs-table row, the glossary header sentence linking it, and the package skill's sentence.
   Verify: checks 1, 2, 6; run the worked example's `origin` values against `src/policy/rule.ts` (`RuleOrigin`) and its rule order against `composeRuleset` in `src/policy/synthesize.ts`.
   Commit: `docs(pi-permission-system): walk the domain model from units to compositions`.
5. **ADR 0016 K5 amendment.**
   Per Design Overview; check the §3 amendment's shape and copy it.
   Get the date from `date -u +%Y-%m-%d`.
   Commit: `docs(pi-permission-system): amend ADR 0016 K5 to replace the published origin string`.
6. **Roadmap mark and review.**
   Mark this issue's step `✅` (heading and Mermaid node) with a `Landed:` note naming what landed and any step-2 term moved to Open questions; then the pre-completion review, which checks the current-behavior invariant above.
   Commit: `docs(pi-permission-system): mark #1165 landed in the Phase 16 roadmap`.

## Risks and Mitigations

- **The external comparison was made from memory.**
  Step 4 verifies each row against the system's own docs before writing it, and drops what it cannot confirm.
- **The checking-side terms were proposed, not confirmed.**
  Step 2 opens with a confirmation gate; a declined term goes to Open questions instead of the glossary.
- **Unbuilt shapes leak into current-behavior docs.**
  The Non-Goal and the invariant name them; the reviewer checks for the structured origin, `floor`, and `grantedBy` outside the ADR amendment.
- **A renamed anchor breaks a link outside the package.**
  Check 4 greps `.pi/skills/` as well as the package; nothing outside those two trees links a glossary anchor (repo-wide grep at planning time found only the package's own docs).
- **`pi-autoformat` and em-dash corruption in long prose.**
  Check 2 plus a read of each edited region, per `markdown-conventions`.

## Open Questions

- Whether the domain model doc should later absorb the architecture doc's `## Composed ruleset` and `## The authority model` narratives, or keep linking them; decided at the next phase-close doc hygiene, not here.

[#1119]: https://github.com/gotgenes/pi-packages/issues/1119
[#1124]: https://github.com/gotgenes/pi-packages/issues/1124
[#1164]: https://github.com/gotgenes/pi-packages/issues/1164
[#1166]: https://github.com/gotgenes/pi-packages/issues/1166
