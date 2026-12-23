import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { posixPathFlavor, win32PathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import { ProtectedPaths } from "#src/path/protected-paths";

describe("ProtectedPaths", () => {
  let root: string;
  let normalizer: PathNormalizer;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "protected-paths-")));
    mkdirSync(join(root, "repo", ".pi", "agents"), { recursive: true });
    normalizer = new PathNormalizer(posixPathFlavor, join(root, "repo"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe("a directory root", () => {
    it("protects the root itself and everything below it", () => {
      const agents = join(root, "repo", ".pi", "agents");
      const paths = new ProtectedPaths(normalizer, [
        { path: agents, kind: "agents" },
      ]);

      expect(paths.kindOf(normalizer.forPath(agents))).toBe("agents");
      expect(paths.kindOf(normalizer.forPath(".pi/agents/x.md"))).toBe(
        "agents",
      );
    });

    it("does not protect a sibling that shares its prefix", () => {
      const paths = new ProtectedPaths(normalizer, [
        { path: join(root, "repo", ".pi", "agents"), kind: "agents" },
      ]);

      expect(
        paths.kindOf(normalizer.forPath(".pi/agents-old/x.md")),
      ).toBeUndefined();
    });

    it("protects a path that reaches it through a symlink", () => {
      symlinkSync(join(root, "repo", ".pi", "agents"), join(root, "link"));
      const paths = new ProtectedPaths(normalizer, [
        { path: join(root, "repo", ".pi", "agents"), kind: "agents" },
      ]);

      expect(paths.kindOf(normalizer.forPath(join(root, "link", "x.md")))).toBe(
        "agents",
      );
    });

    it("protects the target of a root that became a symlink after construction", () => {
      const agents = join(root, "repo", ".pi", "agents");
      const paths = new ProtectedPaths(normalizer, [
        { path: agents, kind: "agents" },
      ]);
      const moved = normalizer.forPath(join(root, "moved", "x.md"));
      expect(paths.kindOf(moved)).toBeUndefined();

      mkdirSync(join(root, "moved"));
      rmSync(agents, { recursive: true });
      symlinkSync(join(root, "moved"), agents);

      expect(paths.kindOf(moved)).toBe("agents");
    });

    it("does not protect a literal-only relative token", () => {
      // Rooted at the process's own directory, where Node's `relative` would
      // resolve the bare token if it were ever compared as a path.
      const paths = new ProtectedPaths(normalizer, [
        { path: join(process.cwd(), ".pi", "agents"), kind: "agents" },
      ]);

      expect(
        paths.kindOf(normalizer.forLiteral(".pi/agents/x.md")),
      ).toBeUndefined();
    });
  });

  describe("a file root", () => {
    it("protects only the file itself", () => {
      const config = join(root, "repo", "config.json");
      const paths = new ProtectedPaths(normalizer, [
        { path: config, kind: "config" },
      ]);

      expect(paths.kindOf(normalizer.forPath("config.json"))).toBe("config");
      expect(
        paths.kindOf(normalizer.forPath("config.json.bak")),
      ).toBeUndefined();
    });
  });

  it("answers each root's own kind", () => {
    const paths = new ProtectedPaths(normalizer, [
      { path: join(root, "repo", "config.json"), kind: "config" },
      { path: join(root, "forwarding"), kind: "forwarding" },
    ]);

    expect(
      paths.kindOf(normalizer.forPath(join(root, "forwarding", "a"))),
    ).toBe("forwarding");
    expect(paths.kindOf(normalizer.forPath("config.json"))).toBe("config");
  });

  describe("a case-differing spelling under the posix flavor", () => {
    // A case-insensitive volume (macOS's default) opens `Config.JSON` as
    // `config.json`, and a name that does not exist yet keeps its typed case
    // through canonicalization, so only a folded comparison catches it.
    it("matches a file root that does not exist yet", () => {
      const paths = new ProtectedPaths(normalizer, [
        { path: join(root, "repo", "config.json"), kind: "config" },
      ]);

      expect(paths.kindOf(normalizer.forPath("Config.JSON"))).toBe("config");
    });

    it("matches below a directory root that does not exist yet", () => {
      const paths = new ProtectedPaths(normalizer, [
        { path: join(root, "forwarding"), kind: "forwarding" },
      ]);

      expect(
        paths.kindOf(normalizer.forPath(join(root, "FORWARDING", "a"))),
      ).toBe("forwarding");
    });
  });

  it("matches a case-differing spelling under the win32 flavor", () => {
    const win = new PathNormalizer(win32PathFlavor, "C:\\repo");
    const paths = new ProtectedPaths(win, [
      { path: "C:\\repo\\.pi\\agents", kind: "agents" },
    ]);

    expect(paths.kindOf(win.forPath("C:\\Repo\\.PI\\Agents\\x.md"))).toBe(
      "agents",
    );
  });
});
