---
description: Verify the current improvement phase is complete, update docs, and archive its roadmap to history/
---

# Finish the current improvement phase

Package: `$1`

Your job is to close out the package's **current improvement phase**: confirm every step landed, bring the architecture document into agreement with the delivered code, and archive the phase's detailed roadmap into a per-phase history file.
Do **not** propose the next phase — that is `/plan-improvements`'s job.
Hand off to it at the end.

## Sync with remote (do this first)

1. Run `git pull --ff-only`.
2. If it fails for **any** reason — uncommitted changes, divergent history, merge conflict, network error, detached HEAD — stop immediately and report the failure to the user.
   Do not attempt to stash, rebase, force, or otherwise resolve.
3. Only proceed once the pull reports a clean fast-forward (or `Already up to date.`).

## Load skills

Load these skills before starting:

- `package-<PKG>` — package-specific context (replace `<PKG>` with `$1`).
- `markdown-conventions` — formatting rules for the architecture and history documents.
- `mermaid` — for any diagrams moved or updated.
- `code-design` — to judge whether the delivered code matches the phase's documented outcomes.
- `reading-artifacts` — before reading a step's `Outcome:` or `Landed:` line as a claim about the code.

## Step 1: Identify the current phase

Read `packages/$1/docs/architecture/roadmap.md`, the open phase's roadmap, and `packages/$1/docs/architecture/architecture.md`, which Step 3 reconciles.

Record:

- The phase number N and its title/slug.
- The phase goal and the per-step outcomes (each `Outcome:` / `✅ Delivered` line).
- Every step's GitHub issue number.
- Any abandoned, superseded, parked, or closed-not-planned issues the phase references.
- Any **follow-on** issues the phase spawned (later-resolved cleanups, deferred migrations that landed after a step shipped — e.g. a builder unification or a sibling-package migration).
  They are non-gating but belong in the archive's issue table; record them under a separate "follow-on" grouping rather than as steps.

Then immediately call `set_session_name` with `$1 — Phase N Archive` so the session is labelled for the rest of the work.

If there is no `roadmap.md` (every phase is already archived), stop and report that there is nothing to finish.

## Step 2: Verify every step is complete (hard gate)

For each step issue recorded in Step 1, query its state:

```bash
gh issue view <N> --json number,state,title
```

This is a **hard gate**:

- If **any** step issue is still `OPEN`, stop immediately.
  List the open issues as `#N — title` and report that the phase cannot be archived until they are closed (or explicitly reclassified as abandoned/parked/not-planned in the roadmap).
  Do not archive.
- Treat issues the roadmap explicitly marks abandoned / superseded / parked / not-planned as expected non-blockers — note them, but they do not gate archiving.

Run `gh` from the repo root (it must execute inside the repository).

### Reconcile phase-born issues

The gate above sees only issues carrying a step of their own.
An issue spun off *during* the phase — by a step's implementation, by one step's planning, or by a retrospective — has no step, so the gate is blind to it and the archive drops it from the phase's history entirely.
The `roadmap-fit` skill dispositions these at filing time; this is the net for the ones that escaped it, including any filed by hand outside a prompt.

1. Take the phase-window start from the roadmap's `## Findings (planned YYYY-MM-DD)` heading.
   When it carries no date, fall back to the commit that last added the roadmap file:

   ```bash
   git log --max-count=1 --diff-filter=A --format=%ad --date=short -- packages/$1/docs/architecture/roadmap.md
   ```

2. List the issues created inside the window:

   ```bash
   gh issue list --state all --label "pkg:$1" --search "created:>=<date>" --json number,title,state
   ```

   The query keys on the package label, so an issue born from the phase but filed without one does not surface — label it at filing time.

3. Drop the ones already accounted for: the phase's step issues from Step 1, and any number already named in the roadmap's `### Open-issue sweep dispositions` list (grep `roadmap.md` for each `[#N]`).

4. Propose a disposition for each survivor and put the whole set to the user in **one** `ask_user` pass — not one round-trip per issue.
   Issues sharing a verdict share one bullet, matching the list's existing convention (`Feature issues [#736], [#720], … — out of scope for a structural phase`).

5. Append the agreed entries — and their `[#N]:` link definitions — to the dispositions list **before** Step 5 archives the roadmap; an entry added after the move lands in the wrong file.

Expect a non-trivial residual.
The survivors mix genuine phase-born work with ordinary tracker noise, and the grouped bullet is what keeps the pass bounded.

### Check the roadmap's published inputs before it is archived

```bash
./scripts/roadmap-check.mjs $1
```

