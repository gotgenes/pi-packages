/**
 * custom-agents.ts — Load user-defined agents from project (.pi/agents/) and global ($PI_CODING_AGENT_DIR/agents/, default ~/.pi/agent/agents/) locations.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { getAgentDir, parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { agentKey } from "#src/config/agent-types";
import { isLockableField, type LockDeclaration } from "#src/config/invocation-config";
import { parseThinkingLevel, thinkingLevelError } from "#src/config/thinking-level";
import { debugLog } from "#src/debug";
import type { AgentConfig, AgentLoadProblem } from "#src/types";

/** Which of the two agent directories a file came from. */
type AgentSource = "project" | "global";

/**
 * Scan for custom agent .md files from multiple locations.
 * Discovery hierarchy (higher priority wins):
 *   1. Project: <cwd>/.pi/agents/*.md
 *   2. Global:  $PI_CODING_AGENT_DIR/agents/*.md (default: ~/.pi/agent/agents/*.md)
 *
 * Project-level agents override global ones with the same name, ignoring case.
 * Any name is allowed — names matching defaults (e.g. "Explore") override them.
 *
 * A file that cannot be loaded is kept as a disabled agent carrying its `loadProblem`,
 * and takes part in overriding as any other file does.
 *
 * The map is keyed by `agentKey`; each config's `name` keeps its file's spelling.
 */
export function loadCustomAgents(cwd: string): Map<string, AgentConfig> {
  const globalDir = join(getAgentDir(), "agents");
  const projectDir = join(cwd, ".pi", "agents");

  const agents = new Map<string, AgentConfig>();
  loadFromDir(globalDir, agents, "global");   // lower priority
  loadFromDir(projectDir, agents, "project");  // higher priority (overwrites)
  return agents;
}

/** Load agent configs from a directory into the map. */
function loadFromDir(dir: string, agents: Map<string, AgentConfig>, source: AgentSource): void {
  if (!existsSync(dir)) return;

  let files: string[];
  try {
    files = readdirSync(dir).filter(f => f.endsWith(".md"));
  } catch (err) {
    debugLog("readdirSync agents dir", err);
    return;
  }

  for (const file of files) {
    const name = basename(file, ".md");
    agents.set(agentKey(name), loadAgentFile(join(dir, file), name, source));
  }
}

/**
 * Load one agent file, or the entry that stands in for it when it cannot be loaded.
 *
 * Constraint: a broken file keeps its name. A name no agent answers to runs as
 * general-purpose with every built-in tool, so dropping the file would give its
 * callers more access than its author wrote.
 */
function loadAgentFile(path: string, name: string, source: AgentSource): AgentConfig {
  try {
    return parseAgentFile(name, readFileSync(path, "utf-8"), source);
  } catch (err) {
    const reason = (err instanceof Error ? err.message : String(err)).trim();
    return brokenAgent(name, source, { path, reason });
  }
}

/** A disabled agent with no tools and no prompt, holding its name until the file is fixed. */
function brokenAgent(name: string, source: AgentSource, loadProblem: AgentLoadProblem): AgentConfig {
  return {
    name,
    description: name,
    toolNames: [],
    systemPrompt: "",
    promptMode: "append",
    enabled: false,
    source,
    loadProblem,
  };
}

/** Read an agent's configuration from the text of its file. Throws when its frontmatter cannot be read as one. */
function parseAgentFile(name: string, content: string, source: AgentSource): AgentConfig {
  const problem = delimiterProblem(content);
  if (problem !== undefined) throw new Error(problem);
  const { frontmatter: fm, body } = parseFrontmatter(content);
  if (!isMapping(fm)) throw new Error("the frontmatter must be a YAML mapping");
  return {
    name,
    displayName: str(fm.display_name),
    description: str(fm.description) ?? name,
    toolNames: listField(fm.tools),
    model: str(fm.model),
    thinking: thinkingLevel(fm.thinking, name),
    maxTurns: nonNegativeInt(fm.max_turns),
    systemPrompt: body.trim(),
    promptMode: fm.prompt_mode === "replace" ? "replace" : "append",
    inheritContext: fm.inherit_context != null ? fm.inherit_context === true : undefined,
    runInBackground: fm.run_in_background != null ? fm.run_in_background === true : undefined,
    locked: lockDeclaration(fm.locked, name),
    enabled: fm.enabled !== false,  // default true; explicitly false disables
    source,
  };
}

