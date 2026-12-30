# Complexity review: research and proposed directions

## Status

Research input, recorded 2026-12-13.
P4 was decided on 2026-12-27; nothing else in this document is.
Each proposal ends in a `Status` section that reads `unreviewed` until a review session changes it, and no proposal should be acted on while it reads that way.

## Why this exists

Issue [#1128] fixed one gap in how a wrapped bash command is matched and left three follow-up issues behind it.
That pattern, every fix spawning two or three more, prompted a wider look at whether the package is losing to its own complexity.
This document records what that look found: measurements of the operator's own traffic, a survey of how other harnesses and other Pi extensions handle the same problem, a diagnosis, and five proposals.

It is written to be read cold, by the operator and by an agent, in sessions later than the one that produced it.

## How to review this document

The proposals are not independent, and several narrow what the package promises, so they should not be accepted in one sitting.

1. Read "Evidence" and "Diagnosis" once, in a session of their own if needed.
2. Review one proposal per session, in the order "Suggested review order" gives.
3. Finish with one session on "How the proposals interact" and "Relation to the roadmap".

In each proposal session the agent should do five things and change no code:

1. Rerun the instruments named under "Evidence" and say where the numbers have moved.
2. Read the code, records, and issues the proposal cites, and say where this document misdescribes them.
3. Argue against the proposal, using the "What would change this" section as a starting point and going past it.
4. Walk the listed first-order and second-order effects, and add the ones that are missing.
5. Record the outcome in the proposal's `Status` section: accepted (with the issue or record that carries it), declined (with the reason), or deferred (with the trigger that reopens it).

A brief to start such a session:

```text
Review proposal P<N> in packages/pi-permission-system/docs/architecture/complexity-review.md.
Follow that document's "How to review this document" section.
Rerun both instruments first.
Your job is to pressure-test the proposal, not to implement it: argue against it, find the effects it misses, and tell me what you would want measured before deciding.
Change no code. At the end, propose the text for the proposal's Status section and wait for my answer.
```

## Evidence: this operator's traffic

Two instruments produce every number in this section.
Run them from the package directory's parent, the repo root:

```bash
node packages/pi-permission-system/scripts/measure-bash-corpus.mjs --since 2026-09-13
node packages/pi-permission-system/scripts/measure-ask-outcomes.mjs --since 2026-09-13
```

The first reads Pi's session files, which hold every bash call a model made.
The second reads the permission review log, which holds only what asked or was denied.
The figures below are the 2026-12-13 run; both sources grow daily, so a rerun will differ.

Three limits apply to all of it.
It is one operator, working mostly in one repository, and much of that work was developing this package, so probe commands are over-represented.
The operator's policy is `"*": "allow"` with an `external_directory` boundary and a handful of `bash` rules, which is not the posture of a user who defaults to `ask`.
A count of zero safety refusals says nothing about the cost of a rare catastrophic command.

### What models send

The corpus holds 110,004 bash calls since 2026-04-22, and 37,846 since 2026-09-13.

In the window since 2026-09-13:

- 60.3% of calls are "plain": commands made only of literal words, alone or joined by `&&`, `||`, `;`, or `|`, with at most fd-duplication or `/dev/null` redirects.
- 29.5% use control flow, a substitution, a heredoc, or a variable assignment.
- 1.5% (556 calls) contain a wrapper word or an inline shell; `find` or `fd` with an exec clause appears in 18 calls.
- Ten command names cover 81.4% of all command positions, and forty cover 97.4%, out of 279 distinct names.

The share of plain calls falls with each model generation:

| Model      | Calls  | Plain | Uses a variable | Commands per call | Median length |
| ---------- | ------ | ----- | --------------- | ----------------- | ------------- |
| Opus 4.6   | 9,177  | 94.1% | 2.0%            | 2.05              | 83            |
| Opus 4.8   | 12,921 | 88.0% | 6.6%            | 4.13              | 170           |
| Opus 5     | 21,505 | 74.7% | 14.3%           | 3.85              | 159           |
| Opus 5.5   | 23,100 | 54.6% | 35.9%           | 4.54              | 207           |
| Sonnet 4.6 | 13,533 | 93.2% | 3.4%            | 2.31              | 89            |
| Sonnet 5   | 18,482 | 84.1% | 10.5%           | 2.63              | 113           |
| Sonnet 5.5 | 3,612  | 57.4% | 34.7%           | 5.37              | 201           |

Model and month are confounded, so the instrument also prints a month-and-model table.
Within September 2026, Opus 5 was 73.3% plain and Opus 5.5 was 64.5%, so part of the fall is the model.

Part of it is self-inflicted.
Calls that assign a `packages/` path to a shell variable (`P=packages/<pkg>; sed -n ... $P/src/...`) were 1.3% of calls in September, 12.0% in October, 24.9% in November, and 32.6% in December.
The project's `cd packages/*` deny rule landed in mid-October, and its hint asked for root-relative paths; sessions rewrote to a variable instead.
A path behind a variable is one of ADR 0009's accepted residuals, declined when same-program assignment reached 1.6% of commands.

### What asks are for

The review log holds 838 asks since 2026-09-13.

- A human answered 698 of them and denied 19, which is 2.7%.
- None of the 19 refused a destructive command.
  Most corrected a wrong path or steered style ("use Read tool", "break up the command"), and a few were the operator testing the prompt.
- Policy denied 174 calls, and 173 of those came from the project's steering rules (`cd packages/*`, `find / *`, `rg -r*`, `git commit -F -`).
- Of 317 asks on the `bash` surface, 251 (79.2%) were the analyzer's own floors rather than a rule the operator wrote: 219 for a wrapper and 32 for an unparsed region.
- `xargs` raised 61 of the wrapper floors, more than any other wrapper.

The instrument prints each human denial with its reason, so this reading can be checked line by line.

### What forwarding answers

Subagents forwarded 160 asks, and the serving node approved 154 of them.

- A human approved 63, and auto-approve 11.
- The serving node's own rules approved 80.
- Of those 80, 50 were the parent's session grants.
- The other 30 were the global `bash: "*": "allow"` rule relieving a child's wrapper or unparsed floor, which is the defect [#1029] fixed: 29 fell in September and one on the day the fix landed.
- No config rule has answered a forwarded ask since.

### The backlog

These figures come from one-off `gh` queries and a keyword classifier, not from a committed instrument, so treat them as rough.

- The package has 452 issues, 83 of them open; 141 were filed by people other than the maintainer, 36 of those open.
- Over the last 16 weeks, 175 were opened and 127 closed.
- A keyword classifier puts 144 issues in bash analysis (35 open, 58 labelled `bug`) and 100 in forwarding, subagents, and authority (9 open).
- Of 79 "found while working on #N" links the classifier could trace, 45 point into bash analysis.

Two counts a command produces:

```bash
find packages/pi-permission-system/src -name '*.ts' -print0 | xargs -0 cat | wc -l
grep -c '^### Amendment' packages/pi-permission-system/docs/decisions/0009-*.md packages/pi-permission-system/docs/decisions/0013-*.md
```

On 2026-12-13 the first read 34,624 lines, of which 8,579 are under `src/access-intent/bash/`, and the second read 10 amendments to ADR 0009 and 16 to ADR 0013.

## Evidence: what other implementations do

Three subagent surveys read source and documentation on 2026-12-13.
"Provenance and limits" says how far each claim was checked.

### Where each one stops

| Implementation        | Where analysis stops                                                                                                     | What happens there                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Codex CLI             | Literal words joined by `&&`, `\|\|`, `;`, `\|`; about 310 lines; no path inference; argv-prefix rules with no wildcards | The script is one opaque unit, and the OS sandbox bounds it                   |
| Claude Code           | A fixed wrapper strip-list; paths only for redirects, `tee`, and a few file commands                                     | It prompts, or a classifier decides, which is now the default mode            |
| OpenCode v2           | The invoked command's own text; `sudo rm -rf x` is one unit; no argument-to-path inference except `cd`                   | It refuses if any deny is reachable, otherwise one ask that cannot be saved   |
| Zed, Kiro             | Any expansion, substitution, or unparseable input                                                                        | The command is rejected back to the model with a request to rewrite it        |
| Crush                 | Four wrappers, literal words only                                                                                        | The rest is checked at exec time inside its own shell interpreter, or blocked |
| Gemini CLI, Qwen Code | No stated line                                                                                                           | The parser keeps growing                                                      |

### Which way they are moving

- Codex removed its safe-command list in August 2026 and its exec-time interception, a patched zsh that was never on by default, in October 2026.
- OpenCode v2 dropped tree-sitter and the argument-to-path list its v1 had.
- Gemini CLI's `shell-utils.ts` grew from 1,197 lines in June 2026 to 5,689 in December.
- Claude Code has ten security advisories in bash-text validation between August 2025 and February 2026, each fixed by patching the parser or a list.

### What they say in writing

- Claude Code's documentation says a Bash rule "isn't a security boundary around the program" and that patterns constraining arguments "are fragile".
- OpenCode's says directory inference from command text "is best effort".
- Pi's README says Pi "does not include a built-in permission system" and points to containers.
- Anthropic's engineering posts report that users accept 93% of permission prompts, and that its classifier misses 17% of real overeager actions.

### The Pi ecosystem

[docs/alternatives.md](../alternatives.md) lists the Pi extensions the survey found.
Three findings bear on this review:

- The upstream this package forked from still matches the whole command string and parses nothing.
- Every package that infers paths from bash arguments is between five and ten thousand lines, and one of them describes the same per-command treadmill in its own code comments.
- Three third-party packages declare this package as a peer dependency in order to put a model reviewer behind its ask.

## Diagnosis

Four causes, each stated so it can be argued with.

**The problem is open-ended.**
Deciding what a shell command will do from its text needs the shell's grammar, each command's own argument grammar, and each platform's dialect.
None of the three is closed, so a layer that promises both to relieve asks and to close bypasses over all of it never finishes.

**Features join axes, and each join multiplies.**
A `bash` pattern that names a path makes the command surface carry path semantics.
A serving node that re-runs the child's decision needs every fact the child's gate used.
Each such join has to be implemented again for wrappers, session grants, prompts, the wire, and the log.

**The written guarantees only grow.**
ADRs 0009 and 0013 hold 26 amendments, and by their titles each adds a clause.
Planning and review agents treat each guarantee as an invariant and file what violates it, so the backlog grows at the rate agents can find inconsistencies rather than the rate users meet them.

**The analyzable share of traffic is shrinking.**
Each model generation sends longer, more composed commands.
Whatever a text analyzer can prove, it can prove about less of the traffic each release.

## Proposals

### P1: Reject and rewrite as an outcome

#### Claim

A command the analyzer cannot decide can be returned to the model with a hint, instead of asking the operator or teaching the analyzer another construct.
The model is a cooperative author and will usually issue an equivalent, simpler command.

#### What would change

For one idiom, nothing in the code: a `deny` rule with a `reason` does it today.
In general, a floor would gain a configurable outcome, `ask` as now or a deny with a hint; issue [#680] already asks for the floor to be configurable.

#### Evidence

- 251 of 317 bash-surface asks are floors, and nearly all are approved.
- Since November the remaining `xargs` asks are mostly one idiom, `xargs -I{} sh -c '...'`, which has a plain equivalent.
- The project's own steering rules account for 173 policy denials in three months, so the mechanism demonstrably changes what a session does next.
- Zed, Kiro, and OpenCode (when a deny is reachable) reject rather than ask.

#### First-order effects

Fewer prompts for the operator.
One more model turn for each rejected command.

#### Second-order effects and risks

- The rewrite the model chooses may be harder to analyze than what was rejected.
  The `cd packages/*` deny is the measured case: it produced the variable idiom, now a third of calls.
- A hint reaches a session only after its first rejection, and nothing carries it to the next session; the same rule fired 142 times in three months.
- The set of commands needing a rewrite grows with each model generation, so this works against the trend rather than with it.
- A hint becomes interface: it needs testing and upkeep, and its wording changes behavior.
- Some constructs have no plain equivalent (`timeout`), so a blanket reject would block legitimate work, most visibly in an unattended or subagent run.
- For outside users the default must not change, or this is a breaking change.

#### Conflicts with

The package's "when in doubt, prompt" priority, though a deny is the stricter answer.
ADR 0013 §11's wrapper transparency is unaffected: it relieves before any floor is reached.

#### Open questions

- Is the setting per floor, per wrapper, or per rule?
- Does the package ship default hint text, and who maintains it?
- What stops a session from looping on rejected variants?

#### What would change this

The steering rule was reworded on 2026-12-13 to name the variable idiom.
If the December share of 32.6% does not fall in the weeks after, hints steer less well than this proposal assumes.

#### Cost and reversibility

Nothing for a single idiom, and a config change is undone by deleting it.
The general setting is one feature behind [#680].

#### Status

unreviewed

### P2: Split the two directions

#### Claim

"This command is covered by an allow" and "this command matches a deny" are different problems with different error costs.
Proving the first needs soundness and should cover a small, closed grammar.
Detecting the second can be lossy and deep.
A single fold that serves both makes every clause meet the stricter standard.

#### What would change

ADR 0013 §10 would be amended before [#1181] builds on it.
The relief side (what may be allowed without asking, and every fact that relieves an ask) would be limited to a stated grammar, with everything outside it a single well-defined unknown.
The deny side would search every command at any depth, lossily, and fail closed at a depth bound.

#### Evidence

- Codex keeps two extractors: a strict one that accepts only literal words, and a lossy one documented as unfit "to prove that a command is safe".
- Claude Code's documentation states the asymmetry: an allow needs every subcommand allowed, while a deny applies when any nested command matches.
- The Pi extension `@czottmann/pi-automode` does the same.
- This package already has the asymmetry in pieces: the package skill says a fact that relieves an ask is never read off the bash projection, and that only a deny looks past `sh -c`.

#### First-order effects

Fewer relief combinators to write and keep sound.
More commands land in the unknown outcome, whatever that outcome is (an ask, P1's reject, or a judge).

#### Second-order effects and risks

- What it buys depends on policy posture.
  Under a default of `allow`, as the operator runs, almost nothing needs proving and the deny side is what matters; under a default of `ask`, the relief grammar decides how often a user is prompted.
- The relief grammar covers a shrinking share of traffic: 60.3% is plain today and falling.
- The existing reliefs are measured wins (the `xargs grep` asks went from 18 to none) and would have to be restated inside the grammar rather than dropped.
- A lossy deny search invites the belief that a deny is complete, so this needs P4's written contract beside it.
- Session-grant suggestions and the forwarding wire both carry relief facts today, so both get simpler if relief is local and small.

#### Conflicts with

ADR 0013 §10 (one fold carrying two ordered values), [#1181], and ADR 0009's positional-invariance guarantee.

#### Open questions

- What exactly is the relief grammar, and do the pure-reader core and the execution-modifier wrappers fit in it?
- What share of calls falls outside it for a default-`ask` user?
  The corpus instrument can answer for this operator only.

#### What would change this

A measurement showing the stated grammar would raise asks materially for either posture.
A finding that the two sides cannot share the parse without duplicating the enumerator.

#### Cost and reversibility

A design record first.
The code change is large if done at once and could be staged behind the existing fold; some of it is breaking.

#### Status

unreviewed

### P3: Take path arguments out of bash-text rules

#### Claim

A `bash` pattern that names a path (`rm /tmp/builds/*`) asks a command-text matcher to understand paths.
That requirement is what "spellings" exist for, and each spelling feature then multiplies with wrappers, grants, and the wire.
Path constraints belong on the path surfaces.

#### What would change

At the least, a freeze: no new spelling rules, and documentation that a bash pattern matches the command as typed while `path_write` and `external_directory_*` protect a path.
At the most, removing the argument and home spellings, which is a breaking change.

#### Evidence

- The chain [#910], [#981], [#1019], [#1128], [#1186], [#1188] is one feature meeting each other axis in turn.
- The operator's own bash rules name a path in three places (`cd packages/*`, `find / *`, and a `/dev/stdin` operand), and each is written to match the command as typed; none needs a spelling to reach it.
- Claude Code calls argument patterns fragile, OpenCode advises a narrow allowlist instead, and Codex rules have no wildcards and no path normalization.
- Against: two outside users asked for this behavior ([#981], [#1071]).

#### First-order effects

A text deny such as `rm /tmp/builds/*` would stop matching `rm builds/x` run from `/tmp`.
A user who wants that path protected writes a `path_write` rule.

#### Second-order effects and risks

- A path rule is command-agnostic: it can separate read from write, and it cannot say "deny `rm` there and allow `touch`".
  The users who asked for per-command path scoping lose that.
- The path surfaces see only what the projection sees, and the projection has its own residuals (a nonexistent bare target, a path behind a variable).
- Issue [#1123] will write approved patterns into config files.
  If a saved pattern can carry a path argument, every save raises the cost of removing spellings later, so what the suggestion emits should be checked before [#1123] is planned.
- Structured bash rules ([#804]) have to decide where a path argument goes, so this and [#804] should be settled together.

#### Conflicts with

Shipped behavior from [#910], [#981], and [#1128], and ADR 0009's 2026-10-03 amendment.

#### Open questions

- How many outside configs carry a path in a bash rule?
  Nothing here measures that.
- Is a freeze enough, or does the complexity only leave with removal?

#### What would change this

Evidence that outside users depend on path-scoped bash rules widely.

#### Cost and reversibility

A freeze is documentation and is reversible.
Removal is a major release with a migration note and is not cheaply undone.

#### Status

unreviewed

### P4: Make the contract able to shrink

#### Claim

The package's written guarantees only grow, and agents turn each one into follow-up issues.
An admission rule for bash-analysis work, and a plain statement of what a bash rule is not, would bound the backlog without any mechanism.

#### What would change

- A triage rule: a bash-analysis issue states how many commands in the corpus change decision, or names the catastrophic class it prevents; with neither, it is recorded as an accepted residual rather than filed as a bug.
- The threat-model text says that a rule over bash text is not a boundary, as the other harnesses say of theirs.
- ADR 0009's residual list is allowed to grow, so a guarantee can be retired by amendment.

#### Evidence

- 26 amendments across two ADRs since August.
- [#1128] was found while planning [#1019], not reported by a user, and no rule in the operator's own config is written in a form that needs a spelling to match.
- ADR 0009 declined variable dataflow at 1.6% of commands; the idiom is now a third of calls, and nothing flagged that the number had expired.
- ADR 0009 already has a triage rule (inside or outside the contract); this extends it rather than replacing it.

#### First-order effects

Fewer issues filed.
Some real gaps are documented instead of fixed.

#### Second-order effects and risks

- The rule only works if the agents that file issues carry it: the planning and review prompts, and the skill that evaluates a new issue.
- The corpus is one operator's traffic under a default of `allow`, so admission by it underweights an outside user's posture; an outside report has to count as traffic too.
- A rare catastrophic command has almost no traffic by nature, so without the named exemption the rule would optimize the insurance away.
- Saying a deny is best-effort changes what users believe they have, and some will read it as a regression.
- The package skill's priorities ("default to least privilege", "silent over-matching is a permission bypass") are what agents enforce today and would need to say where they stop.

#### Conflicts with

The package skill's implementation priorities, and the wording of ADR 0009's guarantees.

#### Open questions

- What is on the catastrophic list?
- Where does the rule live so that every issue-filing session loads it?

#### What would change this

A back-test: apply the rule to the closed bash-analysis bugs and see whether it would have turned away a fix that later mattered.
That back-test is a concrete task for the review session.

#### Cost and reversibility

Documentation and prompt edits, all reversible.

#### Status

Accepted with changes, 2026-12-27; carried by [#1240] and recorded in [ADR 0017](../decisions/0017-bash-path-reading-is-best-effort.md).

**The guarantee is withdrawn.**
ADR 0009 promises that a path written in one of its listed forms reaches the path rules wherever it appears in a command.
That is not true today, and following each gap has not made it true.
A new record replaces ADR 0009's decision and says what the package does instead: it reads the common forms and catches ordinary mistakes, and it does not confine a command.
The threat model and the README say the same, including that a user without a sandbox has only these best-effort checks.

**Reading paths from bash text is frozen until a sandbox replaces it.**
A gap is fixed only when one of these holds:

- An outside user reported it, whoever filed the issue.
- It lets through irreversible loss outside the working tree, in a spelling a cooperative model would ordinarily write, and the path is written in the command itself.
  A reproduction that uses `rm` does not qualify by itself.

Traffic alone does not admit work, because it would admit the variable tracking ADR 0009 declined.
The last clause of the second condition was added while planning [#1240], for the same reason: `D=~/old; rm -rf "$D"` is an ordinary spelling.
Every other gap goes in one list of known limits that users can read, edited in place without an amendment.

The freeze covers paths only.
Which command a wrapper runs ([#1057], [#1187]) stays open for the review of P1.

**Two held gaps are fixed first.**

- [#1209]: `rm -rf $HOME` meets the second condition.
- [#1210]: a one-time exception, because it is small and fails safe.
  A `cd` operand that starts with `-` makes the directory unknown, and no option is parsed.

A further gap found while fixing either one goes on the list, not into the change.

**Two more meet the second condition.**
Running ordinary irreversible commands through the gate while planning [#1240] turned up [#1244] (a path in `dd if=` or `of=`) and [#1245] (a space escaped with a backslash).

**[#892] is the replacement and the proposed next phase.**
Its first question is whether to use an existing sandbox rather than build one, and its September findings on Windows, macOS, and Linux need checking again.
P2, P3, and [#1181] wait for it.
A sandbox answers which files a command may reach; whether `git push --force` or `sudo` may run stays with command rules and prompts.

**The freeze lives where gaps are filed and reviewed:** the `roadmap-fit` skill's "Before filing" section, the package skill's priorities, and the `pre-completion-reviewer`, which reports a gap outside the two conditions as a limit rather than a FAIL.

Reopen this if [#892] is declined, since the freeze would then have no end.

### P5: For forwarding, send grants down instead of facts up

#### Claim

A serving node re-judges a child's ask against its own rules, so every fact the child's gate used has to cross the wire.
If the child's ruleset included its ancestors' session grants instead, the child would decide once, where the parse and the filesystem are, and the parent would only run its chain and show the prompt.

#### What would change

`ResolverServingPolicy` would stop resolving rules.
The child would read its ancestors' session grants as a layer of its own ruleset.
The wire would no longer need `spellings`, either `floor` field, or `executedCommands` to reach a decision.
ADR 0005 ("serving is resolution") and ADR 0008 §3 would be revised by a new record.

#### Evidence

- Every rule-decided serving answer in three months was either a parent session grant (50) or [#1029]'s defect (30); no config rule did legitimate work.
- A child normally composes the same global config as its parent, and the same project config when it shares the working directory, so the parent's config adds little its own gate did not apply.
  This is inferred from the merge order the package documents, not traced in code.
- Issue [#1183] lists six forwarded-bash defects with one shape: the local gate grew a rule, and a missing wire fact read as the permissive answer.
- Codex, Claude Code, and Gemini CLI each evaluate once against a shared policy and treat the parent as a display.
- `src/authority/inherited-registrations.ts` is a precedent for a child reading its ancestors in-process.

#### First-order effects

Issues [#1182], [#1183], and [#1131], and the wire half of [#1181], should dissolve.
A child stops asking for what an ancestor already granted, instead of asking and being answered.

#### Second-order effects and risks

- A sibling's ask already waiting in the inbox when a grant is made needs a "re-evaluate" response that sends it back to its own gate.
- An out-of-process child needs the grants as a file in the forwarding tree, which makes that tree a place an allow can be written; [#1121] defines who may write there.
- Issue [#1103] makes the session layer editable, so a child must read grants live, not from a snapshot, or a removed grant keeps working.
- A parent's config rule the child lacks stops answering forwarded asks.
  A worktree child lacks the parent's `config.local.json`, and [#1104] has project config skipped in some children.
  Re-judgment does not cover a child that allows locally today either, but the record has to say so.
- The serving node's chain still needs some facts: the asking units a link can narrow, and the delegation license.
  Which fields each link reads was not audited.
- The review log's decider for these cases changes from "forwarded, by rule" to an inherited session grant, which adds a rule origin.
- An older child talking to a newer parent, or the reverse, needs a stated behavior.

#### Conflicts with

ADR 0005, ADR 0006's grant-scope choice, ADR 0008 §3, and the direction [#1181] proposes for the wire.

#### Open questions

- Does a forged grants file widen anything, given that a forged response file can already approve an ask?
- Should a child inherit only grants, or an ancestor's whole composed ruleset, most restrictive?
- Do any links need `spellings`, `floor`, or `executedCommands` for their own judgment?

#### What would change this

A use case in which the parent's config must judge a child's ask.
A finding that the chain needs the same facts anyway, so the wire does not shrink.

#### Cost and reversibility

A decision record, then moderate code that mostly deletes.
The wire change is breaking across versions.

#### Status

unreviewed

## Directions already on the table

These predate this review and are listed so the proposals are read against them.

- **An OS sandbox as the enforcement tier ([#892], [#802]).**
  The survey supports it: every harness that stopped parsing has a sandbox or a classifier to catch the rest.
  It also shows the cost: Codex's enforcement code is several times the size of its policy code, and Anthropic calls sandboxing "high-maintenance", so consuming a sandbox beats building one.
- **The recursive verdict fold ([#1181]).**
  It makes each clause cheaper and does not bound how many clauses are owed.
  P2 argues the fold should be decided after the two directions are separated.
- **A judge behind the ask ([#620]).**
  The chain exists and third parties build on it.
  The published miss rate prices it as a way to reduce prompts, not as a boundary.

Approaches the survey met and this review does not propose:

- Exec-time interception: Codex built it and deleted it; Crush does it by owning the shell interpreter.
- Review after the fact on a copy-on-write filesystem, as `pi-deltabox` does.
- Taint tracking, where provenance rather than syntax triggers a prompt, as Gemini CLI does.
- A model-declared access request, where the model states the paths it needs; without enforcement it improves the prompt and nothing else.
- A different composition language: loops and formatting in sandboxed code, each effect a separate gated tool call.

## How the proposals interact

- P4 sets how the evidence for the others is weighed, and it applies to today's triage lane without any design work.
- P2 and P3 both narrow what a bash rule promises, and P3 is the path-shaped special case of P2's lossy deny side; they amend the same record and should be decided together.
- P1 is one possible outcome for what P2's relief grammar leaves undecided; without P2 it is only a config pattern.
- P5 is mechanically independent of the rest, and it removes the wire half of [#1181], so it should be decided before [#1181] and [#1183] are.
- If the sandbox record comes first, P2's relief grammar could become "what may skip the sandbox", which is what an allow means in Codex.
- P1 loses value as commands get more composed; a sandbox or a judge does not.
- P2, P3, and P5 each carry a breaking change, so their order decides whether users see one migration or three.

## Relation to the roadmap

### Phase 16 today

Phase 16 (policy channels) has 26 steps, 19 of them landed.
It opened with 20; six were inserted mid-phase, three of them in the bash projection.
The seven that remain are all unblocked: every hard dependency in the phase diagram has landed.

| Remaining step                                                   | Touches a proposal?                                                                       |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [#1123] save an approval from the prompt                         | P3: a saved pattern becomes durable user config, so check what the suggestion emits first |
| [#1127] strict frontmatter block                                 | No                                                                                        |
| [#1119] unrestricted mode                                        | No                                                                                        |
| [#1121] self-protection for policy files and the forwarding tree | P5: it defines who may write to the tree a grants file would live in                      |
| [#1103] rules view and session-layer editing                     | P5: an editable session layer means inherited grants must be read live                    |
| [#1110] pattern placeholders                                     | No                                                                                        |
| [#780] two boundary records                                      | P4: the same kind of record                                                               |

None of the seven is in the bash projection, and none works against a proposal.
Finishing the phase is compatible with this review, with one ordering note: reviewing P5 before [#1121] and [#1103] are planned avoids designing them twice.

### The lane beside the phase

The treadmill this review is about runs outside the phase, in the triage lane and the wrapper group: [#926], [#680], [#706], [#1129], [#1043], [#1057], [#1177], [#1186], [#1187], and [#1188].
P4, P1, and P2 all bear on that lane directly.
Pausing new work there until P4 is reviewed costs little; continuing means each fix is made under the contract P4 questions.

### The phases planned after this one

Phase 16's findings name a sandbox record next ([#892], [#802]), then the config-shape group ([#804]), and a bash-evaluation phase gathering [#1181], [#1183], and the wrapper group.
This review could reorder them: P5 with [#1183] is small enough to be its own phase, and P2 and P3 decide the design of [#1181] and [#804].

### Suggested review order

1. **P4.**
   It governs how the others are judged, costs only documentation, and applies to the triage lane now.
2. **P5.**
   It has the strongest local evidence, it mostly deletes, and two remaining phase steps touch it.
3. **P1.**
   It is the cheapest relief for the 251 floor asks, and the reworded steering rule will have a few weeks of data by then.
4. **P2 and P3 together.**
   They are the largest and the breaking ones, and they belong to the phases after this one.
5. **The holistic pass**, ending with the order of the next phases.

## Already changed in the session that produced this

- `docs/alternatives.md` was added and linked from the README (commit `195fd4a9`).
- The `cd packages/*` deny reason was reworded to name the variable idiom, and the same rule was added to the repo's `AGENTS.md` (commit `75229fef`).
  The baseline for judging that change is the December share of 32.6%, from the corpus instrument's last table.

## Provenance and limits

- The local measurements were run by the session's author with the two committed instruments, on 2026-12-13.
- The survey facts come from three subagents that read source at these commits: `openai/codex` at `ef5c0178b763`, `anomalyco/opencode` at `abe58486`, `google-gemini/gemini-cli` at `1ae374fd`, `charmbracelet/crush` at `46995314`, and `anthropic-experimental/sandbox-runtime` at `0bbebed0aa9a`.
  Claude Code is closed source, so its facts come from its documentation, changelog, security advisories, and Anthropic's engineering posts as fetched that day.
- The author spot-checked five survey claims against the subagents' clones: that Codex has no safe-command list, its literal-word check, Gemini's line count, OpenCode's file sizes and its "best effort" line, and Crush's exec handler.
  Everything else in the survey rests on the subagents' reading.
- The subagents' full reports, with a source for each claim, are in the session's transcripts under `~/.pi/agent/sessions/--Users-chris-development-pi-pi-packages--/2026-12-13T17-28-06-526Z_01a27072-927d-7250-b660-003cb2ecaa06/tasks/`.
- P5 was checked against the review log and `src/policy/serving-policy.ts`; the forwarding code beyond that file was not traced.
- No proposal has been checked against an outside user's configuration.

[#620]: https://github.com/gotgenes/pi-packages/issues/620
[#680]: https://github.com/gotgenes/pi-packages/issues/680
[#706]: https://github.com/gotgenes/pi-packages/issues/706
[#780]: https://github.com/gotgenes/pi-packages/issues/780
[#802]: https://github.com/gotgenes/pi-packages/issues/802
[#804]: https://github.com/gotgenes/pi-packages/issues/804
[#892]: https://github.com/gotgenes/pi-packages/issues/892
[#910]: https://github.com/gotgenes/pi-packages/issues/910
[#926]: https://github.com/gotgenes/pi-packages/issues/926
[#981]: https://github.com/gotgenes/pi-packages/issues/981
[#1019]: https://github.com/gotgenes/pi-packages/issues/1019
[#1029]: https://github.com/gotgenes/pi-packages/issues/1029
[#1043]: https://github.com/gotgenes/pi-packages/issues/1043
[#1057]: https://github.com/gotgenes/pi-packages/issues/1057
[#1071]: https://github.com/gotgenes/pi-packages/issues/1071
[#1103]: https://github.com/gotgenes/pi-packages/issues/1103
[#1104]: https://github.com/gotgenes/pi-packages/issues/1104
[#1110]: https://github.com/gotgenes/pi-packages/issues/1110
[#1119]: https://github.com/gotgenes/pi-packages/issues/1119
[#1121]: https://github.com/gotgenes/pi-packages/issues/1121
[#1123]: https://github.com/gotgenes/pi-packages/issues/1123
[#1127]: https://github.com/gotgenes/pi-packages/issues/1127
[#1128]: https://github.com/gotgenes/pi-packages/issues/1128
[#1129]: https://github.com/gotgenes/pi-packages/issues/1129
[#1131]: https://github.com/gotgenes/pi-packages/issues/1131
[#1177]: https://github.com/gotgenes/pi-packages/issues/1177
[#1181]: https://github.com/gotgenes/pi-packages/issues/1181
[#1182]: https://github.com/gotgenes/pi-packages/issues/1182
[#1183]: https://github.com/gotgenes/pi-packages/issues/1183
[#1186]: https://github.com/gotgenes/pi-packages/issues/1186
[#1187]: https://github.com/gotgenes/pi-packages/issues/1187
[#1188]: https://github.com/gotgenes/pi-packages/issues/1188
[#1209]: https://github.com/gotgenes/pi-packages/issues/1209
[#1210]: https://github.com/gotgenes/pi-packages/issues/1210
[#1240]: https://github.com/gotgenes/pi-packages/issues/1240
[#1244]: https://github.com/gotgenes/pi-packages/issues/1244
[#1245]: https://github.com/gotgenes/pi-packages/issues/1245
