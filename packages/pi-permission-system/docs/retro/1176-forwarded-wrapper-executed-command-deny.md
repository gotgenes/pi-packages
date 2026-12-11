---
issue: 1176
issue_title: "pi-permission-system: a serving node's deny on a forwarded wrapper unit's executed command does not deny it"
---

# Retro: #1176 — pi-permission-system: a serving node's deny on a forwarded wrapper unit's executed command does not deny it

## Stage: Planning (2026-12-11T01:17:07Z)

### Session summary

Reproduced the issue through a disposable spike (child `resolveBashCommandCheck` → its `askingUnits` → a real `ResolverServingPolicy`) and prototyped the serving-side deny check, which flipped every headline row to `deny` and left the controls unchanged.
The operator chose the nested wire shape (mirroring `executedCommandUnits`, toward ADR 0013 §10's verdict tree), `fix!:`, and filing the rule-asked floor gap as [#1178], placed as the Phase 16 step after this one.
The plan has six steps: the shared `firstExecutedCommandDeny` extraction, a serving-policy test-helper hoist, the wire reader, the child's stamping, the `fix!:`, and docs.

### Observations

- The first gate recommended a flat list; the operator asked whether a planned move to recursive units and decisions changed that.
  No such issue exists: the direction is ADR 0013 §10's verdict tree, a proposal in the ADR, which the operator wants to pursue, so the nested shape won as the first relation of that tree.
  A gate that offers a smaller wire contract should ask first whether a larger structure it would become legacy to is on the table.
- Reach: for an in-process same-cwd child the serving node composes the child's own rules (agent-scoped), so [#1164] already denies on the child before forwarding; the fix matters only where the nodes' composed policies differ.
  The review log holds 79 forwarded wrapper asks (71 distinct executed commands) since 2026-05-03, none matching the operator's bash denies (measured, regex approximation).
- The wire reader is a bounded constructor over `MAX_UNWRAP_DEPTH` rather than `z.lazy`, so a forged deep nesting cannot recurse past four levels and the reader's bound is the enumerator's constant.
  The spike's deepest real chain was three levels; the naive unquote garbles a fourth.
- The tidy-first assessor recommended extracting the deny walk first (so child and parent share one algorithm) and hoisting `WRAPPER`/`unitsIntent`/`sessionGranting` in `serving-policy.test.ts`; both are steps 1 and 2.
  It also argued for a required `ResolvedUnit.executedCommands` over a spread in `floorUnparsedUnit`, so a site rebuilding the pair must state it; adopted.
  It flagged that `executedCommandsOf` must omit empty lists, or the reader's `.min(1)` escalates every forwarded wrapper ask; it is a named risk with pinning tests.
- Side findings, not filed: the argument speller spells `bash -c 'cd /tmp && rm x'`'s quoted payload as a relative path (`bash -c /…/cd /tmp && rm x`), a bogus but only-additive spelling; and `eval eval eval eval eval rm x` enumerates its executed command as `eval`, which suggests the `eval` peel reads only the first argument (unverified against a deny).

#### Deferred tidyings

- `test/handlers/gates/bash-command.test.ts`: `resolverByCommand` is defined twice, identically (lines ~452 and ~636); not needed by this plan's tests.
- `test/composition-root.test.ts`: the four parent/child forwarding setups repeat about 20 lines each.

## Stage: Implementation — TDD (2026-12-11T01:45:19Z)

### Session summary

All six planned steps landed as their own commits: the shared `firstExecutedCommandDeny` extraction, the serving-policy helper hoist, the wire reader, the child's stamping, the `fix!:` on `ResolverServingPolicy`, and the docs (glossary, configuration, subagent integration, an ADR 0013 amendment, the architecture tree and roadmap `✅`, the package skill).
The `pi-permission-system` suite went from 6,957 to 6,984 tests (+27), and every planned killing mutation reddened exactly its predicted tests.

### Observations

- Deviation: the innermost level of `executedCommandsSchema` uses `z.never().optional()`, not the plan's `z.undefined()`; under zod 4 a `z.undefined()` key is required, so a leaf node without the key was rejected and the four-level round trip dropped the whole intent.
  The recursive builder also needed an explicit `z.ZodType<ExecutedBashCommand[]>` return type (TS7023).
- Deviation: the planned parse-unresolved test used a plain `sudo` wrapper, which `resolveWrapperUnit` floors before `floorUnparsedUnit` can run; the test uses an execution-modifier `time rm x` instead, whose exempt `allow` reaches the unresolved-subtree floor.
- Deviation: the docs commit also updates two `src/` doc comments the plan did not list (`ForwardedAccessFacts.askingUnits` in `permission-forwarding.ts`, `ServingPolicy` in `forwarded-request-server.ts`), found by the planned grep.
- `WRAPPER` had to sit at the top of `serving-policy.test.ts`, not beside the hoisted helper functions at the bottom, because the `describe` bodies that read it run during module evaluation.
- Three step-5 tests were green at Red, as pins of today's behavior: the unit's own deny, the floor's ask when the parent only asks about the executed command, and the older child with no `executedCommands`.
  The first two are killed by a mutation (consulting executed commands before the unit's own deny; making the shared walk return the first non-`allow`); the older-child row is a version-skew pin no single-line mutation reaches.
- Pre-completion reviewer: WARN.
  Reviewer warnings: the plan's "full verdict tree on the wire" follow-up has no issue number; it is deliberately left as an open question until that change is scoped.
  The reviewer's re-derivation found the step-1 refactor decision-equivalent over its own inputs, no empty-list construction site, and the reader's depth bound equal to the enumerator's.

## Stage: Final Retrospective (2026-12-11T04:18:14Z)

### Session summary

One session ran planning, TDD, ship, and this retro on `main`: a spike-backed design gate, six plan steps, and the `pi-permission-system` 50.0.0 release with #1176 closed.
Planning also filed [#1178] (the rule-asked floor gap) and placed it as the Phase 16 step after this one.

### Observations

#### What went well

- Extracting the deny walk first (`firstExecutedCommandDeny`, the tidy-first assessor's recommendation) made the `fix!:` a four-line change to `ResolverServingPolicy.resolveUnit`, and the child and the parent now share one algorithm by construction rather than by two tests agreeing.
- A reusable mutation runner (`/tmp/mutate.mjs`: assert each pattern matches once, run the file, restore the in-memory original) ran 16 mutations across five files with no stray edit left behind and no `git checkout` restore; every mutation killed exactly the tests the plan predicted.
- The prototype in the planning spike checked the design's decisions before any code was written, so the plan's predicted-effect table was measured rather than argued.

#### What caused friction

- `rule-ignored` (operator-caught) — the design gate offered a flat versus nested wire list on contract size alone and recommended flat, without naming the target the change moves toward, though [#1164]'s plan and roadmap step both named ADR 0013 §10's verdict tree.
  `AGENTS.md` principle 6 ("look past the issue to the design it sits in, and name the architectural target") was in context.
  The same widening move is recorded in `packages/pi-permission-system/docs/retro/1115-forwarding-directory-follows-session-store.md` and `packages/pi-subagents/docs/retro/1088-collapsible-transcript-blocks.md`.
  Impact: one extra gate round; the design changed before the plan was written, so no rework.
- `rule-ignored` (self-identified, mechanism fired) — the roadmap-fit `ask_user` for [#1178] carried its briefing only in thinking, and the `ask-user-text-first` guard blocked it; the gate was re-asked as plain text.
  `packages/pi-permission-system/docs/retro/1164-wrapper-executed-command-deny.md` records the same, at the same gate, one session earlier.
  Impact: one blocked call.
- `rule-ignored` (self-identified, mechanism fired) — an early planning command opened with `cd packages/pi-permission-system && …`, which the `cd packages/*` deny rule refused, as in the #1019 and #1164 retros.
  Impact: one denied call.
- `fact` (self-identified) — the plan prescribed `z.undefined()` for the innermost level of the bounded executed-command schema; under zod 4 an object key typed `z.undefined()` is required, so a leaf without the key failed and the round trip dropped the whole intent.
  Verified at this retro against the installed zod 4.6.7: `z.object({ x: z.undefined() }).safeParse({})` fails, while `z.never().optional()` accepts an absent key and rejects a present one.
  The recursive builder also needed an explicit return type (TS7023), which the plan's sketch omitted.
  Impact: one extra red-green iteration (two calls).
- `judgment` (self-identified) — the plan's parse-unresolved stamping test used a plain `sudo` wrapper, which `resolveWrapperUnit` floors before `floorUnparsedUnit` can run; caught while writing the test, and an execution-modifier `time rm x` replaced it.
  Impact: none beyond the rewrite.
- `slip` (self-identified) — a multi-entry `Edit` anchored on `function servingPolicyOver(`, which the file holds twice (a local helper and the module-level one), and the atomic batch was rejected.
  Impact: one retried call.

#### What the operator steered

- `steer:choice`: "We have, I think, an issue to explore moving to a recursive approach to command units and decisions.
  Does that change the recommendation here?", answering the wire-shape question in place of the recommended flat list; then "Maybe it's only a proposal in an ADR, then.
  My mistake.
  But it is something I'm more interested in pursuing."
  The nested shape won as the first relation of ADR 0013 §10's verdict tree.
  Reach: the operator's words make the verdict-tree direction general ("something I'm more interested in pursuing"); it is the same widening move as the 1115 and 1088 entries above.
- `steer:choice`: "2", placing [#1178] as a new Phase 16 step after #1176, against the recommended "out of scope for the roadmap".
  Reach: particular to these cases, by the operator's answer at this retro's gate ("Particular").
  Earlier entries that also override a defer or out-of-scope recommendation at a scope gate: `packages/pi-permission-system/docs/retro/1028-config-file-read-once.md` ("Fold it." against "Defer to a later phase"; "File a follow up." against a recorded note) and `packages/pi-subagents/docs/retro/1088-collapsible-transcript-blocks.md` ("Include in this plan" against deferring).
- The commit type (`fix!:`) and filing the floor gap separately both took the recommended option.

### Diagnostic details

- **Model-performance correlation** — every main-session turn and both subagent runs (the tidy-first assessor and the pre-completion reviewer, read from their transcripts under the session's `tasks/` directory) ran on `anthropic/claude-opus-5-5`; both subagents did judgment-heavy work, so no mismatch.
- **Feedback-loop gap analysis** — no gap: each step ran its own test files at Red and Green, `pnpm run check` after every shared-type change, the full package suite and `pnpm fallow dead-code` before each code commit, and the root gates at baseline, at the end, and before the push.

### Changes made

1. Filed [#1181] (`enhancement`, `pkg:pi-permission-system`): evaluate bash as ADR 0013 §10's recursive verdict tree on the gate and the forwarding wire, closing the pre-completion reviewer's WARN about the plan's unfiled verdict-tree follow-up.
2. `packages/pi-permission-system/docs/architecture/architecture.md` — Phase 16's sweep list records [#1181] as deferred to a later phase (operator decision), committed as `docs(pi-permission-system): disposition #1181 against Phase 16`.

Proposed and declined by the operator: the zod 4 `z.undefined()` fact in the package skill (kept in this retro only), and a `roadmap-fit` line on keeping contract-sharing spin-offs in the phase (the operator called the preference particular).

[#1164]: https://github.com/gotgenes/pi-packages/issues/1164
[#1178]: https://github.com/gotgenes/pi-packages/issues/1178
[#1181]: https://github.com/gotgenes/pi-packages/issues/1181
