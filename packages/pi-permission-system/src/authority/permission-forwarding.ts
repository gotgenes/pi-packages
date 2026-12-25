import { join } from "node:path";
import type { PromptPayload } from "#src/presentation/prompt-payload";
import type { PermissionUiPromptSource } from "#src/service/permission-events";
import type {
  ApprovalGrant,
  SessionGrantWidth,
} from "#src/session/approval-grant";
import type { AskingBashUnit, SelfProtection } from "#src/types";
import type { Decider } from "./decider";
import type { PermissionDecisionState } from "./permission-dialog";
import type { SubagentSessionRegistry } from "./subagent-registry";

export const PERMISSION_FORWARDING_POLL_INTERVAL_MS = 250;
export const PERMISSION_FORWARDING_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * How long an in-process forwarding target may go unserved before the child
 * gives up on it — eight poll ticks.
 *
 * A window rather than a single check because `ForwardingManager` withdraws and
 * re-announces across a session switch, and a request that arrives inside that
 * gap is about to be picked up. Not configurable: the operator-facing knob is
 * the overall timeout, and this only decides how fast a hopeless wait ends.
 */
export const PERMISSION_FORWARDING_SERVING_GRACE_MS =
  8 * PERMISSION_FORWARDING_POLL_INTERVAL_MS;
/** Ordered list of env var names to check for the parent session ID. First match wins. */
export const SUBAGENT_PARENT_SESSION_ENV_CANDIDATES: readonly string[] = [
  // pi-agent-router (original)
  "PI_AGENT_ROUTER_PARENT_SESSION_ID",
  // Shared convention for CLI-based subagent extensions
  // (nicobailon/pi-subagents, HazAT/pi-interactive-subagents, etc.)
  "PI_SUBAGENT_PARENT_SESSION",
] as const;

/** Per-extension markers set by known process-based subagent extensions. */
const THIRD_PARTY_SUBAGENT_ENV_HINTS = [
  // pi-agent-router (original)
  "PI_IS_SUBAGENT",
  "PI_SUBAGENT_SESSION_ID",
  "PI_AGENT_ROUTER_SUBAGENT",
  // nicobailon/pi-subagents
  "PI_SUBAGENT_CHILD",
  "PI_SUBAGENT_RUN_ID",
  "PI_SUBAGENT_CHILD_AGENT",
  "PI_SUBAGENT_DEPTH",
  // HazAT/pi-interactive-subagents
  "PI_SUBAGENT_NAME",
  "PI_SUBAGENT_ID",
  "PI_SUBAGENT_SESSION",
  "PI_SUBAGENT_ACTIVITY_FILE",
] as const;

/**
 * Env vars whose presence marks the current process as a subagent child.
 *
 * A process that names a parent session is a child by definition, so every
 * parent-session candidate is a detection hint too. That is what makes the
 * subagent adapter convention's single out-of-process obligation — set
 * `PI_SUBAGENT_PARENT_SESSION` — sufficient on its own: an implementation owes
 * the announcement and nothing else, and detection is this package's job.
 */
export const SUBAGENT_ENV_HINT_KEYS: readonly string[] = [
  ...THIRD_PARTY_SUBAGENT_ENV_HINTS,
  ...SUBAGENT_PARENT_SESSION_ENV_CANDIDATES,
];

/** @deprecated Use SUBAGENT_PARENT_SESSION_ENV_CANDIDATES */
export const SUBAGENT_PARENT_SESSION_ENV_KEY =
  SUBAGENT_PARENT_SESSION_ENV_CANDIDATES[0];

const SESSION_FORWARDING_ROOT_DIRECTORY_NAME = "sessions";
const SESSION_FORWARDING_REQUESTS_DIRECTORY_NAME = "requests";
const SESSION_FORWARDING_RESPONSES_DIRECTORY_NAME = "responses";

/**
 * Display fields relayed from a forwarding child to the parent UI so the parent
 * can emit a non-degraded `permissions:ui_prompt` event.
 *
 * Carried separately from the prompt payload because the parent reconstructs
 * the original event from the escalated ask's details (`buildUiPrompt`), not
 * from the payload's own facts.
 */
export interface ForwardedPromptDisplay {
  source: PermissionUiPromptSource;
  surface: string | null;
  value: string | null;
}

