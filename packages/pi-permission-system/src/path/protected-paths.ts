import type { AccessPath } from "#src/access-intent/access-path";
import type { PathNormalizer } from "./path-normalizer";

/** One labelled root: a directory, protecting itself and below, or a file. */
interface LabelledRoot<K extends string> {
  /** Absolute. */
  readonly path: string;
  readonly kind: K;
}

/**
 * The roots an access must not reach unprompted, each with a label naming
 * what it protects.
 *
 * Generic over the label so this module, which holds only the path language,
 * names no policy concept: the caller decides what a kind means.
 *
 * Containment is tested twice, lexical against lexical and canonical against
 * canonical, so a path typed through a symlink into a root is caught by its
 * resolved form. Each root is built through the normalizer at the call rather
 * than at construction, so a root created or replaced by a symlink mid-session
 * is canonicalized as it stands when checked (the precedent is
 * `isPiInfrastructureRead`).
 *
 * Both sides are case-folded on every platform, not only win32: a
 * case-insensitive volume (macOS's default) opens `Config.JSON` as
 * `config.json`, and canonicalization keeps a not-yet-existing name as typed,
 * so a case-sensitive comparison would let an agent create a protected file
 * under another spelling. On a case-sensitive volume the fold costs only a
 * prompt for a path that differs from a root in case alone.
 */
export class ProtectedPaths<K extends string> {
  constructor(
    private readonly normalizer: PathNormalizer,
    private readonly roots: readonly LabelledRoot<K>[],
  ) {}

  /**
   * The kind of the first root that contains `target` (the root itself or
   * anything below it), or `undefined` when none does.
   *
   * A target with no absolute form (a literal-only token after a non-literal
   * `cd`) is contained by nothing: its relative spelling names no fixed
   * location.
   */
  kindOf(target: AccessPath): K | undefined {
    if (!this.normalizer.isAbsolute(target.value())) return undefined;
    const lexical = foldCase(target.value());
    const canonical = foldCase(target.boundaryValue());
    return this.roots.find(({ path }) => {
      const root = this.normalizer.forPath(path);
      return (
        this.normalizer.isWithinDirectory(lexical, foldCase(root.value())) ||
        this.normalizer.isWithinDirectory(
          canonical,
          foldCase(root.boundaryValue()),
        )
      );
    })?.kind;
  }
}

function foldCase(value: string): string {
  return value.toLowerCase();
}
