---
description: Read a GitHub issue, gather context, and write a numbered plan to the package's docs/plans/
---

# Plan a GitHub issue

Issue number: `$1`

Your job is to produce a numbered implementation plan for issue #$1, then commit it.
Single-package plans go in `packages/<PKG>/docs/plans/NNNN-<slug>.md`; cross-package plans go in `docs/plans/NNNN-<slug>.md`.
Stop after the commit.
Do **not** start implementation — the next step is `/tdd-plan` (for plans with test cycles) or `/build-plan` (for docs-only or non-code changes).

## Sync with remote (do this first)

Before reading anything, make sure the working tree is up to date with the remote so the plan is written against current `main`:

Run `git branch --show-current`, then follow the matching case.

On `main`:

1. Run `git pull --ff-only`.
2. If it fails for **any** reason — uncommitted changes, divergent history, merge conflict, network error, detached HEAD — stop immediately and report the failure to the user.
   Do not attempt to stash, rebase, force, or otherwise resolve.
3. Only proceed once the pull reports a clean fast-forward (or `Already up to date.`).

On an `issue-*` branch (a worktree peer session, which may already hold a `/pr-review` note):

1. Run `git fetch origin`, then `git merge --ff-only origin/main`.
2. If the merge says `Not possible to fast-forward`, the branch has commits of its own.
   List what it is missing with `git log --oneline HEAD..origin/main`, plan with those commits in mind, and continue.
   Do not rebase here; `/sync-worktree` does that.
3. On any other failure, stop and report it.

## Load skills

Before investigating the issue, load skills relevant to the change:

- Load the `package-<PKG>` skill for each affected package (e.g., `package-pi-permission-system`) for package-specific architecture, priorities, and testing context.
- Load the `colgrep` skill before code exploration — it contains the decision table for when to use semantic search vs. exact grep, which shapes how you approach unfamiliar modules.
- Load the `code-design` skill for design principles and structural heuristics.
- Load the `testing` skill for any plan with TDD steps — its TDD planning rules govern the plan's step sequencing, not just its test content — or if investigation will run a disposable spike test.
- Load the `markdown-conventions` skill — it contains project-specific rules (one-sentence-per-line, frontmatter schema) that differ from standard markdown conventions.
- Load the `design-review` skill and run its checklist before finalizing the design for any refactor, extraction, or change to shared interfaces or layer wiring — judge this from the issue, not from a plan that already shows wiring changes.
- Load the `tidy-first` skill if the change will create or modify `src/`/`test/` files — you will use it after the design is settled to dispatch the Tidy-First assessor, whose recommendations become preparatory steps in the plan's TDD Order (a docs-only or config-only change skips it).
- Load the `reading-artifacts` skill before citing a plan, ADR, roadmap step, triage verdict, PR status, or third-party report as evidence.
- Load the `reproduction` skill before building a repro, spike, or probe whose result will become design input — it governs where the input comes from and what the control proves.
- Load the `clarification-gates` skill before the `Decide` step's `ask_user` call.
- Load the `delegation` skill before dispatching `Explore` or the Tidy-First assessor, and before reading what they return.
- Load the `shell-traps` skill before the first bash call with a pipeline, loop, heredoc, or scratch directory.

## Gather context

1. Run `gh issue view $1 --json number,title,author,body,labels,state,comments` to read the issue body, labels, author, state, and discussion.
   `comments` must be a `--json` field — a separate `--comments` flag is silently ignored when `--json` is present.
   A closed issue, or one whose latest comment reports the fix is incomplete, changes the job: plan the residual as a new issue rather than re-planning the closed one.
   After fetching the issue, call `set_session_name` with name `#N Planning — <issue title>` to identify this session in the session selector.
   Then check the issue author against the gh CLI user: run `gh api user --jq .login` to get the authenticated user's login and compare it to the issue's `author.login`.
   If they match, the issue reflects the operator's own intent — treat the "Proposed change" as the working hypothesis (subject to the `Decide` gate below) and proceed normally.
   If they differ, the issue was filed by a third party, so do not assume the proposed change is the direction the operator wants to take.
   A third-party issue is a request to evaluate, not a spec to implement — note this and surface the direction itself for the operator's confirmation in the `Decide` step before committing to a plan.