Advisory rather than a gate — the phase is finished, so a finding here is a correction to the record rather than a reason not to archive.
Fix what is cheap and clearly wrong (a `Priority` that does not follow from its own `Impact` and `Risk`, a step missing from the release-batch accounting) so the history file preserves a roadmap that agrees with itself, and note anything you leave in the reconciliation commit body.
This is the last moment the document is still live; once Step 5 moves it to `history/`, nobody runs the check against it again.

## Step 3: Reconcile the architecture document with delivered code

The architecture document describes the **current** architecture; after a phase lands it must match what shipped — not what was planned.

For each step outcome, verify the code agrees:

- Trace the named target files/modules/classes and confirm the documented end-state holds (renamed symbols, dropped fields, narrowed interfaces, removed modules).
- Update any stale prose in the body sections (target architecture, domain model, module structure, diagrams) that still describes the pre-phase state.
- Refresh any health-metrics or dependency-bag tables the phase was scored against, so the baseline reflects the delivered numbers.

### Deriving the delivered numbers

Do not copy a doc metric forward — recompute it:

- When the phase findings table records a recompute command for a metric, **use that exact command** — not the `fallow:health` / `fallow:dupes` scripts.
  The scripts and the recorded commands can disagree: `pnpm fallow:health` expands to `fallow health --score --hotspots --targets`, and the `--hotspots --targets` flags **lower the score** (a package baselined at 88 A with `fallow health --score` alone reports 78 B under the script).
  Reconcile against the same command the baseline was computed with, or the "delivered" number will spuriously differ from the target.

- When no recompute command is recorded, reconcile against the package's committed snapshot (`packages/$1/docs/fallow-snapshot.json`), which the previous phase close wrote.
  It records the score, grade, and nine other vital signs as of that close, so the comparison needs no guess about which `--score` form produced the doc's number.
  A snapshot records no workspace, and `--trend` reads the most recent file in `.fallow/snapshots/`, so empty that directory first or a sibling package's snapshot is compared silently:

  ```bash
  rm -rf .fallow/snapshots && mkdir -p .fallow/snapshots
  cp packages/$1/docs/fallow-snapshot.json .fallow/snapshots/baseline.json
  pnpm --silent fallow health --trend --workspace @gotgenes/$1 --quiet 2>&1 | grep -A 12 'Trend'
  ```

  Reconcile duplication with `pnpm fallow dupes --workspace @gotgenes/$1`.
  The fallow subcommands are root-level and take `--workspace @gotgenes/$1`; the `--filter`/`-C package` forms used elsewhere do **not** apply to them.

- After reconciling, rewrite the snapshot so the next phase starts from this close, and commit it with the reconciliation:

  ```bash
  pnpm --silent fallow health --save-snapshot packages/$1/docs/fallow-snapshot.json --workspace @gotgenes/$1 --quiet >/dev/null
  ```

  Never hand-edit the file — every field in it is a number a command produces.

- "Total LOC" / "Source LOC" counts `src/` only (`find packages/$1/src -name '*.ts' | wc -l` for the file count; `… -exec wc -l {} +` for LOC).
  Test counts come from `pnpm --filter @gotgenes/$1 run test`.

- If a doc metric carries a mid-phase label ("as of Step N", "Phase N Step M", "as of [#N]"), replace it with the end-of-phase value and drop the label — the archived doc should read as the settled post-phase baseline, not a snapshot.

- When the phase findings table records a recompute command for a target metric (a `grep -c`, `wc -l`, or fallow field), run it and record predicted vs. delivered in the history file's health-metrics table (a "delivered" column) and summarise it in the reconciliation commit body.
  Report misses honestly — they are retro input for the next planning round, not something to paper over.

### Stop versus fix

Stale counts, files missing from the layout tree, and mid-phase labels are **expected drift** — fix them in place; that is the job of this step.
Stop and report **only** when a documented `Outcome:` / `Landed:` claim is contradicted by the code: a symbol that should be gone still exists, a field documented as "mandatory" is still optional, a module said to be removed is still present.
That is an outcome failure — do not paper over it in the archive.
A **numeric threshold** named in an `Outcome:` line (a cyclomatic ≤ N, a LOC target, a clone-group count) that the delivered code misses — while the structural change the outcome describes *did* land (the mutation loop is gone, the field is dropped, the module is removed) — is a **metric miss, not a stop**: record predicted-vs-delivered in the history file's health table and continue.
Stop only when the structural claim itself is false, not when a target number came in short.

## Step 4: Bounded doc hygiene (change-scoped)

Before archiving, do a bounded hygiene pass over the regions this phase **already touched** — the modules the phase changed and the target prose the phase delivered against.
This is not a full-doc rewrite: mirror the tidy-first "only touch what the change touches" discipline, and leave unrelated doc regions alone.
Without this pass, every phase close re-inflates the document and the read cost `/plan-improvements` Step 1 pays keeps climbing.

