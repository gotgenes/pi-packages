import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  matchWrapper,
  parseKnownCommand,
  SnapshotTracker,
} from "#src/shell-mutation-detector";

describe("parseKnownCommand", () => {
  describe("sed -i", () => {
    it("extracts a single target", () => {
      expect(parseKnownCommand("sed -i 's/a/b/' foo.txt")).toEqual(["foo.txt"]);
    });

    it("extracts multiple targets", () => {
      expect(parseKnownCommand("sed -i 's/a/b/' foo.txt bar.txt")).toEqual([
        "foo.txt",
        "bar.txt",
      ]);
    });

    it("handles -i.bak suffix without reporting the backup", () => {
      expect(parseKnownCommand("sed -i.bak 's/a/b/' foo.txt")).toEqual([
        "foo.txt",
      ]);
    });

    it("handles BSD sed -i '' form", () => {
      expect(parseKnownCommand("sed -i '' 's/a/b/' foo.txt")).toEqual([
        "foo.txt",
      ]);
    });

    it("returns empty when -i is absent", () => {
      expect(parseKnownCommand("sed 's/a/b/' foo.txt")).toEqual([]);
    });

    it("bails on unknown sed flags", () => {
      expect(parseKnownCommand("sed -i -X 's/a/b/' foo.txt")).toEqual([]);
    });
  });

  describe("mv / cp", () => {
    it("returns the destination of mv", () => {
      expect(parseKnownCommand("mv a.txt b.txt")).toEqual(["b.txt"]);
    });

    it("returns the destination of cp", () => {
      expect(parseKnownCommand("cp a.txt b.txt")).toEqual(["b.txt"]);
    });

    it("bails on multi-source mv", () => {
      expect(parseKnownCommand("mv a.txt b.txt c/")).toEqual([]);
    });

    it("bails on unknown flags", () => {
      expect(
        parseKnownCommand("mv --strip-trailing-slash a.txt b.txt"),
      ).toEqual([]);
    });
  });

  describe("touch", () => {
    it("returns each file argument", () => {
      expect(parseKnownCommand("touch a.txt b.txt")).toEqual([
        "a.txt",
        "b.txt",
      ]);
    });

    it("accepts allowlisted flags", () => {
      expect(parseKnownCommand("touch -a -m foo.txt")).toEqual(["foo.txt"]);
    });

    it("bails on -r / -t / -d", () => {
      expect(parseKnownCommand("touch -r ref.txt foo.txt")).toEqual([]);
    });
  });

  describe("redirections", () => {
    it("captures > target alongside echo", () => {
      expect(parseKnownCommand("echo hi > out.txt")).toEqual(["out.txt"]);
    });

    it("captures >> append redirection", () => {
      expect(parseKnownCommand("printf 'x' >> out.txt")).toEqual(["out.txt"]);
    });

    it("ignores redirects on unknown commands", () => {
      expect(parseKnownCommand("foo --bar > out.txt")).toEqual([]);
    });
  });

  describe("tee", () => {
    it("captures tee targets", () => {
      expect(parseKnownCommand("tee a.txt b.txt")).toEqual(["a.txt", "b.txt"]);
    });
    it("captures tee -a", () => {
      expect(parseKnownCommand("tee -a a.txt")).toEqual(["a.txt"]);
    });
  });

  describe("bails on complex constructs", () => {
    const cases = [
      "sed -i 's/a/b/' foo.txt | tee log.txt",
      "echo hi && touch foo.txt",
      "echo $(cat names.txt) > out.txt",
      "echo `pwd` > out.txt",
      "(touch foo.txt)",
      "cat <input.txt > out.txt",
      "echo hi; touch foo.txt",
    ];
    for (const command of cases) {
      it(`returns [] for ${JSON.stringify(command)}`, () => {
        expect(parseKnownCommand(command)).toEqual([]);
      });
    }
  });

  it("returns [] on completely unknown commands", () => {
    expect(parseKnownCommand("rsync -a src/ dst/")).toEqual([]);
  });

  it("handles quoted paths with spaces", () => {
    expect(parseKnownCommand("touch 'my file.txt'")).toEqual(["my file.txt"]);
    expect(parseKnownCommand('touch "my file.txt"')).toEqual(["my file.txt"]);
  });
});

describe("matchWrapper", () => {
  it("returns paths from stdout when prefix matches", () => {
    expect(
      matchWrapper(
        "pnpm codegen --foo",
        "src/generated/a.ts\nsrc/generated/b.ts\n",
        [{ prefix: "pnpm codegen" }],
      ),
    ).toEqual(["src/generated/a.ts", "src/generated/b.ts"]);
  });

  it("returns [] when no wrapper matches", () => {
    expect(
      matchWrapper("pnpm test", "ignored", [{ prefix: "pnpm codegen" }]),
    ).toEqual([]);
  });

  it("matches exact prefix without arguments", () => {
    expect(
      matchWrapper("make gen", "out.ts\n", [{ prefix: "make gen" }]),
    ).toEqual(["out.ts"]);
  });

  it("trims surrounding whitespace and skips blank lines", () => {
    expect(
      matchWrapper("pnpm codegen", "  a.ts  \n\n  b.ts\n", [
        { prefix: "pnpm codegen" },
      ]),
    ).toEqual(["a.ts", "b.ts"]);
  });
});

