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
import {
  applyEdits,
  type ModificationOptions,
  modify,
  parse,
} from "jsonc-parser";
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
import type { PermissionState } from "./config-schema";

const TOP_LEVEL_EDIT_OPTIONS: ModificationOptions = {
  getInsertionIndex: () => 0,
  formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
};

/** A rule is appended, `modify`'s default, so it lands last in its map. */
const RULE_EDIT_OPTIONS: ModificationOptions = {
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
  /** The destination is a link, or resolves outside its root; nothing was written. */
  | { kind: "misplaced"; message: string }
  /** The file, or the edit, has problems; nothing was written. */
  | { kind: "refused"; issues: readonly string[] }
  /** The write itself failed; the file is as it was. */
  | { kind: "failed"; message: string }
  /** The written file did not read back clean, so the original was put back. */
  | { kind: "restored"; message: string };

/**
 * Read a config file back from disk after a write (ADR 0016 §4 point 6).
 *
 * Constraint: uncached. `ConfigFileReader` caches by mtime stamp, and a write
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
 * than overwritten. Constraint: an edit whose result would not validate or
 * would not read back as exactly the original plus `values` is refused too. An
 * absent file is created. A written file that does not read back clean through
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

/** One permission rule a save writes: `permission.<surface>.<pattern>`. */
export interface ConfigRule {
  readonly surface: string;
  readonly pattern: string;
  readonly action: "allow" | "deny";
}

/** A rule as it would land, with the action it replaces when that differs. */
export interface ConfigRulePreview extends ConfigRule {
  readonly replaces?: PermissionState;
}

/** What a save of rules would do to a file, or why it would be refused. */
export type ConfigRulePreviewResult =
  | { kind: "ready"; rules: readonly ConfigRulePreview[] }
  | { kind: "misplaced"; message: string }
  | { kind: "refused"; issues: readonly string[] };

/**
 * Write each rule as the last entry of its surface map in the config file at
 * `target`, leaving every other key as it is (ADR 0016 §4).
 *
 * Constraint: a key the file already holds is removed and re-added, so the
 * saved rule is last in its map and last-match-wins gives it the final say in
 * that file; a surface written as one action (`"bash": "ask"`) is first
 * expanded to the map it means (`{ "*": "ask" }`). A repeated rule is written
 * once. The same refusals, read-back, and restore as {@link writeConfigValues}
 * apply.
 */
export function writeConfigRules(
  target: ConfigWriteTarget,
  rules: readonly ConfigRule[],
  readBack: ConfigReadBack = loadUnifiedConfig,
): ConfigWriteResult {
  const unique = distinctRules(rules);
  return writeEdit(target, readBack, {
    apply: (text) => unique.reduce(setLastRule, text),
    verify: (before, after) =>
      rulesLandedLast(before, after, unique)
        ? undefined
        : `Editing '${target.path}' in place would not leave each saved rule last in its surface (a duplicated key?).`,
  });
}

/**
 * What {@link writeConfigRules} would write, read without writing: each rule
 * with the action the file holds today for that exact surface and pattern,
 * when it differs (ADR 0016 §4 point 7). Misplaced or refused exactly when the
 * write would be before editing: a misplaced destination or an invalid file.
 */
export function previewConfigRules(
  target: ConfigWriteTarget,
  rules: readonly ConfigRule[],
): ConfigRulePreviewResult {
  const existing = readWritable(target);
  if (existing.kind !== "ready") return existing;
  return {
    kind: "ready",
    rules: distinctRules(rules).map((rule) => {
      const current = actionAt(existing.config, rule);
      return current === undefined || current === rule.action
        ? rule
        : { ...rule, replaces: current };
    }),
  };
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
 * Constraint: the one write pipeline every config edit goes through (ADR 0016
 * §4): refuse a destination that is a link or resolves outside its root; refuse
 * a file that fails to read, parse, or validate; apply the edit to its text;
 * validate and verify the result; replace the file atomically.
 */
function writeEdit(
  target: ConfigWriteTarget,
  readBack: ConfigReadBack,
  edit: ConfigEdit,
): ConfigWriteResult {
  const existing = readWritable(target);
  if (existing.kind !== "ready") return existing;

  const { path } = target;
  const existingText = existing.text;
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

/** A file a write may edit, or why it may not be. */
type WritableFile =
  | {
      kind: "ready";
      /** The file's text, or `undefined` when it does not exist yet. */
      text: string | undefined;
      config: UnifiedConfigLoadResult["config"];
    }
  | { kind: "misplaced"; message: string }
  | { kind: "refused"; issues: readonly string[] };

/**
 * Read the file at `target` for editing, refusing a misplaced destination.
 * Constraint: a file that exists but fails to read, parse, or validate is
 * refused rather than overwritten.
 */
function readWritable(target: ConfigWriteTarget): WritableFile {
  const misplaced = destinationProblem(target);
  if (misplaced !== undefined) {
    return { kind: "misplaced", message: misplaced };
  }
  const { path } = target;
  if (!existsSync(path)) {
    return { kind: "ready", text: undefined, config: {} };
  }
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch (error) {
    return { kind: "refused", issues: unreadableConfig(error).issues };
  }
  const parsed = parseUnifiedConfigText(text);
  return parsed.issues.length > 0
    ? { kind: "refused", issues: parsed.issues }
    : { kind: "ready", text, config: parsed.config };
}

/**
 * Constraint: put `path` back as it was before a write that did not read back:
 * the original text, or no file at all when the write created it.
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
 * Constraint: a link at the path itself is refused, because the atomic rename
 * would replace the link with a regular file, leaving the file it points to as
 * it was. Constraint: a directory that resolves outside the root is refused,
 * because it would carry the write somewhere the target's owner never named.
 * Constraint: both sides are resolved, so a root reached through a link (`/var`
 * → `/private/var`) still contains its own files.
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

/** `rules` without a repeated surface and pattern, first occurrence kept. */
function distinctRules(rules: readonly ConfigRule[]): readonly ConfigRule[] {
  const seen = new Set<string>();
  return rules.filter((rule) => {
    const key = JSON.stringify([rule.surface, rule.pattern]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Write `rule` into the JSONC `text` as the last entry of its surface map:
 * expand a surface written as one action, remove the key if present, then
 * append it (`modify`'s default insertion).
 */
function setLastRule(text: string, rule: ConfigRule): string {
  const surfacePath = ["permission", rule.surface];
  const rulePath = [...surfacePath, rule.pattern];
  let edited = text;
  const surface = surfaceValueIn(edited, rule.surface);
  if (typeof surface === "string") {
    edited = applyRuleEdit(edited, surfacePath, { "*": surface });
  }
  if (patternKeysIn(edited, rule.surface).includes(rule.pattern)) {
    edited = applyRuleEdit(edited, rulePath, undefined);
  }
  return applyRuleEdit(edited, rulePath, rule.action);
}

function applyRuleEdit(
  text: string,
  path: readonly string[],
  value: unknown,
): string {
  return applyEdits(text, modify(text, [...path], value, RULE_EDIT_OPTIONS));
}

/** The raw value of `permission.<surface>` in the JSONC `text`. */
function surfaceValueIn(text: string, surface: string): unknown {
  const root: unknown = parseJsonc(text);
  if (!isRecord(root) || !isRecord(root.permission)) return undefined;
  return root.permission[surface];
}

/** The pattern keys of `permission.<surface>` in the JSONC `text`, in order. */
function patternKeysIn(text: string, surface: string): readonly string[] {
  const value = surfaceValueIn(text, surface);
  return isRecord(value) ? Object.keys(value) : [];
}

/**
 * Whether `after` is `before` with `rules` applied, and each surface's saved
 * rules are the last keys of its map, in save order. Constraint: key order is
 * checked separately, because deep equality ignores it.
 */
function rulesLandedLast(
  before: UnifiedConfigLoadResult["config"],
  after: UnifiedConfigLoadResult["config"],
  rules: readonly ConfigRule[],
): boolean {
  const permission: Record<string, unknown> = isRecord(before.permission)
    ? { ...before.permission }
    : {};
  for (const rule of rules) {
    const surface = permission[rule.surface];
    const map = isRecord(surface)
      ? surface
      : typeof surface === "string"
        ? { "*": surface }
        : {};
    permission[rule.surface] = { ...map, [rule.pattern]: rule.action };
  }
  if (!isDeepStrictEqual(after, { ...before, permission })) return false;

  const afterPermission = isRecord(after.permission) ? after.permission : {};
  return [...Map.groupBy(rules, (rule) => rule.surface)].every(
    ([surface, saved]) => {
      const map = afterPermission[surface];
      const keys = isRecord(map) ? Object.keys(map) : [];
      return isDeepStrictEqual(
        keys.slice(-saved.length),
        saved.map((rule) => rule.pattern),
      );
    },
  );
}

/**
 * The action `config` holds for exactly `rule`'s surface and pattern: a
 * surface written as one action holds it for `*`, and a deny written with a
 * reason holds `deny`.
 */
function actionAt(
  config: UnifiedConfigLoadResult["config"],
  rule: ConfigRule,
): PermissionState | undefined {
  const surface = config.permission?.[rule.surface];
  if (typeof surface === "string") {
    return rule.pattern === "*" ? surface : undefined;
  }
  const value = surface?.[rule.pattern];
  return typeof value === "string" ? value : value?.action;
}

function parseJsonc(text: string): unknown {
  return parse(text, undefined, { allowTrailingComma: true });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Replace `path` with `content`. Constraint: the replacement is atomic. Write a
 * uniquely named temporary file created exclusively, flush it to disk, then
 * rename it over the target, so a reader sees the old file or the new one and
 * never a part. Constraint: the new file is owner-only, whatever mode the
 * replaced one had.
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