/**
 * What is wrong with the `---` lines around a file's frontmatter, or undefined
 * when Pi reads the block the author wrote, or there is none.
 *
 * Constraint: this finds the block as Pi's `parseFrontmatter` does. Pi reads a
 * block that is unclosed, or does not start the file, as no frontmatter at all,
 * and returns the same empty object for a closed, empty one, so its result
 * cannot tell them apart. It also drops the character after the opening `---`,
 * which costs a key written there its first letter, and closes the block at the
 * first line that starts with `---`, so the fields below a divider such as
 * `--- # tools` become prompt text.
 *
 * An opening `----` is refused although Pi reads it correctly: with a key after
 * it, one stray character would lose that key.
 */
function delimiterProblem(content: string): string | undefined {
  const text = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/^[\s\p{Cf}]+---/u.test(text)) return "the frontmatter's opening '---' must be the very start of the file";
  if (/^---\S/.test(text)) return "the frontmatter's opening '---' must be on a line of its own";
  if (!text.startsWith("---")) return undefined;
  const close = text.indexOf("\n---", 3);
  if (close === -1) return "the frontmatter opened with '---' has no closing '---'";
  const [closingLine] = text.slice(close + 1).split("\n", 1);
  return closingLine.trim() === "---" ? undefined : "the frontmatter's closing '---' must be on a line of its own";
}

/**
 * Pi types frontmatter as a mapping, but returns whatever root the YAML has. A
 * tagged root (`!!omap`, `!!set`, `!!binary`) is an object that holds no fields.
 */
function isMapping(frontmatter: unknown): boolean {
  return (
    typeof frontmatter === "object" &&
    frontmatter !== null &&
    Object.getPrototypeOf(frontmatter) === Object.prototype
  );
}

// ---- Field parsers ----
// All follow the same convention: omitted → undefined, "none"/empty → nothing, value → exact.

/** Extract a string or undefined. */
function str(val: unknown): string | undefined {
  return typeof val === "string" ? val : undefined;
}

/**
 * Parse the `locked:` key into a lock declaration, or undefined when it claims nothing.
 *
 * `true` is the whole-file form; anything else parses as a field list, so both YAML
 * spellings `tools:` accepts work here too. An entry naming no lockable field is
 * dropped rather than failing the agent's load.
 */
function lockDeclaration(val: unknown, agentName: string): LockDeclaration | undefined {
  if (typeof val === "boolean") return val ? true : undefined;

  const entries = parseListField(val);
  if (entries === undefined) return undefined;

  const fields = entries.filter(isLockableField);
  const unknownEntries = entries.filter((entry) => !isLockableField(entry));
  if (unknownEntries.length > 0) {
    debugLog(`agent ${agentName} frontmatter locked`, `unknown fields: ${unknownEntries.join(", ")}`);
  }
  return fields.length > 0 ? fields : undefined;
}

/**
 * Extract a thinking level, dropping an unrecognized one.
 *
 * Passing it through would not surface as an error: Pi clamps a level missing from
 * its own table down to `off`, silently disabling thinking for an agent whose author
 * asked for more of it. Inheriting the parent's level is the safer miss (Refs #834).
 */
function thinkingLevel(val: unknown, agentName: string): AgentConfig["thinking"] {
  const level = parseThinkingLevel(val);
  if (val != null && level === undefined) {
    debugLog(`agent ${agentName} frontmatter thinking`, thinkingLevelError(val));
  }
  return level;
}

/** Extract a non-negative integer or undefined. 0 means unlimited for max_turns. */
function nonNegativeInt(val: unknown): number | undefined {
  return typeof val === "number" && val >= 0 ? val : undefined;
}

/**
 * Parse a raw list field into items, or undefined if absent/empty/"none".
 *
 * Frontmatter is YAML, so a list field is written either as a comma-separated
 * scalar (`tools: read, grep`) or as a sequence (`tools: [read, grep]`). Both
 * are supported: a sequence keeps its entries intact, while a scalar is split
 * on commas.
 */
function parseListField(val: unknown): string[] | undefined {
  if (val === undefined || val === null) return undefined;
  const items = Array.isArray(val)
    ? val.map(entry => String(entry).trim()).filter(Boolean)
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- val is already narrowed past null/undefined; String() is the intended coercion here
    : String(val).trim().split(",").map(entry => entry.trim()).filter(Boolean);
  if (items.length === 0) return undefined;
  return items.length === 1 && items[0] === "none" ? undefined : items;
}

/**
 * Parse a list field, keeping one its author left out distinct from an empty one.
 * omitted → undefined; "none"/empty → []; otherwise → listed items.
 */
function listField(val: unknown): string[] | undefined {
  if (val === undefined || val === null) return undefined;
  return parseListField(val) ?? [];
}