/**
 * The child's session-approval suggestion, relayed to the serving node so a
 * human who grants "the whole session" records the same grants the child would
 * have recorded locally.
 *
 * A plain data shape (not the `SessionApproval` value object) so it serializes
 * onto the forwarded request; the serving node rebuilds a `SessionApproval`
 * from it via `SessionApproval.forGrants`.
 *
 * Each grant carries its own surface (#810). The pre-#810 shape — one
 * `surface` plus a `patterns` list — is rejected by the reader rather than
 * normalized, so a version-skewed pair drops the suggestion and the serving
 * dialog offers no whole-session scope; the requesting child still records its
 * own grant, so the failure is narrow in both directions.
 */
export interface ForwardedSessionApproval {
  grants: readonly ApprovalGrant[];
}

/**
 * The child-fixed facts a gate emits: the surface it evaluated and the match
 * set it computed. `requesterCwd` and `principal` are stamped at the escalation
 * edge (`ParentAuthorizer`), so a gate carries only what it alone can produce.
 *
 * Strings only — an `AccessPath` never crosses onto the wire
 * (`docs/decisions/0002-path-values-string-boundary.md`).
 *
 * Constraint: see constraints.md, "The requesting node fixes the facts".
 */
export interface ForwardedAccessFacts {
  /** Gate surface: `"path"`, `"external_directory"`, `"bash"`, a tool name, or a skill name. */
  surface: string;
  /**
   * The child-fixed match set. Path surface: `AccessPath.matchValues()`
   * (absolute ∪ cwd-relative ∪ canonical), computed at the child. Non-path
   * surface: the already-portable single value as a one-element array.
   */
  matchValues: string[];
  /** `AccessPath.boundaryValue()` (canonical) for a path surface; `null` for a non-path surface. */
  boundaryValue: string | null;
  /**
   * The synthetic pattern of a floor that raised a bash ask on the child
   * (`<indirection-bash-wrapper>`, `<opaque-bash-wrapper>`,
   * `<unparsed-bash-subtree>`, `<unparseable-bash-command>`). Only the child's
   * parse knows it, so the serving node clamps its own `allow` with it rather
   * than recomputing it. Absent when no floor was raised.
   */
  floor?: string;
  /**
   * Every unit of a bash chain the child left asking, each with the floor its
   * `allow` takes, the spellings the child matched it in, the config denies its
   * session pattern avoided, and, for a wrapper, the commands it runs.
   * `matchValues` names only the chain's winner, and the serving node's answer
   * approves the whole tool call, so it judges each of these instead. Absent
   * for a non-bash ask and for a bash ask raised without a chain (the empty
   * parse), where `matchValues` is the whole command.
   */
  askingUnits?: AskingBashUnit[];
  /**
   * Set only by the bash external-directory gate, when every path it left
   * uncovered names nothing on disk below the filesystem root, was located
   * against a known working directory, and is not a proven write (ADR 0007 §8). The
   * delegation envelope honors a link's `allow` on the `external_directory`
   * family only when it is present; absence means unlicensed.
   */
  delegationLicense?: "nothing-on-disk";
  /**
   * Set only by the self-protection gate, naming what the ask protects (ADR
   * 0016 §9): only a human may approve it. The delegation envelope caps a
   * link's `allow` on it, the auto-approve terminal refuses it, and a serving
   * node floors its own `allow` and session grants with it. Child-fixed:
   * only the requesting node knows its own policy files. Absence is the
   * permissive reading.
   *
   * Constraint: see constraints.md, "A self-protected ask stays marked".
   */
  selfProtection?: SelfProtection;
}

/**
 * The forwarded-wire access intent (ADR 0008 §2): the child-fixed access facts
 * plus the requester identity the escalation edge stamps.
 *
 * The serving node resolves against this intent directly (Step 3, [#597]),
 * using `matchValues` as-is — it never re-derives a path through its own
 * `PathNormalizer`/cwd. See
 * `docs/decisions/0008-cross-session-access-intent.md`.
 */
export interface ForwardedAccessIntent extends ForwardedAccessFacts {
  /** The requester's cwd, for provenance/disclosure — never for parent re-derivation. */
  requesterCwd: string;
  /** Who is requesting. */
  principal: {
    sessionId: string;
    agentName: string;
  };
}

