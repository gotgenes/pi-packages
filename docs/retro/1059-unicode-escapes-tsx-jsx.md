---
issue: 1059
issue_title: "unicode-escapes treats .tsx and .jsx as markdown, flagging escapes in string literals"
pr: 1093
---

# Retro: #1059 — unicode-escapes treats .tsx and .jsx as markdown

## Stage: PR Review (2026-12-31T04:40:05Z)

### Session summary

PR #1093 by `@Nyarlathoteppppp` adds `.tsx` and `.jsx` to `CODE_EXTENSIONS` in `scripts/lint/unicode-escapes.mjs`, so only their comments count as prose.
The defect is real on `main`, and the change is the right size.
The operator chose to adopt the PR with a maintainer fixup that adds both extensions to the hook wiring.

### Evaluation

The defect reproduced on `main` with a scratch `.tsx` file (synthetic): the scan reported a string, a regex literal, a JSX attribute, and JSX text, and `--fix` rewrote all of them.
This repo tracks no `.tsx` or `.jsx`, so the defect only reaches someone who copies the script, as the reporter did.

The PR was rebased onto `main` at `428342eb0` in a scratch worktree and checked there:

- `pnpm run check` and `pnpm run lint` pass, with no Biome warnings.
- `test/lint/unicode-escapes.test.mjs` passes all 68 tests, and 6 of them fail against `main`'s script.
- Over the 960 tracked `.tsx`/`.jsx` files of the Pi checkout, `main` reports 19 findings and the PR reports none, with no parse failures.
- CI is green on the PR head `242dfb1a4`.
- The rest of the root test suite was not run locally.

Two gaps remained in the PR:

- The `unicode-escapes` hook in `prek.toml` and the chains in `.pi/extensions/pi-autoformat/config.json` do not list the two extensions, so nothing would decode a comment escape in them automatically.
  The maintainer fixup closes this one.
- An escape in JSX text renders as its literal characters, so it is probably a mistake, and the PR stops reporting it.
  This follows the issue's "only comments are prose" and is accepted.

### Observations

- The first run of the PR's script over the Pi files was void: it was invoked through `/tmp`, a symlink to `/private/tmp` on macOS.
  The scripts under `scripts/lint/` compare `process.argv[1]` with `fileURLToPath(import.meta.url)` before running, so through a symlinked path they do nothing and exit 0.
  The numbers above come from the rerun through `/private/tmp`.
  That silent pass is a separate defect, filed as issue #1247.

### Decision and attribution

Direction: `adopt-with-maintainer-fixup`.

- Scope: the PR's change, plus `tsx` and `jsx` in the `prek.toml` hook and `.tsx` and `.jsx` chains for `pi-autoformat`.
- Non-goals: reporting escapes in JSX text, and the symlinked-path behavior above.
- Landing: push the fixup to the contributor's branch, then squash-merge as `fix(scripts): parse .tsx and .jsx as code in unicode-escapes (#1093)` with `Refs #1059`.
  The PR body's closing keyword is changed to `Refs #1059`, so `/ship` posts the close comment.
- Trailer: `Co-authored-by: Nyarlathoteppppp <xubowen.ton618@gmail.com>`.
- The close comment on issue #1059 credits `@Nyarlathoteppppp` for the fix and `@chris-lasher-tinyig` for the report.