2. **Determine the target package(s).**
   Extract the `pkg:*` label(s) from the issue (e.g., `pkg:pi-permission-system` → package is `pi-permission-system`).
   If no `pkg:*` label exists or it seems incongruent with the issue content, ask the user which package this issue belongs to.
   If the issue has **multiple** `pkg:*` labels, the plan is cross-package — use `docs/plans/` at the repo root instead of a single package's directory.
   Labels are a hint, not the determinant: the plan is cross-package only if code in more than one package actually changes.
   If the confirmed scope is a single package despite multiple `pkg:*` labels, file in that package's directory.
   Set `PKG` to the package name for single-package issues; for cross-package issues, load skills for each affected package.
3. List the target plans directory (`packages/<PKG>/docs/plans/` for single-package, `docs/plans/` for cross-package) to see numbering and style conventions (create the directory if it does not exist yet).
   Pick the next free `NNNN` (prefer matching the issue number when reasonable).
   If `docs/plans/archive/` exists, those files use issue numbers from a previous repository — ignore them when resolving conflicts.
4. Read every issue the body references as a prerequisite or related (`gh issue view <n>`).
   Note whether each is implemented yet — your plan must say what it depends on vs. defers.
   Then search for open issues the body does **not** reference but that touch the same module or symbol (`gh issue list --state open --search "<symbol>"`) — a sibling issue on the same file changes the framing, and the operator should not have to supply it.
   Sweep open PRs the same way (`gh pr list --state open`) — a third-party PR on the same module often carries a diagnosis the issue omits, and it becomes a close target at ship time.
   Read the newest backlog triage (`ls -1 docs/triage/*.md | tail -1`) for an entry on this issue: it records what the maintainer decided, which issues belong in the same change, and causes the body omits.
   If it holds this issue back for another decision, stop and ask before planning.
   A triage hypothesis is a lead to verify, not a finding.
   When the diagnosis attributes the defect to an upstream dependency, search that tracker before treating the mechanism as settled (`gh issue list --repo <owner/repo> --state all --search "<mechanism>"`).
   Verifying the source and verifying the maintainer's posture are different claims.
   Searching the tracker is not reading the code: when the report blames a named project, read that project's source and the published tarball of the version the reporter ran (`pnpm view <pkg> dist.tarball`).
   When the design rests on the dependency's internal behavior rather than its API, also read that mechanism in the tracking checkout and confirm it is unchanged from the pinned version.
   The tracker answers the maintainer's posture; the checkout answers whether the code already moved.
5. Open the source files most relevant to the change and skim them before writing.
6. When a bug report does not reproduce locally, dispatch `Explore` (`model: "sonnet-5-6"`) for the root-cause hunt instead of running it inline — a hunt that ends in "not determinable from the code" still costs this session's context, and the plan is written right after.
   Verifying a diagnosis the report already supplies (named files, a numbered source trace) is not that hunt — keep it inline, since what it establishes is the design's input.
   A hunt that needs live execution — a CLI repro, an authenticated API spike, a variant table you iterate on — also stays inline; `Explore` is read-only and cannot run it.
   For any bug report, trace what **triggers** the defect, not only what the defect does: name and cite the code path that changes the input (a cache key, an event, a config re-read).
   A fix whose trigger is unreachable is dead code, and the trigger is gate substance.
   For a third-party report, also establish whether the defect can reach **us**: check the `@gotgenes/*` extensions this repo actually runs under — including ones outside this monorepo, such as `pi-anthropic-auth` — for something that already mitigates it.
   A defect we are immune to is still real; its priority and its owner are not the same.
   When the change edits a shared mutable artifact several parties write — the system prompt string, a global registry, a config file — enumerate the other writers first, including `@gotgenes/*` extensions outside this monorepo such as `pi-anthropic-auth`.
   The issue names the collision it noticed, not the ones it did not.
