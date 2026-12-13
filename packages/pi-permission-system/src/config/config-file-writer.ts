import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { applyEdits, type ModificationOptions, modify } from "jsonc-parser";
import {
  OWNER_ONLY_DIRECTORY_MODE,
  OWNER_ONLY_FILE_MODE,
} from "#src/logging/log-file-permissions";
import {
  loadUnifiedConfig,
  parseUnifiedConfigText,
  type UnifiedConfigLoadResult,
  unreadableConfig,
} from "./config-loader";

const TOP_LEVEL_EDIT_OPTIONS: ModificationOptions = {
  getInsertionIndex: () => 0,
  formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
};

/**
 * Where a write may land: the file, and the directory it must resolve inside
 * once every symbolic link on the way is followed (ADR 0016 §4 point 5).
 */
export interface ConfigWriteTarget {
  readonly path: string;
  readonly root: string;
}

/** What became of a request to set values in a config file. */
export type ConfigWriteResult =
  | { kind: "written" }
  /** The file, or the edit, has problems; nothing was written. */
  | { kind: "refused"; issues: readonly string[] }
  /** The write itself failed; the file is as it was. */
  | { kind: "failed"; message: string }
  /** The written file did not read back clean, so the original was put back. */
  | { kind: "restored"; message: string };

/**
 * Read a config file back from disk after a write (ADR 0016 §4 point 6).
 *
 * Uncached on purpose: `ConfigFileReader` caches by mtime stamp, and a write
 * landing on the stamp it last saw would hand back the pre-write parse.
 */
export type ConfigReadBack = (path: string) => UnifiedConfigLoadResult;

/**
 * Set top-level `values` in the config file at `path`, leaving every other
 * key as it is (ADR 0016 §4).
 *
 * The edit is made in the file's text, so comments, key order, and most of
 * the layout survive. A key not yet present is inserted at the top of the
 * object, which spares a later entry's layout and trailing comment; the
 * formatter still re-indents a single-line file or an entry on the `{` line,
 * and a comment on the `{` line ends up trailing the last inserted key.
 *
 * A file that exists but fails to read, parse, or validate is refused rather
 * than overwritten, and so is an edit whose result would not validate or
 * would not read back as exactly the original plus `values`. An absent file
 * is created. A written file that does not read back clean through
 * `readBack` is put back as it was.
 */
export function writeConfigValues(
  target: ConfigWriteTarget,
  values: Readonly<Record<string, unknown>>,
  readBack: ConfigReadBack = loadUnifiedConfig,
): ConfigWriteResult {
  const { path } = target;
  return writeEdit(target, readBack, {
    apply: (text) => setTopLevelValues(text, values),
    verify: (before, after) =>
      isDeepStrictEqual(after, { ...before, ...values })
        ? undefined
        : `Editing '${path}' in place would change content the save does not set (a duplicated key?).`,
  });
}

/** One change to a config file's text, and the check that it did only that. */
interface ConfigEdit {
  /** The edited text; `text` is `""` for a file that does not exist yet. */
  apply(text: string): string;
  /** Why the edited config is not what the edit meant to produce, or `undefined`. */
  verify(
    before: UnifiedConfigLoadResult["config"],
    after: UnifiedConfigLoadResult["config"],
  ): string | undefined;
}

/**
 * The one write pipeline every config edit goes through (ADR 0016 §4): refuse
 * a destination that is a link or resolves outside its root; refuse a file
 * that fails to read, parse, or validate; apply the edit to its text; validate
 * and verify the result; replace the file atomically.
 */
