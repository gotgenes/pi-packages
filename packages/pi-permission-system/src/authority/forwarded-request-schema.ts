import { z } from "zod";
import { MAX_UNWRAP_DEPTH } from "#src/access-intent/bash/wrapper-analysis";
import { isFilenameSafeRequestId } from "#src/permission-request-id";
import { asPromptPayload } from "#src/presentation/prompt-payload";
import type { PermissionUiPromptSource } from "#src/service/permission-events";
import type { ExecutedBashCommand, SelfProtection } from "#src/types";
import type {
  ForwardedAccessIntent,
  ForwardedPermissionRequest,
} from "./permission-forwarding";

/**
 * Verify at compile time that a literal tuple covers every member of `Union`
 * and contains no values outside `Union`.
 */
function exhaustiveValues<Union extends string>() {
  return <const T extends readonly Union[]>(
    values: Exclude<Union, T[number]> extends never ? T : never,
  ): T => values;
}

/**
 * The forwarded-request wire, read tolerantly (ADR 0008 §4).
 *
 * A request missing a field every version writes is rejected. Constraint: every
 * optional field is dropped alone when it is malformed, so an older or newer
 * peer's request is still served from the fields it does carry — except where
 * dropping one field would read as a wider fact than the peer stated, which
 * drops the whole access intent instead (see each field below). Unknown keys
 * are stripped at every level, so a field added to the wire without being
 * added here never reaches the serving node.
 *
 * Constraint: see constraints.md, "Forwarded fields are listed by name".
 */

/** Valid self-protection values. Adding a member to `SelfProtection` without listing it here is a compile error. */
const SELF_PROTECTIONS = exhaustiveValues<SelfProtection>()([
  "policy-file",
  "forwarding-tree",
  "relaxed-launch",
]);

/** Valid `permissions:ui_prompt` source values. */
const UI_PROMPT_SOURCES = [
  "tool_call",
  "skill_input",
  "skill_read",
] as const satisfies readonly PermissionUiPromptSource[];

/** One `{ surface, pattern }` session grant, as both wire directions carry it. */
export const approvalGrantSchema = z.object({
  surface: z.string().min(1),
  pattern: z.string(),
});

/**
 * The commands a wrapper unit runs, nested at most `levels` lists deep.
 *
 * Constraint: built level by level rather than recursively, so a forged nesting
 * deeper than the child's enumerator can produce ({@link MAX_UNWRAP_DEPTH}
 * nested re-parses) fails instead of recursing. Every present list is
 * non-empty, as `spellings` is.
 *
 * Constraint: see constraints.md, "Executed-command depth is one bound".
 */
function executedCommandsSchema(
  levels: number,
): z.ZodType<ExecutedBashCommand[]> {
  return z
    .array(
      z.object({
        command: z.string(),
        spellings: z.array(z.string()).min(1).optional(),
        executedCommands:
          levels > 1
            ? executedCommandsSchema(levels - 1).optional()
            : z.never().optional(),
      }),
    )
    .min(1);
}

/**
 * One unit of a bash chain the child left asking.
 *
 * A present `spellings` is a non-empty list: the child omits the key when it
 * has none, and an empty list must never read as "no spellings", which would
 * let a serving `deny` written against one miss. The same holds for
 * `executedCommands`, which a serving `deny` on the command a wrapper runs
 * reads, and for `coveredDenies`, which keeps a narrowed ask's session grant at
 * the exact command the child offered.
 */
const askingUnitSchema = z.object({
  command: z.string(),
  spellings: z.array(z.string()).min(1).optional(),
  matchedPattern: z.string().optional(),
  floor: z.string().optional(),
  executedCommands: executedCommandsSchema(MAX_UNWRAP_DEPTH).optional(),
  coveredDenies: z.array(z.string()).min(1).optional(),
});

/**
 * The child-fixed access intent.
 *
 * Constraint: a malformed `floor` or `askingUnits` fails the whole intent
 * rather than dropping alone. "No floor" and "no units" are each wider readings
 * than what the child sent, and a dropped intent escalates instead.
 *
 * Constraint: an unrecognized `delegationLicense` drops only itself, since its
 * absence is the restrictive reading.
 */
const forwardedAccessIntentSchema = z
  .object({
    surface: z.string(),
    matchValues: z.array(z.string()),
    boundaryValue: z.string().nullable(),
    floor: z.string().optional(),
    // Empty is malformed: a child stamps the list only when it holds a unit.
    askingUnits: z.array(askingUnitSchema).min(1).optional(),
    delegationLicense: z.literal("nothing-on-disk").optional().catch(undefined),
    // Constraint: no `.catch` here. An unrecognized protection fails the whole
    // intent, since "not protected" is the wider reading.
    // Constraint: see constraints.md, "A self-protected ask stays marked".
    selfProtection: z.enum(SELF_PROTECTIONS).optional(),
    requesterCwd: z.string(),
    principal: z.object({ sessionId: z.string(), agentName: z.string() }),
  })
  .transform(withoutUndefinedKeys);

/**
 * A forwarded permission request file's contents.
 *
 * The child's session-approval suggestion rejects the pre-#810 shape (`surface`
 * plus `patterns`) rather than normalizing it, and an empty `grants` list,
 * which would record nothing while logging that it had.
 */
export const forwardedPermissionRequestSchema = z
  .object({
    // Constraint: an id that could name a path outside the inbox drops the
    // request, because at a relay hop the id names the requester's own files.
    id: z
      .string()
      .refine(isFilenameSafeRequestId, "not a filename-safe request id"),
    createdAt: z.number(),
    requesterSessionId: z.string(),
    targetSessionId: z.string(),
    requesterAgentName: z.string(),
    // An older child's `message` is deliberately not read: a skewed ask
    // renders from the fields it does carry (ADR 0011 §9).
    payload: z.unknown().transform(asPromptPayload).optional(),
    source: z.enum(UI_PROMPT_SOURCES).optional().catch(undefined),
    surface: z.string().nullable().optional().catch(undefined),
    value: z.string().nullable().optional().catch(undefined),
    sessionApproval: z
      .object({ grants: z.array(approvalGrantSchema).min(1) })
      .optional()
      .catch(undefined),
    accessIntent: z.unknown().optional(),
  })
  .transform(({ accessIntent: rawAccessIntent, ...rest }) => {
    let accessIntent: ForwardedAccessIntent | undefined;
    let accessIntentUnparseable: true | undefined;
    if (rawAccessIntent !== undefined) {
      const parsed = forwardedAccessIntentSchema.safeParse(rawAccessIntent);
      if (parsed.success) {
        accessIntent = parsed.data;
      } else {
        // Constraint: keep the fact that an access intent was present but
        // could not be parsed (e.g. an unrecognized `selfProtection` value from
        // a newer child), so escalation refuses auto-approve and delegation
        // links rather than treating the ask as unprotected (ADR 0016 §9).
        accessIntentUnparseable = true;
      }
    }
    return withoutUndefinedKeys({
      ...rest,
      ...(accessIntent === undefined ? {} : { accessIntent }),
      ...(accessIntentUnparseable === undefined
        ? {}
        : { accessIntentUnparseable }),
    });
  }) satisfies z.ZodType<ForwardedPermissionRequest>;

/**
 * Constraint: every `undefined`-valued key is dropped, from the intent and from
 * the request. A caught malformed field comes back as a present key holding
 * `undefined`, where an absent one comes back absent; this makes the two read
 * the same, so a consumer checking for a key's presence cannot tell them apart.
 */
function withoutUndefinedKeys<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as T;
}
