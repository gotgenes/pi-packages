import { canonicalizePath } from "#src/path/canonicalize-path";
import { expandHomePath } from "#src/path/expand-home";
import type { PathFlavor } from "#src/path/path-flavor";

/**
 * Representation derivation backing {@link AccessPath}: turn an accessed path
 * into the lexical / canonical / policy-value forms the resolver matches
 * against rules. Pure (no filesystem access except `canonicalizePath`'s
 * best-effort resolution of symlinks and the on-disk spelling); the platform's
 * path semantics arrive as an
 * injected {@link PathFlavor}, never read ambiently.
 */
export function normalizePathForComparison(
  pathValue: string,
  base: string,
  flavor: PathFlavor,
): string {
  const cleaned = normalizePathPolicyLiteral(pathValue);
  return cleaned ? flavor.comparable(cleaned, base) : "";
}

export interface PathPolicyValueOptions {
  /**
   * Current Pi working directory. When provided, returned values include a
   * project-relative alias for paths that resolve inside this directory.
   */
  cwd?: string;
  /**
   * Directory used to resolve `pathValue` into an absolute policy value.
   * Defaults to `cwd`. Bash uses this for tokens seen after a literal `cd`.
   */
  resolveBase?: string;
}

/**
 * Normalize a single path-like lookup value without resolving it against CWD.
 *
 * Preserves compatibility with existing relative path rules (`src/*`, `*.env`)
 * while applying the lexical cleanup {@link normalizePathForComparison} shares:
 * trim, strip simple wrapping quotes, strip the OpenCode-style leading `@`, and
 * expand `~` / `$HOME`.
 *
 * Constraint: see constraints.md, "A value's producer spells the home directory".
 */
export function normalizePathPolicyLiteral(pathValue: string): string {
  const trimmed = pathValue.trim().replace(/^['"]|['"]$/g, "");
  if (!trimmed) return "";
  const unprefixed = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
  return expandHomePath(unprefixed);
}

/**
 * Return equivalent lookup values for path-policy matching.
 *
 * The first value is the cwd/effective-base normalized absolute path when a
 * base is available. The later values are the project-relative form and the
 * typed form, so existing rules like `src/*` and `*.env` continue to match.
 *
 * Constraint: the typed form has its `..` segments resolved, so an allow on
 * `/tmp/*` does not cover `/tmp/../etc/passwd`. It is resolved rather than
 * dropped, because for a relative path outside the cwd it is the only form a
 * deny on `../other/*` can match.
 */
export function getPathPolicyValues(
  pathValue: string,
  options: PathPolicyValueOptions,
  flavor: PathFlavor,
): string[] {
  const literal = normalizePathPolicyLiteral(pathValue);
  if (!literal) return [];
  if (literal === "*") return ["*"];

  return [
    ...new Set([
      ...getAbsolutePathPolicyValues(pathValue, options, flavor),
      flavor.resolveParentSegments(literal),
    ]),
  ];
}

function getAbsolutePathPolicyValues(
  pathValue: string,
  options: PathPolicyValueOptions,
  flavor: PathFlavor,
): string[] {
  const resolveBase = options.resolveBase ?? options.cwd;
  if (!resolveBase) return [];

  const absolute = normalizePathForComparison(pathValue, resolveBase, flavor);
  if (!absolute) return [];

  return [
    absolute,
    ...(options.cwd
      ? cwdRelativePolicyValues(absolute, options.cwd, flavor)
      : []),
  ];
}

/**
 * The project-relative alias of an already-absolute comparison value: `[rel]`
 * when `absolute` lies strictly inside `cwd`, otherwise `[]`. Lets a relative
 * rule (`src/*`) match a path however it was spelled.
 */
export function cwdRelativePolicyValues(
  absolute: string,
  cwd: string,
  flavor: PathFlavor,
): string[] {
  const normalizedCwd = normalizePathForComparison(cwd, cwd, flavor);
  if (!normalizedCwd) return [];
  if (absolute !== normalizedCwd && !flavor.isWithin(absolute, normalizedCwd)) {
    return [];
  }

  const relativeValue = flavor.impl.relative(normalizedCwd, absolute);
  return relativeValue ? [relativeValue] : [];
}

/**
 * Like {@link normalizePathForComparison} but also resolves symlinks and, on
 * POSIX, the spelling the filesystem stores, via `canonicalizePath`
 * (best-effort). Use this for containment decisions where the OS-followed path
 * matters, not for pattern matching.
 */
export function canonicalNormalizePathForComparison(
  pathValue: string,
  base: string,
  flavor: PathFlavor,
): string {
  const lexical = normalizePathForComparison(pathValue, base, flavor);
  if (!lexical) return "";
  return flavor.fold(canonicalizePath(lexical, flavor));
}
