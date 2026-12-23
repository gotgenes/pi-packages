import type { AccessPath } from "#src/access-intent/access-path";
import { normalizePathPolicyLiteral } from "#src/access-intent/path-normalization";
import type { PathNormalizer } from "./path-normalizer";

/** A skill and the file it was loaded from; Pi's `Skill` satisfies it. */
export interface SkillLocation {
  readonly name: string;
  readonly filePath: string;
}

/** A skill's file, the folder holding it, and whether the skill owns that folder. */
interface PlacedSkill {
  readonly name: string;
  readonly file: AccessPath;
  readonly folder: AccessPath;
  readonly ownsFolder: boolean;
}

/**
 * Which skills a path belongs to.
 *
 * Built per call from plain data, so a skill's files are judged as they stand
 * when the path is checked. It holds only the path language: what a skill's
 * rule says about its files is the caller's to ask.
 *
 * Constraint: ownership is tested twice, the typed path against each skill's
 * lexical file and folder, and the resolved path against their resolved forms,
 * so a link to a skill's file, or from one skill to another's file, does not
 * hide whose file it is. A skill whose folder is itself a link into another
 * skill's counts as nested there, and keeps its own files.
 */
export class SkillFiles {
  constructor(
    private readonly normalizer: PathNormalizer,
    private readonly skills: readonly SkillLocation[],
  ) {}

  /**
   * The names of the skills whose files include `path`; empty for none.
   *
   * More than one when two are equally specific for the path, or when its typed
   * and resolved forms belong to different skills; the caller decides between
   * them.
   */
  ownersOf(path: AccessPath): string[] {
    const skills = this.skills.flatMap((skill) => this.placesOf(skill));
    return [
      ...new Set([
        ...this.mostSpecificOwners(skills, path, (form) => form.value()),
        ...this.mostSpecificOwners(skills, path, (form) =>
          form.boundaryValue(),
        ),
      ]),
    ];
  }

  /**
   * The owners of `path` with every path read in one form: the skills whose
   * own file it is, else those with the longest folder containing it, so a
   * skill nested in another keeps its own files.
   *
   * Constraint: a skill's file settles the matter only when it is not itself a
   * link, that is, when it resolves to its own name in its own folder.
   * Otherwise the skill whose folder holds the target owns the path too, a
   * target in the same folder included.
   */
  private mostSpecificOwners(
    skills: readonly PlacedSkill[],
    path: AccessPath,
    formOf: (path: AccessPath) => string,
  ): string[] {
    const target = formOf(path);
    if (!target) return [];

    const exact = skills.filter(({ file }) => formOf(file) === target);
    const exactNames = exact.map(({ name }) => name);
    const { impl } = this.normalizer.flavor;
    const isUnlinked = ({ file, folder }: PlacedSkill): boolean =>
      impl.join(formOf(folder), impl.basename(file.value())) === target;
    if (exact.some(isUnlinked)) return exactNames;

    const containing = skills
      .filter(({ ownsFolder }) => ownsFolder)
      .map(({ name, folder }) => ({ name, root: formOf(folder) }))
      .filter(({ root }) => this.normalizer.isWithinDirectory(target, root));
    const deepest = Math.max(...containing.map(({ root }) => root.length));
    return [
      ...exactNames,
      ...containing
        .filter(({ root }) => root.length === deepest)
        .map(({ name }) => name),
    ];
  }

  /**
   * Where a skill's location may lie: its file and folder as written and,
   * unless that is an absolute path to an existing entry, also as `read` would
   * interpret it.
   *
   * Pi loads a folder holding a `SKILL.md` as one skill, so that skill owns the
   * folder; a loose `.md` file is a skill with nothing to do with the files
   * beside it.
   *
   * Constraint: a location that is absolute, once its quotes, `@`, home prefix,
   * and drive mount are resolved, and names an existing entry is that entry, so
   * it is not interpreted. `read` rewrites a Unicode space, and a second reading
   * would claim a sibling folder spelled with a plain one.
   *
   * Constraint: any other location is always read both ways, whatever exists as
   * written. A `file://` URL taken as a relative path names a place in the
   * working directory, where an agent could create a file to hide the skill the
   * URL means.
   *
   * Constraint: the name is tested on the location's own text. An
   * {@link AccessPath} is lowercased on win32, where no `SKILL.md` would match.
   *
   * Constraint: the folder is resolved as a folder, never taken from the
   * resolved file. A `SKILL.md` linked into `~/dotfiles/` would otherwise own
   * everything there.
   */
  private placesOf({ name, filePath }: SkillLocation): PlacedSkill[] {
    const { flavor } = this.normalizer;
    const { impl } = flavor;
    // A win32 drive mount (`/c/x`) counts as absolute but names `C:\x`.
    const location = flavor.toolShellPath(normalizePathPolicyLiteral(filePath));
    // Constraint: the trailing slash keeps `forPath`'s cleanup, which strips a
    // closing quote or space, away from a folder name that ends in one.
    const folder = `${impl.dirname(location)}/`;
    const ownsFolder = impl.basename(location) === "SKILL.md";
    const asWritten = {
      name,
      file: this.normalizer.forPath(location),
      folder: this.normalizer.forPath(folder),
      ownsFolder,
    };
    if (
      this.normalizer.isAbsolute(location) &&
      this.normalizer.entryExists(asWritten.file.value())
    ) {
      return [asWritten];
    }
    return [
      asWritten,
      {
        name,
        file: this.normalizer.forToolPath("read", location),
        folder: this.normalizer.forToolPath("read", folder),
        ownsFolder,
      },
    ];
  }
}
