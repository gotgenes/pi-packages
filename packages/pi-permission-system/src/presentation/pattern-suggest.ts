import {
  prefix,
  stripBashCommentLines,
} from "#src/access-intent/bash/bash-arity";
import { sessionCommandIndex } from "#src/access-intent/bash/wrapper-analysis";
import {
  type CapabilityDirection,
  PATH_BEARING_TOOLS,
  surfaceFamilyMembers,
  surfaceFamilyOf,
} from "#src/access-intent/path-surfaces";
import {
  type ApprovalGrant,
  type CoveredDeniesByWidth,
  grantTargets,
} from "#src/session/approval-grant";

/** The suggestion returned for a "Yes, for this session" dialog option. */
export interface SessionApprovalSuggestion {
  /** The permission surface this approval applies to. */
  surface: string;
  /** The wildcard pattern to store as a session rule. */
  pattern: string;
  /** Human-readable label for the "for session" dialog option. */
  label: string;
}

/**
 * Suggest a bash session-approval pattern from a command string.
 *
 * Uses the arity table (`src/bash-arity.ts`) to identify the semantically
 * meaningful prefix tokens for the command, then produces a wildcard pattern:
 *
 * - Single bare token (no args): exact command (`ls`).
 * - Arity prefix covers all tokens: trailing wildcard (`npm run build*`).
 * - Arity prefix shorter than token list: space + wildcard (`git checkout *`).
 * - Unknown command: first token + space wildcard (`mytool *`).
 * - Recognized wrapper: its words, then the inner command's arity prefix,
 *   then a space wildcard (`sudo -u root nohup mytool *`).
 * - Constraint: a wrapper whose inner command cannot be proven yields the exact
 *   command, with no wildcard (`watch mytool x`), since a wildcard there would
 *   grant commands the human was never shown.
 */
export function suggestBashPattern(command: string): string {
  const stripped = exactBashCommand(command);
  if (!stripped) return "";
  const tokens = stripped.split(/\s+/);
  if (tokens.length === 1) return stripped;
  // A wrapper's words are split only where bash splits them: `\s` also splits
  // on a non-breaking space or `\r`, which would read `rm<NBSP>-rf` as `rm`.
  const words = stripped.split(BASH_BLANKS);
  const commandIndex = sessionCommandIndex(words);
  if (commandIndex === null) return stripped;
  if (commandIndex > 0) return wrappedPattern(words, commandIndex);
  const meaningful = prefix(tokens);
  if (meaningful.length >= tokens.length) {
    return `${stripped}*`;
  }
  return `${meaningful.join(" ")} *`;
}

/**
 * The command as the matcher sees it: trimmed, with leading shell comment
 * lines stripped, so a suggestion reads the actual command rather than a
 * `# description` prefix agents often prepend. Empty when nothing is left.
 */
function exactBashCommand(command: string): string {
  const trimmed = command.trim();
  return trimmed ? stripBashCommentLines(trimmed) : "";
}

/** The blanks bash splits a command's words on. */
const BASH_BLANKS = /[ \t\n]+/;

/**
 * The wrapper words kept literally, then the inner command's arity prefix.
 *
 * Constraint: the wildcard always follows a space, even when the arity prefix
 * covers every token, so approving `nohup mytool` never approves
 * `nohup mytool-other`; the matcher treats a trailing space and wildcard as
 * optional, so the bare command is still covered.
 */
function wrappedPattern(
  tokens: readonly string[],
  commandIndex: number,
): string {
  const meaningful = [
    ...tokens.slice(0, commandIndex),
    ...prefix(tokens.slice(commandIndex)),
  ];
  return `${meaningful.join(" ")} *`;
}

/**
 * Suggest an MCP session-approval pattern from a resolved target string.
 *
 * - Qualified target (`server:tool`) → `server:*`
 * - Munged target (`server_tool`) → `server_*`
 * - Bare target (no separator) → `*`
 */
export function suggestMcpPattern(target: string): string {
  const trimmed = target.trim();

  const colonIndex = trimmed.indexOf(":");
  if (colonIndex > 0) {
    return `${trimmed.slice(0, colonIndex)}:*`;
  }

  const underscoreIndex = trimmed.indexOf("_");
  if (underscoreIndex > 0) {
    return `${trimmed.slice(0, underscoreIndex)}_*`;
  }

  return "*";
}

