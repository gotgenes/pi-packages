# Phase 16: Policy channels

## Findings (planned 2026-11-19)

The declared candidate is the implementation of [ADR-0016](../decisions/0016-policy-channels.md): fourteen issues ([#1102], [#1103], [#1108], [#1110], [#1118], [#1119], [#1120], [#1121], [#1122], [#1123], [#1124], [#1125], [#1126], [#1127]) that the 2026-11-19 backlog triage sequenced as a phase by operator decision, ahead of the sandbox record Phase 15's history had assigned to this number.
Three other carriers named a candidate, and all four went to the operator in the first composition gate: the sandbox record ([#892] with [#802], Phase 15's history), one MCP call identity ([#1014], the phase handoff in [#1001]'s retro), and one structured command description ([#804], the phase handoff in [#963]'s retro).
The operator confirmed ADR 0016.

The cause is that **a channel is spelled, not modelled**.
ADR 0016 decides everything about a policy source per channel (its slot, its trust gate, its strictness, its propagation, its attribution, its writer), and the code has no object to hang any of that on.
The four config scopes are four positional methods on `PolicyLoader`, a four-entry tuple and three separate `invalid` checks in `PermissionManager.resolvePermissions`, four hand-joined file stamps in `getCacheStamp`, eight fields on `ResolvedPolicyPaths`, and four `RuleOrigin` literals.
Scope order is not composed at all: `mergeScopesWithOrigins` merges the scopes' raw permission objects before normalization and recovers each rule's scope afterwards through a parallel origin map, so a key a later scope redefines keeps the position the earlier scope gave it ([#1108]).
The global `config.json` has three readers (`ConfigStore.save`, `FilePolicyLoader.loadGlobalConfig`, `loadAndMergeConfigs`) on two refresh cadences ([#1028]), which is why a knob save can erase the file ([#1102]) and why knobs propagate later than rules ([#1125]).
Every "per channel" decision in the record therefore lands on a hand-enumerated list of sites, and three of the issues change that list: [#1108] reorders it, [#1122] adds two entries, and [#1127] changes how one kind of entry is validated.

The [Composed ruleset](architecture.md#composed-ruleset) section described the config band as a per-scope concatenation, which is the target [#1108] reaches and not what ships; it is corrected in the commit that adds this roadmap so the next planner does not read the target as the baseline.
The authority model names recorded authority as one of three places authority lives and does not yet name its channels; writing that subsection is a deliverable of [#1134].

A second symptom is recorded and not scheduled as its own step.
Provenance is spread over three fields (`Rule.layer`, `Rule.origin`, `PermissionCheckResult.source`), and "did the session layer decide this" is re-asked as `check.source === "session"` at 6 sites in 5 modules.
Issue [#1124] was planned to add the channel detail as a fourth, additive field because the published `origin` values must not change (ADR 0016 K5); the K5 amendment ([#1165]) replaced that with a structured rule origin, which [#1124] landed, folding `Rule.layer` into it.
Issue [#1120] gives the session layer its one precedence rule; whether the six comparisons collapse onto a predicate is re-read at phase close.

Corroboration (fallow, 2026-11-19): health 78 (B) with a trend of -0.5 against the Phase 15 snapshot, dead code 0, duplication 1.5% in 14 clone groups, 3 of them wholly under `src/`.
The complexity flags sit in the hypothesis's own files and are cited as symptoms: `mergeUnifiedConfigs` (cyclomatic 22), `mergeScopesWithOrigins` (cognitive 29), and `normalizeFlatPermissionValue` (cognitive 22).
With real Istanbul coverage fed in, `src/config/config-modal.ts` is the one config-area file in the ten highest-risk files (risk 30.0).
The hotspot list is still led by the bash projection and its tests; `src/config/` plus the manager, scope-merge, and session-rules modules took 38 commits in six months, so this phase heats an area that is cold today, which is the argument for tidying it first.
The repeated-discriminator sweep found the `source === "session"` family above; the rest are validation-edge `typeof` guards and per-node AST dispatch, idiomatic.

The craftsmanship scout **refuted all fourteen** fallow large-function flags on test files (each a nested tree of behavior-named tests) and re-adjudicated `runDescriptor` and `collectPatternCommandTokens`, where the prior verdicts hold.
It found four concentrated clusters, all in the area this phase edits.
`test/policy/permission-manager-unified.test.ts` (4,174 lines, 232 tests) is two trees around 50 flat top-level tests, with session-rule cases in five places, 145 `try`/`finally` cleanup blocks, and 76 constructions through a factory that takes only a permission map; that is [#1133].
The config write path is tested against a module-mocked `node:fs` and a hand-written store fake, which hides a probable live defect: `ConfigStore.save()` writes three knobs and never `doublePressToConfirm`, so the modal's toggle reverts at the next `before_agent_start` (traced in source, not run); that rides [#1102].
The four-scope hard-coding is [#1134], and the merge-logic debt dissolves in the steps that delete it ([#1108], [#1126], [#1127]).

Feasibility probes against the pinned Pi 1.0.0: `registerFlag` and `getFlag` exist on `ExtensionAPI`, and the loader fills a flag's value after the extension factory has run, so [#1118] and [#1119] read their flags at `session_start` and not in the factory body; `pi-tui` exports `Input`, which [#1123]'s editable pattern needs; `jsonc-parser` 3.3.1 is published for the comment-preserving write in [#1102].
No sibling package registers a flag yet, so the first use is a design question on [#1118].

Directory check: skipped — `src/` holds five root files and every module this phase touches has a home in the directory vocabulary.
The write contract lands in `config/`, the auto-approve terminal in `authority/`, and the rules view's home is a design question on [#1103].

Trajectory: the maximum step priority was 20 in Phases 12 through 15 and is 20 here ([#1102]).
No decline, so the regular improvement rotation continues.

The phase opens with twenty steps against the nine-step ceiling, by operator decision at the composition gate.
The ceiling exists to stop discovery manufacturing scope, and this scope is a decided record's implementation list: every step releases on its own, seven are breaking and each ships in its own release, and the tracks let the two demand clusters ([#1118]; [#1122] with [#1123]) start without waiting on each other.
The alternative put to the operator was a split by layer (recorded authority first, live authority and the session layer second), which would have made [#1118] and [#1123] wait for a second planning sweep.

Phase 15 closed with two metric rows short of their targets, and each gets a disposition here.
Production clone groups in `src/` (3 against a target of at most 2) are **accepted** and carried as a floor of 3: two of the groups sit in `access-intent/bash/`, which no step in this phase opens, and the third is a six-line latch shared by `config-issue-reporter.ts` and `policy-issue-reporter.ts`, where an extraction would be the wrong abstraction.
Non-path tokens flagged per month (unmeasured at close) is **superseded**: re-run on 2026-11-19, `measure-path-false-positives.mjs` still reads no row after 2026-08, so the instrument is what failed, and its repair belongs to the phase that reopens the bash projection.

### Open-issue sweep dispositions

- [#1102], [#1103], [#1108], [#1110], [#1118], [#1119], [#1120], [#1121], [#1122], [#1123], [#1124], [#1125], [#1126], [#1127] — adopted as steps: ADR 0016's fourteen implementation issues.
- [#1133] and [#1134] — filed by this session; adopted as steps.
  They are the two preparatory steps the scout's concentrated clusters and the cause call for, ahead of [#1108], [#1120], and [#1122].
- [#1028] — adopted as a step (2nd consecutive sweep, scheduled).
  It already names the I/O half of this phase's cause, so it is adopted under its own number instead of being re-derived.
- [#1115] with [#1052] — adopted as one step (operator decision; [#1052] at its 2nd consecutive sweep, scheduled).
  PR [#1107] is the reference implementation for where the forwarding directory lives and closes with [#1115]; [#1052]'s question of how often the heartbeat is written folds into the same step because both edit the one heartbeat path.
- [#1067] with [#1068] and [#1069] — adopted as one step (operator decision; 2nd consecutive sweep each, scheduled).
  The maintainer's 2026-10-18 reply on [#1067] confirmed all three in source and treats them as one fix, and ADR 0016 §9 traces a second way into the same tree.
- [#780] — adopted as a `docs:` step (operator decision; 3rd consecutive sweep, scheduled).
- [#868] — scheduled as a ride-along on [#1118], the first step that edits `config-schema.ts` (operator decision; 3rd consecutive sweep).
- [#603], [#604], [#691], [#720], [#1031] — requester threads, not steps.
  Issues [#691], [#603], and [#604] close when [#1122] and [#1123] ship, and [#720] and [#1031] when [#1118] ships; PRs [#692] and [#990] stay open as reference implementations until then, per the repo's reimplement-through-TDD practice.
- PR [#983] — out of scope for the roadmap; a review, not a step.
  ADR 0016 §5 admits `authorizerTrust` as proposed, and [#1121] names a cap that it cannot lift, so the review is best finished before [#1121] is planned.
- PRs [#671], [#675], [#1073] — declined by ADR 0016 (§5 and §3); the triage carries their closes and the reply owed on [#1073].
- [#620] — deferred with recorded rationale (explicit operator decision; **5th consecutive sweep**, not a silent re-defer).
  ADR 0016 §5 changes its charter twice over: `authorizerTrust` lifts the envelope cap its second half wanted refined, and [#1118] puts every ask in front of a link that yolo used to hide; it is re-evaluated once both have landed.
  Issue [#698] folds into it when it is scheduled, and [#706] now travels with the wrapper group below.
- [#926], [#680], [#706], PR [#971], [#1129], [#1043], [#1057] — out of scope for the roadmap (operator decision): the wrapper group is decided outside the phase by its own `/plan-issue` on [#926].
  Issue [#926] is at its 2nd consecutive sweep, as are [#1043] and [#1057]; [#680] holds the most reactions of any open item (7, per the 2026-11-19 triage), which is why it stops waiting on [#804].
  The group lives in `access-intent/bash/` and shares no file with this phase, so it can run in a parallel lane.
- [#1147] — filed by [#1108]'s planning; folds into [#1127] (operator decision).
  It is the same K3 strictness class: the schema accepts a pattern map under the universal `"*"` that the policy then drops, and [#1127] already decides how frontmatter treats that value.
- [#892], [#802], [#891], [#822], [#968], [#686] — deferred to the phase after this one, the sandbox record (operator decision in the 2026-11-19 triage).
  Phase 15 recorded them for Phase 16; ADR 0016's implementation now goes ahead.
  Issue [#822] is at its 4th consecutive sweep and the others at their 2nd; the rationale is unchanged (a sandbox subsumes static glob and brace expansion, and the record decides the launcher's manifest shape), and [#686] is owed a reply regardless.
- [#804] and [#952] — deferred to the phase after the sandbox record, the config-shape group ([#804] at its 4th consecutive sweep, [#952] at its 2nd).
  Both mirror the `commandEffects` shape, and the wrapper group no longer waits on them.
- [#1014], [#946], [#984], [#1002] — deferred to a later phase (2nd consecutive sweep each): one MCP call identity answers all four, and none of it shares this phase's channel cause.
- [#1128] — out of scope for the roadmap; first in the triage lane once this roadmap is committed (rank 2).
  A floor-exempt wrapper's inner command is matched without its spellings, a `bash` deny bypass in `handlers/gates/bash-command.ts` that no step here touches.
- [#1083] with PR [#1084], [#1020], [#1096], [#1116], [#1063], [#1065], [#1131], [#1018], [#1130], [#956], [#1082] — out of scope for the roadmap; worked from the triage lane at the ranks the 2026-11-19 run gave them.
  Issues [#1020], [#1063], [#1065], [#1018], and [#956] are at their 2nd consecutive sweep; each is a defect in the bash projection, the path layer, or the forwarding wire, and none is a channel.
- [#1070] — out of scope for the roadmap (2nd consecutive sweep): the reporter has not answered the measured reply, and its design question belongs with the sandbox record.
- [#722], [#925], [#874], [#976], [#941], [#1062] — out of scope for the roadmap; latent, flake, or cosmetic items the triage ranks 21 and 22.
  Issue [#722] is at its 4th consecutive sweep, [#874] at its 3rd, and the rest at their 2nd; none has outside demand, and the next triage run owns whether each stays open.
- [#1198] — filed by [#1121]'s planning; deferred to a later phase (operator decision).
  Protecting an in-process ancestor's project policy files from a child in another working directory needs that ancestor's working directory, a cross-node read ADR 0012 decision 1 does not admit, so it waits on that amendment.
- [#1200] — filed by [#1121]'s implementation; deferred to a later phase (operator decision).
  Projecting the paths of an inline-shell or `eval` payload reopens the bash projection, which this phase leaves closed and whose repair belongs to the phase that reopens it.
- [#654], [#648], [#1105], PR [#1106] — out of scope for the roadmap: the annotation seam ADR 0011 §8 admitted and nobody has built.
  It needs an issue of its own before PR [#1106] can be answered on the merits.
- [#1091], [#1081], [#1094], [#1117] with PR [#638], [#1113] with PR [#1114], [#736] with PR [#749], [#936], [#991], [#1074], [#856] — out of scope for a structural phase; each is a feature request or a reply the triage carries.
  Issue [#856]'s parser half is served by [#1102], whose comment-preserving write adopts a JSONC parser; the `config.jsonc` filename is a channel ADR 0016's set does not include.
  Issues [#736] and [#856] are at their 3rd consecutive sweep and [#936], [#991], and [#1074] at their 2nd.
- [#1104] — out of scope: the label is contextual.
  The body asks that a project-agent child session resolve project trust the way its parent does, and ADR 0016 records that the session's creator sets its trust, so the work is `pi-subagents`'.
- [#1140] — filed by [#1138]'s planning; deferred to a later phase (operator decision).
  A per-directory `index.ts` barrel enforced by fallow's `publicFiles` moves 462 cross-directory imports (measured across both packages), many in `access-intent/`, `authority/`, and `config/`, which this phase's steps edit, and it shares nothing with the channel cause.
- [#1142] — filed by [#1102]'s implementation; folds into [#1122] (operator decision).
  A modal toggle saves the other knobs from the merged config, so a trusted project's values land in the global file; [#1122] already moves the knob writes, so the same change decides which values they carry.
- [#1148] — filed by the #1067 retrospective; out of scope for the roadmap (operator decision).
  A repo-wide markdown lint check for a backtick nested in a single-backtick code span, unrelated to the channel cause.
- [#1149] — filed by [#1115]'s planning; deferred to a later phase (operator decision).
  A forwarding liveness signal with no idle writes is a protocol change to the forwarding tree, not a channel, and [#1115]'s 30-second refresh removes its urgency.
- [#1154] — filed by [#1118]'s sync; deferred to a later phase (operator decision).
  A relayed forwarded ask names the relaying node as its requester, a fidelity defect in the forwarding wire rather than a channel, and today's trees are depth-2.
- [#1158] — filed by [#1028]'s sync; folds into [#1122] (operator decision).
  The shared `ConfigFileReader` parse is aliased into the runtime config by reference, and only a doc comment keeps code from mutating it; [#1122] adds two files to that reader and edits the config types, so it also types the shared parse deeply read-only.
- [#1159] — filed by the #1122 retrospective; out of scope for the roadmap (operator decision).
  A project-local `mutate` tool for `/tdd-plan`'s killing mutations is repo tooling under `.pi/extensions/`, unrelated to the channel cause, and touches no file in this package.
- [#1164] — filed by [#1124]'s planning; becomes a new step after [#1120] (operator decision).
  A wrapper's executed command is never checked against its own rules, so a `deny` on it reaches auto-approve as an `ask`; the step restores ADR 0016 §5's "a deny still holds", which [#1118] relies on.
- [#1177] — filed by the #1164 retrospective; out of scope for the roadmap (operator decision).
  A deny on a substitution inside a wrapper is reported on the wrapper rather than the substituted command; the decision is unchanged, so it is a reporting defect worked from the triage lane, not a channel.
- [#1176] — filed by [#1164]'s planning; becomes a new step after [#1164] (operator decision).
  It is the forwarded half of ADR 0016 §5's "a deny still holds": the serving node cannot see the command a forwarded wrapper unit runs, and the fix changes the forwarding wire, which [#1164] leaves alone.
- [#1181] — filed by the #1176 retrospective; deferred to a later phase (operator decision).
  ADR 0013 §10's recursive verdict tree on the gate and the forwarding wire is a phase-sized redesign of the bash fold, the natural spine of a bash-evaluation phase that would gather the wrapper group, [#1177], and [#804]; it shares nothing with the channel cause.
- [#1178] — filed by [#1176]'s planning; becomes a new step after [#1176] (operator decision).
  A forwarded wrapper unit the child asked about by rule carries no floor, so a serving `allow` approves a wrapper the serving node's own gate would floor; it edits the same asking-unit wire and serving policy as [#1176], so it follows it on Track G.
- [#1165] — filed by [#1124]'s planning; becomes a new step before [#1124] (operator decision).
  [#1124]'s design could not be stated until its words were chosen, and the choice replaces the published `origin` string, so [#1124] gains a hard dependency on it and becomes `feat!:`.
- [#1166] — filed by [#1124]'s planning; out of scope for the roadmap (operator decision).
  A review-log record's session is where a decision was made, a fact ADR 0016 K5 does not cover, so it ships on its own schedule.
- [#1172] — filed by [#1120]'s planning; becomes a new step after [#1120] (operator decision).
  ADR 0016 §7's deny-aware suggestions reach the path-family surfaces, reusing the probe [#1120] adds; [#1120] scoped its first cut to `bash`.
- [#1173] — filed by [#1120]'s planning; deferred to a later phase with the one-MCP-call-identity group ([#1014]) (operator decision).
  The MCP half needs the call's most specific candidate and a probe across its spellings, which is that group's question; a config `deny` already outranks the session layer meanwhile.
- [#1174] — filed by [#1120]'s planning; becomes a new step after [#1120] (operator decision).
  A link's `allow_units` narrowing rebuilds the remaining units' session patterns without the deny probe, [#1120]'s own residual on the same suggestion path.
- [#1182] — filed by [#1178]'s planning; deferred to a later phase with [#1183] (operator decision).
  A forwarded floor-exempt wrapper the child asked about by rule is approved by a parent `allow` its own gate would ask, because the wire carries no exemption or inner command; it is another child-fixed fact on the forwarding wire, the class [#1183] asks whether to keep.
- [#1183] — filed by [#1178]'s planning; deferred to a later phase, beside [#1181] (operator decision).
  Whether a serving node re-derives a forwarded bash command's structure rather than trusting child-projected facts amends ADR 0008 §3 and decides which way the forwarding wire grows, the design question of a bash-evaluation phase; it shares nothing with the channel cause.
- [#1186] — filed by [#1128]'s implementation; out of scope for the roadmap (operator decision).
  A pattern-first command behind a wrapper has its pattern spelled as a path, because the token collector reads a wrapper's arguments generically; it is a bash path-collection defect worked with the wrapper group [#926] decides, and shares nothing with the channel cause.
- [#1187] — filed by [#1128]'s implementation; out of scope for the roadmap (operator decision).
  The wrapper peel reads only a `find` command's first exec clause and ends an exec clause at any `+`, so a reader earns the floor exemption for a command line that also runs or writes; it is a bash wrapper-parsing defect worked with the wrapper group [#926] decides, and shares nothing with the channel cause.
- [#1188] — filed by the #1128 retrospective; out of scope for the roadmap (operator decision).
  A spelling-aware property test that a wrapper never decides its command looser than the bare command; it is the oracle the wrapper group [#926] decides would run first, ahead of [#1186] and [#1187], and shares nothing with the channel cause.
- [#1194] — filed by [#1127]'s implementation; becomes a new step after [#1127] (operator decision).
  Pi's `parseFrontmatter` reads an agent file whose frontmatter opens with `---` and never closes as having no frontmatter, so it loads no rules and reports nothing; it is the one malformed shape [#1127]'s strictness does not reach, and [#1127] is complete.
- [#1248] — filed by #1191's implementation; becomes a new step after [#1194] (operator decision).
  It is the same defect as [#1194] in the shapes that step does not reach: an opening `---` that is misplaced, a divider that ends the block early, or a root tagged as something other than a mapping, still loads no rules and reports nothing.
- [#1249] — filed by #1191's implementation; becomes a new step after [#1248] (operator decision).
  On a case-sensitive file system an agent file's rules are not found when its name differs only in case from the name the agent reports; it is the same silent loss of rules as [#1248], in how the file is found and not how it is read, and #1191 makes it easier to hit.
- [#1197] — filed by [#1119]'s planning; deferred to a later phase (operator decision).
  ADR 0016 §6's provisional out-of-process clause for unrestricted, which no implementation would call yet: `@gotgenes/pi-subagents` spawns in-process, and neither known subprocess implementation sets `PI_SUBAGENT_PARENT_SESSION`.
- [#1201] — filed by [#1103]'s planning; becomes a new step after [#1103] (operator decision).
  Suspending a config deny for the session is ADR 0016 §7 and §8's one config action in the rules view, split out of [#1103] because what identifies the same deny across a reload and where the suspension acts are design questions of their own.
- [#1202] — filed by [#1103]'s planning; becomes a new step after [#1201] (operator decision).
  The serving node's read-only list of the subagent-only grants it issued is ADR 0016 §8's last clause, split out of [#1103] because it needs a new record on the serving side that the view does not.
- [#1203] — filed by [#1103]'s planning; out of scope for the roadmap (operator decision).
  `/permission-system:unrestricted` adopting the whole-argument completions and bare-run usage that [#1103] lands for auto-approve is command ergonomics, unrelated to the channel cause.
- [#1204] — filed by [#1103]'s implementation; becomes a new step after [#1201] (operator decision).
  A later, broader session grant overrides an earlier session `deny` with no warning, since the deny-aware suggestion and the view's marker read only config denies; it is the session-deny half of ADR 0016 §7 and §8, and reuses the deny marking [#1201] settles.
- [#1205] — filed by [#1103]'s implementation; folds into [#1103] (operator decision).
  The rules view's overlay mount carries the scrollback mechanism pi-subagents retired in its ADR 0007; [#1103] has not shipped, so the view is redone docked under [#1103] rather than released floating and corrected after.
- [#1208] — filed by [#1207]'s implementation; out of scope for the roadmap (operator decision).
  A forwarded file-tool ask reaches the serving node without the path the subagent typed; it is a gap in the forwarding wire worked from the triage lane, not a channel.
- [#1209] and [#1210] — filed by the review of PR [#1084]; out of scope for the roadmap (operator decision).
  An unquoted `$HOME` that is a whole argument, and `cd -P`, are gaps in how paths are read from bash commands, which no Phase 16 step touches; [#1181] carries both as cases.
- [#1211] — filed by the #1083 retrospective; out of scope for the roadmap (operator decision).
  Checking `cd` and redirect resolution against real bash guards the bash path walk, which no Phase 16 step touches; it is the check to land ahead of [#1181].
- [#1218] and [#1219] — filed by #1217's implementation; out of scope for the roadmap (operator decision).
  A `skill` deny that does not reach a `read` of the skill's files was a gap in the exposure pass, not a channel, and was worked from the triage lane.
  A forwarded request whose self-protection value is unrecognized can be auto-approved; it is a gap in what [#1121] landed, but latent, since every value that exists today is recognized.
- [#1232] and [#1233] — filed by #1230's planning; out of scope for the roadmap (operator decision).
  A `..` after a symlink, and a `..` in a path matched only as typed (a POSIX absolute on Windows, or a relative path after a `cd` that cannot be resolved), are gaps in how paths are read from bash commands, which no Phase 16 step touches.
- [#1234] — filed by #1230's implementation; out of scope for the roadmap (operator decision).
  A backslash or ANSI-C quote that hides a bash path from the path rules is another gap in how paths are read from bash commands.
- [#1236] — filed by the #1230 retrospective; out of scope for the roadmap (operator decision).
  A project-local tool that shows what the gates would decide for a policy and a tool call is repo tooling, like [#1159], and unrelated to the channel cause.
- [#1240] — filed by the review of P4 in `complexity-review.md`; out of scope for the roadmap (operator decision).
  Withdrawing ADR 0009's completeness guarantee and freezing how paths are read from bash commands touches no Phase 16 step; it is worked from the triage lane, and the freeze lasts until [#892] replaces that reading.
- [#1244] and [#1245] — filed by [#1240]'s planning; out of scope for the roadmap (operator decision).
  A path in `dd if=` or `of=`, and a path whose space is escaped with a backslash, are gaps in how paths are read from bash commands, which no Phase 16 step touches; both meet the freeze's second condition, so they are worked from the triage lane with [#1209] and [#1210].

### Deferred tidyings swept

Every recorded deferral since Phase 15 sits in a file no step of this phase edits, so each stays deferred: the collector-object reshaping of `token-collection.ts` the operator asked this sweep to consider ([#995]'s retro) and the structured command description ([#963]'s retro) both belong with [#804], the `GetoptGrammar` consolidation with [#1057], `runner.ts`'s `runDescriptor` split stays whole on the scout's re-adjudication, and the `node:fs` mock spreads, the `makeCheckResult` duplicates, and `forwarding-io.ts`'s asking-unit field lists stay scattered.
The scout's own scattered findings ride the steps that edit their files and are named there: the `composition-root.test.ts` cast helper and [#868] on [#1118], the untested `project-agent` fail-closed branch on [#1134], and the config write-path test debt on [#1102].

## Health metrics

| Metric                                                          | Baseline (2026-11-19) | Phase 16 target |
| --------------------------------------------------------------- | --------------------- | --------------- |
| Scope-specific load methods in `policy-loader.ts`               | 8                     | 0               |
| `mergeScopesWithOrigins` references in `permission-manager.ts`  | 2                     | 0               |
| Lines naming `loadUnifiedConfig(` in `src/`                     | 9                     | ≤ 4             |
| Legacy-file merges in `config-loader.ts`                        | 3                     | 0               |
| `rewriteAsksToYolo` references in `permission-manager.ts`       | 2                     | 0               |
| `resolveYoloGrant` references in `runner.ts`                    | 2                     | 0               |
| `normalizeFlatPermissionValue` references in `policy-loader.ts` | 2                     | 0               |
| `config.local.json` in `config-paths.ts`                        | 0                     | ≥ 1             |
| `registerFlag` in `src/index.ts`                                | 0                     | ≥ 2             |
| Bare `/permission-system` registrations in `config-modal.ts`    | 1                     | 0               |
| Whole-module `node:fs` mock in `config-store.test.ts`           | 1                     | 0               |
| Flat top-level tests in `test/policy/`                          | 50                    | 0               |
| `try` blocks in `test/policy/`                                  | 152                   | ≤ 80            |
| fallow health score                                             | 78 (B)                | ≥ 78            |
| Production clone groups in `src/`                               | 3                     | ≤ 3             |
| Dead exports                                                    | 0                     | 0               |

Recompute commands (run from the repo root):

- Scope-specific load methods: `grep -cE '^\s+load(Global|Project|Agent|ProjectAgent)Config\(' packages/pi-permission-system/src/config/policy-loader.ts`
- Origin-map merge: `grep -c 'mergeScopesWithOrigins' packages/pi-permission-system/src/policy/permission-manager.ts`
- Legacy-file merges: `grep -c 'mergeUnifiedConfigs(merged, legacy.config)' packages/pi-permission-system/src/config/config-loader.ts`
- Yolo rewrite: `grep -c 'rewriteAsksToYolo' packages/pi-permission-system/src/policy/permission-manager.ts`
- Yolo gate grant: `grep -c 'resolveYoloGrant' packages/pi-permission-system/src/handlers/gates/runner.ts`
- Tolerant frontmatter parse: `grep -c 'normalizeFlatPermissionValue' packages/pi-permission-system/src/config/policy-loader.ts`
- Local config path: `grep -c 'config.local.json' packages/pi-permission-system/src/config/config-paths.ts`
- Launch flags: `grep -c 'registerFlag' packages/pi-permission-system/src/index.ts`
- Bare command: `grep -c 'registerCommand("permission-system",' packages/pi-permission-system/src/config/config-modal.ts`
- Whole-module `node:fs` mock: `grep -c 'vi.mock("node:fs"' packages/pi-permission-system/test/config/config-store.test.ts`
- Health, clone groups, dead exports: `pnpm fallow health --score --hotspots --targets --workspace @gotgenes/pi-permission-system` / `pnpm fallow dupes --workspace @gotgenes/pi-permission-system` (count the groups whose every path is under `src/`) / `pnpm fallow dead-code --workspace @gotgenes/pi-permission-system`
- Health vital signs as of the last phase close: `docs/fallow-snapshot.json`, read by `fallow health --trend`

Three counts need a pipeline, so they live here and not in the table:

```bash
grep -rn 'loadUnifiedConfig(' packages/pi-permission-system/src | wc -l
grep -rhE '^test\(' packages/pi-permission-system/test/policy | wc -l
grep -rhE '^\s+try \{' packages/pi-permission-system/test/policy | wc -l
```

Four rows grep for a name or a place the phase has not created when it opens: `config.local.json` in `config-paths.ts` ([#1122]), `registerFlag` in `src/index.ts` ([#1118], [#1119]), the absence of a bare `permission-system` registration from `config-modal.ts` ([#1103], which redefined the row from a count of namespaced registrations when it landed), and the absence of `normalizeFlatPermissionValue` from `policy-loader.ts` ([#1127]).
The step that creates each must either land it where the row looks or update the row in the same commit, or the delivered-against-predicted check at phase close reads a miss that is only a rename.
The fallow health score is carried as a floor: it is blind to the type-level and ordering wins a cause-driven phase produces.

## Steps

### ✅ [#1133] Group the manager test by concern

**Cause:** one test file holds every concern of `PermissionManager` (scope precedence, session rules, surface and MCP resolution, path surfaces, config paths), two-thirds of it through a filesystem it does not need, so each step of this phase would land its cases in whichever of five places already holds something similar.
Fallow's large-function flag did not fire on it; the scout's read did.

- **Smell:** Category G (concern fusion, a 1,430-line flat block of 50 top-level tests, stale method-named describes) and Category D (filesystem harness where an in-memory one serves).
- **Target:** `test/policy/permission-manager-unified.test.ts`, renamed `permission-manager.test.ts` after its module and grouped by concern under one `describe("PermissionManager")`, with `permission-manager-fail-closed.test.ts` and `permission-manager-yolo.test.ts` folded in; `test/helpers/manager-harness.ts` only where a moved test changes factory.
- **Constraint:** lift and shift, one commit per concern block, and no file under `src/` changes.
  The tests that read a real file stay on the filesystem harness: `getResolvedPolicyPaths`, `PI_CODING_AGENT_DIR`, agent-frontmatter parsing, and `configureForCwd`.
- **Outcome:** no flat top-level `test(` remains in `test/policy/`, the `try` blocks there fall from 152 to at most 80, and the same behaviors are asserted before and after.
  Landed: `test(pi-permission-system): run permission-map-only manager tests in memory`, `drop manager tests another test already asserts`, and one `group the manager's … tests` or `fold the … tests into the manager tree` commit per concern; flat top-level tests read 0 and `try` blocks 36, and the three files' 252 tests are 229 in one, after removing 23 a kept test already asserted.
- **Commit type:** `test:`.
- **Impact 4 / Risk 2 / Priority 16.**

Release: independent

### ✅ [#1102] A knob save never erases what it did not set

**Cause:** the modal's writer re-serializes the file from its *validated* contents, and a rejected file validates to `{}`, so the one shipped write-back channel has no contract about the bytes it does not own.
ADR 0016 §4 states that contract for every extension write, and this step is where it first exists in code.

- **Smell:** Category C (a writer that reads through the loader's fail-closed view) and Category D (the write path is tested only against a mocked `node:fs`).
- **Target:** `src/config/config-store.ts` (`save`), a write-contract module in `src/config/`, `src/config/config-modal.ts`; `test/config/config-store.test.ts` and `test/config/config-modal.test.ts`.
- **Design question the step must settle:** how much of ADR 0016 §4's seven-point contract lands here and how much with [#1123].
  Refusing an invalid file, the comment-preserving edit, and validating the result are this issue's acceptance; the symlink refusal, the restore on a failed reload, and the replacement display may wait for the writer that needs them.
- **Ride-along tidying:** the write path's tests move onto a real temporary directory (the model is `test/config/config-pipeline.test.ts`), the 130-line fused modal test splits by behavior, the four hand-copied `registerCommand` captures become one helper, and the knob list that five functions and `save()` each enumerate becomes one table.
  That table is what makes the `doublePressToConfirm` toggle persist, which `save()` omits today.
- **Outcome:** a save over a file that fails to parse or validate is refused with a notice naming the file and writes nothing; a save over a valid JSONC file keeps its comments, formatting, and unrelated keys; all four modal toggles survive a refresh; `config-store.test.ts` no longer mocks `node:fs` whole.
  Landed: three `test:` commits (the store's write and path-logging tests on a real temp directory, the command test split by behavior over one capture and one store fake, the settings list's toggle path pinned), `refactor(pi-permission-system): drive the settings modal from one knob table`, and six `fix:` commits: the double-press setting persists, `show` lists it, `reset` reports success only when saved, a save refuses an invalid file, keeps the file's rules, comments, and layout (a single-line file, an entry on the `{` line, and a comment on the `{` line are reflowed on the first insert), and writes it owner-only and atomically.
  The write contract is `src/config/config-file-writer.ts`, covering ADR 0016 §4 points 1–4; the whole-module `node:fs` mock in `config-store.test.ts` reads 0.
- **Commit type:** `fix:`.
- **Impact 5 / Risk 2 / Priority 20.**

Release: independent

### ✅ [#1134] The config scopes are one ordered list

**Cause:** a channel has no representation, so its order, its fail-closed behavior, its cache stamp, and its reported path are each spelled at a separate site that names all four scopes.
This is the phase's spine: once the scopes are a list, a reorder, an addition, and a per-entry validation rule are each one edit.

- **Smell:** Category C (a hand-enumerated variant set: `PolicyLoader` is one method per scope, and the `project-agent` scope alone is named 28 times across 5 `src/` files) and Category D (a fake loader that must grow a method per scope).
- **Target:** `src/config/policy-loader.ts` (`PolicyLoader`, `FilePolicyLoader`, `ResolvedPolicyPaths`), `src/policy/permission-manager.ts` (`resolvePermissions`, `derivePolicyLoaderOptions`), `src/config/config-reporter.ts`; `test/helpers/manager-harness.ts`.
- **Soft dependency:** [#1133].
  The harness change reaches fewer scattered call sites once the test file is split.
- **Constraint:** behavior-preserving.
  The composed ruleset, every origin, and both policy notices are the same before and after; the order change is [#1108]'s.
- **Ride-along tidying:** a table test covers the fail-closed floor for every non-global scope, `project-agent` included, which has no manager-level test today; the explicit-path constructor mode only tests use moves into the harness.
- **Design note:** this step also writes the authority model's missing subsection, naming a channel as the unit recorded authority is composed from and recording ADR 0016's slots as the resolved direction.
- **Outcome:** `PolicyLoader` exposes no scope-specific load method (8 declarations to 0), `resolvePermissions` names no scope, and adding a scope is an entry in one list plus its `RuleOrigin` literal.
  Landed: `PolicyLoader.loadScopes` delivers a `PolicyScope` list (origin, config, `floorsWhenInvalid`) from one ordered array of config-file and agent-file sources, and the cache stamp and resolved paths map over the same array; scope-specific load methods read 0, `mergeScopesWithOrigins` references stay at 2 for [#1108], and `project-agent` mentions in `src/` fell from 28 to 7.
  Preparatory `test:`/`refactor:` commits moved explicit-path managers into the harness, routed global-only in-memory managers through one helper, put the loader tests on a tmp fixture, and pinned the floor for every scope over real files; the in-memory fake now takes a scope list.
  At the planning gate the operator chose to have the `config.resolved` log entry report the scopes as one `scopes` array in precedence order, so the step closes with `feat(pi-permission-system)!: list the config scopes in precedence order in config.resolved`.
- **Commit type:** `refactor:` steps, then `feat!:` for the `config.resolved` entry (operator decision).
- **Impact 4 / Risk 2 / Priority 16.**

Release: independent

### ✅ [#1108] A later scope's patterns are placed after an earlier scope's

**Cause:** cross-scope precedence is a side effect of merging raw objects, not a composition of ordered rulesets, so a later scope's catch-all sits wherever the earlier scope first put that key and loses to the earlier scope's specific patterns under last-match-wins.
The fallow signal is `mergeScopesWithOrigins` (cognitive 29), which re-implements `mergeFlatPermissions`' both-objects predicate beside a call to it.

- **Smell:** Category C (precedence decided by key-insertion order; connascence of algorithm between `scope-merge.ts` and `permission-merge.ts`).
- **Target:** `src/policy/scope-merge.ts`, `src/policy/permission-manager.ts` (`resolvePermissions`, `buildConfigRules`), `src/policy/normalize.ts`; `docs/configuration.md` (Merge Precedence), the [Composed ruleset](architecture.md#composed-ruleset) section.
- **Hard dependency:** [#1134].
  Composing per-scope rulesets in slot order needs the scopes as an ordered list.
- **Design question the step must settle:** what a later scope's universal `"*"` means against an earlier scope's surface rules, and whether `config-loader.ts`'s use of `mergeFlatPermissions` for the runtime-config view still has a caller once the manager stops using it.
- **Outcome:** an agent's `bash: { "*": "deny" }` denies `git status` under a global `"git *": "allow"`; each rule carries its scope from normalization, so the parallel origin map and `mergeScopesWithOrigins` are deleted; one `PermissionManager.check` test per resolver pins the order.
  Landed: `composeScopes` (`src/policy/scope-composition.ts`) replaced `mergeScopesWithOrigins` and `buildConfigRules`; `mergeScopesWithOrigins` references in `permission-manager.ts` read 0.
  The design question settled at the planning gate: a later scope's universal `"*"` stays the fallback (operator decision), and `mergeFlatPermissions` keeps its one caller, the bash-ungated warning, aligned so an earlier scope's string catch-all survives a later pattern map.
  The order is pinned through `check` (`evaluateAnyValue`) and `isToolFullyDenied` (`evaluate`) over real agent files; top-level `mcp__` keys are now relocated within their own scope, a second `fix!:`.
- **Commit type:** `fix!:` — a restated catch-all now overrides an earlier scope's specific patterns.
- **Impact 5 / Risk 3 / Priority 15.**

Release: independent

### ✅ [#1067] The forwarding wire validates what it reads (with [#1068], [#1069])

**Cause:** the forwarding tree is a trust boundary read with unchecked casts: a request's `id` and a session id are used as path segments after a `typeof` check, and `readForwardedPermissionRequest` passes unvalidated fields into domain types.
ADR 0016 §9 traces the same weakness on the response side, which [#1121] protects from the gate; this step closes the reader.

- **Smell:** Category C (a wire boundary without a schema; the same asking-unit field list written three times).
- **Target:** `src/authority/forwarding-io.ts` (`readForwardedPermissionRequest`, `asForwardedAccessIntent`), `src/authority/permission-forwarding.ts` (`encodeSessionIdForPath`, `createPermissionForwardingLocation`), `src/authority/forwarded-request-server.ts` (the response path), `src/handlers/permission-gate-handler.ts` (the `toolCallId` read).
- **Constraint:** ADR 0008 §4 keeps the wire tolerant of a skewed peer, so a schema here rejects an unsafe value and must not turn an older peer's missing optional field into a hard deny.
- **Outcome:** a request whose `id` is not a safe identifier is dropped and logged, a session id cannot resolve outside `sessions/`, and the response path is checked for containment before the write.
  Landed: `forwarded-request-schema.ts` parses the request with one Zod schema (tolerance unchanged field for field, pinned first by a characterization pass, except that a non-finite `createdAt`, which no requester writes, is now rejected), and its `id` must pass `isFilenameSafeRequestId`, the narrower rule the relay hop now shares; the serving node names its response after the drained request file, so containment holds by construction rather than by a check; `encodeSessionIdForPath` escapes an all-dot id; `toolCallId` is read through `getEventToolCallId`.
  Three `fix:` commits carry the change, behind `refactor:` and `test:` preparation.
- **Commit type:** `fix:`.
- **Impact 4 / Risk 2 / Priority 16.**

Release: independent

### ✅ [#1115] The forwarding directory follows a relocated session store (with [#1052])

**Cause:** the forwarding directory is derived from the agent directory alone, so an operator who moves Pi's session store still gets a per-second heartbeat rewrite inside the directory they moved sessions out of.
Issue [#1052] is the same path's cost: the heartbeat is written whether or not any forwarding child is waiting.

- **Smell:** Category C (a location derived from the wrong root; a liveness signal produced unconditionally).
- **Target:** `src/config/extension-paths.ts` (`computeExtensionPaths`), `src/index.ts`, `src/authority/forwarding-liveness.ts`, `src/authority/forwarding-manager.ts`; `docs/subagent-integration.md`.
- **Constraint:** parent and child rendezvous in this directory, so its location may depend only on something both are guaranteed to share; PR [#1107] reads the inherited `PI_CODING_AGENT_SESSION_DIR` for that reason.
- **Design question the step must settle:** which of [#1052]'s two remedies (announce on demand, or a slower refresh with a scaled staleness window) the liveness judge can take without lengthening the roughly two-second abandon window.
- **Outcome:** with `PI_CODING_AGENT_SESSION_DIR` set, the forwarding tree lives under it; an idle serving session with no child waiting no longer costs a heartbeat write every second.
  Landed: `computeExtensionPaths` takes an options object whose `sessionDir` (the inherited variable, read once in `index.ts`, `~` expanded, empty ignored) roots `forwardingDir`; the unread `sessionsDir` and `agentDir` fields left `ExtensionPaths` first.
  The design question settled at the planning gate as a slower refresh (operator decision): 30 s refresh, stale after 90 s, and the throttle checks the record still exists so a deleted one reappears at the next tick; exited and killed parents still abandon in about two seconds.
  `forwarding-manager.ts` needed no change, since the store owns the throttle.
  A liveness signal with no idle writes is [#1149], deferred.
- **Commit type:** `fix:`.
- **Impact 3 / Risk 2 / Priority 12.**

Release: independent

### ✅ [#1118] Auto-approve is a terminal reached after the chain

**Cause:** yolo is modelled as recorded authority, rewriting every `ask` to `allow` at composition and again at the gate, so it acts before the authorizer chain and no link ever sees an ask under it.
The authority spine already has the slot it belongs in: a terminal selected per session, the mirror of `DenyingAuthorizer`.

- **Smell:** Category C (one decision made at two sites, `rewriteAsksToYolo` and `resolveYoloGrant`; a runtime mode stored in a file every session reads).
- **Target:** `src/authority/` (a new terminal, `authorizer-selection.ts`), `src/policy/rule.ts` and `permission-manager.ts` (the rewrite and `isYoloEnabled`), `src/handlers/gates/helpers.ts` and `runner.ts` (`resolveYoloGrant` and its call), `src/config/` (the `yoloMode` key, the modal toggle, the status bar), `src/index.ts` (`registerFlag`, the session command); the `### yolo is recorded authority` section above.
- **Design questions the step must settle:** where the flag is read given the loader fills it after the factory runs; how the serving node's command scopes auto-approve to its own asks, forwarded asks, or one requesting agent; and whether the `"yolo"` origin's replacement is a new `RuleOrigin` or lives only on `decidedBy`, since a terminal's grant is not a rule.
- **Ride-along tidying:** issue [#868] (the `authorizerChain` element's description, in `config-schema.ts`, which this step edits to retire `yoloMode`), and a `bootExtension` helper in `test/helpers/make-fake-pi.ts` holding the cast `composition-root.test.ts` repeats 79 times.
- **Outcome:** a link named in `authorizerChain` receives asks under auto-approve; an ask every link defers is allowed, never prompted, and attributed to its setter; a config `yoloMode` key is detected and warned as no longer read; `rewriteAsksToYolo` and `resolveYoloGrant` are gone.
  Landed: `AutoApproval` (`src/authority/auto-approval.ts`) holds a session's scopes, and `AuthorizerSelection` swaps in `AutoApprovingAuthorizer` per ask on a node that adjudicates; the flag is read at `session_start`, before the session's reset starts forwarding, and the command is `/permission-system:auto-approve`, registered in its own module rather than `config-modal.ts`.
  The three design questions settled at the planning gate (operator decisions): the `"yolo"` origin is removed with no replacement `RuleOrigin`, so the setter lives only on `decidedBy`; a relaying node never consults its own auto-approve and records `auto_approve_delegated`; and a headless node serves forwarded asks while auto-approve covers them, so `pi -p --auto-approve` with subagents keeps working.
  The status bar is no longer config-derived (`config/status.ts` is gone); `yoloMode` stays schema-valid and deprecated so an old file is warned, not rejected.
  Recomputed: `rewriteAsksToYolo` in `permission-manager.ts` 2 → 0, `resolveYoloGrant` in `runner.ts` 2 → 0, `registerFlag` in `src/index.ts` 0 → 1, and the `as unknown as ExtensionAPI` casts in `composition-root.test.ts` 80 → 0; the namespaced-command row stays 0, since it counts `config-modal.ts` and belongs to [#1103].
- **Commit type:** `feat!:` — the `yoloMode` key is no longer read, the published `"yolo"` origin is removed, and links now see asks under auto-approve.
- **Impact 5 / Risk 3 / Priority 15.**

Release: independent

### ✅ [#1126] The legacy config files are no longer read

**Cause:** three retired file locations are still merged into the runtime knobs and `commandEffects` with their validation issues suppressed, so a channel the docs call migrated away still changes behavior, silently.

- **Smell:** Category A (a dead subsystem kept alive by a migration notice).
- **Target:** `src/config/config-loader.ts` (`loadAndMergeConfigs`, `mergeUnifiedConfigs`), `src/config/config-store.ts` (`logResolvedPaths`), `src/config/config-paths.ts`; `docs/migration/legacy-to-flat.md`.
- **Ride-along tidying:** `mergeUnifiedConfigs` hand-writes the same override pick five times and its JSDoc is detached by a comment block; with three of five layers gone, the pick becomes one helper.
- **Outcome:** none of the three files contributes a value; each, when present, raises one notice saying it is no longer read and where to move it; `loadAndMergeConfigs` merges two layers.
  Landed: `findLegacyPolicyFiles` (`config-loader.ts`) is the one place that asks which `pi-permissions.jsonc` files exist, and the loader's notice for each links `docs/migration/legacy-to-flat.md#legacy-file-locations` with no `mv` line, which overwrote an existing `config.json`.
  The install-directory file is no longer detected at all (operator decision, ADR 0016 §3 amended): `EXTENSION_ROOT` had resolved to `<install dir>/src` since the configuration modules moved under `src/config/`, so it had been looked for at the wrong path since 31.1.1; `EXTENSION_ROOT`, `getLegacyExtensionConfigPath`, the `extensionRoot` parameter, and the `config.resolved` entry's `legacyExtensionConfigDetected` are gone.
  The ride-along landed as `OVERRIDE_WINS_KEYS` and `copyOverrideWins`, pinned first by a characterization table over all fifteen keys.
  Recomputed: legacy-file merges in `config-loader.ts` 3 → 0, and lines naming `loadUnifiedConfig(` in `src/` 7 → 4.
- **Commit type:** `feat!:` — whatever a stale legacy file set stops applying.
- **Impact 3 / Risk 2 / Priority 12.**

Release: independent

### ✅ [#1028] Each config file is read once

**Cause:** the extension settings and the permission policy are derived from the same file by two loaders that never share a result, on different refresh cadences, so the two views of one file can disagree.

- **Smell:** Category A (dual reading of one source) and Category C (two cadences for one file).
- **Target:** `src/config/config-store.ts`, `src/config/policy-loader.ts`, `src/config/config-loader.ts` (`loadUnifiedConfig`, `loadAndMergeConfigs`).
- **Soft dependency:** [#1126].
  With the legacy layers gone, both loaders read exactly the same two files, which is what makes one read expressible.
- **Constraint:** `ConfigStore.refresh` takes no `ExtensionContext` and must keep that property, and the manager must stay string-based (ADR 0002).
- **Note:** the locator/reader split of `FilePolicyLoader`'s scope sources is [#1127]'s ride-along tidying; if this step is planned first, the split lands here instead, so this step replaces only the config-file reader.
- **Outcome:** each `config.json` is parsed and validated once per change, the settings view and the policy view derive from that one result, and the lines naming `loadUnifiedConfig(` in `src/` fall from 9 to at most 4.
  Landed together with [#1125] in one plan (operator decision): `ConfigFileReader` (`src/config/config-file-reader.ts`) parses each file once per stamp, and `index.ts` hands the one instance to `ConfigStore` and `PermissionManager`; a `node:fs` read count pins it, reading the global file 4 times across a session start, a prompt, and a tool call before and once after.
  The locator/reader split stayed [#1127]'s ride-along (operator decision: it did not shrink this step).
  Recomputed: lines naming `loadUnifiedConfig(` in `src/` 4 → 2.
- **Commit type:** `refactor:`.
- **Impact 4 / Risk 3 / Priority 12.**

Release: independent

### ✅ [#1125] Knobs and `commandEffects` take effect at the next tool call

**Cause:** rules propagate from a per-check file stamp and knobs from a per-prompt refresh, so one edit to one file takes effect at two different moments (ADR 0016 K7).

- **Smell:** Category C (two propagation cadences for one channel).
- **Target:** `src/config/config-store.ts` (`refresh`), `src/handlers/session-turn-prep.ts`, `src/session/permission-session.ts` (`refreshConfig`).
- **Hard dependency:** [#1028].
  One read is what gives the knobs the stamp the rules already use.
- **Outcome:** an edit to a knob or a `commandEffects` declaration is in effect at the next tool call, in both directions, and the status bar follows it.
  Landed: `ConfigStore` reloads before any read once a file its last load read has a new stamp, so the edit is in effect at the next read; `session-turn-prep.ts` and `permission-session.ts` did not change, since the per-prompt refresh stays.
  A save no longer patches the in-memory config, so a knob a trusted project also sets shows the project's value right after a toggle.
  The status-bar clause was already moot: [#1118] made the status bar auto-approve's own indicator.
- **Commit type:** `fix:`.
- **Impact 3 / Risk 2 / Priority 12.**

Release: independent

### ✅ [#1122] A machine-local `config.local.json` at the global and project scopes (with [#1142], [#1158])

**Cause:** there is no channel for personal policy that should not be committed, and no file an extension write may target without machine-editing an authored one (ADR 0016 §2 through §4).

- **Smell:** Category C (a missing channel; every write today lands in an authored file).
- **Target:** `src/config/config-paths.ts`, `src/config/policy-loader.ts` (two entries in the scope list), `src/policy/rule.ts` (`RuleOrigin`), `src/config/config-store.ts` (knob writes move to the global local file), `src/config/config-modal.ts` (which knob values a toggle saves), `src/config/config-schema.ts`, `src/config/config-file-reader.ts` and `src/config/config-loader.ts` (a deeply read-only view of the shared parse, [#1158]); `docs/configuration.md`, `config/config.example.json`.
- **Hard dependency:** [#1108], [#1102].
  The slots mean nothing until scopes compose in order, and the knob writes move through the write contract.
- **Soft dependency:** [#1028].
  Landed after it, two files join one reader instead of two.
- **Design question the step must settle:** whether the two local files add `RuleOrigin` literals or ride the additive channel field [#1124] was then planned to introduce, given ADR 0016 K5 froze the published values and said nothing on adding one.
- **Outcome:** both files load after their scope's `config.json`, each as its own scope with per-scope sugar expansion and strict validation; an invalid project-local file floors like the project file; both join the per-check stamp; no `config.json` is machine-written; a toggle never copies a knob value another scope contributed into the global file ([#1142]); a write into the shared config parse, or into a value `ConfigStore` hands out from it, fails to compile ([#1158]).
  Landed: `FilePolicyLoader` reads six scopes, each `config.local.json` a config-file source beside its scope's `config.json` (`getLocalConfigPathBeside`), and `loadAndMergeConfigs` became a fold over an ordered file list that reads the same four files.
  The design question settled at the planning gate: the local files add the `global-local` and `project-local` `RuleOrigin` literals, additive under K5 (operator decision), and their `commandEffects` are attributed `declared-global-local` / `declared-project-local`; both local files floor when invalid (K3), the global one included.
  Also at the gate: a toggle saves only the knob it changed ([#1142]), and each config file's validation issue leads with its path.
  [#1158] landed as a `DeepReadonly` type over the cached parse, the merged config, `ConfigStore.current()`, `declaredCommandEffects()`, and `ScopeConfig.permission`.
  Recomputed: `config.local.json` in `config-paths.ts` 0 → 1; lines naming `loadUnifiedConfig(` in `src/` stay 2.
- **Commit type:** `feat:`.
- **Impact 5 / Risk 3 / Priority 15.**

Release: independent

### ✅ [#1165] The domain vocabulary is written down

**Cause:** the package's words for its units overlap: `origin` holds a scope, a layer, and a rewrite in one string; "source", "scope", and "policy" each name several things; and the glossary defines neither a check nor a request, so [#1124]'s design could not be stated without first choosing its words.

- **Smell:** Category E (one concept under several names, and one name over several concepts).
- **Target:** `docs/glossary.md` (new entries, rewritten entries, an `Open questions` section), a new `docs/domain-model.md`, and an amendment to ADR 0016 K5 (`docs/decisions/0016-policy-channels.md`).
- **Constraint:** docs only; the code renames the vocabulary implies land in the steps that change that code, starting with [#1124].
- **Outcome:** a policy is one policy source's rules and the composed policy is their composition; a rule origin, a matched rule, a decider, a check, and a request each have an entry; the walkthrough runs from the fundamental units to their compositions through one worked example; the terms not yet settled are listed as open questions; and K5 records that the published `origin` string is replaced by a structured rule origin.
  Landed: the glossary gained the policy-side entries (rule key, policy, policy source, policy file, layer, composed policy, rule origin, decider) and the checking-side ones (request, check, candidate value, matched rule, resolved action, check result, combining rule, command unit and its compound, nested, and wrapper kinds, executed command), with Composed policy and Rule origin replacing the Ruleset and Origin entries and their anchors.
  "Access" was declined at the confirmation gate and joined the ten open questions; the floor entry now says the session layer is not floored, which a measurement through the real manager showed.
  `docs/domain-model.md` cites each external system's documentation, and OPA's "input" was dropped as unconfirmed.
- **Commit type:** `docs:`.
- **Impact 3 / Risk 1 / Priority 15.**

Release: independent

### ✅ [#1124] Each decision is attributed to the channel that produced it

**Cause:** `origin` names a scope and nothing finer, so the review log cannot say which file, which setter of a runtime mode, or which kind of session rule decided (ADR 0016 K5).

- **Smell:** Category C (provenance spread over `layer`, `origin`, and `source`, none of which names a channel).
- **Target:** `src/authority/decider.ts`, `src/policy/rule.ts`, `src/service/permission-events.ts`, `src/logging/`; `docs/cross-extension-api.md`.
- **Hard dependency:** [#1165].
  The rule origin's shape, the floor marker, and the decider are its terms.
- **Soft dependency:** [#1122].
  Landed after it, the local files are attributed from the start, and the steps behind it ([#1123], [#1103], [#1119]) add their own detail as they land.
- **Constraint:** the published `origin` string is replaced by the structured rule origin on the event, `PermissionCheckResult`, the review log, and `decidedBy` (ADR 0016 K5 as amended by [#1165]); an older child reading a newer parent's `decidedBy` loses the attribution, never the decision.
- **Outcome:** a review-log record and a `permissions:decision` event name the file a rule came from, and a session rule says whether a prompt, a forwarded grant, or a human edit created it.
  Landed: `RuleOrigin` is `{ layer }` plus a config rule's `scope` and `file` (`PolicyScope` now names its file), the default rule's file when one set `"*"`, or a session rule's `grantedBy` (`prompt`, `forwarded`, `serving`; the human edit is left to [#1103]); `Rule.layer` folded into it.
  The fail-closed floor became a `floor` marker that keeps the origin, published as `ruleFloor`; the event gained `setter` (the decider stays off the bus); every runner-run gate's review-log entries name the asking rule's origin, the ask's entries through the prompter; the skill-read gate and the unparseable floor report a real rule origin instead of `builtin`; and `DecisionSource` became `Decider`.
- **Commit type:** `feat!:` — the published `origin` changes from a string to a structured rule origin.
- **Impact 3 / Risk 3 / Priority 9.**

Release: independent

### ✅ [#1120] A config deny outranks the session layer

**Cause:** the session layer is appended after every config rule, so principle 3's "session approvals are just more rules" lets an over-broad session `allow` beat a config `deny`, and the over-broad pattern is the package's own suggestion.

- **Smell:** Category C (precedence by concatenation order where the record wants a rule; a suggestion built without reading the denies it would cover).
- **Target:** `src/policy/permission-manager.ts` (`check`), `src/presentation/pattern-suggest.ts`, `src/authority/` (the dialog's default option); [design principle](architecture.md#design-principles) 3.
- **Soft dependency:** [#1133].
  The session-rule tests are in five places until the split.
- **Constraint:** pinned by a `PermissionManager.check` test per resolver (`evaluate` and `evaluateAnyValue`), because a prototype passed on one while the other stayed overridable.
  A trusted project may still loosen a global deny (ADR 0001).
- **Outcome:** a config `deny` is final against any session rule; a suggestion that would cover a config deny names it and defaults to the exact command.
  Landed: `evaluateWithSessionLayer` (`rule.ts`) resolves the composed rules first and keeps a `deny` there, and every `check` intent kind resolves through it, pinned by one `check` test per intent kind (the per-resolver constraint, since the evaluators had collapsed into `evaluateAnyValue`); a universal `"*": "deny"` counts, a fail-closed floored `ask` does not.
  The suggestion half shipped for `bash` only (operator decision): `denyPatternsCoveredBy` probes each reachable deny's pattern as a value, `PermissionResolver` serves it as the `DenyCoverage` role, and a covering arity pattern becomes the exact command with `(config denies "…")` on the label, per unit of a chain.
  The broad pattern is not offered until [#1123]'s editor; path suggestions are [#1172], narrowed chain asks [#1174], and MCP [#1173].
- **Commit type:** `fix!:` — a session `allow` that overrode a config `deny` no longer does.
- **Impact 5 / Risk 3 / Priority 15.**

Release: independent

### ✅ [#1172] Path-family session suggestions say when they cover a config deny

**Cause:** a path ask's directory-level session suggestion is built without reading the config denies it would cover, and the directional label is rebuilt from the grants in the authorizer, so it cannot name one (ADR 0016 §7).

- **Smell:** Category C (a suggestion built without reading the denies it would cover).
- **Target:** `src/handlers/gates/` (the four path gates and the per-tool gate's path branch), `src/authority/local-user-authorizer.ts` (the directional labels), `src/presentation/pattern-suggest.ts`.
- **Hard dependency:** [#1120].
  It adds the `denyPatternsCoveredBy` probe and the bash label this step extends.
- **Outcome:** a path session suggestion that would cover a config deny names it and defaults to the exact path.
  Landed: `PathSessionSuggester` (`src/handlers/gates/path-session-suggester.ts`) builds the grant for the four path gates and the per-tool path branch, probing each directory scope through its absolute and cwd-relative spellings (`approvalPatternSpellings`) on the proven surface and on the bare family, which `PermissionResolver` folds over both members.
  A covering scope falls back to the exact path; the denies ride the local `promptDetails.coveredDenies`, and `LocalUserAuthorizer` names each width's own on its two rows, the widened row keeping the proven row's patterns (operator decision).
  A wildcard-led deny (`*.env`) under a subdirectory grant stays ADR 0016's residual (operator decision: no glob-intersection test), and a forwarded ask's label is unchanged.
- **Commit type:** `feat:`.

Release: independent

### ✅ [#1174] A narrowed bash chain ask keeps the gate's deny-aware session patterns

**Cause:** `narrowAsk` re-derives the remaining units' session patterns from command text, on a node that may not hold the child's rules, so a narrowed ask drops the deny-aware choice the gate made.

- **Smell:** Category C (a child-fixed choice recomputed downstream).
- **Target:** `src/authority/ask-narrowing.ts`, possibly `AskingBashUnit` (`src/types.ts`) and the forwarded-request reader.
- **Hard dependency:** [#1120].
- **Outcome:** a narrowed ask grants, for each remaining unit, the pattern the gate chose, and its label still names the covered denies.
  Landed: `AskingBashUnit` gained a child-fixed `coveredDenies` (operator decision over filtering the original grants by inference), stamped once by `describeToolGate`, which builds its chain option from the same stamped units, and accepted by the forwarded-request schema, so a serving node's narrowing keeps the child's exact grant; `suggestBashChainSessionPatterns` takes units whose denies are decided (`bashCoveredDenies`); and a narrowed ask offers a session option only when the original offered every pattern it would grant (operator decision), so a unit from a requester that predates the fact falls back to its arity pattern only where the original offered it (for that unit or a sibling) and otherwise leaves no session option.
- **Commit type:** `fix:`.

Release: independent

### ✅ [#1164] A deny on a wrapper's executed command denies the wrapper

**Cause:** a wrapper's executed command is never a command unit, and `resolveCommandUnit` checks it only when the wrapper's own rule allows and an exemption holds, so a `deny` on it never reaches the fold.
Since [#1118] made auto-approve a terminal, `sudo rm x` runs under `rm *: deny`, against ADR 0016 §5's "denies never escalate, so they still hold".

- **Smell:** Category C (ADR 0013 §10's wrapper combinator is unbuilt; the flat unit list cannot see a check that depends on another check).
- **Target:** `src/handlers/gates/bash-command.ts` (`resolveCommandUnit`, `resolveWrapperUnit`), `src/access-intent/bash/wrapper-analysis.ts` (the executed command).
- **Design question the step must settle:** a targeted tightening inside the flat fold, or the wrapper as the first combinator of ADR 0013 §10's verdict tree; whether re-parsing an inline-shell payload (`bash -c`) lands here or on its own; and whether §11's "inherits the inner command's verdict" applies only where the floor would.
- **Constraint:** through a wrapper that changes privilege or supplies arguments (`sudo`, `env`, `xargs`, `find -exec`), the executed command may only tighten; relief stays per wrapper kind, as §11 bounds it.
- **Outcome:** a `deny` on a wrapper's executed command denies the wrapper unit (`sudo rm x`, `xargs rm`, `find . -exec rm {} ;`, and `time rm x` under `rm *: deny`), whatever the wrapper's own rule says, so auto-approve never answers it.
  Landed: the wrapper combinator's tightening half (operator decision over a string match, which a 90,857-command corpus showed catches none of the multi-statement `bash -c` scripts that carry the real cases): the enumerator re-parses each wrapper unit's `executedUnit` into `executedCommandUnits`, and `executedCommandDeny` reads only a `deny` from them, ahead of the floor and past a session grant; the relief half keeps its shipped reading ([#926]), and the serving node's half is [#1176].
- **Commit type:** `fix!:` — an ask on a wrapped, denied command becomes a deny.
- **Impact 5 / Risk 3 / Priority 15.**

Release: independent

### ✅ [#1176] A serving node's deny on a forwarded wrapper unit's executed command denies it

**Cause:** a forwarded asking unit carries the wrapper's own text and spellings and nothing naming the command it runs, so the serving node's `deny` on that command never matches, and its auto-approve answers the ask.

- **Smell:** Category C (a child-fixed fact the local gate reads that the forwarding wire does not carry).
- **Target:** `src/types.ts` (`AskingBashUnit`), `src/handlers/gates/bash-command.ts` (`withAskingUnits`), `src/authority/forwarded-request-schema.ts` (`askingUnitSchema`), `src/policy/serving-policy.ts`.
- **Hard dependency:** [#1164].
  It adds the executed-command units the child would forward.
- **Constraint:** the executed-command units are child-fixed, never re-derived at the serving node, and read deny-only there; an older serving node must still read a newer child's request.
- **Outcome:** a parent `deny` on the command a forwarded wrapper unit runs denies that unit, so the parent's auto-approve never answers it.
  Landed: each asking wrapper unit carries its `executedCommands`, nested as the enumerator found them (operator decision, toward ADR 0013 §10's verdict tree) and bounded on read at `MAX_UNWRAP_DEPTH`; the child's gate and `ResolverServingPolicy` read them through one walk, `firstExecutedCommandDeny`, deny-only, ahead of the serving node's session grant and the child's floor.
- **Commit type:** `fix!:`.

Release: independent

### ✅ [#1178] A forwarded wrapper unit keeps its floor whatever rule the child asked on

**Cause:** the child raises a wrapper floor only when the wrapper's own rule allows, so a unit it asked about by rule is forwarded with no floor, and a serving `allow` approves a wrapper the serving node's own gate would floor to `ask`.

- **Smell:** Category C (a child-fixed fact the serving node needs is stamped only on one branch of the child's decision).
- **Target:** `src/handlers/gates/bash-command.ts` (`resolveWrapperUnit`, `withAskingUnits`), `src/types.ts` (`AskingBashUnit`), `src/authority/forwarded-request-schema.ts`, `src/policy/serving-policy.ts` (`honorChildFloor`).
- **Soft dependency:** [#1176].
  Both edit the asking-unit wire and the serving node's unit check, so this one follows it.
- **Design question the step must settle:** whether the floor that *would* apply rides `floor` (changing its meaning from "the floor that raised it") or a field of its own.
- **Outcome:** a forwarded non-exempt wrapper unit is floored on the serving node exactly as that node's own gate floors it, so a parent `"*": "allow"` asks for a child's forwarded `sudo rm x` (`sudo ls` is floor-exempt, so the parent's own gate allows it too).
  Landed: every asking unit names the floor its `allow` takes, decided by the parse through `wrapperAllowOf` and `allowFloorOf` (a covered wrapper's, else `<unparsed-bash-subtree>`, which the step also covers), in the existing `floor` field (operator decision), so an un-upgraded serving node honors it; the `forwarded_permission.prompted` entry names only a floor that clamped the serving node's `allow`, and a narrowed ask leaves each floor on its unit (operator decisions); a forwarded floor-exempt wrapper's inner-command rule is [#1182], and whether the serving node should derive these facts itself is [#1183].
- **Commit type:** `fix!:` — a forwarded wrapper a serving `allow` approved now asks.

Release: independent

### ✅ [#1123] An approval or a denial can be saved from the prompt

**Cause:** a human's ruling cannot outlive the session, so principle 8's "persistence determines lifetime" has only two of its three lifetimes.

- **Smell:** Category C (the third lifetime of a ruling has no writer).
- **Target:** `src/authority/` (the prompt component and its decision), `src/config/` (the write contract's remaining points), `src/presentation/`, `src/logging/`; `docs/configuration.md`.
- **Hard dependency:** [#1122].
  The local files are the only place a save may write.
- **Soft dependency:** [#1120].
  A pattern saved to disk outlives the session, so the deny-aware suggestion should exist before a broad one can be persisted.
- **Constraint:** only a human at this node's own prompt may persist; a forwarded ask, a link's verdict, and an auto-approval stay live-only (ADR 0016 §4).
- **Outcome:** a local ask offers a project save (trusted projects only) and a global save for `allow` and `deny`, with an editable pattern, a summary of the exact rule and file, a notice afterwards, and a re-shown prompt when the save fails; every save is review-logged.
  Landed: the dialog gained `e` (edit the proposal, one grant at a time; the session choice carries an edit on `narrowedGrants`, local and forwarded) and `p` (a save step of allow/deny × project/global rows), both yielding their letter to an existing remap; `LocalAsk` in `local-user-authorizer.ts` previews, confirms (`confirmRuleSave`; a project summary can be turned off with `projectSaveSummary`), checks the release signal `AskDialogQueue` now hands its presentation, writes through `RuleSaver` (`src/config/rule-saver.ts`), notifies, and on a failure shows the prompt again with a banner, deny-only after a deny save; the write contract's points 5–7 landed in `config-file-writer.ts` (symlink and root refusal, uncached read-back and restore, `previewConfigRules`), points 5–6 covering the modal's knob writes too; the `select` fallback offers the same edit and save (operator decision).
- **Commit type:** `feat:`.
- **Impact 4 / Risk 3 / Priority 12.**

Release: independent

### ✅ [#1127] An agent's frontmatter `permission:` block is validated strictly (with [#1147])

**Cause:** a classifier is used as a guard: `normalizeFlatPermissionValue` answers "what is this entry" and drops what it does not recognize, so a typo in a deny's action silently removes the deny (ADR 0016 K3).

- **Smell:** Category C (shared predicate, different burden of proof; a fail-open parse on a channel that can only tighten by being read).
- **Target:** `src/config/policy-loader.ts`, `src/config/config-loader.ts` (`normalizeFlatPermissionValue`), `src/config/config-schema.ts` (the `permission` object's schema, reused, and the universal `"*"` key's schema narrowed to a permission state for [#1147]).
- **Soft dependency:** [#1134].
  Marking an agent scope invalid is one flag on a list entry once the scopes are a list.
- **Ride-along tidying:** `FilePolicyLoader`'s two scope-source classes (`ConfigFileScopeSource`, `AgentFileScopeSource`) become one source composed of a *locator* (which file holds the scope for an agent: one fixed path, or `<dir>/<agent>.md`; and the location it reports) and a *reader* (how that file becomes a `ScopeConfig`: strict `loadUnifiedConfig`, or frontmatter extraction).
  The name, `floorsWhenInvalid`, the mtime cache keyed by file path, the stamp, and `resolvedPath()` then live once instead of in both classes.
  Land it as a `refactor:` ahead of this step's `fix!:`, which then swaps only the frontmatter reader; the same split lets [#1028] swap only the config reader and gives ADR 0016 §3's downstream path provider a locator to implement.
  Recorded at [#1134]'s sync (operator decision), where the reviewer flagged the two classes' duplicated `scope()`/`resolvedPath()`.
- **Outcome:** a malformed block marks the agent scope invalid, floors the composed policy `allow` to `ask`, and is reported per issue; the rest of the frontmatter document stays tolerant; `normalizeFlatPermissionValue` has no caller in `policy-loader.ts`; a pattern map under the universal `"*"` key is rejected in a config file and in frontmatter instead of silently becoming `ask` ([#1147]).
  Landed: the frontmatter is parsed with Pi's `parseFrontmatter` rather than the line splitter `yaml-frontmatter.ts`, which is gone (operator decision: the splitter misread the docs' own comment-suffixed and `exa:*` examples), and `parseAgentFrontmatter` (`src/config/agent-frontmatter.ts`) validates an own `permission` key through `validateUnifiedConfig`; an agent scope carries its issues on `ScopeConfig.issues`, and `getPolicyIssues` lists each as `'<file>': <issue>` ahead of the fail-closed notice.
  A YAML tag, anchor, or alias inside the block is an issue too, since YAML strips it from the value and an unquoted `!x:` pattern would otherwise widen to the whole surface (found at pre-completion review), including a `permission` key spelled another way (an alias, a `!!binary` key), alone or shadowing a literal one, caught by comparing the inspected block's value with the one Pi's parse returned; `yaml` became a direct dependency, pinned exactly to the version Pi pins so the guard and Pi's parse read one parser.
  The ride-along landed as one `ScopeSource` over a locator and the existing `ConfigFileSource` port, with `ConfigFileReader` taking its text parser, so the agent scope's stat-first read went into the reader.
  Recomputed: `normalizeFlatPermissionValue` references in `policy-loader.ts` 2 → 0 (the function is deleted), and lines naming `loadUnifiedConfig(` in `src/` 2 → 1.
- **Commit type:** `fix!:` — a malformed block now floors where it used to drop entries silently.
- **Impact 4 / Risk 2 / Priority 16.**

Release: independent

### ✅ [#1194] An agent file whose frontmatter never closes fails closed

**Cause:** Pi's `parseFrontmatter` reads a file that opens with `---` and has no closing `---` as having no frontmatter, so `parseAgentFrontmatter` returns a valid, empty scope and the agent inherits the lower scopes' allows (ADR 0016 K3).

- **Smell:** Category C (a fail-open read on a channel that can only tighten by being read).
- **Target:** `src/config/agent-frontmatter.ts` (`parseAgentFrontmatter`, `delimitFrontmatter`); `docs/configuration.md` (Frontmatter Format).
- **Hard dependency:** [#1127].
- **Design question the step must settle:** what counts as an opened block: Pi's own `startsWith("---")`, which also floors a body that opens with a Markdown thematic break, or a first line that is exactly `---`.
- **Outcome:** an agent file whose frontmatter opens and never closes marks the agent scope invalid, floors the composed policy `allow` to `ask`, and is reported as `'<file>': Failed to read config: …`.
  Landed: the opener is Pi's own `startsWith("---")` (operator decision), so a body with no frontmatter that opens with a thematic break and has no later `---` line floors too; `frontmatterText` became `delimitFrontmatter`, which tells no frontmatter, an unclosed block, and a closed block's text apart, and `parseAgentFrontmatter` delimits once and hands the closed text to the tag/anchor guard.
  The issue reads `Failed to read config: the frontmatter opened with '---' has no closing '---'`; pi-subagents' reading of the same file is [#1196].
- **Commit type:** `fix!:` — such a file loaded with no rules; it now floors.

Release: independent

### [#1248] An agent file whose frontmatter is misplaced or tagged fails closed

**Cause:** `parseAgentFrontmatter` reads a file as Pi does, and Pi finds no block unless `---` starts the file, drops the character after it, closes the block at the first line that starts with `---`, and returns whatever root the YAML has; each of those reads as a valid, empty scope, so the agent inherits the lower scopes' allows (ADR 0016 K3).

- **Smell:** Category C (a fail-open read on a channel that can only tighten by being read).
- **Target:** `src/config/agent-frontmatter.ts` (`parseAgentFrontmatter`, `delimitFrontmatter`); `docs/configuration.md` (Frontmatter Format).
- **Hard dependency:** [#1194].
- **Design question the step must settle:** whether a list or scalar root, which today holds no `permission` block on purpose, also floors.
- **Outcome:** an agent file with whitespace before its opening `---`, anything but whitespace directly after it, a closing line with more than `---` on it, or a tagged root marks the agent scope invalid, floors the composed policy `allow` to `ask`, and is reported by path and reason.
- **Commit type:** `fix!:` — such a file loaded with no rules; it will floor.

Release: independent

### [#1249] An agent file is found whatever the case of its name

**Cause:** `AgentFileLocator.fileFor` joins the agent's reported name to each agent directory, so on a case-sensitive file system a global `Explore.md` is not found for an agent that reports `explore`, and its scope is empty with nothing reported (ADR 0016 K3).

- **Smell:** Category C (a fail-open read on a channel that can only tighten by being read).
- **Target:** `src/config/policy-loader.ts` (`AgentFileLocator`, the scope's cache stamp); `src/authority/auto-approval.ts` (`scopeKey`); `docs/configuration.md` (agent files).
- **Soft dependency:** [#1248].
- **Design question the step must settle:** what to do with two files in one directory whose names differ only in case, since dropping either one's rules silently is the wrong direction.
- **Outcome:** the global and project files of one agent both contribute their rules whatever the case of their names, and a file that appears or is renamed is noticed at the next check.
- **Commit type:** `fix!:` — rules that were not found will apply.

Release: independent

### ✅ [#1119] An unrestricted mode that allows everything and stays engaged

**Cause:** the deny-overriding operation the authority model anticipates has no name of its own, so "yolo" is asked to mean it; ADR 0016 §6 names it and keeps it out of every file.

- **Smell:** Category C (a missing, separately named mode).
- **Target:** `src/handlers/gates/runner.ts` (the override, after the check and before escalation), `src/handlers/gates/skill-input-gate-pipeline.ts`, `src/handlers/before-agent-start.ts` and `lifecycle.ts`, `src/authority/` (the mode, a process-global registry keyed by session id, the command, and the `unrestricted` decider), `src/index.ts`; `docs/subagent-integration.md`.
- **Hard dependency:** [#1118].
  It reuses the flag and session-command plumbing, and its gate-level grant sits where `resolveYoloGrant` is removed.
- **Design question the step must settle:** the out-of-process clause is provisional in the record, so the plan decides whether it ships here or waits for an adopter of the subagent adapter convention.
- **Constraint:** since [#1120], `evaluateWithSessionLayer` keeps a composed `deny` final before any session rule is read, so a rule appended after the session layer never overrides a deny; unrestricted has to bypass that pre-check, not join the rule list after it.
- **Outcome:** `--unrestricted` or the session command allows everything, denies included, with a status indicator and its own `decidedBy` source; tools hidden by a deny return; in-process subagents inherit it live.
  Landed: the override sits in `GateRunner.runDescriptor` rather than in `PermissionManager` (operator decision), so a check that resolves `deny` or `ask` is allowed before escalation and a check that already allows keeps its own decider (§ Unrestricted overrides at the gate).
  `UnrestrictedMode` holds `own` and `spawned` scopes; each node publishes it in `unrestricted-registry.ts`, and a child walks `AncestorNodes`, moved to `ancestor-nodes.ts` and made generic so `inherited-registrations.ts` keeps its no-authority promise.
  The out-of-process clause waits for an adopter ([#1197], operator decision).
  Recomputed: `registerFlag` in `src/index.ts` 1 → 2.
- **Commit type:** `feat:`.
- **Impact 3 / Risk 3 / Priority 9.**

Release: independent

### ✅ [#1121] Only a human approves an agent's edit to the policy files or the forwarding tree

**Cause:** the channels that relax policy sit inside the agent's reach: a `write` allow covers the project config and the agent directories unprompted, and the forwarding tree accepts any well-formed response file (ADR 0016 K6 and §9).

- **Smell:** Category C (a boundary the gate does not know it has).
- **Target:** `src/handlers/gates/` (an ask synthesized after resolution, as the wrapper floor is), `src/authority/delegation-envelope.ts` (a cap no trust lifts), `src/access-intent/bash/` (a `pi --auto-approve` or `--unrestricted` launch), `src/config/extension-paths.ts` (the protected path set).
- **Hard dependency:** [#1118], [#1122].
  It protects the local files and must name the auto-approve flag and terminal it refuses.
- **Soft dependency:** [#1119], [#1115].
  The unrestricted flag and the forwarding tree's resolved location are both read here, and each can be added after if it lands later.
- **Design question the step must settle:** whether a "for this session" answer covers later edits to the same file.
- **Outcome:** a write to any policy file, either agent directory, or the forwarding tree asks whatever the catch-all rules say; a link may deny it and may not allow it; the auto-approve terminal does not answer it; with no human reachable it is denied.
  Landed: a seventh gate, `describeSelfProtectionGate`, floors each target with `floorToHumanOnlyAsk` (`policy/self-protection.ts`), which the serving policy shares, and the marker rides `ForwardedAccessFacts.selfProtection`; the envelope caps it ahead of the license, and `terminalFor` refuses auto-approve.
  A "for this session" answer does not cover a later edit: a protected ask carries no session approval, so that answer approves only the one call and records nothing (operator decision), and a parent-directory token (`rm -rf .pi`) is not protected (operator decision, measured at 255 extra prompts).
  A launch with Pi's own `--no-extensions`, or through `npx`/`pnpm dlx` naming Pi's package, is a relaxed launch too, and a write inside an inline-shell or `eval` payload is deferred to [#1200].
  A child in another working directory protecting its parent's project files is deferred to [#1198].
- **Commit type:** `feat!:` — new prompts on agent edits to policy files and on relaxed `pi` launches.
- **Impact 4 / Risk 3 / Priority 12.**

Release: independent

### ✅ [#1103] A rules view, session-layer editing, and a command namespace (with [#1205])

**Cause:** the session layer is write-only: it can gain an `allow` and be cleared at shutdown, and nothing shows it, removes from it, or lets it hold an `ask` or a `deny` (ADR 0016 §8).

- **Smell:** Category C (an anemic store: `SessionRules` has `approve` and `clear` and no way to read or change one rule).
- **Target:** `src/session/session-rules.ts`, `src/config/config-modal.ts` (the command registrations), a rules-view module whose home the plan names, `src/policy/permission-manager.ts` (`getComposedConfigRules`); the package skill's command-name rule; for [#1205], the view's mount, chrome, height, and key hints in `src/session/rules-command.ts`, and a copy of pi-subagents' `labeledRule`.
- **Hard dependency:** [#1120].
  The view's one config action, suspending a specific deny, is defined against the rule that a config deny outranks the session layer.
- **Soft dependency:** [#1124].
  The view shows each rule's channel.
- **Outcome:** `/permission-system:rules` lists every rule in effect in evaluation order, filterable; a session rule can be removed or changed to any action, in memory; every edit is review-logged with its before and after; bare `/permission-system` is no longer registered.
  From [#1205], the view docks like `/subagents:sessions`: in regular mode it replaces the editor while open (`overlay: false`), so no chrome is composited into scrollback (pi-subagents ADR 0007), and in fullscreen mode it floats at the bottom, chosen by a mode probe; labeled rules replace the box, the row list sizes to its content up to a cap with its position in the bottom rule, and the key hints name the operator's bindings.
  Suspending a config deny is [#1201], and the serving node's issued-grants list is [#1202].
  Landed: `SessionRules` keys a rule by surface and pattern and gains `remove` and `setAction`, an edited rule moving last with `grantedBy: "command"`; `listRulesInEffect` (`policy/rules-in-effect.ts`) lists the composed rules and then the session rules, marking a session `allow` or `ask` a composed deny outranks.
  The view lives in `session/` (`rules-view.ts` pure, `rules-command.ts` the component and command) and matches each search word within one field of a row with pi-tui's `fuzzyMatch`, in evaluation order or, on `Ctrl+S`, by best match; a config row's detail waits in a dialog; the settings command is `/permission-system:settings`, whose `show` no longer lists rules.
  One `isSessionGrant` predicate (`types.ts`) now decides whether a session-sourced check rides a grant, which closed a bash path gate fail-open a session `deny` or `ask` would have reached; `/permission-system:auto-approve` gained whole-argument completions and a bare-run usage ([#1192]).
  Recomputed: the namespaced-command row is redefined as bare `/permission-system` registrations in `config-modal.ts`, 1 → 0, since the settings command registers through a constant and the rules command in its own module.
  From [#1205], the view docks in place of the editor in regular mode and floats as a bottom overlay only in fullscreen mode, chosen by a mode probe once per invocation; two labeled rules (`session/labeled-rule.ts`, copied from pi-subagents) replace the box, the row list sizes to its content up to 70% of the terminal, and the hints name the operator's bindings.
- **Commit type:** `feat!:` — the command is renamed with no alias.
- **Impact 3 / Risk 3 / Priority 9.**

Release: independent

### ✅ [#1201] A config rule can be suspended for the session

**Cause:** a config `deny` outranks the session layer and a config `allow` never prompts, so the only way to set either aside mid-session is to edit a policy file (ADR 0016 §7).

- **Smell:** Category C (the rules view shows config rules and has no action on them).
- **Target:** `src/policy/scope-composition.ts` and `src/policy/permission-manager.ts` (a suspended rule is left out as the scopes compose), the rules view under `src/session/`, the review log.
- **Hard dependency:** [#1103].
- **Constraint:** a suspension names one rule by file, surface, pattern, and action, is held in memory, is never a session rule, and does not pre-empt a deny added mid-session.
- **Outcome:** a config rule of any action in `/permission-system:rules` can be suspended and restored for this session, each logged with its before and after (widened from a `deny` at planning, operator decision); while one is suspended, each tool call logs the suspended rules that would have decided it.
  Landed: `SuspendedRules` (`session/suspended-rules.ts`) holds the suspended identities, and `composeScopes` leaves those rules out before any redefines another, which is why `expandDirectionalSugar` now returns ordered entries instead of a merged map.
  `SuspensionAudit` (`policy/suspension-audit.ts`) writes one entry for each tool call and each served forwarded ask, from a second composition with nothing suspended.
- **Commit type:** `feat:`.
- **Impact 2 / Risk 3 / Priority 6.**

Release: independent

### [#1204] A session grant says when it overrides an earlier session deny

**Cause:** among session rules the latest decision wins, so a broader session grant placed after a session `deny` (one the rules view set) re-allows what it denied, and neither the prompt's deny-aware suggestion nor the view's `shadowed by deny` marker reads session denies (ADR 0016 §7 and §8).

- **Smell:** Category C (a deny-awareness probe that knows one of the two layers a deny can come from).
- **Target:** `src/policy/rule.ts` (`denyPatternsCoveredBy`'s callers), `src/policy/rules-in-effect.ts`, the session suggestion's deny probe in `src/handlers/gates/`.
- **Hard dependency:** [#1103].
- **Soft dependency:** [#1201].
  It settles how a deny is identified and marked in the view, which this step's marker reuses.
- **Design question the step must settle:** whether a session `deny` should instead be final over later session grants.
- **Outcome:** a session suggestion that would cover a session `deny` names it and defaults to the exact value, and the rules view marks a session `deny` a later session rule overrides.
- **Commit type:** `feat:`.
- **Impact 2 / Risk 2 / Priority 8.**

Release: independent

### [#1202] The serving session lists the grants it issued to subagents

**Cause:** a subagent-only grant (ADR 0006's default) is recorded in the child, so the serving node that approved it keeps no record of it outside the review log (ADR 0016 §8).

- **Smell:** Category C (a grant the serving node made is visible only in the node it went to).
- **Target:** `src/authority/forwarded-request-server.ts` (`applyGrantScope`), the rules view under `src/session/`.
- **Hard dependency:** [#1103].
- **Constraint:** read-only; the child's session layer is never read or edited (ADR 0012 decision 1).
- **Outcome:** the rules view lists each subagent-only grant this node issued, with the requesting agent and session.
- **Commit type:** `feat:`.
- **Impact 2 / Risk 2 / Priority 8.**

Release: independent

### [#1110] Named placeholders in pattern keys

**Cause:** a pattern key can name the home directory and nothing else that differs per machine or session, so a shared global config cannot name the runtime directory or the working directory (ADR 0016 §3).

- **Smell:** Category C (the pattern language has one ambient input, the home directory, where the record admits four).
- **Target:** `src/policy/wildcard-matcher.ts`, `src/path/expand-home.ts`, `src/config/config-schema.ts`; `docs/configuration.md`.
- **Constraint:** the placeholders expand config pattern keys only, at match time; an unresolvable one matches nothing, never its literal text; the bash projection's `HOME` and `PWD` set is untouched (ADR 0009).
- **Outcome:** `{runtimeDir}`, `{uid}`, and `{cwd}` expand in a pattern key, each logged as its own source.
- **Commit type:** `feat:`.
- **Impact 2 / Risk 2 / Priority 8.**

Release: independent

### [#780] The conservative-defaults and outbound-bridge boundaries are decision records

**Cause:** two boundaries the README charter asserts rest on a closed-issue comment and on an analogy, so each new request re-argues them.

- **Smell:** Category E (a boundary with no durable record).
- **Target:** two new records under `docs/decisions/`; the [Scope and non-goals](architecture.md#scope-and-non-goals) table, whose two rows marked as resting on an operator position gain a record.
- **Outcome:** each boundary has an accepted record with its rejected alternatives, and the scope table cites it.
- **Commit type:** `docs:`.
- **Impact 2 / Risk 1 / Priority 10.**

Release: independent

## Step dependency diagram

```mermaid
flowchart TD
    S1133["✅ #1133<br/>Group the manager test by concern"]
    S1102["✅ #1102<br/>A knob save never erases"]
    S1134["✅ #1134<br/>Scopes as one ordered list"]
    S1108["✅ #1108<br/>Later scope placed after"]
    S1067["✅ #1067<br/>Forwarding wire validates"]
    S1115["✅ #1115<br/>Forwarding directory location"]
    S1118["✅ #1118<br/>Auto-approve terminal"]
    S1126["✅ #1126<br/>Legacy files not read"]
    S1028["✅ #1028<br/>Each config file read once"]
    S1125["✅ #1125<br/>Knobs at the next tool call"]
    S1122["✅ #1122<br/>config.local.json"]
    S1165["✅ #1165<br/>Domain vocabulary"]
    S1124["✅ #1124<br/>Channel attribution"]
    S1120["✅ #1120<br/>Config deny outranks session"]
    S1172["✅ #1172<br/>Path suggestions name denies"]
    S1174["✅ #1174<br/>Narrowed asks keep deny-aware patterns"]
    S1164["✅ #1164<br/>Wrapper's executed command denies"]
    S1176["✅ #1176<br/>Forwarded wrapper's executed command denies"]
    S1178["✅ #1178<br/>Forwarded wrapper keeps its floor"]
    S1123["✅ #1123<br/>Save from the prompt"]
    S1127["✅ #1127<br/>Strict frontmatter block"]
    S1194["✅ #1194<br/>Unclosed frontmatter fails closed"]
    S1248["#1248<br/>Misplaced frontmatter fails closed"]
    S1249["#1249<br/>Agent file found in any case"]
    S1119["✅ #1119<br/>Unrestricted mode"]
    S1121["✅ #1121<br/>Self-protection"]
    S1103["✅ #1103<br/>Rules view and namespace"]
    S1201["✅ #1201<br/>Suspend a config rule"]
    S1204["#1204<br/>Session grant names a session deny"]
    S1202["#1202<br/>Issued-grants list"]
    S1110["#1110<br/>Pattern placeholders"]
    S780["#780<br/>Two boundary records"]

    S1134 --> S1108
    S1108 --> S1122
    S1102 --> S1122
    S1028 --> S1125
    S1122 --> S1123
    S1118 --> S1119
    S1118 --> S1121
    S1122 --> S1121
    S1120 --> S1103
    S1103 --> S1201
    S1103 --> S1202
    S1103 --> S1204
    S1120 --> S1172
    S1120 --> S1174
    S1164 --> S1176
    S1165 --> S1124
    S1127 --> S1194
    S1194 --> S1248

    S1133 -.soft.-> S1134
    S1133 -.soft.-> S1120
    S1126 -.soft.-> S1028
    S1028 -.soft.-> S1122
    S1122 -.soft.-> S1124
    S1120 -.soft.-> S1123
    S1201 -.soft.-> S1204
    S1248 -.soft.-> S1249
    S1134 -.soft.-> S1127
    S1119 -.soft.-> S1121
    S1115 -.soft.-> S1121
    S1124 -.soft.-> S1103
    S1176 -.soft.-> S1178
```

## Parallel tracks

- **Track A — scope order and strictness:** [#1133] → [#1134] → [#1108], then [#1127] → [#1194] → [#1248] → [#1249].
  Owns `src/policy/scope-composition.ts`, the scope list in `src/config/policy-loader.ts`, and `test/policy/`.
- **Track B — one read, one write:** [#1102], and [#1126] → [#1028] → [#1125], converging on [#1122] → [#1165] → [#1124] → [#1123].
  Owns `src/config/config-store.ts`, `config-loader.ts`, and `config-modal.ts`; it meets Track A at [#1122], which needs [#1108] landed.
- **Track C — live relaxation and self-protection:** [#1118] → [#1119] → [#1121].
  Owns `src/authority/authorizer-selection.ts` and the gate runner's fast paths; [#1118] also edits `config-modal.ts` and `config-store.ts`, so sequence it against whichever Track B step is in flight and never beside one.
- **Track D — the session layer:** [#1120] → [#1103] → [#1201] → [#1204] → [#1202], [#1172], [#1174].
  Owns `src/session/session-rules.ts` and `src/presentation/pattern-suggest.ts`; [#1120] edits `PermissionManager.check`, which [#1108] and [#1119] also touch.
- **Track E — the forwarding tree:** [#1067], [#1115].
  Owns `src/authority/forwarding-io.ts`, `permission-forwarding.ts`, and `forwarding-liveness.ts`; disjoint from every other track's files, so it can run in a parallel worktree at any point.
- **Track F — independent:** [#1110], [#780].
- **Track G — the bash projection:** [#1164] → [#1176] → [#1178].
  Owns `src/handlers/gates/bash-command.ts` and `src/access-intent/bash/wrapper-analysis.ts`; disjoint from every other track's files.

## Release batches

There is no batch: every step releases on its own, and the README commits each breaking change to its own release.
The `fix:`, `feat:`, and breaking steps are the release vehicles; `test:` and `refactor:` are hidden changelog types that cut no release, and [#780]'s records sit under `docs/decisions/`, outside the package's release scope.

- Independently releasable: [#1133] (no release), [#1102] (`fix:`), [#1134] (`feat!:`), [#1108] (`fix!:`), [#1067] (`fix:`), [#1115] (`fix:`), [#1118] (`feat!:`), [#1126] (`feat!:`), [#1028] (no release), [#1125] (`fix:`), [#1122] (`feat:`), [#1165] (`docs:`), [#1124] (`feat!:`), [#1120] (`fix!:`), [#1172] (`feat:`), [#1174] (`fix:`), [#1164] (`fix!:`), [#1176] (`fix!:`), [#1178] (`fix!:`), [#1123] (`feat:`), [#1127] (`fix!:`), [#1194] (`fix!:`), [#1248] (`fix!:`), [#1249] (`fix!:`), [#1119] (`feat:`), [#1121] (`feat!:`), [#1103] (`feat!:`), [#1201] (`feat:`), [#1204] (`feat:`), [#1202] (`feat:`), [#1110] (`feat:`), [#780] (no release).

[#603]: https://github.com/gotgenes/pi-packages/issues/603
[#604]: https://github.com/gotgenes/pi-packages/issues/604
[#620]: https://github.com/gotgenes/pi-packages/issues/620
[#638]: https://github.com/gotgenes/pi-packages/pull/638
[#648]: https://github.com/gotgenes/pi-packages/issues/648
[#654]: https://github.com/gotgenes/pi-packages/issues/654
[#671]: https://github.com/gotgenes/pi-packages/pull/671
[#675]: https://github.com/gotgenes/pi-packages/pull/675
[#680]: https://github.com/gotgenes/pi-packages/issues/680
[#686]: https://github.com/gotgenes/pi-packages/issues/686
[#691]: https://github.com/gotgenes/pi-packages/issues/691
[#692]: https://github.com/gotgenes/pi-packages/pull/692
[#698]: https://github.com/gotgenes/pi-packages/issues/698
[#706]: https://github.com/gotgenes/pi-packages/issues/706
[#720]: https://github.com/gotgenes/pi-packages/issues/720
[#722]: https://github.com/gotgenes/pi-packages/issues/722
[#736]: https://github.com/gotgenes/pi-packages/issues/736
[#749]: https://github.com/gotgenes/pi-packages/pull/749
[#780]: https://github.com/gotgenes/pi-packages/issues/780
[#802]: https://github.com/gotgenes/pi-packages/issues/802
[#804]: https://github.com/gotgenes/pi-packages/issues/804
[#822]: https://github.com/gotgenes/pi-packages/issues/822
[#856]: https://github.com/gotgenes/pi-packages/issues/856
[#868]: https://github.com/gotgenes/pi-packages/issues/868
[#874]: https://github.com/gotgenes/pi-packages/issues/874
[#891]: https://github.com/gotgenes/pi-packages/issues/891
[#892]: https://github.com/gotgenes/pi-packages/issues/892
[#925]: https://github.com/gotgenes/pi-packages/issues/925
[#926]: https://github.com/gotgenes/pi-packages/issues/926
[#936]: https://github.com/gotgenes/pi-packages/issues/936
[#941]: https://github.com/gotgenes/pi-packages/issues/941
[#946]: https://github.com/gotgenes/pi-packages/issues/946
[#952]: https://github.com/gotgenes/pi-packages/issues/952
[#956]: https://github.com/gotgenes/pi-packages/issues/956
[#963]: https://github.com/gotgenes/pi-packages/issues/963
[#968]: https://github.com/gotgenes/pi-packages/issues/968
[#971]: https://github.com/gotgenes/pi-packages/pull/971
[#976]: https://github.com/gotgenes/pi-packages/issues/976
[#983]: https://github.com/gotgenes/pi-packages/pull/983
[#984]: https://github.com/gotgenes/pi-packages/issues/984
[#990]: https://github.com/gotgenes/pi-packages/pull/990
[#991]: https://github.com/gotgenes/pi-packages/issues/991
[#995]: https://github.com/gotgenes/pi-packages/issues/995
[#1001]: https://github.com/gotgenes/pi-packages/issues/1001
[#1002]: https://github.com/gotgenes/pi-packages/issues/1002
[#1014]: https://github.com/gotgenes/pi-packages/issues/1014
[#1018]: https://github.com/gotgenes/pi-packages/issues/1018
[#1020]: https://github.com/gotgenes/pi-packages/issues/1020
[#1028]: https://github.com/gotgenes/pi-packages/issues/1028
[#1031]: https://github.com/gotgenes/pi-packages/issues/1031
[#1043]: https://github.com/gotgenes/pi-packages/issues/1043
[#1052]: https://github.com/gotgenes/pi-packages/issues/1052
[#1057]: https://github.com/gotgenes/pi-packages/issues/1057
[#1062]: https://github.com/gotgenes/pi-packages/issues/1062
[#1063]: https://github.com/gotgenes/pi-packages/issues/1063
[#1065]: https://github.com/gotgenes/pi-packages/issues/1065
[#1067]: https://github.com/gotgenes/pi-packages/issues/1067
[#1068]: https://github.com/gotgenes/pi-packages/issues/1068
[#1069]: https://github.com/gotgenes/pi-packages/issues/1069
[#1070]: https://github.com/gotgenes/pi-packages/issues/1070
[#1073]: https://github.com/gotgenes/pi-packages/pull/1073
[#1074]: https://github.com/gotgenes/pi-packages/issues/1074
[#1081]: https://github.com/gotgenes/pi-packages/issues/1081
[#1082]: https://github.com/gotgenes/pi-packages/issues/1082
[#1083]: https://github.com/gotgenes/pi-packages/issues/1083
[#1084]: https://github.com/gotgenes/pi-packages/pull/1084
[#1091]: https://github.com/gotgenes/pi-packages/issues/1091
[#1094]: https://github.com/gotgenes/pi-packages/issues/1094
[#1096]: https://github.com/gotgenes/pi-packages/issues/1096
[#1102]: https://github.com/gotgenes/pi-packages/issues/1102
[#1103]: https://github.com/gotgenes/pi-packages/issues/1103
[#1104]: https://github.com/gotgenes/pi-packages/issues/1104
[#1105]: https://github.com/gotgenes/pi-packages/issues/1105
[#1106]: https://github.com/gotgenes/pi-packages/pull/1106
[#1107]: https://github.com/gotgenes/pi-packages/pull/1107
[#1108]: https://github.com/gotgenes/pi-packages/issues/1108
[#1110]: https://github.com/gotgenes/pi-packages/issues/1110
[#1113]: https://github.com/gotgenes/pi-packages/issues/1113
[#1114]: https://github.com/gotgenes/pi-packages/pull/1114
[#1115]: https://github.com/gotgenes/pi-packages/issues/1115
[#1116]: https://github.com/gotgenes/pi-packages/issues/1116
[#1117]: https://github.com/gotgenes/pi-packages/issues/1117
[#1118]: https://github.com/gotgenes/pi-packages/issues/1118
[#1119]: https://github.com/gotgenes/pi-packages/issues/1119
[#1120]: https://github.com/gotgenes/pi-packages/issues/1120
[#1121]: https://github.com/gotgenes/pi-packages/issues/1121
[#1122]: https://github.com/gotgenes/pi-packages/issues/1122
[#1123]: https://github.com/gotgenes/pi-packages/issues/1123
[#1124]: https://github.com/gotgenes/pi-packages/issues/1124
[#1125]: https://github.com/gotgenes/pi-packages/issues/1125
[#1126]: https://github.com/gotgenes/pi-packages/issues/1126
[#1127]: https://github.com/gotgenes/pi-packages/issues/1127
[#1128]: https://github.com/gotgenes/pi-packages/issues/1128
[#1129]: https://github.com/gotgenes/pi-packages/issues/1129
[#1130]: https://github.com/gotgenes/pi-packages/issues/1130
[#1131]: https://github.com/gotgenes/pi-packages/issues/1131
[#1133]: https://github.com/gotgenes/pi-packages/issues/1133
[#1134]: https://github.com/gotgenes/pi-packages/issues/1134
[#1147]: https://github.com/gotgenes/pi-packages/issues/1147
[#1138]: https://github.com/gotgenes/pi-packages/issues/1138
[#1140]: https://github.com/gotgenes/pi-packages/issues/1140
[#1142]: https://github.com/gotgenes/pi-packages/issues/1142
[#1148]: https://github.com/gotgenes/pi-packages/issues/1148
[#1149]: https://github.com/gotgenes/pi-packages/issues/1149
[#1154]: https://github.com/gotgenes/pi-packages/issues/1154
[#1158]: https://github.com/gotgenes/pi-packages/issues/1158
[#1159]: https://github.com/gotgenes/pi-packages/issues/1159
[#1164]: https://github.com/gotgenes/pi-packages/issues/1164
[#1165]: https://github.com/gotgenes/pi-packages/issues/1165
[#1166]: https://github.com/gotgenes/pi-packages/issues/1166
[#1172]: https://github.com/gotgenes/pi-packages/issues/1172
[#1173]: https://github.com/gotgenes/pi-packages/issues/1173
[#1174]: https://github.com/gotgenes/pi-packages/issues/1174
[#1176]: https://github.com/gotgenes/pi-packages/issues/1176
[#1177]: https://github.com/gotgenes/pi-packages/issues/1177
[#1178]: https://github.com/gotgenes/pi-packages/issues/1178
[#1181]: https://github.com/gotgenes/pi-packages/issues/1181
[#1182]: https://github.com/gotgenes/pi-packages/issues/1182
[#1183]: https://github.com/gotgenes/pi-packages/issues/1183
[#1186]: https://github.com/gotgenes/pi-packages/issues/1186
[#1187]: https://github.com/gotgenes/pi-packages/issues/1187
[#1188]: https://github.com/gotgenes/pi-packages/issues/1188
[#1192]: https://github.com/gotgenes/pi-packages/pull/1192
[#1194]: https://github.com/gotgenes/pi-packages/issues/1194
[#1196]: https://github.com/gotgenes/pi-packages/issues/1196
[#1197]: https://github.com/gotgenes/pi-packages/issues/1197
[#1198]: https://github.com/gotgenes/pi-packages/issues/1198
[#1200]: https://github.com/gotgenes/pi-packages/issues/1200
[#1201]: https://github.com/gotgenes/pi-packages/issues/1201
[#1202]: https://github.com/gotgenes/pi-packages/issues/1202
[#1203]: https://github.com/gotgenes/pi-packages/issues/1203
[#1204]: https://github.com/gotgenes/pi-packages/issues/1204
[#1205]: https://github.com/gotgenes/pi-packages/issues/1205
[#1207]: https://github.com/gotgenes/pi-packages/issues/1207
[#1208]: https://github.com/gotgenes/pi-packages/issues/1208
[#1209]: https://github.com/gotgenes/pi-packages/issues/1209
[#1210]: https://github.com/gotgenes/pi-packages/issues/1210
[#1211]: https://github.com/gotgenes/pi-packages/issues/1211
[#1218]: https://github.com/gotgenes/pi-packages/issues/1218
[#1219]: https://github.com/gotgenes/pi-packages/issues/1219
[#1232]: https://github.com/gotgenes/pi-packages/issues/1232
[#1233]: https://github.com/gotgenes/pi-packages/issues/1233
[#1234]: https://github.com/gotgenes/pi-packages/issues/1234
[#1236]: https://github.com/gotgenes/pi-packages/issues/1236
[#1240]: https://github.com/gotgenes/pi-packages/issues/1240
[#1244]: https://github.com/gotgenes/pi-packages/issues/1244
[#1245]: https://github.com/gotgenes/pi-packages/issues/1245
[#1248]: https://github.com/gotgenes/pi-packages/issues/1248
[#1249]: https://github.com/gotgenes/pi-packages/issues/1249