1. No completion summary on archive — two tiers only.
   An archived phase gets exactly two representations: the **row in `history/README.md`** (title + history link) and the **`history/phase-N-*.md`** file that carries the full narrative.
   Write nothing about the phase in `architecture.md`: no completion summary, and no `### Phase N` paragraph.
2. Hold every touched module-tree entry to the convention in the `markdown-conventions` skill (`## Architecture docs`): one line saying what the file is for, with no provenance.
   Move a rule you find there to a `Constraint:` comment in the module's source, or to the package's `constraints.md` when it spans modules.
   Check that each `constraints.md` entry the phase touched still names a test that exists.
3. Re-frame delivered `Target:`/pending prose.
   Where the phase's delivered outcomes have made a `**Target:**` or otherwise-pending passage current state, re-frame it as current — but only for prose the phase actually delivered against.
   Leave genuinely-open targets (later-phase directions the phase did not deliver) as targets.

## Step 5: Archive the phase

`roadmap.md` already has the shape of an archived phase file, so archiving is a move plus a link rebase; the wording stays as it is.

1. Before moving, confirm every `[#N]` reference in `roadmap.md` has a matching `[#N]:` definition, and add the missing ones.
   `rumdl` reports an unused definition (MD053) but not a missing one, which renders as literal `[#N]` text on GitHub.

2. Move the file, taking the slug from the phase title (the phase retro already uses it):

   ```bash
   git mv packages/$1/docs/architecture/roadmap.md packages/$1/docs/architecture/history/phase-N-<slug>.md
   ```

3. Rebase its relative links for the extra directory level.
   A link up gains one `../`, a link to a sibling document gains `../`, and a link into `history/` loses that prefix:

   ```bash
   perl -pi -e 's{(\]\(|^\[[^\]]+\]: )\.\./}{$1../../}g; s{(\]\(|^\[[^\]]+\]: )(?:\./)?(?=[\w-]+\.md)}{$1../}g; s{(\]\(|^\[[^\]]+\]: )(?:\./)?history/}{$1}g' packages/$1/docs/architecture/history/phase-N-<slug>.md
   ```

4. Add the phase's row to the table in `packages/$1/docs/architecture/history/README.md`, and to its structural-refactoring-issues table if the package keeps one.
   Abandoned, superseded, parked, and not-planned issues stay in the phase file and that second table.

## Step 6: Verify and commit

1. Run `pnpm run lint` (or at least the markdown lint) to confirm the documents are clean — fix any `rumdl`/MD0xx findings.
   The move leaves unchanged documents cached as clean, so clear the cache first: `find .rumdl_cache -type f -delete`.
2. Confirm the archive with deterministic checks rather than eyeballing:
   - `grep -cE '^#{3,4} .*\[#[0-9]+\]' packages/$1/docs/architecture/history/phase-N-<slug>.md` equals the step count `./scripts/roadmap-check.mjs $1` printed in Step 2.
   - `git diff -M HEAD --stat` shows the roadmap as a rename, with only its rebased links changed.
   - `packages/$1/docs/architecture/roadmap.md` is gone, and `architecture.md` says nothing about the phase.
   - Nothing still links to the old file or to a heading Step 4 removed: `grep -rnE 'roadmap\.md|#<slug>' packages/$1/docs --include='*.md'`.
     A plan, retro, or archived phase that names `roadmap.md` in prose keeps its wording; repoint only a live link.
   - Also confirm the package skill (`.pi/skills/package-$1/SKILL.md`) — note any stale phase-scored numbers it carries (test counts, file/domain counts); flag them in the hand-off but do not necessarily fix them here.
3. Once checks pass, stage the archive and list what is left:

```bash
git add packages/$1/docs/architecture
git status --short packages/$1
```

Stage by path anything else that lists because Steps 3 and 4 changed it: the fallow snapshot, and any source comment a rule moved to.
Then commit and push automatically:

```bash
git commit -m "docs($1): archive Phase N to history"
git push
```

Use the real phase number in the commit subject.
The archive commit does two things — archive **and** reconcile — so summarise the reconciliation in the body (metric refreshes, layout-tree additions, file-count corrections), since that is the more reviewable half.
Do not put `Closes #N` / `Fixes #N` in the message — reference issues as `Refs #A, #Z` in the body if useful (these issues are already closed).

## Hand off

After the push succeeds, report:

- The archived phase (number, title, history file path).
- The closed issues it covered (steps and any follow-on issues).
- Any stale phase-scored numbers noted in the package skill (`.pi/skills/package-$1/SKILL.md`) that a future pass should refresh.
- A reminder to run `/plan-improvements $1` to scope the next round.

Then stop.
Do not propose the next phase.
