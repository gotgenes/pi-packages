import type { DeepReadonly } from "#src/types";
import type {
  CommandEffectsConfig,
  CommandEffectsEntry,
} from "./config-schema";

/**
 * Which user config file a `commandEffects` declaration came from: a scope's
 * `config.json`, or the machine-local `config.local.json` beside it.
 *
 * Agent frontmatter is not a `commandEffects` channel (ADR 0013 §7, §9), so
 * there is no agent value: a subagent declaring its own tools read-only would
 * be self-granted relief.
 */
export type DeclarationScope =
  | "global"
  | "global-local"
  | "project"
  | "project-local";

/**
 * One declared command, stamped with the scope that declared it.
 *
 * Constraint: see constraints.md, "Every view of a parsed config is read-only".
 */
export interface DeclaredCommandEffect {
  readonly scope: DeclarationScope;
  /** The config file's entry, shared by reference with the cached parse. */
  readonly entry: DeepReadonly<CommandEffectsEntry>;
}

/**
 * Every declared command after the scopes are merged, keyed by the command's
 * bare basename.
 *
 * Constraint: the scope is load provenance rather than a config value, so it is
 * held beside the runtime config and never on it. The review log's blame names
 * it, so a surprising allow is auditable to the file that granted it (ADR 0013
 * §7, "provenance is logged").
 */
export type DeclaredCommandEffects = Readonly<
  Record<string, DeclaredCommandEffect>
>;

/** No declarations: the core and syntax are the only effect sources. */
export const NO_DECLARED_COMMAND_EFFECTS: DeclaredCommandEffects = {};

/**
 * Overlay one config layer's `commandEffects` onto the declarations so far,
 * stamping each entry with `scope`.
 *
 * Constraint: shallow by command key, on the `shellTools` precedent. A later
 * layer's entry replaces a colliding command whole, and never drops a command
 * only an earlier layer declares (a dropped declaration is a silent change in
 * what asks). An absent layer contributes nothing.
 */
export function foldDeclaredCommandEffects(
  base: DeclaredCommandEffects,
  layer: DeepReadonly<CommandEffectsConfig> | undefined,
  scope: DeclarationScope,
): DeclaredCommandEffects {
  if (layer === undefined) return base;
  const stamped = Object.fromEntries(
    Object.entries(layer).map(([command, entry]) => [
      command,
      { scope, entry },
    ]),
  );
  return { ...base, ...stamped };
}

/**
 * Report the declarations the pure-reader core shadows, or `undefined` when
 * none is.
 *
 * The core answers first and its answer stands, retraction included (ADR 0013
 * §7), so a declaration keyed by a core word is never read. Saying so at load
 * keeps it from being a silent no-op. Constraint: `coreWords` is injected
 * because this layer may not import the bash analysis that owns the roster.
 *
 * Pure, following `detectPermissiveBashFallback`: the caller owns pushing the
 * message onto the issue list.
 */
export function detectShadowedCommandEffects(
  declared: DeclaredCommandEffects,
  coreWords: ReadonlySet<string>,
): string | undefined {
  const shadowed = declaredAmong(declared, coreWords);
  if (shadowed.length === 0) return undefined;

  const names = quotedList(shadowed);
  return shadowed.length === 1
    ? `commandEffects declares ${names}, a pure-reader core command. The core decides its effects, so the declaration is ignored; remove it.`
    : `commandEffects declares ${names}, pure-reader core commands. The core decides their effects, so the declarations are ignored; remove them.`;
}

/**
 * Report the declarations keyed by a wrapper (`xargs`, `sudo`, `env`, `time`,
 * a shell, …), or `undefined` when none is.
 *
 * A wrapper's arguments carry the command it runs, so a declaration for one
 * would describe the inner command's operands; the bash analysis therefore
 * never reads it (ADR 0013 §11), and saying so at load keeps that from being
 * a silent no-op. `wrapperWords` is injected for the same reason `coreWords`
 * is.
 *
 * Constraint: see constraints.md, "No declaration describes a wrapper command".
 */
export function detectWrapperCommandEffects(
  declared: DeclaredCommandEffects,
  wrapperWords: ReadonlySet<string>,
): string | undefined {
  const wrappers = declaredAmong(declared, wrapperWords);
  if (wrappers.length === 0) return undefined;

  const names = quotedList(wrappers);
  return wrappers.length === 1
    ? `commandEffects declares ${names}, a wrapper. A declaration describes a command's own arguments, never the command a wrapper runs, so it is ignored; remove it.`
    : `commandEffects declares ${names}, wrappers. A declaration describes a command's own arguments, never the command a wrapper runs, so they are ignored; remove them.`;
}

/** The declared commands that are members of `words`, sorted. */
function declaredAmong(
  declared: DeclaredCommandEffects,
  words: ReadonlySet<string>,
): string[] {
  return Object.keys(declared)
    .filter((command) => words.has(command))
    .sort();
}

function quotedList(commands: readonly string[]): string {
  return commands.map((command) => `'${command}'`).join(" and ");
}
