---
issue: 1190
issue_title: "Add a project-local tool that runs one Vitest file and reports a compact, unpiped result"
---

# Retro: #1190 — Add a project-local tool that runs one Vitest file and reports a compact, unpiped result

## Stage: Planning (2026-12-22T06:53:20Z)

### Session summary

Planned two project-local tools, `run_tests` and `typecheck`, and a move of `mutate` onto the same reading of a Vitest run.
The operator chose a small custom Vitest reporter shared with `mutate` over the built-in JSON report the issue proposed, and a separate `typecheck` tool over a flag on `run_tests`.
The plan is `docs/plans/1190-run-tests-tool.md`: 12 steps, of which three are Tidy-First moves.

### Observations

- The issue's "one Vitest file" is too narrow: 252 of 557 `vitest run` commands since 2026-12-01 named several files and 121 named none, so `test_paths` is an optional list.
- Reusing `classifyRun` as the issue suggested would have hidden failures.
  In a multi-file run it reports `killed` and never mentions a file that failed to load, and for a hook failure or an unhandled error its reason is `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL`.
  The second case affects `mutate` today, and Step 7 fixes it.
- Three runs exit 0 without testing what was asked: a mistyped package, one mistyped path among good ones, and a `-t` that matches nothing.
  The plan makes each an error.
- Replaying the `mutate` calls recorded in session transcripts was a cheap source of real failures: 292 of 371 still applied to the current tree.
  They were all killed mutations, so they say nothing about the other verdicts.
- The tidy-first assessor recommended moving `vitestInvocation` and changing it to `testPaths` before the switch; both are Steps 1 and 2.
  It also warned that the fixtures must not end in `.test.mjs`, and that a kill must be decided on the failed-test count.
- Rejected: a deny rule on `vitest run` in bash, because spikes and coverage need it.
  The plan's Open Questions say to repeat the survey about a month after landing.
- The prototypes and probe files were removed; the tree held only the plan before the commit.
- No follow-up issues filed.
