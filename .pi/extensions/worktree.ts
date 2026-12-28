/**
 * /worktree, /worktree-open — manage isolated git worktrees + peer Pi sessions.
 *
 * Project-local extension (auto-discovered from `.pi/extensions/`). Registers
 * two slash commands that shell out to `scripts/` via `pi.exec` — no LLM turn,
 * they run directly in code.
 *
 * `/worktree <issue> [initial-command]` → `scripts/worktree-new.sh`
 *   Creates a branch + worktree under
 *   `~/development/pi/pi-packages-worktrees/issue-<N>`, runs `pnpm install`, and
 *   spawns a new WezTerm tab whose CWD is the worktree, launching Pi with an
 *   initial prompt (default `/plan-issue <N>`) already submitted.
 *
 * `/worktree-open <issue>` → `scripts/worktree-open.sh`
 *   Reopens a peer session for a worktree that already exists, resuming its
 *   conversation with `pi --continue`. Creation refuses an existing worktree by
 *   design, so this is the command for a tab that was simply closed.
 *
 * Usage:
 *   /worktree 42              → branch issue-42-<slug>, peer session runs /plan-issue 42
 *   /worktree 42 build-plan   → peer session runs /build-plan 42 instead
 *   /worktree-open 42         → reopen issue-42's worktree, continuing its session
 */

import path from "node:path";

import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";

const CREATE_SCRIPT = "scripts/worktree-new.sh";
const OPEN_SCRIPT = "scripts/worktree-open.sh";

// pnpm install dominates the runtime; give it generous headroom.
const CREATE_TIMEOUT_MS = 5 * 60 * 1000;

// Reopening only validates the worktree and spawns a tab — no install, no
// network — so it has no reason to take more than a moment.
const OPEN_TIMEOUT_MS = 30 * 1000;

// Patterns matching worktree-new.sh's own status printfs (worktree path,
// branch, mise trust, launch confirmation, teardown hint) — as opposed to the
// noisy pnpm install output interleaved in the same stdout stream.
const SUMMARY_LINE_PATTERNS = [
  /^worktree : /,
  /^branch\s+: /,
  /^branch .* already exists/,
  /^mise: trusted /,
  /^\u2713 peer Pi session launched/,
  /^\s*initial prompt: /,
  /^\u26a0 not inside WezTerm/,
  /^\s*cd /,
  /^when done, tear it down with:/,
  /^\s*scripts\/worktree-rm\.sh /,
  /^\u2713 peer Pi session reopened/,
  /^\s*continuing the most recent session/,
];

export default function (pi: ExtensionAPI) {
  pi.registerCommand("worktree", {
    description:
      "Create an isolated worktree + peer Pi session for an issue (usage: /worktree <issue> [command])",
    handler: async (args, ctx) => {
      const tokens = args.trim().split(/\s+/).filter(Boolean);
      const issue = tokens[0];

      if (!issue || !/^[0-9]+$/.test(issue)) {
        ctx.ui.notify(
          "Usage: /worktree <issue-number> [initial-command]",
          "warning",
        );
        return;
      }

      ctx.ui.notify(
        `Creating worktree for issue #${issue} (pnpm install may take a moment)…`,
        "info",
      );

      // The rest of the tokens go through as they are: the script takes one
      // command, and refuses anything after it by name.
      await runWorktreeScript(pi, ctx, {
        script: CREATE_SCRIPT,
        args: tokens,
        timeout: CREATE_TIMEOUT_MS,
        done: `Worktree created for issue #${issue}.`,
      });
    },
  });

  pi.registerCommand("worktree-open", {
    description:
      "Reopen a peer Pi session for an existing worktree (usage: /worktree-open <issue>)",
    handler: async (args, ctx) => {
      const issue = args.trim().split(/\s+/).filter(Boolean)[0];

      if (!issue || !/^[0-9]+$/.test(issue)) {
        ctx.ui.notify("Usage: /worktree-open <issue-number>", "warning");
        return;
      }

      await runWorktreeScript(pi, ctx, {
        script: OPEN_SCRIPT,
        args: [issue],
        timeout: OPEN_TIMEOUT_MS,
        done: `Worktree session reopened for issue #${issue}.`,
      });
    },
  });
}

interface WorktreeScriptRun {
  /** Path from the repo root. */
  script: string;
  args: string[];
  timeout: number;
  /** What to say when the script succeeds without printing a summary. */
  done: string;
}

/** Run a worktree script and tell the operator how it went. */
async function runWorktreeScript(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  { script, args, timeout, done }: WorktreeScriptRun,
): Promise<void> {
  const result = await pi.exec(
    "/bin/bash",
    [path.join(ctx.cwd, script), ...args],
    { cwd: ctx.cwd, timeout },
  );

  if (result.code === 0) {
    // The last line alone is the teardown hint, which does not say that
    // anything was created, so show every line the script itself wrote.
    const summary = extractSummaryLines(result.stdout);
    ctx.ui.notify(summary.length > 0 ? summary.join("\n") : done, "info");
    return;
  }

  // The scripts abort with one `error: …` line that names the remedy. The last
  // line can also come from git or pnpm, so say which script it was.
  const detail = (result.stderr || result.stdout).trim().split("\n").pop();
  ctx.ui.notify(
    `${path.basename(script)} failed (exit ${result.code})${detail ? `: ${detail}` : ""}`,
    "error",
  );
}

function extractSummaryLines(stdout: string): string[] {
  return stdout
    .split("\n")
    .filter((line) =>
      SUMMARY_LINE_PATTERNS.some((pattern) => pattern.test(line)),
    )
    .map((line) => line.trim());
}