function writeEdit(
  target: ConfigWriteTarget,
  readBack: ConfigReadBack,
  edit: ConfigEdit,
): ConfigWriteResult {
  const misplaced = destinationProblem(target);
  if (misplaced !== undefined) {
    return { kind: "refused", issues: [misplaced] };
  }

  const { path } = target;
  let existing: UnifiedConfigLoadResult = { config: {}, issues: [] };
  let existingText: string | undefined;
  if (existsSync(path)) {
    try {
      existingText = readFileSync(path, "utf-8");
    } catch (error) {
      return { kind: "refused", issues: unreadableConfig(error).issues };
    }
    existing = parseUnifiedConfigText(existingText);
  }
  if (existing.issues.length > 0) {
    return { kind: "refused", issues: existing.issues };
  }

  const candidate =
    existingText === undefined
      ? `${edit.apply("")}\n`
      : edit.apply(existingText);
  const result = parseUnifiedConfigText(candidate);
  if (result.issues.length > 0) {
    return { kind: "refused", issues: result.issues };
  }
  const mismatch = edit.verify(existing.config, result.config);
  if (mismatch !== undefined) {
    return { kind: "refused", issues: [mismatch] };
  }

  const written = replaceFile(path, candidate);
  if (written.kind !== "written") return written;

  const reread = readBack(path);
  if (reread.issues.length === 0) return written;
  return restore(path, existingText, reread.issues);
}

/**
 * Put `path` back as it was before a write that did not read back: the
 * original text, or no file at all when the write created it.
 */
function restore(
  path: string,
  originalText: string | undefined,
  issues: readonly string[],
): ConfigWriteResult {
  const reason = `'${path}' did not read back after the save (${issues.join("; ")})`;
  if (originalText === undefined) {
    try {
      unlinkSync(path);
    } catch (error) {
      return {
        kind: "failed",
        message: `${reason}, and removing it failed: ${messageOf(error)}`,
      };
    }
  } else {
    const replaced = replaceFile(path, originalText);
    if (replaced.kind !== "written") {
      return {
        kind: "failed",
        message: `${reason}, and restoring the original failed: ${replaced.message}`,
      };
    }
  }
  return { kind: "restored", message: `${reason}; the original was restored.` };
}

/**
 * Why `target` may not be written, or `undefined` when it may.
 *
 * A link at the path itself is refused because the atomic rename would
 * replace the link with a regular file, leaving the file it points to as it
 * was. A directory that resolves outside the root is refused because it would
 * carry the write somewhere the target's owner never named. Both sides are
 * resolved, so a root reached through a link (`/var` → `/private/var`) still
 * contains its own files.
 */
function destinationProblem({
  path,
  root,
}: ConfigWriteTarget): string | undefined {
  if (isSymbolicLink(path)) {
    return `'${path}' is a symbolic link; saving would replace the link rather than the file it points to.`;
  }
  const fromRoot = relative(
    resolveExisting(root),
    resolveExisting(dirname(path)),
  );
  const outside =
    fromRoot === ".." ||
    fromRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromRoot);
  return outside ? `'${path}' resolves outside '${root}'.` : undefined;
}

function isSymbolicLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * `path` with every link in its existing part followed: the nearest ancestor
 * that exists is resolved, and the part not created yet is appended as it is.
 */
function resolveExisting(path: string): string {
  const missing: string[] = [];
  let current = path;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return path;
    missing.unshift(basename(current));
    current = parent;
  }
  return join(realpathSync(current), ...missing);
}

/**
 * Set each of `values` at the top level of the JSONC `text`. Keys are applied
 * last to first, each inserted at index 0, so new keys read in the order given.
 */
function setTopLevelValues(
  text: string,
  values: Readonly<Record<string, unknown>>,
): string {
  return Object.entries(values)
    .toReversed()
    .reduce(
      (edited, [key, value]) =>
        applyEdits(
          edited,
          modify(edited, [key], value, TOP_LEVEL_EDIT_OPTIONS),
        ),
      text,
    );
}

/**
 * Replace `path` atomically with an owner-only file: write a uniquely named
 * temporary file created exclusively, flush it to disk, then rename it over
 * the target, so a reader sees the old file or the new one and never a part.
 */
function replaceFile(
  path: string,
  content: string,
): Extract<ConfigWriteResult, { kind: "written" | "failed" }> {
  const tmpPath = `${path}.${randomUUID()}.tmp`;
  let fd: number | undefined;
  try {
    mkdirSync(dirname(path), {
      recursive: true,
      mode: OWNER_ONLY_DIRECTORY_MODE,
    });
    fd = openSync(tmpPath, "wx", OWNER_ONLY_FILE_MODE);
    writeFileSync(fd, content, "utf-8");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmpPath, path);
    return { kind: "written" };
  } catch (error) {
    try {
      if (fd !== undefined) closeSync(fd);
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failures.
    }
    return { kind: "failed", message: messageOf(error) };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
