import type {
  DenyWithReason,
  FlatPermissionConfig,
  PatternValue,
  PermissionState,
} from "#src/config/config-schema";
import type {
  RuleFloor,
  RuleOrigin,
  ScopedPolicyFile,
  ScopeName,
  SessionGrantedBy,
} from "#src/policy/rule";

// The config-file shape types are derived from the zod schema
// (config-schema.ts) — the single source of truth — and re-exported here so
// existing importers keep their import path.
export type {
  DenyWithReason,
  FlatPermissionConfig,
  PatternValue,
  PermissionState,
  RuleFloor,
  RuleOrigin,
  ScopedPolicyFile,
  ScopeName,
  SessionGrantedBy,
};

/**
 * `T` with every property and array element read-only, all the way down.
 *
 * Types a value several holders share by reference, such as the config parse
 * `ConfigFileReader` caches, so a write through it fails to compile. A
 * read-only object still assigns to a mutable type of the same shape; only an
 * array refuses at that boundary.
 *
 * Constraint: see constraints.md, "Every view of a parsed config is read-only".
 */
export type DeepReadonly<T> = T extends readonly (infer E)[]
  ? readonly DeepReadonly<E>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

/**
 * Per-scope permission config shape after loading and validation.
 * Holds only the flat permission map — all policy is expressed there.
 */
export interface ScopeConfig {
  /**
   * The scope file's block, shared by reference with the cached parse.
   *
   * Constraint: see constraints.md, "Every view of a parsed config is
   * read-only".
   */
  readonly permission?: DeepReadonly<FlatPermissionConfig>;
  /**
   * True when the scope's config file was present but failed to load or
   * validate (JSON parse error or schema rejection). Absent and valid files
   * leave this unset. Drives the fail-closed allow→ask clamp for non-global
   * scopes (#646).
   */
  invalid?: boolean;
  /**
   * What is wrong with the scope's file, each without the file's name, when no
   * other reporter delivers it. A config file's issues are left to
   * `ConfigStore`, which reports the same parse (#953).
   */
  readonly issues?: readonly string[];
}

/**
 * What a self-protected ask protects; only a human may approve one (ADR 0016
 * §9).
 *
 * `"policy-file"` — one of this extension's `config.json` or
 * `config.local.json` files, or an agent definition directory.
 * `"forwarding-tree"` — the permission-forwarding directory, whose response
 * files approve a forwarded ask.
 * `"relaxed-launch"` — a launch of `pi` with a flag that relaxes policy.
 *
 * A named reason rather than a boolean, so the review log states what was
 * protected.
 *
 * Constraint: see constraints.md, "A self-protected ask stays marked".
 */
export type SelfProtection =
  | "policy-file"
  | "forwarding-tree"
  | "relaxed-launch";

/**
 * Execution context of a bash command nested inside a substitution or subshell.
 * Absent for current-shell (top-level) commands.
 */
export type BashCommandContext =
  | "command_substitution"
  | "process_substitution"
  | "subshell";

/**
 * Why an indirection wrapper's floor did not apply after all (#803).
 *
 * `"core-reader"` — the command the wrapper runs is in the built-in pure-reader
 * core, so it is read-only for any argument feed and the floor's reason (an
 * unknown direction behind the wrapper) does not hold.
 *
 * `"execution-modifier"` — every wrapper layer (`time`, `timeout`, `nice`,
 * `stdbuf`, `setsid`) changes only how the visible inner command runs, so the
 * unit is decided by that command's own rule whatever it does (#963).
 *
 * `"no-command"` — the wrapper names no command at all, and its bare form runs
 * nothing (`env` alone prints the environment), so there is nothing for it to
 * hide and the unit is decided by its own rule, as `printenv` is.
 *
 * A named reason rather than a boolean, so the review log states *why* a
 * wrapper was let through, and so a later source (a chain verdict, a user
 * declaration) is an added member rather than a second flag. ADR 0013 §11
 * keeps both reasons package-audited; user declarations do not lift the floor.
 */
export type FloorExemption =
  | "core-reader"
  | "execution-modifier"
  | "no-command";

