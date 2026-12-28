#!/usr/bin/env bash
#
# Create an isolated git worktree for a peer Pi session.
#
# Spawns a new WezTerm tab whose CWD is the worktree, so the peer agent is
# *born* in its own working directory — no `cd` is ever required, and the
# pi-permission-system external_directory gate never fires (the worktree is
# the session's CWD, not an outside-CWD path).
#
# Usage:
#   scripts/worktree-new.sh <issue-number> [command]
#   scripts/worktree-new.sh --pr <pr-number> [issue-number]
#
# This script only *creates*. To reopen a peer session for a worktree that
# already exists (e.g. its WezTerm tab was closed), use scripts/worktree-open.sh.
#
# The peer Pi session launches with an initial prompt already submitted —
# `/plan-issue <N>` by default — so it starts working immediately. Pass a
# different command as the second arg, with or without its slash, and it gets
# the issue number too: `scripts/worktree-new.sh 42 build-plan` runs
# `/build-plan 42`. Pass "" to open a bare session.
#
# With --pr, the peer runs `/pr-review <PR>` and everything is named after the
# issue the PR addresses: the one it links, or the one you name when it links
# none or several. Name the PR's own number when there is no issue at all. The
# worktree starts from our main, never from the PR's branch, because this
# script trusts what it checks out and installs its dependencies.
#
# Layout:
#   worktree dir : ~/development/pi/pi-packages-worktrees/issue-<N>
#   branch       : issue-<N>-<slug-from-gh-title>   (based on origin/main)
#
# Prerequisites: git, gh, pnpm, wezterm (run from inside WezTerm).

set -euo pipefail

WORKTREE_PARENT="${WORKTREE_PARENT:-$HOME/development/pi/pi-packages-worktrees}"

die() {
  printf 'error: %s\n' "$1" >&2
  exit 1
}

require_number() {
  # A leading zero would name everything after a number no other command looks up.
  [[ "$2" =~ ^[1-9][0-9]*$ ]] || die "$1 number must be a whole number like 42, got: $2"
}