/** Scope labels for the forwarded-approval two-step scope select. */
export interface ForwardedScopeLabels {
  /** Least-privilege default: record on the requesting subagent only. */
  subagentLabel: string;
  /** Record on the serving node — covers the parent and all subagents. */
  servingSessionLabel: string;
}

/**
 * What an approval's grants cover, as one phrase.
 *
 * A single target names its pattern. Several paths name their count, because
 * an external-directory ask can aggregate many and no pattern describes them
 * all; targets, not grants, so a directory's two-grant approval and two paths
 * sharing one glob each count once ({@link grantTargets}). Several grants off
 * the path families (a bash chain's one pattern per asking unit) are listed,
 * since each pattern is what the grant records. Requires at least one grant —
 * an approval with none is never offered as a session option.
 */
export function describeGrantTarget(grants: readonly ApprovalGrant[]): string {
  if (!grants.every(isPathFamilyGrant)) {
    return [...new Set(grants.map((grant) => grant.pattern))]
      .map((pattern) => `"${pattern}"`)
      .join(", ");
  }
  const targets = grantTargets(grants);
  return targets.length === 1 ? `"${targets[0]}"` : `${targets.length} paths`;
}

/** Whether a grant names a `path` or `external_directory` family surface. */
function isPathFamilyGrant(grant: ApprovalGrant): boolean {
  return surfaceFamilyMembers(surfaceFamilyOf(grant.surface)) !== null;
}

/** The two session-option labels for an ask whose grants prove one direction. */
export interface DirectionalSessionLabels {
  /** The proven-direction grant — the least-privilege default. */
  sessionLabel: string;
  /** The both-directions grant, offered beside it (#813). */
  widenedLabel: string;
}

const DIRECTION_NOUNS: Record<CapabilityDirection, string> = {
  read: "reads",
  write: "writes",
};

/**
 * Label the two widths a directional ask's session grant can take.
 *
 * Both rows name the direction and the target, so the choice between them
 * contrasts on a stated axis rather than on "wider" (#813). Each row names the
 * config denies its own width's grant would cover.
 */
export function buildDirectionalSessionLabels(
  direction: CapabilityDirection,
  target: string,
  coveredDenies?: CoveredDeniesByWidth,
): DirectionalSessionLabels {
  return {
    sessionLabel: withCoveredDenies(
      `Yes, allow ${DIRECTION_NOUNS[direction]} to ${target} for this session`,
      coveredDenies?.proven ?? [],
    ),
    widenedLabel: withCoveredDenies(
      `Yes, allow ${DIRECTION_NOUNS.read} and ${DIRECTION_NOUNS.write} to ${target} for this session`,
      coveredDenies?.family ?? [],
    ),
  };
}

/**
 * Label the session rows once the human edited the proposed patterns.
 *
 * The gate's labels described its own suggestion (and the config denies that
 * suggestion would cover), so after an edit both rows name the edited targets
 * instead.
 */
export function buildEditedSessionLabels(
  grants: readonly ApprovalGrant[],
): DirectionalSessionLabels {
  const target = describeGrantTarget(grants);
  return {
    sessionLabel: `Yes, for this session: ${target}`,
    widenedLabel: `Yes, for this session in both directions: ${target}`,
  };
}

/**
 * Label a session grant on the `path` / `external_directory` families that
 * proves no direction (an extension tool, `edit`), so the option still names
 * its scope instead of the dialog's bare default, with the config denies the
 * grant would cover. Returns `null` when any grant lies outside those families
 * — their gates supply their own label.
 */
export function buildPathAccessSessionLabel(
  grants: readonly ApprovalGrant[],
  coveredDenies: readonly string[] = [],
): string | null {
  const allPathFamily = grants.length > 0 && grants.every(isPathFamilyGrant);
  return allPathFamily
    ? withCoveredDenies(
        `Yes, allow access to ${describeGrantTarget(grants)} for this session`,
        coveredDenies,
      )
    : null;
}

/**
 * Build the two scope labels shown when a human grants a forwarded request
 * "for this session."
 *
 * The subagent option names the requester (least privilege); the whole-session
 * option restates what is being granted session-wide — every grant, not the
 * first of them (the residual #810 deferred here).
 *
 * Constraint: the surface is named as the grants' shared **family**, never a
 * directional member: these labels are built before the dialog runs, so a
 * direction here could contradict a width the human chooses inside it. Grants
 * that share no family name no surface at all.
 */
