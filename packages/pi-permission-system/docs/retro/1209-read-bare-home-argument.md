---
issue: 1209
issue_title: "pi-permission-system: an unquoted `$HOME` that is a whole argument reaches no path gate"
---

# Retro: #1209 — pi-permission-system: an unquoted `$HOME` that is a whole argument reaches no path gate

## Stage: Planning (2026-12-31T05:18:44Z)

### Session summary

Confirmed the issue's diagnosis in the code, prototyped the fix, measured it, and removed the prototype.
The plan adds one predicate, `WordReader.isReadableArgument`, and routes the path collectors through it: two `refactor:` steps, one `fix:`, one `docs:`.

### Observations

- The operator chose an ordinary `fix:` over a breaking one, on the measured effect: 2 of 99,804 distinct logged commands change.
  The two precedents were #1083 (breaking, 457 of 11,554) and #1230 (ordinary, 2 decisions).
- `ARG_NODE_TYPES` is not widened, because `command-redaction.ts` also reads it and an unresolvable `$opt` must stay outside it.
- `$PWD` comes along: it uses the same lookup, and ADR 0017 counts it as written in the command itself.
- The prototype gave the same paths for all 164 unquoted and quoted pairs, and changed nothing for unresolvable references.
  Those numbers cover the prototype only; the plan asks for a re-run on the real change.
- One existing test fails with the change: `cd $HOME && cat id_rsa` in `program-external-accesses.test.ts`, which now also reports the home directory.
- The change also fixes `sed -i $HOME /etc/hosts`, where `-i` swallowed `$HOME` and the write target was skipped as the script.
- The tidy-first assessor recommended both `refactor:` steps, and moved the gate rows to `bash-effect-invariants.test.ts`, which already runs both gates over a real `PermissionManager`.
- For the live check, use `ls $HOME`, never the destructive command from the issue.
- The first `ask_user` call was blocked because the briefing was not in visible text; it went out as a plain message instead.

## Stage: Implementation — TDD (2026-12-31T05:53:03Z)

### Session summary

All four plan steps landed: two `refactor:` commits, the `fix:`, and the `docs:`.
`WordReader.isReadableArgument` now decides which words the path collectors read, so an unquoted `$HOME` or `$PWD` is checked like its quoted spelling.
The package went from 7,921 to 7,957 tests.

### Observations

- Pre-completion reviewer: PASS, with no warnings.
  It compared 596 unquoted and quoted pairs of its own against the base source and found no difference and no lost path.
- Live check: run in a real `pi -p` session with only this package loaded, `external_directory` denied, and a scratch cwd.
  `ls $HOME` and `ls "$HOME"` were denied with the same message, and the control `ls -a .` ran.
- The plan's comparisons were re-run on the real change, with the source at the planning commit as the control.
  All 200 synthetic pairs agree (172 differed before), and no quoted or unresolvable spelling changed.
  Of 99,968 distinct logged commands, the 534 that mention the variables were parsed, and the same 2 change as in the prototype.
- Deviation: `biome.json` was not in the plan.
  `bash-effect-invariants.test.ts` joined the existing `noTemplateCurlyInString` override, because its new `${HOME}` commands raised two warnings, which `pnpm run lint` passes with exit 0.
- Deviation: in the pattern-first collector, `isArgNode` was renamed `isReadable`, since a word it rejects is still an argument.
- One mutation killed less than the plan said: dropping `isComputed` leaves the `rm -rf $DIR` gate row green, because the classifiers reject the `$DIR` spelling too.
  The row stays as the control for the denies, and making `DIR` resolvable turns it red.
- The `ls 2>/dev/null $HOME` row also collects `/dev/null`, which the plan did not mention.
- The roadmap still describes this issue as an open gap in its list of out-of-scope issues; that entry records an operator decision, so it was left alone.

## Stage: Sync (worktree) (2026-12-31T06:14:51Z)

### Session summary

Root lint and `pnpm fallow dead-code` pass on the branch before the rebase.
The plan's marker is `**Release:** ship independently`, so `/ship` can release `pi-permission-system` on its own.

**Peer session transcript:** `/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1209--/2026-12-31T05-19-25-043Z_01a2ca89-e773-7111-bfda-dcb1d4ffdb3c.jsonl` — read with `read_session_file({ path: "/Users/chris/.pi/agent/sessions/--Users-chris-development-pi-pi-packages-worktrees-issue-1209--/2026-12-31T05-19-25-043Z_01a2ca89-e773-7111-bfda-dcb1d4ffdb3c.jsonl" })` for message-level verification at land/retro time.

### Observations

- The live check is done, and no reviewer warning or follow-up is open.
- The close comment should say that a command that only mentions the variable, such as `echo $HOME`, is now checked as naming the home directory.
