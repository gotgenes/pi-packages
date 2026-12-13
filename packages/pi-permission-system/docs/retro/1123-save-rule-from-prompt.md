---
issue: 1123
issue_title: "pi-permission-system: persist an approval or a denial from the prompt into config.local.json"
---

# Retro: #1123 — pi-permission-system: persist an approval or a denial from the prompt into config.local.json

## Stage: User Note (2026-12-13T22:00:15Z)

A `codemode` overflow file triggered an `external_directory_read` permission prompt during planning.

- The planning session loaded nine skills in one `codemode` call; the output was truncated and `codemode` saved the full text to `/var/folders/l1/cy4wtp2n7s38fd06kdhrzc0w0000gn/T/pi-codemode-<hash>.txt`.
- Reading that file back (`grep -n "^=== " …` in bash, plus `Read` with offsets) reached a path outside the cwd.
- The global policy's `external_directory_read` falls back to `"*": "ask"` and allow-lists `/tmp` and `/private/tmp`, but `codemode` writes to `os.tmpdir()`, which on macOS is the per-user `$TMPDIR` under `/var/folders/…/T/`, not `/tmp`.
- The `model-judge` authorizer link did not approve it, so the ask reached the operator.
- The gate behaved correctly; the trigger was the agent's workflow: one oversized `codemode` batch, then reading its overflow file instead of re-reading the in-repo sources in smaller batches.
- Candidate fixes: keep `codemode` batches under the truncation limit (or re-read in-repo files rather than the overflow file); or allow-list the `$TMPDIR` path in `external_directory_read`, which widens reads to every process's temp files; or have `codemode` write overflow files somewhere already allow-listed.
