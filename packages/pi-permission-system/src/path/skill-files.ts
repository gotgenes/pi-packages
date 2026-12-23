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
   * An exact file match owns the path, else the longest containing folder, so
   * a skill nested in another keeps its own files.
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
      const folder = this.folderOf(filePath).value();
      if (!folder || !this.normalizer.isWithinDirectory(target, folder)) {
        continue;
      }
      if (!owner || folder.length > owner.folder.length) {
        owner = { name, folder };
      }
    }
    return owner ? [owner.name] : [];
  }

  private folderOf(filePath: string): AccessPath {
    return this.normalizer.forPath(
      this.normalizer.flavor.impl.dirname(filePath),
    );
  }
}
