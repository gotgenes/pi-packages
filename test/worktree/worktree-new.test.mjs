import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(
  new URL("../../scripts/worktree-new.sh", import.meta.url),
);

// `gh <kind> view <number> …` prints the answer a test recorded, and fails for
// anything else. It ignores `-q`, so an answer is what the filter would print.
const GH_STUB = '#!/bin/sh\ncat "$GH_ANSWERS/$1-$3" 2>/dev/null\n';
const WEZTERM_STUB = '#!/bin/sh\nprintf "%s\\n" "$@" > "$SPAWN_LOG"\n';
const SUCCEED_STUB = "#!/bin/sh\nexit 0\n";

let sandbox;
let env;

beforeEach(() => {
  sandbox = realpathSync(mkdtempSync(path.join(tmpdir(), "worktree-new-")));
  mkdirSync(inSandbox("bin"));
  mkdirSync(inSandbox("answers"));
  writeStub("gh", GH_STUB);
  writeStub("wezterm", WEZTERM_STUB);
  writeStub("pnpm", SUCCEED_STUB);
  writeStub("mise", SUCCEED_STUB);

  // Built from nothing: a real session's WORKTREE_PARENT, WEZTERM_PANE, and
  // GIT_* variables would otherwise reach the script.
  env = {
    PATH: `${inSandbox("bin")}${path.delimiter}${process.env.PATH}`,
    HOME: sandbox,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
    GH_ANSWERS: inSandbox("answers"),
    SPAWN_LOG: inSandbox("spawned"),
    WORKTREE_PARENT: inSandbox("worktrees"),
    WEZTERM_PANE: "1",
  };

  git(sandbox, "init", "--quiet", "--initial-branch=main", "origin");
  git(inSandbox("origin"), "commit", "--quiet", "--allow-empty", "-m", "first");
  git(sandbox, "clone", "--quiet", "origin", "root");
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

describe("worktree-new.sh", () => {
  describe("the peer session's first prompt", () => {
    it("is /plan-issue with the issue number by default", () => {
      answer("issue-42", "Fix the thing");

      expect(launch("42")).toMatchObject({
        status: 0,
        peer: {
          cwd: worktree(42),
          command: ["pi", "--approve", "/plan-issue 42"],
        },
        branches: ["issue-42-fix-the-thing", "main"],
        worktrees: ["issue-42"],
      });
    });

    it("is left out when the command is empty", () => {
      answer("issue-42", "Fix the thing");

      expect(launch("42", "")).toMatchObject({
        status: 0,
        peer: { cwd: worktree(42), command: ["pi", "--approve"] },
      });
    });

    it.each(["build-plan", "/build-plan"])(
      "gives the command %s the issue number",
      (command) => {
        answer("issue-42", "Fix the thing");

        expect(launch("42", command)).toMatchObject({
          status: 0,
          peer: {
            cwd: worktree(42),
            command: ["pi", "--approve", "/build-plan 42"],
          },
        });
      },
    );
  });

  describe("arguments it refuses", () => {
    it("refuses a command that carries its own arguments", () => {
      answer("issue-42", "Fix the thing");

      expect(launch("42", "build-plan 42")).toEqual(
        refusal(
          "the command must be one word (the issue number is added to it), got: build-plan 42",
        ),
      );
    });

    it("refuses an argument after the command", () => {
      answer("issue-42", "Fix the thing");

      expect(launch("42", "build-plan", "42")).toEqual(
        refusal(
          "unexpected argument after the command: 42 (the issue number is added to it)",
        ),
      );
    });
  });

  describe("work that already exists", () => {
    it("refuses an existing worktree and names the script that reopens it", () => {
      answer("issue-42", "Fix the thing");
      mkdirSync(worktree(42), { recursive: true });

      expect(launch("42")).toEqual({
        status: 1,
        stderr: `error: worktree path already exists: ${worktree(42)} — reopen its session with: scripts/worktree-open.sh 42\n`,
        peer: null,
        branches: ["main"],
        worktrees: ["issue-42"],
      });
    });

    it("checks out a branch that has the name it would create", () => {
      answer("issue-42", "Fix the thing");
      const earlier = commitOnBranch("issue-42-fix-the-thing");

      expect(launch("42")).toMatchObject({ status: 0 });
      expect(git(worktree(42), "rev-parse", "HEAD")).toBe(earlier);
    });
  });

  describe("--pr", () => {
    describe("starting a review", () => {
      it("names everything after the issue the PR links", () => {
        answer("pr-93", pullUrl(93), issueUrl(42));
        answer("issue-42", "Fix the thing");

        expect(launch("--pr", "93")).toMatchObject({
          status: 0,
          peer: {
            cwd: worktree(42),
            command: ["pi", "--approve", "/pr-review 93"],
          },
          branches: ["issue-42-fix-the-thing", "main"],
          worktrees: ["issue-42"],
        });
        expect(git(worktree(42), "rev-parse", "HEAD")).toBe(
          git(inSandbox("origin"), "rev-parse", "main"),
        );
      });

      it("takes a named issue over the linked one", () => {
        answer("pr-93", pullUrl(93), issueUrl(42));
        answer("issue-42", "Fix the thing");
        answer("issue-50", "Fix the other thing");

        expect(launch("--pr", "93", "50")).toMatchObject({
          status: 0,
          peer: {
            cwd: worktree(50),
            command: ["pi", "--approve", "/pr-review 93"],
          },
          branches: ["issue-50-fix-the-other-thing", "main"],
        });
      });

      it("takes the PR's own number when there is no issue", () => {
        answer("pr-93", pullUrl(93));
        answer("issue-93", "Tidy the docs");

        expect(launch("--pr", "93", "93")).toMatchObject({
          status: 0,
          peer: {
            cwd: worktree(93),
            command: ["pi", "--approve", "/pr-review 93"],
          },
          branches: ["issue-93-tidy-the-docs", "main"],
        });
      });
    });

    describe("finding the linked issue", () => {
      it.each([
        { links: "no issue", urls: [], count: 0 },
        {
          links: "two issues",
          urls: [issueUrl(42), issueUrl(50)],
          count: 2,
        },
        {
          links: "only an issue in another repository",
          urls: ["https://github.com/someone/else/issues/42"],
          count: 0,
        },
      ])("asks for the issue when the PR links $links", ({ urls, count }) => {
        answer("pr-93", pullUrl(93), ...urls);
        answer("issue-42", "Fix the thing");
        answer("issue-50", "Fix the other thing");

        expect(launch("--pr", "93")).toEqual(
          refusal(
            `PR #93 links ${count} issues, not one; name the issue: /worktree-pr 93 <issue> (or /worktree-pr 93 93 when there is none)`,
          ),
        );
      });
    });

    describe("arguments it refuses", () => {
      it("refuses a number that is not a PR, even with an issue named", () => {
        answer("issue-42", "Fix the thing");

        expect(launch("--pr", "42", "42")).toEqual(
          refusal("could not fetch PR #42 via gh (is it a pull request?)"),
        );
      });

      it.each([
        {
          what: "no PR number",
          args: [],
          message: "PR number must be a whole number like 42, got: ",
        },
        {
          what: "a PR number that is not a number",
          args: ["build-plan"],
          message: "PR number must be a whole number like 42, got: build-plan",
        },
        {
          what: "an issue number that is not a number",
          args: ["93", "build-plan"],
          message:
            "issue number must be a whole number like 42, got: build-plan",
        },
        {
          what: "an issue number with a leading zero",
          args: ["93", "042"],
          message: "issue number must be a whole number like 42, got: 042",
        },
        {
          what: "an argument after the issue",
          args: ["93", "42", "build-plan"],
          message: "unexpected argument after the issue number: build-plan",
        },
      ])("refuses $what", ({ args, message }) => {
        answer("pr-93", pullUrl(93), issueUrl(42));
        answer("issue-42", "Fix the thing");

        expect(launch("--pr", ...args)).toEqual(refusal(message));
      });
    });

    // The case variant matters where the filesystem ignores case, as on macOS:
    // git then opens it under the name the script would create.
    it.each([
      { which: "with another slug", branch: "issue-42-from-a-contributor" },
      { which: "that differs only in case", branch: "Issue-42-fix-the-thing" },
      { which: "nested below its name", branch: "issue-42-fix-the-thing/sub" },
    ])("refuses an issue that already has a branch $which", ({ branch }) => {
      answer("pr-93", pullUrl(93), issueUrl(42));
      answer("issue-42", "Fix the thing");
      commitOnBranch(branch);

      expect(launch("--pr", "93")).toEqual({
        ...refusal(
          `a PR review needs a new branch from main, but issue #42 already has: ${branch}`,
        ),
        branches: [branch, "main"],
      });
    });

    it("names the script that reopens an existing worktree before its branch", () => {
      answer("pr-93", pullUrl(93), issueUrl(42));
      answer("issue-42", "Fix the thing");
      commitOnBranch("issue-42-fix-the-thing");
      mkdirSync(worktree(42), { recursive: true });

      expect(launch("--pr", "93")).toEqual({
        ...refusal(
          `worktree path already exists: ${worktree(42)} — reopen its session with: scripts/worktree-open.sh 42`,
        ),
        branches: ["issue-42-fix-the-thing", "main"],
        worktrees: ["issue-42"],
      });
    });
  });
});

/**
 * Run the script at the root checkout and report everything it left behind.
 * Successful runs also carry git's and the script's progress on stderr, so
 * those tests match a subset.
 */
function launch(...args) {
  const run = spawnSync("/bin/bash", [SCRIPT, ...args], {
    cwd: inSandbox("root"),
    env,
    encoding: "utf8",
  });
  return {
    status: run.status,
    stderr: run.stderr,
    peer: spawnedPeer(),
    branches: git(
      inSandbox("root"),
      "for-each-ref",
      "--format=%(refname:short)",
      "refs/heads",
    ).split("\n"),
    worktrees: existsSync(env.WORKTREE_PARENT)
      ? readdirSync(env.WORKTREE_PARENT)
      : [],
  };
}

/** What `launch` reports when the script stopped before creating anything. */
function refusal(message) {
  return {
    status: 1,
    stderr: `error: ${message}\n`,
    peer: null,
    branches: ["main"],
    worktrees: [],
  };
}

/** The tab the script asked WezTerm for, or null when it asked for none. */
function spawnedPeer() {
  if (!existsSync(env.SPAWN_LOG)) return null;
  const argv = readFileSync(env.SPAWN_LOG, "utf8").trimEnd().split("\n");
  const [cli, spawn, cwdFlag, cwd, separator, ...command] = argv;
  expect([cli, spawn, cwdFlag, separator]).toEqual([
    "cli",
    "spawn",
    "--cwd",
    "--",
  ]);
  return { cwd, command };
}

/** Commit once on a new branch and return the commit, leaving `main` checked out. */
function commitOnBranch(branch) {
  const root = inSandbox("root");
  git(root, "switch", "--quiet", "--create", branch);
  git(root, "commit", "--quiet", "--allow-empty", "-m", "earlier work");
  const commit = git(root, "rev-parse", "HEAD");
  git(root, "switch", "--quiet", "main");
  return commit;
}

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  if (run.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${run.stderr}`);
  }
  return run.stdout.trim();
}

/** Record what the `gh` stub prints for `issue-<N>` or `pr-<N>`. */
function answer(name, ...lines) {
  writeFileSync(path.join(env.GH_ANSWERS, name), `${lines.join("\n")}\n`);
}

function pullUrl(number) {
  return `https://github.com/gotgenes/pi-packages/pull/${number}`;
}

function issueUrl(number) {
  return `https://github.com/gotgenes/pi-packages/issues/${number}`;
}

function writeStub(name, body) {
  const file = path.join(inSandbox("bin"), name);
  writeFileSync(file, body);
  chmodSync(file, 0o755);
}

function worktree(issue) {
  return path.join(env.WORKTREE_PARENT, `issue-${issue}`);
}

function inSandbox(name) {
  return path.join(sandbox, name);
}
