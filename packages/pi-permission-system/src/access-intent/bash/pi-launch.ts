/**
 * Whether a bash command unit launches Pi with a flag that relaxes policy
 * (ADR 0016 §9): the fact that makes an agent's relaxed launch a
 * self-protected ask.
 *
 * Read off the unit's words, never its text, so a quoted flag (`pi
 * "--auto-approve"`) reaches the check as bash hands it to Pi.
 */

import { RELAXING_LAUNCH_FLAGS } from "#src/config/launch-flags";
import type { CommandWord } from "./wrapper-analysis";

/**
 * The program names, matched on a word's basename with any `@<version>`
 * suffix dropped, that start Pi: its `pi` bin, and its package as `npx` or
 * `pnpm dlx` name it (`@earendil-works/pi-coding-agent@1.6.1`).
 */
const PI_PROGRAMS: readonly string[] = ["pi", "pi-coding-agent"];

/**
 * Pi's own flags that stop it loading discovered and built-in extensions, this
 * one included, so unless an explicit `-e` names it again the process they
 * start runs with no permission gate. Pi matches each exactly (`args.js`),
 * with no `=<value>` form.
 */
const EXTENSION_DISABLING_FLAGS: readonly string[] = ["--no-extensions", "-ne"];

/**
 * True when some word names Pi and a later word may be a relaxing flag.
 *
 * Constraint: any later word counts, not only the one after the program name,
 * so a flag behind other arguments (`pi -p hi --auto-approve`) is covered.
 *
 * Constraint: the program name counts at any position, so a launcher
 * (`pnpm exec pi`, `npx pi`, `env pi`) is covered without a list of launchers.
 *
 * A flag word is one of this extension's flags as `--<flag>` or
 * `--<flag>=<anything>`, since Pi sets a boolean extension flag `true` for
 * either, or one of Pi's extension-disabling flags.
 *
 * Constraint: a computed word that may lead with a dash (`pi $FLAGS`) counts
 * too. What it expands to is decided only at run time, so the fact fails
 * closed.
 */
export function launchesRelaxedPi(words: readonly CommandWord[]): boolean {
  const start = words.findIndex(({ value }) =>
    PI_PROGRAMS.includes(programNameOf(value)),
  );
  if (start === -1) return false;
  return words.slice(start + 1).some(mayBeRelaxingFlag);
}

/** Constraint: see constraints.md, "Every launch flag comes from one list". */
function mayBeRelaxingFlag(word: CommandWord): boolean {
  if (word.computed) return word.mayLeadWithDash;
  return (
    EXTENSION_DISABLING_FLAGS.includes(word.value) ||
    RELAXING_LAUNCH_FLAGS.some(
      (flag) =>
        word.value === `--${flag}` || word.value.startsWith(`--${flag}=`),
    )
  );
}

/**
 * The last segment of a word naming a program, on either separator, without
 * a package spec's `@<version>` suffix.
 */
function programNameOf(value: string): string {
  const base = value.slice(
    Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\")) + 1,
  );
  const version = base.indexOf("@", 1);
  return version === -1 ? base : base.slice(0, version);
}