7. When the plan introduces a public API pattern (package `exports`, `Symbol.for()` accessor, service interface) or agent-facing message formatting (attribution tags, error prefixes, log labels), use colgrep or grep to search sibling packages for the established convention and follow it unless there is a documented reason to diverge.
   When a config key or public field names an SDK/domain concept (a tool-call part, event, or content type), use the SDK's own term for it — verify against the SDK types — rather than adopting a term from the issue body verbatim.
   When the change introduces a mechanism a mature ecosystem already standardizes (log redaction, retry/backoff, caching, rate limiting), check what established libraries in that space actually do before building the `ask_user` option set — a set built only from first principles can omit the standard, lowest-maintenance choice.
   When the plan **removes** an existing repo-wide convention rather than introducing one, find why it was introduced before planning its removal: `git log -S'<literal>'` to the first commit, then read that commit's plan and retro.
   A rationale that turns out to govern a *different* mechanism belongs in the plan's Non-Goals, or the convention gets restored later on the strength of the same memory.
8. Determine the issue's **release recommendation** from the package's open roadmap, if it is part of one.
   Grep `packages/<PKG>/docs/architecture/roadmap.md` (absent when no phase is open) for the step that references this issue (`(#$1)` / `[#$1]`) and read its `Release:` tag (defined by the `improvement-discovery` skill):
   - `Release: independent` (or no tag, or the issue is not in any roadmap) → **ship independently**.
   - `Release: batch "<name>"` → look up `<name>` in the roadmap's `Release batches` section; if this step is the batch tail (last listed member) → **ship now — batch tail**; otherwise → **mid-batch — defer**.
   You will write this into the plan's `Release Recommendation` section (see Write the plan).

## Check for prior session context

Before starting fresh, check whether prior sessions have already done work on this issue:

1. Search for an existing retro file: look for `packages/*/docs/retro/NNNN-*.md` and `docs/retro/NNNN-*.md` where NNNN matches the issue number (zero-padded to 4 digits).
2. If a retro file exists, read it in full.
3. If prior stage entries exist (e.g., a "Stage: Planning" entry from an earlier attempt), factor them into your approach.
   Do not repeat work that was already completed unless explicitly asked.
4. If no retro file exists, this is the first session on this issue — proceed normally.
5. If this issue is a release-batch **tail** (its roadmap step is the last member of a `Release: batch "<name>"`), also read the retros of the earlier batch members for work they explicitly deferred to the tail (e.g. a doc refresh deferred from a predecessor).
   Fold any such deferred work into this plan's `Module-Level Changes`.

## Decide

Treat the issue's "Proposed change" as a hypothesis, not a spec.
An extraction that only relocates statements to lower a complexity metric — introducing no new collaborator and moving no behavior onto data — is procedure-splitting, not design improvement.
When the issue prescribes a specific decomposition, verify (against the `code-design` heuristics) that each extracted piece returns a value, owns state, or gives behavior to data before planning around it.
When the issue proposes a new aggregate, report, or roll-up for human/agent consumption (not a refactor), grep the concrete downstream reader (a retro lens, a README section, a prompt) before designing its shape — a proposal can satisfy every code-design heuristic and still have no consumer.