/** Constraint: see constraints.md, "Forwarded fields are listed by name". */
export type ForwardedPermissionRequest = {
  id: string;
  createdAt: number;
  requesterSessionId: string;
  targetSessionId: string;
  requesterAgentName: string;
  /**
   * Constraint: the wire carries the child's complete prompt payload (ADR 0011
   * §2), never a sentence the child assembled under its own configuration, so
   * the serving node renders the child's own facts under the *parent's* budget.
   *
   * Optional for version-skew tolerance: an older child omits it, and the
   * serving node renders from the display fields it does carry (ADR 0011 §9).
   */
  payload?: PromptPayload;
  /**
   * Original prompt display fields, persisted so the parent emits a
   * non-degraded event. Optional for version-skew tolerance: a parent on a
   * newer version may read a request written by an older child during an
   * upgrade, in which case the reader defaults `source` to `"tool_call"`.
   */
  source?: PermissionUiPromptSource;
  surface?: string | null;
  value?: string | null;
  /**
   * The child's session-approval suggestion. Present when the child computed a
   * "for this session" pattern for the ask; lets the serving node record a
   * whole-session grant. Optional for version-skew tolerance (an older child
   * omits it, and the serving dialog then offers no scope choice).
   */
  sessionApproval?: ForwardedSessionApproval;
  /**
   * The child-fixed access intent (ADR 0008 §2). Optional for version-skew
   * tolerance: an older child omits it, and the serving node floors to `ask`
   * (Step 3). Present on a current child's request for every gate surface.
   */
  accessIntent?: ForwardedAccessIntent;
  /**
   * Set only by `forwardedPermissionRequestSchema` (never written to the wire)
   * when the wire request carried an `accessIntent` value that failed to parse
   * — for example, an unrecognized `selfProtection` kind from a newer child or
   * a malformed file. Because dropping the intent would otherwise erase a
   * self-protection mark, escalation refuses auto-approve and delegation-link
   * allows on any request carrying this flag (ADR 0016 §9).
   */
  accessIntentUnparseable?: true;
};

export type ForwardedPermissionResponse = {
  approved: boolean;
  state: PermissionDecisionState;
  denialReason?: string;
  responderSessionId: string;
  respondedAt: number;
  /**
   * What decided, inside the responding session (#726).
   *
   * `responderSessionId` names *where* the decision was made; this names
   * *what* made it, which is the difference between a human at the parent's
   * dialog and the parent's policy answering on their behalf.
   *
   * Optional for version-skew tolerance: an older responder omits it, and the
   * requester records the hop with a `null` inner decision rather than
   * rejecting the answer.
   */
  decidedBy?: Decider;
  /**
   * How wide a session grant the responder's human chose (#813).
   *
   * The child records a subagent-scoped grant itself, so the width has to
   * survive the hop or the parent's choice is silently narrowed back.
   * Optional for version-skew tolerance in both directions: an older
   * responder omits it, and an older requester's allowlist rebuild drops it —
   * both landing on `"proven"`, the least-privilege width.
   */
  sessionGrantWidth?: SessionGrantWidth;
  /**
   * The grants a subagent-scoped answer covers when a link at the responding
   * session narrowed the ask, so the child records what its human was shown
   * rather than its own suggestion for the whole ask.
   *
   * Absent when nothing was narrowed. An older requester's allowlist rebuild
   * drops it and records its own, wider suggestion: the accepted skew residual
   * (ADR 0007 §9).
   */
  narrowedGrants?: readonly ApprovalGrant[];
};

export type PermissionForwardingLocation = {
  sessionId: string;
  sessionRootDir: string;
  requestsDir: string;
  responsesDir: string;
  label: "primary";
};

export function normalizePermissionForwardingSessionId(
  value: unknown,
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "unknown") {
    return null;
  }

  return trimmed;
}

/**
 * Make a session id safe to name a path segment.
 *
 * Exported because the forwarding tree has two layouts keyed by session id —
 * `sessions/<id>/` and the serving-heartbeat records beside it — and a second
 * encoding would be a silent way for the two to disagree about which file
 * belongs to which session.
 *
 * Constraint: see constraints.md, "Session-keyed paths share one encoding".
 *
 * `encodeURIComponent` encodes every separator but leaves dots alone, so an id
 * made of dots alone (`.`, `..`) would name a relative segment and resolve
 * outside `sessions/`. Constraint: such an id has each dot escaped. No Pi
 * session id is all dots, so every real id encodes as before. Injective, since
 * `encodeURIComponent` never emits `%2E` and encodes a literal `%` as `%25`.
 */