describe("SnapshotTracker", () => {
  it("reports files whose mtime advanced", () => {
    const mtimes = new Map<string, number>([
      ["/repo/a.ts", 100],
      ["/repo/b.ts", 200],
    ]);
    const tracker = new SnapshotTracker({
      cwd: "/repo",
      globs: ["**/*.ts"],
      resolveGlobs: () => ["/repo/a.ts", "/repo/b.ts"],
      stat: (p) => {
        const m = mtimes.get(p);
        return m === undefined ? undefined : { mtimeMs: m };
      },
    });
    tracker.before("call-1");
    mtimes.set("/repo/a.ts", 150);
    expect(tracker.after("call-1")).toEqual(["/repo/a.ts"]);
  });

  it("ignores files whose mtime did not change", () => {
    const tracker = new SnapshotTracker({
      cwd: "/repo",
      globs: ["**/*.ts"],
      resolveGlobs: () => ["/repo/a.ts"],
      stat: () => ({ mtimeMs: 100 }),
    });
    tracker.before("call-1");
    expect(tracker.after("call-1")).toEqual([]);
  });

  it("reports newly created files", () => {
    let exists = false;
    const tracker = new SnapshotTracker({
      cwd: "/repo",
      globs: ["**/*.ts"],
      resolveGlobs: () => ["/repo/new.ts"],
      stat: () => (exists ? { mtimeMs: 500 } : undefined),
    });
    tracker.before("call-1");
    exists = true;
    expect(tracker.after("call-1")).toEqual(["/repo/new.ts"]);
  });

  describe("cap warning", () => {
    function trackerCappedAtThree(fileCount: number): SnapshotTracker {
      const files = Array.from(
        { length: fileCount },
        (_, i) => `/repo/${i}.ts`,
      );
      return new SnapshotTracker({
        cwd: "/repo",
        globs: ["**/*.ts"],
        resolveGlobs: () => files,
        stat: () => ({ mtimeMs: 100 }),
        maxEntries: 3,
      });
    }

    it("returns the warning the first time the cap is exceeded", () => {
      const tracker = trackerCappedAtThree(10);

      expect(tracker.before("call-1")).toBe(
        "snapshotGlobs matched more than 3 files; tracking truncated.",
      );
    });

    it("returns nothing on a later truncating call", () => {
      const tracker = trackerCappedAtThree(10);
      tracker.before("call-1");

      expect(tracker.before("call-2")).toBeUndefined();
    });

    it("returns nothing when the matches fit under the cap", () => {
      const tracker = trackerCappedAtThree(3);

      expect(tracker.before("call-1")).toBeUndefined();
    });
  });

  describe("per-call snapshots", () => {
    function trackerOver(mtimes: Map<string, number>): SnapshotTracker {
      return new SnapshotTracker({
        cwd: "/repo",
        globs: ["**/*.ts"],
        resolveGlobs: () => [...mtimes.keys()],
        stat: (p) => {
          const m = mtimes.get(p);
          return m === undefined ? undefined : { mtimeMs: m };
        },
      });
    }

    it("reports a slower overlapping call's later write", () => {
      const mtimes = new Map<string, number>([["/repo/a.ts", 100]]);
      const tracker = trackerOver(mtimes);

      tracker.before("fast");
      tracker.before("slow");
      expect(tracker.after("fast")).toEqual([]);
      mtimes.set("/repo/a.ts", 150);

      expect(tracker.after("slow")).toEqual(["/repo/a.ts"]);
    });

    it("returns nothing for an unknown call", () => {
      const mtimes = new Map<string, number>([["/repo/a.ts", 100]]);
      const tracker = trackerOver(mtimes);

      tracker.before("call-1");
      mtimes.set("/repo/a.ts", 150);

      expect(tracker.after("call-2")).toEqual([]);
    });

    it("discardPending drops an unreported snapshot", () => {
      const mtimes = new Map<string, number>([["/repo/a.ts", 100]]);
      const tracker = trackerOver(mtimes);

      tracker.before("call-1");
      mtimes.set("/repo/a.ts", 150);
      tracker.discardPending();

      expect(tracker.after("call-1")).toEqual([]);
    });
  });

  describe("default glob resolution", () => {
    let cwd: string;

    beforeEach(() => {
      cwd = mkdtempSync(join(tmpdir(), "pi-autoformat-tracker-"));
    });

    afterEach(() => {
      rmSync(cwd, { recursive: true, force: true });
    });

    function writeFile(relPath: string): void {
      const absPath = join(cwd, relPath);
      mkdirSync(dirname(absPath), { recursive: true });
      writeFileSync(absPath, "export {};\n");
    }

    function advanceMtime(relPath: string): void {
      const later = new Date(Date.now() + 60_000);
      utimesSync(join(cwd, relPath), later, later);
    }

    it("resolves patterns against the tracker's cwd", () => {
      writeFile("src/a.ts");
      const tracker = new SnapshotTracker({ cwd, globs: ["src/**/*.ts"] });

      tracker.before("call-1");
      advanceMtime("src/a.ts");

      expect(tracker.after("call-1")).toEqual([join(cwd, "src/a.ts")]);
    });

    it("does not descend into dot-directories under `**`", () => {
      writeFile("src/a.ts");
      writeFile(".hidden/b.ts");
      const tracker = new SnapshotTracker({ cwd, globs: ["**/*.ts"] });

      tracker.before("call-1");
      advanceMtime("src/a.ts");
      advanceMtime(".hidden/b.ts");

      expect(tracker.after("call-1")).toEqual([join(cwd, "src/a.ts")]);
    });
  });
});
