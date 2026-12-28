import { beforeEach, describe, expect, it, vi } from "vitest";

import registerWorktreeCommands from "../../.pi/extensions/worktree.ts";

const exec = vi.fn();
const notify = vi.fn();
const commands = new Map();

registerWorktreeCommands({
  registerCommand: (name, command) => commands.set(name, command),
  exec,
});

beforeEach(() => {
  exec.mockReset();
  exec.mockResolvedValue({ code: 0, stdout: "", stderr: "" });
});

describe("/worktree", () => {
  it.each(["", "build-plan", "42x"])(
    "explains its usage and runs nothing when given %j",
    async (args) => {
      await run("worktree", args);

      expect(notify.mock.calls).toEqual([
        ["Usage: /worktree <issue-number> [initial-command]", "warning"],
      ]);
      expect(exec).not.toHaveBeenCalled();
    },
  );

  it.each([
    { args: "42", scriptArgs: ["42"] },
    { args: " 42  build-plan ", scriptArgs: ["42", "build-plan"] },
    { args: "42 build-plan 42", scriptArgs: ["42", "build-plan", "42"] },
  ])("passes $args to the script that creates worktrees", async (example) => {
    await run("worktree", example.args);

    expect(exec.mock.calls).toEqual([
      [
        "/bin/bash",
        ["/repo/scripts/worktree-new.sh", ...example.scriptArgs],
        { cwd: "/repo", timeout: 300_000 },
      ],
    ]);
  });

  it("reports the script's own lines without the install output", async () => {
    exec.mockResolvedValue({
      code: 0,
      stdout: [
        "",
        "worktree : /trees/issue-42",
        "branch   : issue-42-fix (from origin/main)",
        "",
        "installing dependencies (pnpm install)...",
        "Progress: resolved 900, done",
        "✓ peer Pi session launched in a new WezTerm tab (cwd=/trees/issue-42)",
        "  initial prompt: /plan-issue 42",
        "",
        "when done, tear it down with:",
        "    scripts/worktree-rm.sh 42",
        "",
      ].join("\n"),
      stderr: "",
    });

    await run("worktree", "42");

    expect(notify.mock.calls).toEqual([
      [
        "Creating worktree for issue #42 (pnpm install may take a moment)…",
        "info",
      ],
      [
        [
          "worktree : /trees/issue-42",
          "branch   : issue-42-fix (from origin/main)",
          "✓ peer Pi session launched in a new WezTerm tab (cwd=/trees/issue-42)",
          "initial prompt: /plan-issue 42",
          "when done, tear it down with:",
          "scripts/worktree-rm.sh 42",
        ].join("\n"),
        "info",
      ],
    ]);
  });

  it("says the worktree was created when the script printed no such lines", async () => {
    await run("worktree", "42");

    expect(notify).toHaveBeenLastCalledWith(
      "Worktree created for issue #42.",
      "info",
    );
  });

  it("reports the last line of a failure", async () => {
    exec.mockResolvedValue({
      code: 1,
      stdout: "",
      stderr: "Preparing worktree\nerror: could not fetch issue #42\n",
    });

    await run("worktree", "42");

    expect(notify).toHaveBeenLastCalledWith(
      "worktree-new.sh failed (exit 1): error: could not fetch issue #42",
      "error",
    );
  });

  it("reports the last line of stdout when a failure left stderr empty", async () => {
    exec.mockResolvedValue({
      code: 1,
      stdout: "Progress: resolved 900\nERR_PNPM_FETCH_404\n",
      stderr: "",
    });

    await run("worktree", "42");

    expect(notify).toHaveBeenLastCalledWith(
      "worktree-new.sh failed (exit 1): ERR_PNPM_FETCH_404",
      "error",
    );
  });

  it("reports the exit code alone when a failure printed nothing", async () => {
    exec.mockResolvedValue({ code: 143, stdout: "", stderr: "" });

    await run("worktree", "42");

    expect(notify).toHaveBeenLastCalledWith(
      "worktree-new.sh failed (exit 143)",
      "error",
    );
  });
});

describe("/worktree-pr", () => {
  it.each(["", "build-plan", "93 build-plan", "93 42 7"])(
    "explains its usage and runs nothing when given %j",
    async (args) => {
      await run("worktree-pr", args);

      expect(notify.mock.calls).toEqual([
        ["Usage: /worktree-pr <pr-number> [issue-number]", "warning"],
      ]);
      expect(exec).not.toHaveBeenCalled();
    },
  );

  it.each([
    { args: "93", scriptArgs: ["--pr", "93"] },
    { args: "93 42", scriptArgs: ["--pr", "93", "42"] },
  ])("passes $args to the script that creates worktrees", async (example) => {
    await run("worktree-pr", example.args);

    expect(exec.mock.calls).toEqual([
      [
        "/bin/bash",
        ["/repo/scripts/worktree-new.sh", ...example.scriptArgs],
        { cwd: "/repo", timeout: 300_000 },
      ],
    ]);
  });

  it("says what it is doing and what it did", async () => {
    await run("worktree-pr", "93");

    expect(notify.mock.calls).toEqual([
      [
        "Creating worktree to review PR #93 (pnpm install may take a moment)…",
        "info",
      ],
      ["Worktree created to review PR #93.", "info"],
    ]);
  });
});

describe("/worktree-open", () => {
  it.each(["", "latest"])(
    "explains its usage and runs nothing when given %j",
    async (args) => {
      await run("worktree-open", args);

      expect(notify.mock.calls).toEqual([
        ["Usage: /worktree-open <issue-number>", "warning"],
      ]);
      expect(exec).not.toHaveBeenCalled();
    },
  );

  it("passes the issue to the script that reopens worktrees", async () => {
    await run("worktree-open", "42");

    expect(exec.mock.calls).toEqual([
      [
        "/bin/bash",
        ["/repo/scripts/worktree-open.sh", "42"],
        { cwd: "/repo", timeout: 30_000 },
      ],
    ]);
  });

  it("reports the script's own lines", async () => {
    exec.mockResolvedValue({
      code: 0,
      stdout: [
        "✓ peer Pi session reopened in a new WezTerm tab (cwd=/trees/issue-42)",
        "  continuing the most recent session for this worktree",
        "",
      ].join("\n"),
      stderr: "",
    });

    await run("worktree-open", "42");

    expect(notify.mock.calls).toEqual([
      [
        [
          "✓ peer Pi session reopened in a new WezTerm tab (cwd=/trees/issue-42)",
          "continuing the most recent session for this worktree",
        ].join("\n"),
        "info",
      ],
    ]);
  });

  it("says the session was reopened when the script printed no such lines", async () => {
    await run("worktree-open", "42");

    expect(notify.mock.calls).toEqual([
      ["Worktree session reopened for issue #42.", "info"],
    ]);
  });

  it("reports the last line of a failure", async () => {
    exec.mockResolvedValue({
      code: 1,
      stdout: "",
      stderr: "error: no worktree at /trees/issue-42\n",
    });

    await run("worktree-open", "42");

    expect(notify.mock.calls).toEqual([
      [
        "worktree-open.sh failed (exit 1): error: no worktree at /trees/issue-42",
        "error",
      ],
    ]);
  });
});

function run(name, args) {
  return commands.get(name).handler(args, { cwd: "/repo", ui: { notify } });
}