export function buildForwardedScopeLabels(
  agentName: string | null,
  grants: readonly ApprovalGrant[],
): ForwardedScopeLabels {
  const subagentLabel = agentName
    ? `This subagent ('${agentName}') only`
    : "This subagent only";
  const family = sharedSurfaceFamilyOf(grants);
  const granted = family
    ? `${family} ${describeGrantTarget(grants)}`
    : describeGrantTarget(grants);
  return {
    subagentLabel,
    servingSessionLabel: `The whole session — allow ${granted} for parent and all subagents`,
  };
}

/** The family every grant belongs to, or `null` when they disagree. */
function sharedSurfaceFamilyOf(
  grants: readonly ApprovalGrant[],
): string | null {
  if (grants.length === 0) return null;
  const family = surfaceFamilyOf(grants[0].surface);
  return grants.every((grant) => surfaceFamilyOf(grant.surface) === family)
    ? family
    : null;
}

/** Surface-aware human-readable labels for the session-approval option. */
function buildLabel(pattern: string, surface: string): string {
  switch (surface) {
    case "bash":
      return `Yes, allow bash "${pattern}" for this session`;
    case "mcp":
      return `Yes, allow mcp tool "${pattern}" for this session`;
    case "skill":
      return `Yes, allow skill "${pattern}" for this session`;
    case "external_directory":
      return `Yes, allow access to external directory "${pattern}" for this session`;
    case "path":
      return `Yes, allow path "${pattern}" for this session`;
    default:
      // Path-bearing tools with a specific path pattern show the pattern.
      if (PATH_BEARING_TOOLS.has(surface) && pattern !== "*") {
        return `Yes, allow ${surface} "${pattern}" for this session`;
      }
      // Tool surfaces with catch-all or extension tools.
      return `Yes, allow tool "${surface}" for this session`;
  }
}

/**
 * Suggest a session-approval pattern from a surface's own value vocabulary —
 * a bash command, an MCP target, a skill name.
 *
 * Returns a `SessionApprovalSuggestion` with the surface, the wildcard pattern
 * to store in `SessionRules`, and a human-readable dialog label. Any surface
 * with no vocabulary of its own falls back to the catch-all wildcard, which is
 * also what a path-bearing tool invoked without a path resolves to.
 *
 * A path surface goes through {@link suggestPathSessionPattern} instead: its
 * pattern is a path-language product, and this module holds no path semantics.
 */
export function suggestSessionPattern(
  surface: string,
  value: string,
): SessionApprovalSuggestion {
  let pattern: string;

  switch (surface) {
    case "bash":
      pattern = suggestBashPattern(value);
      break;
    case "mcp":
      pattern = suggestMcpPattern(value);
      break;
    case "skill":
      pattern = value;
      break;
    default:
      // Extension tools, and path-bearing tools invoked without a path.
      pattern = "*";
      break;
  }

  return { surface, pattern, label: buildLabel(pattern, surface) };
}

/**
 * A session suggestion that records several patterns under one label: a path
 * surface's directory pair, or one pattern per asking unit of a bash chain.
 */
export interface SessionPatternsSuggestion {
  /** The permission surface this approval applies to. */
  surface: string;
  /** The wildcard patterns to store as session rules. */
  patterns: readonly string[];
  /** Human-readable label for the "for session" dialog option. */
  label: string;
}

/**
 * Build the suggestion for a path surface from patterns the caller already
 * derived through its `PathNormalizer` (#655).
 *
 * Constraint: the derivation belongs to the normalizer, which owns the
 * session's `PathFlavor`; this module labels the result and must not
 * re-interpret the separators it is handed. The label names the approval's
 * target ({@link grantTargets}), so a directory's pair reads as its contents
 * glob, and the config denies the caller found its directory grant would cover.
 */
export function suggestPathSessionPattern(
  surface: string,
  approvalPatterns: readonly string[],
  coveredDenies: readonly string[] = [],
): SessionPatternsSuggestion {
  const targets = grantTargets(
    approvalPatterns.map((pattern) => ({ surface, pattern })),
  );
  return {
    surface,
    patterns: approvalPatterns,
    label: withCoveredDenies(
      buildLabel(targets.join('", "'), surface),
      coveredDenies,
    ),
  };
}