export function encodeSessionIdForPath(sessionId: string): string {
  const encoded = encodeURIComponent(sessionId);
  return /^\.+$/.test(encoded) ? encoded.replaceAll(".", "%2E") : encoded;
}

export function createPermissionForwardingLocation(
  forwardingRootDir: string,
  sessionId: string,
): PermissionForwardingLocation {
  const normalizedSessionId = normalizePermissionForwardingSessionId(sessionId);
  if (!normalizedSessionId) {
    throw new Error(
      "Permission forwarding session id must be a non-empty string.",
    );
  }

  const sessionRootDir = join(
    forwardingRootDir,
    SESSION_FORWARDING_ROOT_DIRECTORY_NAME,
    encodeSessionIdForPath(normalizedSessionId),
  );

  return {
    sessionId: normalizedSessionId,
    sessionRootDir,
    requestsDir: join(
      sessionRootDir,
      SESSION_FORWARDING_REQUESTS_DIRECTORY_NAME,
    ),
    responsesDir: join(
      sessionRootDir,
      SESSION_FORWARDING_RESPONSES_DIRECTORY_NAME,
    ),
    label: "primary",
  };
}

/**
 * How a forwarding target was resolved.
 *
 * `"registry"` is the load-bearing value: it means the requester is an
 * **in-process** child of `sessionId`, so the two share a `globalThis` and the
 * requester may consult the serving-session registry to decide whether anyone
 * is draining its inbox. `"env"` means the target lives in another process,
 * where that signal is unavailable.
 *
 * Constraint: see constraints.md, "A forwarding target names the channel that judges it".
 */
export type PermissionForwardingTargetSource = "registry" | "env";

/** The resolved forwarding target together with how it was found. */
export interface PermissionForwardingTarget {
  sessionId: string;
  source: PermissionForwardingTargetSource;
}

/**
 * The session this node relays its asks to, or `null` when it has none.
 *
 * Constraint: this answers only "which *other* session", never "myself". A node
 * that owns its forwarding location has nothing to resolve, and a request filed
 * into one's own inbox is drained by no watcher.
 */
export function resolvePermissionForwardingTarget(options: {
  isSubagent: boolean;
  currentSessionId?: string | null;
  env?: NodeJS.ProcessEnv;
  /** Child session id for registry lookup. */
  sessionId?: string;
  /** In-process subagent session registry (checked before env vars). */
  registry?: SubagentSessionRegistry;
}): PermissionForwardingTarget | null {
  if (!options.isSubagent) {
    return null;
  }

  // A candidate naming the requester itself is not a usable target: the
  // request would land in an inbox this node is not draining, and no other node
  // would ever answer it. A child's own copy of a subagent extension can
  // overwrite the spawner's marker with the child's own session id, which is
  // how such a candidate arises (#907).
  const own = normalizePermissionForwardingSessionId(options.currentSessionId);
  const namesAnotherSession = (candidate: string): boolean => candidate !== own;

  // 1. Registry — in-process subagents register parentSessionId explicitly.
  if (options.registry && options.sessionId) {
    const entry = options.registry.get(options.sessionId);
    const resolved = normalizePermissionForwardingSessionId(
      entry?.parentSessionId,
    );
    if (resolved && namesAnotherSession(resolved)) {
      return { sessionId: resolved, source: "registry" };
    }
  }

  // 2. Env vars — process-based subagent extensions.
  const env = options.env ?? process.env;
  for (const key of SUBAGENT_PARENT_SESSION_ENV_CANDIDATES) {
    const resolved = normalizePermissionForwardingSessionId(env[key]);
    if (resolved && namesAnotherSession(resolved)) {
      return { sessionId: resolved, source: "env" };
    }
  }
  return null;
}

export function isForwardedPermissionRequestForSession(
  request: Pick<ForwardedPermissionRequest, "targetSessionId">,
  sessionId: string | null | undefined,
): boolean {
  const normalizedRequestSessionId = normalizePermissionForwardingSessionId(
    request.targetSessionId,
  );
  const normalizedSessionId = normalizePermissionForwardingSessionId(sessionId);
  return (
    normalizedRequestSessionId !== null &&
    normalizedRequestSessionId === normalizedSessionId
  );
}