Classify whether the change is breaking — independently of whether it is ambiguous.
A change is breaking if it alters the observable behavior, output shape, or default of existing code or config on upgrade without a user edit.
A bug fix that changes a default value is breaking, even when the old behavior was wrong.
If breaking, state it in Goals and use `fix(<pkg>)!:`/`feat(<pkg>)!:` (the `!` after the scope) with a `BREAKING CHANGE:` footer.
When the change alters a documented contract (an event's timing guarantee, a default, an output shape), state the classification in the gate's substance message even when an ADR already settled it.
A settled call and an unasked one look identical to the operator.

Classify whether the change contradicts the package's published scope.
Grep `packages/<PKG>/README.md` and `docs/architecture/architecture.md` for Non-Goals and scope-table rows that name the mechanism you are about to change, and read the close comments of any issue or PR they cite.
A collision found after the design settles can only be argued around; found before the first gate it is one of the gate's options.

Before writing the plan, identify any genuinely ambiguous design choices.
If there are 1–2 such choices (breaking-vs-non-breaking, result-shape change, fallback semantics, etc.), use the `ask-user` skill once to surface them with a short context summary and concrete options.
Skip this step if the issue's "Proposed change" section is unambiguous.

For a bug report, the gate's substance leads with the **observed scenario in the affected party's terms** — what the user or parent agent saw, in order — before the code trace that explains it.
A mechanism-first gate gets bounced for it.

If the issue is third-party (its author is not the gh CLI user, as determined in Gather context), do **not** skip the `ask-user` gate even when the proposed change is unambiguous.
The ambiguity for a third-party issue is not *how* to build it but *whether* the operator wants it built, and in what form.
Use `ask-user` to confirm the direction before planning: at minimum ask whether to (a) implement the proposal as described, (b) implement a different approach to the same underlying problem, or (c) decline/defer.
When the issue is in an unfamiliar domain (a platform, protocol, or tool you have not verified), research the domain facts first — the direction options themselves depend on them, and an ungrounded ask gets bounced.
When an option's differentiator is a behavior change, name the scenarios where behavior differs and where it does not (see the `clarification-gates` skill).
When the plan's design rests on a reproduction, load the `reproduction` skill and state in Design Overview how the repro was produced.
Reproduce through the real code path (a real session, real config, the upstream function itself) before treating a diagnosis as design input, or label the evidence as synthetic and unconfirmed.
Label every number in an `ask_user` option or the plan's predicted-effect table as measured or estimated.
Measure when the command runs in under a minute.
A qualitative cost claim ("only reformats", "nothing is lost") is measurable too — produce the output and diff it before offering the option.
When the proposal also has design ambiguities, fold those into the same `ask-user` call.
Let the operator's answers — not the issue body — drive the plan's Goals and Design Overview.

When the design adopts a mechanism from a third party — an issue body, a comment, or a PR, on any issue whoever filed it — record the `Co-authored-by:` trailer in the plan's TDD Order, resolved to a real line, not an instruction to resolve one.
A patch set aside for one gap still credits the mechanism the plan keeps; the `git-workflow` rule fires whether or not the patch was taken, and the implementing session commits without re-reading the issue.

If the issue is a decision-record or ADR issue (its deliverable is a decision, not code), do **not** skip the `ask-user` gate even when a design is already written down.
The deliberation is the deliverable: existing architecture-doc prose is an input to put to the operator, not a settled spec to transcribe.
Surface the open parameters (and any the prose treats as closed but the issue's own motivation reopens) for the operator's confirmation before planning.

## Tidy First assessment

With the design settled and the target files known — but before writing the plan — follow the `tidy-first` skill: dispatch the `tidy-first-assessor` subagent over the `src/`/`test/` files the change will touch, then fold its **Recommended** preparatory refactorings into the plan's TDD Order as `refactor:`/`test:` steps ahead of the work each prepares.

The assessor reads the real files against your design summary, so treat a structural contradiction it reports — a function that does not exist, an interface with a different shape — as a correction to the design before the plan records it.

## Write the plan

File: `packages/<PKG>/docs/plans/NNNN-<short-slug>.md` (single-package) or `docs/plans/NNNN-<short-slug>.md` (cross-package).

Start with YAML frontmatter:

```yaml
---
issue: $1
issue_title: "<exact title from `gh issue view`>"
---
```

Then an H1 title (e.g., `# <short descriptive title>`) — required by markdownlint MD041 — followed by the body sections:

- **Release Recommendation** — the first `##` section after the H1, so it is prominent.
  Write the canonical grep-able marker line (`/ship` reads it) as exactly one of:
  - `**Release:** ship independently`
  - `**Release:** ship now — batch "<name>" tail (this issue completes the batch)`
  - `**Release:** mid-batch — defer (batch "<name>"); confirm at ship time`

  Use the value derived in Gather context step 8, then add a sentence of rationale (which batch, why independent).

- **Problem Statement** — quote the issue's framing in your own words.

- **Goals** — bullet list, scoped to this change.

- **Non-Goals** — explicitly defer anything tangential (sibling issues, follow-ups).
  A Non-Goal resting on a path being unreachable is a claim about the *current* bound — when the change moves that bound (a budget, a limit, a threshold), re-derive the reachability before writing it.

- **Background** — relevant existing modules/functions and how they relate.
  Flag any constraint from AGENTS.md that applies.

- **Design Overview** — decision model, data shapes, separation of concerns, edge cases.
  An edge case the Design Overview states as behavior (not as out of scope) gets a test in some TDD step — name the step.
  Include code-fenced TS types when shape changes.
  When the design introduces a new collaborator that multiple consumers will use, sketch the consumer's call site (3–5 lines of pseudocode) to verify the interaction pattern follows Tell-Don't-Ask and Law of Demeter.
  When the design extracts code into a new module, sketch the extracted module's interaction with its upstream dependencies (3–5 lines) to verify it doesn't carry Tell-Don't-Ask violations, output-argument mutations, or reverse-search patterns from the original code.
  Fix upstream API gaps in the plan before planning the extraction.
  When a step adds an import edge A → B within one directory, confirm B does not already reach A through its own imports — `fallow guard` allows every same-zone edge, so the cycle surfaces only as a `fallow dead-code` failure mid-TDD.
  When a step adds an import edge A → B across directories, run `pnpm --silent fallow guard <A>` at planning time — a forbidden zone reshapes the design, and found mid-TDD it forces a deviation.
  When a new exported function accepts domain objects, verify the parameter type follows ISP — list which fields the function reads and confirm the type doesn't carry unused fields.
  When the plan consolidates code from multiple methods into a shared helper, verify the methods have the same lifecycle semantics — different guards, cleanup scopes, or shutdown-vs-normal-operation contexts indicate structural duplication that should not be extracted.
  When the design has N sibling call sites each supply the same derived fact, check whether a shared downstream point already stamps per-call fields (a runner, a writer, a factory) — a fact every sibling merely relays belongs there, not in N places.
  When the issue proposes moving or relocating a class to a new owner, list every method's callers and what fields/state each method touches.
  If most methods operate on the target owner's fields, the class may be an intermediary that should be dissolved into the owner rather than relocated intact.
  When the design replaces the evidence a guard reads (a scan swapped for a subscription, polling for an event), enumerate both directions: what the new source sees that the old missed, **and** what the old source saw that the new one misses.
  A universal claim about the new source ("every path emits X") is the one to verify before it justifies dropping a fallback.
  When the change alters a value consumers compare against, list each comparison per consumer with the direction a mismatch fails — an exclusion or deny-list fails toward allow where an allow-list fails toward ask.

- **Module-Level Changes** — file-by-file list of what's added, changed, or removed.
  When a step removes or renames an export, grep all `src/` and `test/` files — plus `.pi/skills/package-*/SKILL.md` and `packages/<PKG>/docs/architecture/` (which name internal symbols in narrative prose, not only tree listings) — for every removed symbol before finalizing the file list.
  When the removed export is a public or cross-extension API surface (a `package.json` `exports` re-export, an event channel, a `Symbol.for()` accessor), also grep the whole `packages/<PKG>/docs/` tree — user guides and top-level docs reference a public mechanism by name, not just `docs/architecture/`.
  When a step reworks the documented behavior of a mechanism rather than removing a symbol (e.g. a patch description, an architecture note, or wording like "prepends" → "includes"), also grep `.pi/skills/package-*/SKILL.md`, the whole `packages/<PKG>/docs/` tree, and the package's `src/` and `test/` comments for the phrase that describes it (e.g. `symlink-resolved`) — reworded prose carries no removed symbol to match.
  A diagram is prose too: when a step changes a control flow or call order, read the architecture doc's Mermaid blocks — a node label models the mechanism without naming the symbol, so the symbol grep cannot see it.
  When a step renames a heading, anchor, or named concept another doc may cite as an example (not just a package symbol), widen the skill grep to the whole `.pi/skills/` tree — a shared skill (`improvement-discovery`, `code-design`) can name a package doc's section by heading, and `package-*` alone misses it.
  When a step resequences or reworks a documented workflow or step-order, grep the edited file itself (not only sibling docs) for other passages describing the same sequence — a prompt or skill often states its workflow twice (a narrative list plus an Output-format section), and editing one leaves the other stale.
  When a step removes a call to a private (non-exported) function, grep the file for other callers — if the removed call was the sole call site, list the function for removal in the same step.
  When the change adds, removes, or moves a module, check `packages/<PKG>/docs/architecture/` for layout listings, complexity tables, health metrics, or domain diagrams that reference the affected files and list them as doc updates.
  When the issue is a roadmap step, list the `✅` step-mark in `docs/architecture/roadmap.md` (heading + Mermaid node) and its `Landed:` note as an expected doc update — `/tdd-plan` lands it at implementation completion; do not defer it to phase-history-write time or declare it out of scope.
  When a step moves a module to a different directory, grep same-directory `./<module>` importers too — not only `#src/<module>` alias imports; a `./`-relative import to a module leaving the directory carries no `#src/` marker to match, so an alias-only grep silently drops it.
  When the change adds, removes, or renames a slash command or user-facing feature, grep `packages/<PKG>/README.md` for the command/feature name and list the stale sections as doc updates — a README documents commands, not module filenames, so the `src/`-symbol grep misses it.
  When a step corrects a literal value that appears in prose (a path, default, or identifier in sample output, log snippets, or ADR code comments), grep the whole `packages/<PKG>/docs/` tree for the old value — not a hand-picked file subset; stale sample logs and decision-record comments do not surface in a `src/`/`test/` grep.
  When a step changes a character or codepoint, grep the `\uXXXX` escaped form as well as the literal — or scan non-ASCII wholesale (`rg -n '[^\x00-\x7f]'`); a codebase often spells the same glyph both ways, sometimes in one file.
  When a file appears in Module-Level Changes, verify it is not also claimed as unchanged in Non-Goals — contradictions between these sections cause confusion during implementation.
  When a plan step's verify criterion names a specific static-analysis finding as resolved (a clone fingerprint, a dead-code symbol, a complexity target), the step's design or Module-Level Changes must show which change clears it — do not list a finding as expected-gone without a change mapped to it.
  When the roadmap supplies a metric's recompute command (a `grep`/`fallow` invocation in the health-metrics table), run it at planning time to establish the real baseline and predict the post-change value — do not infer the target number from prose.
  A coarse grep also counts sites the plan's Non-Goals deliberately keep (presentation dispatch, single-status guards), so reconcile the predicted number against those exclusions rather than claiming a lower one.
  When a step adds a field to a serialized contract (a request/response persisted to disk or sent over the wire) whose reader reconstructs only an allowlist of known fields (a tolerant `asX`-style parser), list that reader as a touch point — an added field is silently dropped on read otherwise, and the gap surfaces only in a cross-consumer round-trip test, not `tsc`.
  When a step tightens a shared helper's parameter type (e.g. `unknown` → a concrete type with required fields), grep `test/` fixtures as well as `src/` callers and list them as touch points — a partial literal that satisfied the loose type fails the tightened type at compile time, and a `src/`-only call-site grep misses the test fixtures.
  When a step tightens an **optional** interface field to required (drops `| undefined`), grep the exact `<field>: undefined` literal across all `test/` files — an incidental fixture sets the field to `undefined` without ever reading it, so a grep for the field's *use* sites under-catches.
  When a step adds an **optional** field to an object a `src/` function *produces*, grep `test/` for exact-equality assertions on it (`toEqual`, `toHaveBeenCalledWith`) — optionality satisfies `tsc` and does not satisfy an exact assertion, so a "no construction site breaks" prediction misses them.
  When the design predicts a file will **not** change despite being in the blast radius, list it with that prediction and the claim it rests on.
  A predicted-unchanged file is a falsifiable claim; an omitted one is invisible.

- **Test Impact Analysis** — for extraction and refactoring issues: (1) what new unit tests does the extraction enable that were previously impossible or impractical?
  (2) what existing tests become redundant with the new lower-level tests, and can they be simplified or removed?
  (3) which existing tests must stay as-is because they genuinely exercise the layer being extracted?
  For a prompt or skill change, the shell commands the new text prescribes are its testable surface: dry-run each at planning time and record the expected output, so `/build-plan` can re-run them as verification.
  When the plan introduces a parser or matcher, its testable surface is the input domain rather than the inputs you can picture.
  Run the candidate over every real sample available to find false alarms, including this repo's own authoring conventions such as `markdown-conventions`' four-backtick fence.
  Real samples seldom hold broken input, so find misses by generating every combination of the input's parts, as a committed test in the step that adds the parser.
  When a prototype exists, run each case and killing mutation the TDD Order names through it, and record the outcome it produced rather than the one you expect.
  When the change's goal is a token's **absence** from output, apply that predicate to every literal the plan specifies, and assert it across the whole variant set rather than one example.

- **Invariants at risk** — when the change touches a surface a prior phase step already refactored, list that step's documented invariants (the architecture roadmap's `Outcome:`/`Landed:` bullets) and name the test that pins each — add a test if the invariant lives only in prose.
  Open each test you name — a file that mocks the layer under test pins nothing about it.
  A later step must not regress an earlier step's outcome with a green suite.
  When an invariant is quantitative (a byte-identical prefix, a token budget, a cache or latency characteristic), measure the baseline and predict the post-change value at planning time.
  A prose argument that the change is "at the tail" or "negligible" is not evidence, and a test pinning adjacent content does not pin the number.
  An invariant discharged by "no input of this shape exists" is unproven — a corpus bounds observed frequency, not reachability, so enumerate the mechanism's inputs instead.
  When the plan removes the mechanism an existing test's comment credits, spike the removal and run that test at planning time — that the test stays green is a measurement, not an argument.
  Name the constituency each invariant serves and confirm it still holds for them — an invariant can be dead for one consumer and load-bearing for another, and a design that improves the loudest one regresses the original.

- **TDD Order** — numbered red→green→verify→commit cycles.
  Each item names the test surface, what's covered, and the suggested commit message (`test:`, `feat:`, `feat!:`, `fix:`, `docs:`).
  Open each test file a step names — one that mocks the layer under change pins nothing about it.
  A suggested `feat:`/`fix:` subject names the observable outcome, not the seam it edits — it ships to the changelog verbatim.
  Type each step by what a user can observe once it lands (see the `git-workflow` skill): a step that adds a module no consumer references yet is `refactor:`, not `feat:`, so `cliff.toml` skips it and the change reaches the changelog once, on the step that wires it up.
  Each item that adds tests also names its **killing mutation**: the one-line change to the code under test that must turn the step's new tests red.
  Write it as an edit a reader could apply ("make `resolveBackgroundMode` return `request.isBackground` unconditionally"), not as a description of intent.
  This is where a test's discriminating power is cheapest to specify — stating it forces you to name the signal that distinguishes the step's two outcomes, which is the check that catches an assertion passing under both.
  When a step's tests span several equivalence classes, name one mutation per class and say which tests each should kill; a mutation that leaves a test green is a finding only when the plan predicted otherwise.
  When a step **moves** an existing registration or call site rather than adding one, name a mutation that deletes it at the new site — a relocated line is as unpinned there as at its old one.
  When a change has a mechanism half and a data half — a walker plus its lookup table, a parser plus its keyword list — sequence them as separate steps.
  They have different failure rates and different verification instruments, and fusing them makes every data defect re-review the mechanism.
  When the data is a table of external facts, write the check that verifies one row before writing the rows.
  When the plan introduces a new mutable field, specify its whole lifecycle — set, cleared, read — in one step's description rather than one transition per step.
  Two steps that each name a different transition read correctly alone and can still contradict each other, which only execution reveals.
  When a refactor replaces a type, interface, or function that a large test file depends on, use lift-and-shift: introduce the new thing alongside the old, migrate callers and fixtures incrementally across steps, then remove the old in a final step.
  Never plan a single step that requires rewriting an entire large test file at once.
  When a step removes an export (not just renames it), every importing module and its tests break at the type level in that commit — fold the extraction, all consumer updates, and all consumer-test updates into one step regardless of call-site count.
  When a step removes fields from an interface and a downstream file constructs an object literal satisfying that interface, include the call-site update in the same step — TypeScript's excess property checking rejects the stale fields immediately.

- **Risks and Mitigations** — concrete risks and how the plan addresses each.
  When a risk asserts what happens if a mechanism is **absent**, spike its removal — a spike that exercises the mechanism present verifies the happy path, not the risk.

- **Open Questions** — defer-until-needed items.

## File follow-up issues

If planning identified work to defer to a separate issue (a follow-up named in Design Overview, Non-Goals, or Open Questions), create it now with `gh issue create` — before the plan commit, while this session holds full context.
Record each new issue number in the plan's Non-Goals / Open Questions.
Take that number from `gh issue create`'s output, and resolve any SHA the issue body cites with `git rev-parse` — a number or hash authored into the draft is wrong by whatever landed since.
File nothing speculative — only follow-ups the plan concretely names.

Before filing, load the `roadmap-fit` skill and follow it for each new issue: its duplicate search comes first, and an issue spun off while its package has an open improvement phase gets a recorded disposition now, not at phase close.
The skill exits at its first step when no phase is open.

## Commit

Lint the plan file first so a markdown slip is caught here, not at the next stage's baseline:

```bash
pnpm exec rumdl check <plan-file>
```

Fix any findings, then commit:

```bash
git add <plan-file>
git commit -m "docs: plan <short summary> (#$1)"
```

## Write stage notes

Before stopping, persist planning observations for cross-session continuity:

1. Determine the retro file path: same location logic as the plan file (single-package → `packages/<PKG>/docs/retro/NNNN-<slug>.md`; cross-package → `docs/retro/NNNN-<slug>.md`).
   Use the same slug as the plan file, unless `## Check for prior session context` found an existing retro file for this issue — append to that one.
   Create the directory if needed.

2. If the retro file does not exist, create it with YAML frontmatter:

   ```yaml
   ---
   issue: N
   issue_title: "<exact title from issue>"
   ---
   ```

   Followed by `# Retro: #N — <issue title>`.

3. Append a stage entry:

   ```markdown
   ## Stage: Planning (<ISO 8601 timestamp>)

   ### Session summary

   2–3 sentences on what was accomplished in this planning session.

   ### Observations

   Note any significant decisions made, alternatives considered and rejected, risks identified, or scope adjustments.
   Keep it concise — this is a breadcrumb trail for future sessions, not a full retrospective.
   ```

   When the operator decides during this session that an improvement phase should open before this issue's implementation, record the candidate cause and the sequencing call under a `#### Phase handoff` subsection there too — `/plan-improvements` greps this exact heading in its Step 1, and a handoff recorded under an ad-hoc heading surfaces only by luck.

4. Commit: `git add <retro-file> && git commit -m "docs(retro): add planning stage notes for issue #N"`.

Wrap code identifiers, filenames, and text containing underscores in backticks in the retro file.
When appending a new stage to an existing retro, anchor the `Edit` on the file's last line or use `Write` with the full content — the repeated `### Observations` / `### Session summary` headers make header-anchored edits ambiguous.

Then print a 5-line summary of the plan's key decisions, end with the next command and its issue number (`/tdd-plan <N>` or `/build-plan <N>`) on its own line, and stop.
Recommend running it in a fresh session: the plan and this stage entry carry the handoff, and planning's reads would otherwise fill the implementation's context.
