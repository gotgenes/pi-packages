---
issue: 1159
issue_title: "Add a mutate tool that applies, tests, and restores a killing mutation in one call"
---

# Retro: #1159 — Add a mutate tool that applies, tests, and restores a killing mutation in one call

## Stage: Planning (2026-12-13T01:09:42Z)

### Session summary

Planned a project-local `mutate` tool: a tested functional core in `scripts/mutate/mutation.mjs` (root `test/mutate/`), a thin shell in `.pi/extensions/mutate.ts`, and a `/tdd-plan` step 3 rewrite.
The operator chose the `scripts/` core over `.pi/extensions/`-only and a private workspace package, and structured Vitest arguments over a free-form command.
The plan is `docs/plans/1159-mutate-tool.md`: two Tidy-First `test:` steps, five `refactor(scripts):` core steps, one `feat(mutate):` shell step with a live `pi -p` check, and one `docs:` step.

### Observations

- The issue's "what it does not fix" caveat was wrong: Pi 1.10.0's `executeToolCalls` (`pi-agent-core/dist/agent-loop.js:374`) runs the **whole batch** sequentially when any call names a tool with `executionMode: "sequential"`, so a sequential `mutate` also removes the batched-`Edit` race.
- Exit status cannot classify a mutation run (measured): `pnpm --filter` matching no project exits 0 and writes no report, and a transform error exits 1 with zero failed assertions.
  The design reads Vitest's JSON report (`--outputFile.json` into a fresh `mkdtemp` dir; without it Vitest 5 writes `<pkg>/.vitest/json/output.json`) and returns `killed` / `survived` / `no-tests` / `errored`.
- `String.prototype.replace` interprets `$&` in the replacement; the plan builds the mutated text by slicing, pinned by a Step 3 test.
- Rejected: free-form `command` (bypasses `bash:` rules without a `shellTools` entry, see #984); private package (release tooling and labels enumerate `packages/*/` with no `private` handling).
- The Tidy-First assessor recommended moving `memoryIo` to `test/helpers/` and making its `readFile` throw like `readFileSync`; both are folded in as Steps 1–2.
  Its "14+ `writes` assertions" count re-derived to 7.
- The implementing session cannot use `mutate` for its own pins (not loaded in its process); it uses the old `cp` procedure until Step 8's live check.
- No follow-up issues filed.
