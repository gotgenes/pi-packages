import { describe, expect, test } from "vitest";
import { posixPathFlavor, win32PathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import { SkillFiles, type SkillLocation } from "#src/path/skill-files";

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

  test("a win32 skill folder is recognized whatever case the path is typed in", () => {
    const win32 = new PathNormalizer(win32PathFlavor, "C:\\Project");
    expect(
      new SkillFiles(win32, [
        { name: "x", filePath: "C:\\Skills\\X\\SKILL.md" },
      ]).ownersOf(win32.forPath("c:\\skills\\x\\notes.md")),
    ).toEqual(["x"]);
  });

  describe("a single-file skill", () => {
    const single = { name: "single", filePath: "/p/single.md" };

    test("owns its file", () => {
      expect(ownersOf("/p/single.md", [single])).toEqual(["single"]);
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
