import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { posixPathFlavor, win32PathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import { SkillFiles, type SkillLocation } from "#src/path/skill-files";
import { createTmpFixture } from "#test/helpers/tmp-fixture";

const normalizer = new PathNormalizer(posixPathFlavor, "/projects/my-app");

/** The owners of a typed path among `skills`, on POSIX in `/projects/my-app`. */
function ownersOf(path: string, skills: readonly SkillLocation[]): string[] {
  return new SkillFiles(normalizer, skills).ownersOf(normalizer.forPath(path));
}

describe("SkillFiles", () => {
  const librarian = {
    name: "librarian",
    filePath: "/skills/librarian/SKILL.md",
  };
  const askUser = { name: "ask-user", filePath: "/skills/ask-user/SKILL.md" };
  const skills = [librarian, askUser];

  test("an empty path has no owner", () => {
    expect(ownersOf("", skills)).toEqual([]);
  });

  test("a path has no owner when there are no skills", () => {
    expect(ownersOf("/skills/librarian/SKILL.md", [])).toEqual([]);
  });

  test("a skill owns the file it was loaded from", () => {
    expect(ownersOf("/skills/ask-user/SKILL.md", skills)).toEqual(["ask-user"]);
  });

  test("a skill owns everything under its folder", () => {
    expect(ownersOf("/skills/ask-user/extra/helper.md", skills)).toEqual([
      "ask-user",
    ]);
  });

  test("a path outside every skill's folder has no owner", () => {
    expect(ownersOf("/other/path/file.md", skills)).toEqual([]);
  });

  test("a sibling folder sharing a name prefix has no owner", () => {
    expect(ownersOf("/skills/librarian-extra/SKILL.md", skills)).toEqual([]);
  });

  test("a nested skill owns its files, not the skill around it", () => {
    expect(
      ownersOf("/skills/parent/child/helper.md", [
        { name: "parent", filePath: "/skills/parent/SKILL.md" },
        { name: "child", filePath: "/skills/parent/child/SKILL.md" },
      ]),
    ).toEqual(["child"]);
  });

  test("resolves a relative skill location against the working directory", () => {
    expect(
      ownersOf("skills/local/notes.md", [
        { name: "local", filePath: "@./skills/local/SKILL.md" },
      ]),
    ).toEqual(["local"]);
  });

  test.each([
    ["a file URL", "file:///skills/listed/SKILL.md", "/skills/listed"],
    ["a home variable", "$HOME/listed/SKILL.md", join(homedir(), "listed")],
    ["a tilde", "~/listed/SKILL.md", join(homedir(), "listed")],
    ["a quoted path", '"/skills/listed/SKILL.md"', "/skills/listed"],
  ])(
    "a location listed as %s owns its file and folder",
    (_form, filePath, folder) => {
      const listed = { name: "listed", filePath };
      expect(ownersOf(join(folder, "SKILL.md"), [listed])).toEqual(["listed"]);
      expect(ownersOf(join(folder, "notes.md"), [listed])).toEqual(["listed"]);
    },
  );

  test("a project folder with a Unicode space in its name keeps its skills", () => {
    const spaced = new PathNormalizer(posixPathFlavor, "/work/my\u3000app");
    const files = new SkillFiles(spaced, [
      { name: "local", filePath: "/work/my\u3000app/skills/local/SKILL.md" },
    ]);
    const ownersOfRead = (path: string) =>
      files.ownersOf(spaced.forToolPath("read", path));

    expect(ownersOfRead("skills/local/SKILL.md")).toEqual(["local"]);
    expect(ownersOfRead("skills/local/notes.md")).toEqual(["local"]);
  });

  test.each([
    ["a quote", "the 'x'"],
    ["a space", "foo "],
  ])("a skill folder whose name ends in %s owns its files", (_end, folder) => {
    const spaced = new PathNormalizer(posixPathFlavor, "/work/my\u3000app");
    const files = new SkillFiles(spaced, [
      { name: "odd", filePath: `/work/my\u3000app/${folder}/SKILL.md` },
    ]);
    expect(
      files.ownersOf(spaced.forToolPath("read", `${folder}/notes.md`)),
    ).toEqual(["odd"]);
  });

  test("a skill folder whose name ends in a space does not own its near-namesake", () => {
    expect(
      ownersOf("/skills/foo/notes.md", [
        { name: "odd", filePath: "/skills/foo /SKILL.md" },
      ]),
    ).toEqual([]);
  });

  test("a win32 skill folder is recognized whatever case the path is typed in", () => {
    const win32 = new PathNormalizer(win32PathFlavor, "C:\\Project");
    expect(
      new SkillFiles(win32, [
        { name: "x", filePath: "C:\\Skills\\X\\SKILL.md" },
      ]).ownersOf(win32.forPath("c:\\skills\\x\\notes.md")),
    ).toEqual(["x"]);
  });

  test("two names for one file both own it and the folder around it", () => {
    const twoNames = [
      { name: "librarian", filePath: "/skills/librarian/SKILL.md" },
      { name: "alias", filePath: "/skills/librarian/SKILL.md" },
    ];
    expect(ownersOf("/skills/librarian/SKILL.md", twoNames)).toEqual([
      "librarian",
      "alias",
    ]);
    expect(ownersOf("/skills/librarian/notes.md", twoNames)).toEqual([
      "librarian",
      "alias",
    ]);
  });

  test("a skill listed twice owns a path once", () => {
    expect(
      ownersOf("/skills/librarian/notes.md", [librarian, librarian]),
    ).toEqual(["librarian"]);
  });

  describe("on a real filesystem", () => {
    const fixture = createTmpFixture();
    let root: string;

    beforeEach(() => {
      root = realpathSync(fixture.dir());
    });

    afterEach(() => {
      fixture.cleanup();
    });

    test("a skill found where it is listed does not claim a folder spelled with a plain space", () => {
      const inner = fixture.file(root, "a\u3000b/SKILL.md");
      const twin = fixture.file(root, "a b/notes.md");

      expect(
        ownersOf(twin, [
          { name: "outer", filePath: join(root, "SKILL.md") },
          { name: "inner", filePath: inner },
        ]),
      ).toEqual(["outer"]);
    });

    test("a file placed where a file URL reads as a relative path hides nothing", () => {
      fixture.file(root, "file:/skills/listed/SKILL.md");
      const inRoot = new PathNormalizer(posixPathFlavor, root);
      const files = new SkillFiles(inRoot, [
        { name: "listed", filePath: "file:///skills/listed/SKILL.md" },
      ]);

      expect(
        files.ownersOf(inRoot.forToolPath("read", "/skills/listed/notes.md")),
      ).toEqual(["listed"]);
    });
  });

  describe("through symlinks", () => {
    const fixture = createTmpFixture();
    let root: string;

    beforeEach(() => {
      root = realpathSync(fixture.dir());
    });

    afterEach(() => {
      fixture.cleanup();
    });

    test("a linked skill folder owns the files at its real path", () => {
      const notes = fixture.file(root, "store/x/notes.md");
      fixture.symlink(root, "skills/x", join(root, "store/x"));
      const x = { name: "x", filePath: join(root, "skills/x/SKILL.md") };

      expect(ownersOf(notes, [x])).toEqual(["x"]);
      expect(ownersOf(join(root, "skills/x/notes.md"), [x])).toEqual(["x"]);
    });

    test("a linked SKILL.md owns its target, not the target's folder", () => {
      const target = fixture.file(root, "dotfiles/x.md");
      const beside = fixture.file(root, "dotfiles/other.md");
      const filePath = fixture.symlink(root, "skills/x/SKILL.md", target);
      const x = { name: "x", filePath };

      expect(ownersOf(target, [x])).toEqual(["x"]);
      expect(ownersOf(beside, [x])).toEqual([]);
    });

    test("a link in one skill to another skill's file belongs to both", () => {
      const secret = fixture.file(root, "skills/secret/notes.md");
      const link = fixture.symlink(root, "skills/open/notes.md", secret);
      const open = {
        name: "open",
        filePath: join(root, "skills/open/SKILL.md"),
      };
      const hidden = {
        name: "secret",
        filePath: join(root, "skills/secret/SKILL.md"),
      };

      expect(ownersOf(link, [open, hidden])).toEqual(["open", "secret"]);
      expect(ownersOf(secret, [open, hidden])).toEqual(["secret"]);
    });

    test.each([
      ["another skill's folder", "skills/secret"],
      ["a skill nested in its own folder", "skills/open/secret"],
    ])("a skill whose own file links into %s shares it", (_place, folder) => {
      const target = fixture.file(root, `${folder}/notes.md`);
      const link = fixture.symlink(root, "skills/open/SKILL.md", target);
      const both = [
        { name: "open", filePath: link },
        { name: "secret", filePath: join(root, folder, "SKILL.md") },
      ];

      expect(ownersOf(link, both)).toEqual(["open", "secret"]);
      expect(ownersOf(target, both).toSorted()).toEqual(["open", "secret"]);
    });

    test.each([
      ["from outside it", "open.md"],
      ["from inside it", "skills/secret/open.md"],
    ])(
      "a single-file skill linked to a file in another skill's folder %s shares it",
      (_from, file) => {
        const target = fixture.file(root, "skills/secret/notes.md");
        const link = fixture.symlink(root, file, target);

        expect(
          ownersOf(link, [
            { name: "open", filePath: link },
            { name: "secret", filePath: join(root, "skills/secret/SKILL.md") },
          ]),
        ).toEqual(["open", "secret"]);
      },
    );
  });

  test("a win32 location listed as a drive mount owns its folder, whatever exists", () => {
    const win32 = new PathNormalizer(win32PathFlavor, "C:\\Project");
    vi.spyOn(win32, "entryExists").mockReturnValue(true);
    expect(
      new SkillFiles(win32, [
        { name: "x", filePath: "/c/skills/x/SKILL.md" },
      ]).ownersOf(win32.forToolPath("read", "C:\\skills\\x\\notes.md")),
    ).toEqual(["x"]);
  });

  describe("a single-file skill", () => {
    const single = { name: "single", filePath: "/p/single.md" };

    test("owns its file", () => {
      expect(ownersOf("/p/single.md", [single])).toEqual(["single"]);
    });

    test("keeps its own rule inside another skill's folder", () => {
      expect(
        ownersOf("/skills/outer/extras/inner.md", [
          { name: "outer", filePath: "/skills/outer/SKILL.md" },
          { name: "inner", filePath: "/skills/outer/extras/inner.md" },
        ]),
      ).toEqual(["inner"]);
    });

    test("does not own the files beside it", () => {
      expect(ownersOf("/p/src/index.ts", [single])).toEqual([]);
    });

    test("leaves the files beside it to the skill around them", () => {
      expect(
        ownersOf("/skills/outer/extras/notes.md", [
          { name: "outer", filePath: "/skills/outer/SKILL.md" },
          { name: "inner", filePath: "/skills/outer/extras/inner.md" },
        ]),
      ).toEqual(["outer"]);
    });
  });
});
