---
issue: 1230
issue_title: "pi-permission-system: an external_directory allow rule covers a bash path that leaves the directory through `..`"
---

# Retro: #1230 — pi-permission-system: an external_directory allow rule covers a bash path that leaves the directory through `..`

## Stage: Planning (2026-12-27T04:49:24Z)

### Session summary

Confirmed the third-party report against the real gates and found the same hole in relative paths, on the built-in file tools and extension tools as well as `bash`.
The operator chose to fix every path that has a resolved form, as a non-breaking `fix:`, and to file the two leftovers separately.
The plan has three steps and rests on a prototype that passed the whole suite; the prototype itself is not committed.

### Observations

- **Resolve the typed spelling, do not drop it.**
  The report suggests dropping it, as #997 did for absolute paths.
  For a relative path that would lose a deny: `../other/a/../b` matches a `../other/*` deny only through its typed spelling.
- **The first prototype was wider and was narrowed.**
  Putting the change in `normalizePathPolicyLiteral` also covered Windows `/tmp/../x` and paths after an unknown `cd`, but it could newly allow `cd "$D" && cat $P/../src/x` and gave Windows commands a spelling an existing test forbids.
  That part is #1233.
- **#1232 is a separate confirmed bypass.**
  `cat ok/link/../secret` opens `vault/secret` while the gate checks `ok/secret`; both an `external_directory` allow and a `path` deny get it wrong.
- **One accepted loss.**
  A path rule such as `"*/../*": "deny"` stops matching `src/../x`.
  The close comment should say so and name the `bash` surface as the alternative.
- **A weak test row was caught at planning time.**
  `HEAD..main` does not tell a segment check from a substring check, because normalizing leaves it alone; the plan uses `./HEAD..main`.
- The `tidy-first-assessor` recommended no preparatory step.
  Its optional one, removing a repeated assertion in `path-normalization.test.ts` and a vacuous test in `access-path.test.ts`, was left out because the change does not need it.
- `makeGateRunner` approves every ask, so the new acceptance test uses `deny` baselines.
