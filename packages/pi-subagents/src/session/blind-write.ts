/**
 * blind-write.ts — refuse an agent that can write files it cannot read.
 *
 * An extension may turn off Pi's file and shell tools in favor of its own, which
 * an agent holds only if it names them. An agent that loses its readers that way
 * and keeps `edit` or `write` overwrites files it was asked to look at.
 */

/** Pi's tools that change a file. */
const WRITERS: ReadonlySet<string> = new Set(["edit", "write"]);

/**
 * Pi's tools that do not show a file: the writers, those that list or match, and
 * the two that only reach other tools, which are judged by their own names.
 *
 * Constraint: a tool absent from this set counts as a reader, because nothing
 * here can tell what an extension's tool does.
 */
const NON_READERS: ReadonlySet<string> = new Set([
  ...WRITERS,
  "grep",
  "find",
  "ls",
  "codemode",
  "tool_search",
]);

/**
 * Why an agent must not run, when it asked for a tool that can read files, holds
 * none, and can still write them. Undefined when it may run.
 */
export function blindWriteRefusal(
  agent: string,
  asked: readonly string[],
  held: readonly string[],
): string | undefined {
  if (!asked.some(mayRead) || held.some(mayRead)) return undefined;
  if (!held.some((name) => WRITERS.has(name))) return undefined;

  const missing = asked.filter((name) => !held.includes(name));
  return (
    `Agent "${agent}" was not run: it can write files but cannot read them. ` +
    `It asked for ${missing.join(", ")}, which its session does not provide. ` +
    "If an extension replaces those tools, name the replacements in the `tools:` list of the agent's file."
  );
}

function mayRead(name: string): boolean {
  return !NON_READERS.has(name);
}