/**
 * The config `deny` patterns a session pattern would cover, on the surface the
 * caller bound. This module holds no policy, so the caller supplies the lookup.
 */
export type CoveredDenies = (pattern: string) => readonly string[];

/**
 * The lookup for a caller that cannot see the policy: nothing is reported
 * covered, so the arity pattern stands.
 */
export const NO_COVERED_DENIES: CoveredDenies = () => [];

/**
 * Suggest a bash session approval that says when it would cover a config deny
 * (ADR 0016 §7).
 *
 * Constraint: the arity pattern ({@link suggestBashPattern}) is probed first;
 * when it covers a deny, the grant becomes the exact command and the label
 * names the deny, so a wider grant is never offered as though it reached the
 * denied command. The deny still outranks the grant either way.
 */
export function suggestBashSessionPattern(
  command: string,
  coveredDenies: CoveredDenies,
): SessionApprovalSuggestion {
  const denies = bashCoveredDenies(command, coveredDenies);
  const pattern = denyAwareBashPattern(command, denies);
  return {
    surface: "bash",
    pattern,
    label: withCoveredDenies(buildLabel(pattern, "bash"), denies),
  };
}

/** A bash unit as its session suggestion reads it: its covered denies already decided. */
export interface BashSessionUnit {
  readonly command: string;
  /** The config denies its arity pattern would cover; absent or empty when none. */
  readonly coveredDenies?: readonly string[];
}

/**
 * Build the suggestion for a bash chain whose units each still ask: one pattern
 * per unit, so approving the chain for the session covers what the prompt named
 * and nothing else. Each unit's pattern is chosen as
 * {@link suggestBashSessionPattern} chooses it, so only a unit with covered
 * denies falls back to its exact command.
 *
 * Constraint: each unit arrives with the config denies its arity pattern would
 * cover already decided ({@link bashCoveredDenies}), never as a lookup to run
 * here, so a narrowed ask can pass the facts its units carry.
 *
 * Constraint: patterns two units share are recorded once, before the label is
 * built, so a chain whose units all suggest one pattern reads exactly as a
 * single unit's option does. A unit that suggests nothing (a comment-only line)
 * is dropped.
 *
 * Constraint: not routed through {@link grantTargets}, whose directory fold is
 * path semantics.
 */
export function suggestBashChainSessionPatterns(
  units: readonly BashSessionUnit[],
): SessionPatternsSuggestion {
  const choices = units
    .map(({ command, coveredDenies: denies = [] }) => ({
      pattern: denyAwareBashPattern(command, denies),
      denies,
    }))
    .filter((choice) => choice.pattern !== "");
  const patterns = [...new Set(choices.map((choice) => choice.pattern))];
  const denies = choices.flatMap((choice) => choice.denies);
  return {
    surface: "bash",
    patterns,
    label: withCoveredDenies(buildLabel(patterns.join('", "'), "bash"), denies),
  };
}

/**
 * The config denies a bash command's arity session pattern would cover, by the
 * caller's lookup. Empty, without consulting the lookup, when the command
 * suggests no pattern (a comment-only line).
 */
export function bashCoveredDenies(
  command: string,
  coveredDenies: CoveredDenies,
): readonly string[] {
  const arityPattern = suggestBashPattern(command);
  return arityPattern === "" ? [] : coveredDenies(arityPattern);
}

/**
 * One command's session pattern, given the config denies its arity pattern
 * would cover: the exact command when there are any, else the arity pattern.
 */
function denyAwareBashPattern(
  command: string,
  denies: readonly string[],
): string {
  return denies.length === 0
    ? suggestBashPattern(command)
    : exactBashCommand(command);
}

/** A session label with the covered config denies named after it, each once. */
function withCoveredDenies(label: string, denies: readonly string[]): string {
  if (denies.length === 0) return label;
  const named = [...new Set(denies)].map((deny) => `"${deny}"`).join(", ");
  return `${label} (config denies ${named})`;
}

/**
 * Build the suggestion for a pattern the caller already holds verbatim, such
 * as a Pi MCP tool's full name on the `mcp` surface: no wildcard is derived.
 */
export function suggestExactSessionPattern(
  surface: string,
  pattern: string,
): SessionApprovalSuggestion {
  return { surface, pattern, label: buildLabel(pattern, surface) };
}