# Print the one issue a PR links, given the PR's URL and its linked issues'
# URLs, one per line. A PR can also link issues in other repositories, whose
# numbers mean nothing here.
linked_issue() {
  local pr="$1" urls="$2"
  local repo="${urls%%/pull/*}" url issue="" count=0
  while IFS= read -r url; do
    if [[ "$url" == "$repo"/issues/* ]]; then
      issue="${url##*/}"
      count=$((count + 1))
    fi
  done <<<"$urls"
  [[ $count -eq 1 ]] \
    || die "PR #$pr links $count issues, not one; name the issue: /worktree-pr $pr <issue> (or /worktree-pr $pr $pr when there is none)"
  printf '%s\n' "$issue"
}

if [[ $# -lt 1 ]]; then
  name="$(basename "$0")"
  printf 'Usage: %s <issue-number> [command]\n       %s --pr <pr-number> [issue-number]\n' "$name" "$name" >&2
  exit 1
fi

if [[ "$1" == "--pr" ]]; then
  pr="${2:-}"
  issue="${3:-}"
  require_number PR "$pr"
  [[ -z "$issue" ]] || require_number issue "$issue"
  [[ $# -le 3 ]] || die "unexpected argument after the issue number: $4"
  initial_prompt="/pr-review $pr"
else
  pr=""
  issue="$1"
  require_number issue "$issue"
  # Slash command for the peer session, which gets the issue number.
  # An empty one opens a bare interactive session.
  [[ $# -le 2 ]] || die "unexpected argument after the command: $3 (the issue number is added to it)"
  command="${2-plan-issue}"
  [[ ! "$command" =~ [[:space:]] ]] \
    || die "the command must be one word (the issue number is added to it), got: $command"
  if [[ -n "$command" ]]; then
    initial_prompt="/${command#/} $issue"
  else
    initial_prompt=""
  fi
fi

command -v gh >/dev/null || die "gh not found on PATH"
command -v pnpm >/dev/null || die "pnpm not found on PATH"

# Resolve repo root so the script works from any CWD.
repo_root="$(git rev-parse --show-toplevel)" || die "not inside a git repository"

# Fetch the PR even when the issue is named, so an issue number passed as the PR
# by mistake fails here rather than in the peer session.
if [[ -n "$pr" ]]; then
  pr_urls="$(gh pr view "$pr" --json url,closingIssuesReferences \
    -q '.url, .closingIssuesReferences[].url' 2>/dev/null)" \
    || die "could not fetch PR #$pr via gh (is it a pull request?)"
  [[ -n "$issue" ]] || issue="$(linked_issue "$pr" "$pr_urls")"
fi

# Derive a slug from the issue title (lowercase, non-alnum -> '-', trimmed, capped).
title="$(gh issue view "$issue" --json title -q .title 2>/dev/null)" \
  || die "could not fetch issue #$issue via gh (is it a valid issue?)"
slug="$(printf '%s' "$title" \
  | tr '[:upper:]' '[:lower:]' \
  | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//' \
  | cut -c1-40 \
  | sed -E 's/-+$//')"
[[ -n "$slug" ]] || slug="work"

branch="issue-${issue}-${slug}"
worktree="${WORKTREE_PARENT}/issue-${issue}"

# Creation never touches an existing worktree. Reopening a closed peer tab is a
# different job with a different script, so name it here rather than leaving the
# operator to reconstruct the wezterm/pi invocation by hand.
[[ -e "$worktree" ]] \
  && die "worktree path already exists: ${worktree} — reopen its session with: scripts/worktree-open.sh ${issue}"

# A PR review never reuses a branch: `gh pr checkout` creates one under the
# contributor's own name for it, which can have this very form. Case is ignored
# because macOS filesystems ignore it, so git opens `Issue-42-x` as `issue-42-x`.
if [[ -n "$pr" ]]; then
  existing="$(git -C "$repo_root" for-each-ref --ignore-case --format='%(refname:short)' \
    "refs/heads/issue-${issue}-*" "refs/heads/issue-${issue}-*/**")"
  [[ -z "$existing" ]] \
    || die "a PR review needs a new branch from main, but issue #$issue already has: ${existing//$'\n'/, }"
fi

mkdir -p "$WORKTREE_PARENT"

# Base the worktree on the latest origin/main (best-effort fetch).
git -C "$repo_root" fetch --quiet origin main 2>/dev/null || true
if git -C "$repo_root" rev-parse --verify --quiet origin/main >/dev/null; then
  base="origin/main"
else
  base="main"
fi

# Reuse an existing branch if present, but never for a PR review; otherwise
# create it from the base ref.
if [[ -z "$pr" ]] && git -C "$repo_root" show-ref --verify --quiet "refs/heads/${branch}"; then
  printf 'branch %s already exists — checking it out into the worktree\n' "$branch"
  git -C "$repo_root" worktree add "$worktree" "$branch"
else
  git -C "$repo_root" worktree add -b "$branch" "$worktree" "$base"
fi

printf '\nworktree : %s\nbranch   : %s (from %s)\n\n' "$worktree" "$branch" "$base"

# Trust the worktree's mise config. mise gates trust by config-file path, so a
# fresh worktree is untrusted and mise would skip its [env] block — dropping the
# scripts/bin PATH shims (e.g. npm -> pnpm) for both the install below and the
# peer session. Trusting before install ensures the shims are on PATH.
if command -v mise >/dev/null && [[ -f "$worktree/mise.toml" ]]; then
  mise trust "$worktree/mise.toml" >/dev/null && printf 'mise: trusted %s/mise.toml\n' "$worktree"
fi

# Each worktree needs its own node_modules (pnpm's global store keeps this fast).
printf 'installing dependencies (pnpm install)...\n'
(cd "$worktree" && pnpm install)

# Launch a peer Pi session born in the worktree. No `cd` — CWD is set at spawn.
# The initial slash command is passed as pi's first positional message, which
# interactive mode submits via session.prompt() — the same path as typed input,
# so the prompt template (e.g. /plan-issue) is expanded and run on startup.
#
# --approve trusts the project-local .pi/ files for this run. Each worktree is a
# distinct path, so Pi's trust store (keyed by directory) has no decision for it
# and would otherwise block on a trust prompt at startup. The worktree is our
# own checkout of this repo, so auto-approving the spawned session is intended.
if command -v wezterm >/dev/null && [[ -n "${WEZTERM_PANE:-}" ]]; then
  if [[ -n "$initial_prompt" ]]; then
    wezterm cli spawn --cwd "$worktree" -- pi --approve "$initial_prompt"
  else
    wezterm cli spawn --cwd "$worktree" -- pi --approve
  fi
  printf '\n✓ peer Pi session launched in a new WezTerm tab (cwd=%s)\n' "$worktree"
  [[ -n "$initial_prompt" ]] && printf '  initial prompt: %s\n' "$initial_prompt"
else
  printf '\n⚠ not inside WezTerm — start the peer session manually:\n'
  if [[ -n "$initial_prompt" ]]; then
    printf '    cd %q && pi --approve %q\n' "$worktree" "$initial_prompt"
  else
    printf '    cd %q && pi --approve\n' "$worktree"
  fi
fi

printf '\nwhen done, tear it down with:\n    scripts/worktree-rm.sh %s\n' "$issue"