export interface PermissionCheckResult {
  toolName: string;
  state: PermissionState;
  /** Custom denial reason from a deny-with-reason pattern, when present. */
  reason?: string;
  matchedPattern?: string;
  command?: string;
  target?: string;
  source: "tool" | "bash" | "mcp" | "skill" | "special" | "default" | "session";
  /** The rule origin of the winning rule. */
  origin: RuleOrigin;
  /** Set when a floor rewrote the winning rule's action (the fail-closed floor). */
  ruleFloor?: RuleFloor;
  /**
   * Execution context of the offending nested command, when the winning bash
   * unit came from a substitution or subshell. Absent for current-shell
   * (top-level) commands.
   */
  commandContext?: BashCommandContext;
  /**
   * The command the winning bash unit actually runs, when it is a wrapper whose
   * inner command differs from the unit text (#713). Display-only on the
   * result: the gate decides on `command`, on a `deny` of this command's
   * units (#1164), and on its rules otherwise only when
   * {@link floorExemption} says the wrapper's floor has no reason to hold.
   */
  executedUnit?: string;
  /**
   * The spelling of the bash unit the winning rule matched, when the rule did
   * not also match the unit as typed — the absolute spelling of a relative
   * path argument, say (#910). Display-only: absent whenever the typed text
   * decided, and dropped by a floor that replaces {@link matchedPattern}.
   */
  matchedSpelling?: string;
  /**
   * Set when the winning bash unit is a wrapper the floor no longer covers,
   * naming why (#803, #963). Recorded in the review log so an allow the floor would
   * once have prompted for is auditable to the reason that let it through.
   */
  floorExemption?: FloorExemption;
  /**
   * The synthetic pattern of a floor that raised this ask on the bash chain —
   * on the deciding unit, or on another asking unit of the same command. Only
   * the child's parse knows it, so a forwarded ask carries it for the serving
   * node to clamp its own `allow` with.
   */
  floor?: string;
  /**
   * Every unit of the bash chain that resolved to `ask` and was not
   * session-granted, in chain order, each with the floor its `allow` takes.
   * Set only on an asking chain winner: the serving node of a forwarded ask
   * judges each one, since the winner alone would approve commands it never
   * saw.
   */
  askingUnits?: readonly AskingBashUnit[];
}

/**
 * One unit of a bash chain the gate left asking, as the serving node of a
 * forwarded ask needs it: the unit as typed, the other spellings it was matched
 * in, and the floor its `allow` takes — plus the rule it asked on and the
 * config denies its session pattern avoided, so an ask a link narrows to this
 * unit can name that rule and keep the gate's session pattern.
 */
export interface AskingBashUnit {
  command: string;
  /**
   * The rule this unit resolved `ask` on, including a floor's sentinel.
   * Constraint: display-only. The serving node judges the unit against its own
   * rules.
   */
  matchedPattern?: string;
  /**
   * The other spellings of `command` the child's shell runs identically, as
   * the child's program analysis produced them: home-expanded, and with path
   * arguments made absolute against the child's working directory. Child-fixed:
   * the serving node matches them as given and never recomputes them. Absent
   * when there are none.
   */
  spellings?: readonly string[];
  /**
   * The synthetic pattern of the floor this unit's `allow` takes wherever it
   * is resolved: a covered wrapper's, or `<unparsed-bash-subtree>` for a unit
   * the parse could not resolve. Set whatever rule the child asked on, since
   * the serving node's own rule may allow; it equals {@link matchedPattern}
   * when the floor raised the ask. Child-fixed: only the child's parse knows
   * it. Absent for a unit no floor covers.
   */
  floor?: string;
  /**
   * The commands this unit runs, when it is a wrapper, as the child's parse
   * enumerated them. Child-fixed: only the child's parse can produce them, and
   * the serving node reads only a `deny` from them. Absent when there are none.
   */
  executedCommands?: readonly ExecutedBashCommand[];
  /**
   * The config denies on the requesting node that this unit's arity session
   * pattern would cover, which is why its session pattern is the exact command.
   * Child-fixed: only the requesting node's policy knows them, and a narrowed
   * ask keeps the gate's choice by reading them. Stamped by the per-tool gate,
   * never by the check. Absent when none; never an empty list.
   */
  coveredDenies?: readonly string[];
}

/**
 * A command a wrapper unit runs, as the child's parse enumerated it: the
 * command as typed, the other spellings it runs by, and the commands it runs in
 * turn when it is itself a wrapper. Read only for a `deny`.
 */
export interface ExecutedBashCommand {
  command: string;
  /** Absent when there are none; never an empty list. */
  spellings?: readonly string[];
  /** Absent when there are none; never an empty list. */
  executedCommands?: readonly ExecutedBashCommand[];
}

/**
 * True when the session layer granted the check: it decided it, and it
 * allowed. A session rule may hold `ask` or `deny` too, edited in the rules
 * view, so a session-sourced check is a grant only when it allows; every site
 * that lets a grant skip a floor or a prompt asks this, not `source` alone.
 *
 * Constraint: see constraints.md, "Only an allowing session rule is a grant".
 */
export function isSessionGrant(check: PermissionCheckResult): boolean {
  return check.source === "session" && check.state === "allow";
}

export function isPermissionState(value: unknown): value is PermissionState {
  return value === "allow" || value === "deny" || value === "ask";
}

/**
 * Narrow type guard: a raw value representing a DenyWithReason object.
 * Accepts `{ action: "deny" }` and `{ action: "deny", reason: "…" }`.
 * Rejects a non-string `reason` to keep malformed config out of the rule set.
 */
export function isDenyWithReason(value: unknown): value is DenyWithReason {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.action === "deny" &&
    (record.reason === undefined || typeof record.reason === "string")
  );
}
