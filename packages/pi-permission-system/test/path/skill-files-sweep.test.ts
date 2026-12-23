import { existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { posixPathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import { SkillFiles, type SkillLocation } from "#src/path/skill-files";
import { createTmpFixture, type TmpFixture } from "#test/helpers/tmp-fixture";

/**
 * Checks `SkillFiles` against the filesystem's own answers (`realpath`,
 * `lstat`) over random folder trees, because its defects were spellings and
 * links nobody had thought to write a row for.
 *
 * The trees are seeded, so a failure repeats. Raise `TREES_PER_PROJECT` to
 * search wider by hand.
 */
const TREES_PER_PROJECT = 10;

const FOLDER_NAMES = [
  "foo",
  "foo ",
  "foo'",
  "'foo'",
  "it's",
  "@foo",
  "$x",
  "~foo",
  "a b",
  "a\u3000b",
  "a\u00a0b",
];

const FILE_NAMES = ["SKILL.md", "a.md", "b.md"];

type Pick = <T>(options: readonly T[]) => T;

/** A seeded chooser over a small linear congruential generator. */
function seededPick(seed: number): Pick {
  let state = seed;
  return (options) => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return options[Math.floor(state / 2 ** 16) % options.length];
  };
}

interface Tree {
  /** Every file and link in the tree, by the path it was created at. */
  readonly files: readonly string[];
  readonly skills: readonly SkillLocation[];
}

/** Nested oddly named folders holding files, links between them, and skills. */
function plantTree(fixture: TmpFixture, root: string, pick: Pick): Tree {
  const folders = [root];
  for (let i = 0; i < 7; i++) {
    folders.push(fixture.subdir(pick(folders), pick(FOLDER_NAMES)));
  }
  const files = new Set<string>([fixture.file(root, "a.md")]);
  for (const folder of new Set(folders)) {
    for (const name of FILE_NAMES) {
      if (pick([true, true, false])) files.add(fixture.file(folder, name));
    }
  }
  for (let i = 0; i < 4; i++) {
    const link = join(pick(folders), pick([...FILE_NAMES, "link.md"]));
    if (files.has(link)) continue;
    const target = pick([...files]);
    files.add(fixture.symlink(dirname(link), basename(link), target));
  }
  const skills = [...files]
    .filter((file) =>
      basename(file) === "SKILL.md"
        ? pick([true, true, false])
        : pick([true, false, false, false, false]),
    )
    .map((filePath, index) => ({ name: `s${index}`, filePath }));
  return { files: [...files], skills };
}

const isInside = (path: string, folder: string): boolean =>
  path.startsWith(`${folder}/`);

const ownsFolder = ({ filePath }: SkillLocation): boolean =>
  basename(filePath) === "SKILL.md";

/** The skills whose rule must be asked when a read opens `opened`. */
function requiredOwners(
  opened: string,
  skills: readonly SkillLocation[],
): string[] {
  const loadedFrom = skills.filter(
    ({ filePath }) => realpathSync(filePath) === opened,
  );
  const names = loadedFrom.map(({ name }) => name);
  // A skill's real file, rather than a link to it, answers for itself alone.
  if (
    loadedFrom.some(({ filePath }) => !lstatSync(filePath).isSymbolicLink())
  ) {
    return names;
  }
  const holding = skills
    .filter(ownsFolder)
    .map(({ name, filePath }) => ({
      name,
      folder: realpathSync(dirname(filePath)),
    }))
    .filter(({ folder }) => isInside(opened, folder));
  const deepest = Math.max(...holding.map(({ folder }) => folder.length));
  return [
    ...names,
    ...holding
      .filter(({ folder }) => folder.length === deepest)
      .map(({ name }) => name),
  ];
}

/** Whether `skill` has any claim on a read of `path` that opens `opened`. */
function mayOwn(skill: SkillLocation, path: string, opened: string): boolean {
  const folder = dirname(skill.filePath);
  return (
    realpathSync(skill.filePath) === opened ||
    (ownsFolder(skill) && (isInside(path, folder) || isInside(opened, folder)))
  );
}

describe("SkillFiles over random folder trees", () => {
  const fixture = createTmpFixture();

  afterEach(() => {
    fixture.cleanup();
  });

  test.each([
    ["plain", 1],
    ["my\u3000app", 2],
    ["my\u00a0app", 3],
    ["it's", 4],
    ["q'", 5],
    ["sp ", 6],
  ])("in a project folder named %j", (project, seed) => {
    const pick = seededPick(seed);
    const missed: string[] = [];
    const wrong: string[] = [];
    let reads = 0;

    for (let tree = 0; tree < TREES_PER_PROJECT; tree++) {
      const root = fixture.subdir(realpathSync(fixture.dir()), project);
      const { files, skills } = plantTree(fixture, root, pick);
      const normalizer = new PathNormalizer(posixPathFlavor, root);
      const skillFiles = new SkillFiles(normalizer, skills);

      for (const file of files) {
        for (const typed of [file, `./${file.slice(root.length + 1)}`]) {
          const target = normalizer.forToolPath("read", typed);
          // `read` rewrites a Unicode space, so some spellings open nothing.
          if (!existsSync(target.value())) continue;
          reads++;
          const opened = realpathSync(target.value());
          const owners = skillFiles.ownersOf(target);
          for (const name of requiredOwners(opened, skills)) {
            if (!owners.includes(name)) missed.push(`${typed}: ${name}`);
          }
          for (const skill of skills) {
            if (
              owners.includes(skill.name) &&
              !mayOwn(skill, target.value(), opened)
            ) {
              wrong.push(`${typed}: ${skill.name} (${skill.filePath})`);
            }
          }
        }
      }
    }

    expect({ missed, wrong }).toEqual({ missed: [], wrong: [] });
    expect(reads).toBeGreaterThan(100);
  });
});
