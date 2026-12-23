import type { AccessPath } from "#src/access-intent/access-path";
import type { PathNormalizer } from "./path-normalizer";

/** A skill and the file it was loaded from; Pi's `Skill` satisfies it. */
export interface SkillLocation {
  readonly name: string;
  readonly filePath: string;
}

/**
 * Which skills a path belongs to.
 *
 * Built per call from plain data, so a skill's files are judged as they stand
 * when the path is checked. It holds only the path language: what a skill's
 * rule says about its files is the caller's to ask.
 */
export class SkillFiles {
  constructor(
    private readonly normalizer: PathNormalizer,
    private readonly skills: readonly SkillLocation[],
  ) {}

  /**
   * The names of the skills whose files include `path`; empty for none.
   *
   * An exact file match owns the path, else the longest containing skill
   * folder, so a skill nested in another keeps its own files.
   */
  ownersOf(path: AccessPath): string[] {
    const target = path.value();
    if (!target) return [];

    const exact = this.skills.find(
      ({ filePath }) => this.normalizer.forPath(filePath).value() === target,
    );
    if (exact) return [exact.name];

    let owner: { name: string; folder: string } | null = null;
    for (const { name, filePath } of this.skills) {
      const folder = this.folderOf(filePath)?.value();
      if (!folder || !this.normalizer.isWithinDirectory(target, folder)) {
        continue;
      }
      if (!owner || folder.length > owner.folder.length) {
        owner = { name, folder };
      }
    }
    return owner ? [owner.name] : [];
  }

  /**
   * The folder a skill owns, or `null` for a single-file skill: Pi loads a
   * folder holding a `SKILL.md` as one skill, and a loose `.md` file as a skill
   * with nothing to do with the files beside it.
   *
   * Constraint: the name is tested on the path as given. An
   * {@link AccessPath} is lowercased on win32, where no `SKILL.md` would match.
   */
  private folderOf(filePath: string): AccessPath | null {
    const { impl } = this.normalizer.flavor;
    return impl.basename(filePath) === "SKILL.md"
      ? this.normalizer.forPath(impl.dirname(filePath))
      : null;
  }
}
