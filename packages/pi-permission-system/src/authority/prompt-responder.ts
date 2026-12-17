/**
 * Prompt responders: operator-named extensions that mirror an ask prompt to
 * another surface (a phone, a web view) while the local dialog shows, and may
 * answer it. The first answer — local or remote — decides.
 *
 * Registration grants nothing on its own: a responder is presented an ask only
 * when the operator names it in `promptResponders`, the same opt-in activation
 * model as `authorizerChain`. The allowlist is operator consent, not a security
 * boundary: one Pi process shares one heap, so no API here can bind a
 * registration to a particular extension against another extension loaded
 * beside it (ADR 0017).
 */

import type { PromptAction } from "#src/config/dialog-keys";
import type { DebugReviewLogger } from "#src/logging/session-logger";
import type { PromptRequestFacts } from "#src/presentation/prompt-payload";
import type { ApprovalGrant } from "#src/session/approval-grant";
import {
  createDeniedPermissionDecision,
  fallbackRoster,
  type RequestPermissionOptions,
  sessionApproval,
  type UnattributedDecision,
} from "./permission-dialog";

/**
 * The dialog actions a responder may answer with: the decisions. Editing the
 * pattern and saving a rule open a step on the local prompt rather than
 * decide, and a save is private to this node's own prompt (ADR 0016 §4).
 */
export type PromptResponderAction = Exclude<
  PromptAction,
  "editPattern" | "saveRule"
>;

function isResponderAction(
  action: PromptAction,
): action is PromptResponderAction {
  return action !== "editPattern" && action !== "saveRule";
}

/** One choice a responder may answer with, offered exactly as the dialog offers it. */
export interface PromptResponderOption {
  /** Stable id: the dialog's own decision name. */
  readonly id: PromptResponderAction;
  /** The label the local dialog shows for it. */
  readonly label: string;
  /** Present on `denyWithReason`: the answer may carry a `reason`. */
  readonly needsReason?: true;
}

/** Scope a forwarded ask's session grant applies to. */
export type PromptResponderScope = "subagent" | "servingSession";

/** The structured ask a responder is handed. */
export interface PromptForResponder {
  readonly version: 1;
  /** Keys the ask in the review log and in every later event about it. */
  readonly requestId: string;
  readonly title: string;
  /** The full text the `select` fallback shows, for a surface that renders text. */
  readonly message: string;
  /** The structured request the message describes. */
  readonly request: PromptRequestFacts;
  /** The subagent that raised a forwarded ask; `null` for this session's own. */
  readonly agentName: string | null;
  readonly options: readonly PromptResponderOption[];
  /**
   * Present when the prompt is shown again after the human edited the
   * proposed patterns: the grants a session option grants, which its label
   * names. Absent means the gate's own suggestion.
   */
  readonly sessionGrants?: readonly ApprovalGrant[];
  /**
   * Present on a forwarded ask that offers a session grant: which scope a
   * session option applies to. An answer without `scope` takes `default`.
   */
  readonly scopeChoice?: {
    readonly default: "subagent";
    readonly labels: Readonly<Record<PromptResponderScope, string>>;
  };
}

/** A responder's answer. */
export interface PromptResponderAnswer {
  /** One of the offered option ids. */
  readonly optionId: string;
  /** For a session option on an ask with a scope choice. */
  readonly scope?: PromptResponderScope;
  /** For `denyWithReason`. */
  readonly reason?: string;
}

/**
 * A prompt responder.
 *
 * `present` is called for every prompt this node shows, whether or not the
 * responder's remote surface is attached, and runs concurrently with the local
 * dialog. Resolve an answer to decide, or `undefined` to withdraw without
 * deciding; the promise may stay pending. `signal` aborts when the prompt
 * closes for any other reason — a local answer, another responder's answer,
 * the answer window, or the session ending — and the responder then dismisses
 * its remote surface.
 */
export interface PromptResponder {
  present(
    prompt: PromptForResponder,
    signal: AbortSignal,
  ): Promise<PromptResponderAnswer | undefined>;
}

/** A configured responder, resolved for one prompt. */
export interface NamedPromptResponder {
  readonly name: string;
  readonly responder: PromptResponder;
}

/** Read side of the registry (ISP). */
export interface PromptResponderLookup {
  get(name: string): PromptResponder | undefined;
}

/** Write side of the registry (ISP). */
export interface PromptResponderRegistrar {
  register(name: string, responder: PromptResponder): () => void;
}

/**
 * Factory-owned storage for registered responders: one per name, a duplicate
 * throws, and the disposer is identity-guarded so a stale call cannot evict a
 * later registration — the `AuthorizerRegistry` shape.
 */
export class PromptResponderRegistry
  implements PromptResponderLookup, PromptResponderRegistrar
{
  private readonly responders = new Map<string, PromptResponder>();

  register(name: string, responder: PromptResponder): () => void {
    if (this.responders.has(name)) {
      throw new Error(
        `A prompt responder is already registered for '${name}'.`,
      );
    }
    this.responders.set(name, responder);
    return () => {
      if (this.responders.get(name) === responder) {
        this.responders.delete(name);
      }
    };
  }

  get(name: string): PromptResponder | undefined {
    return this.responders.get(name);
  }
}

/** The configured responders this node presents to, in config order. */
export function resolvePromptResponders(
  names: readonly string[],
  lookup: PromptResponderLookup,
): NamedPromptResponder[] {
  const resolved: NamedPromptResponder[] = [];
  for (const name of new Set(names)) {
    const responder = lookup.get(name);
    if (responder) resolved.push({ name, responder });
  }
  return resolved;
}

/** Whether this node presents prompts itself; a relaying node never does. */
interface PresentingRole {
  adjudicatesLocally(): boolean;
}

/**
 * The registrar a sibling extension reaches through `registerPromptResponder`:
 * accepts every registration and records the two kinds that will not be
 * presented anything — one on a node that relays its asks, and one whose name
 * is not configured (yet).
 */
export class ObservedPromptResponderRegistrar
  implements PromptResponderRegistrar
{
  constructor(
    private readonly registrar: PromptResponderRegistrar,
    private readonly role: PresentingRole,
    private readonly getConfiguredNames: () => readonly string[],
    private readonly logger: Pick<DebugReviewLogger, "review">,
  ) {}

  register(name: string, responder: PromptResponder): () => void {
    const dispose = this.registrar.register(name, responder);
    if (!this.role.adjudicatesLocally()) {
      this.logger.review("prompt_responder_vacant", { name });
    } else if (!this.getConfiguredNames().includes(name)) {
      this.logger.review("prompt_responder_unconfigured", { name });
    }
    return dispose;
  }
}

/** What a responder prompt is built from. */
export interface PromptForResponderInput {
  requestId: string;
  title: string;
  message: string;
  request: PromptRequestFacts;
  agentName: string | null;
  options?: RequestPermissionOptions;
}

/**
 * Build the prompt a responder is handed, offering exactly the dialog's
 * decisions: the `select` fallback's roster, so a deny-only prompt offers only
 * the denials and a re-shown edited prompt names (and grants) the edited
 * patterns, less the edit and save steps no responder is offered.
 */
export function buildPromptForResponder(
  input: PromptForResponderInput,
): PromptForResponder {
  const { options } = input;
  const roster = fallbackRoster(options);
  const offered = roster.entries.flatMap(
    ({ action, label }): PromptResponderOption[] =>
      isResponderAction(action)
        ? [
            action === "denyWithReason"
              ? { id: action, label, needsReason: true }
              : { id: action, label },
          ]
        : [],
  );
  const offersSessionGrant = offered.some(
    (option) =>
      option.id === "approveSession" || option.id === "approveSessionBoth",
  );
  return {
    version: 1,
    requestId: input.requestId,
    title: input.title,
    message: input.message,
    request: input.request,
    agentName: input.agentName,
    options: offered,
    ...(roster.edited === undefined ? {} : { sessionGrants: roster.edited }),
    ...(options?.sessionScope && offersSessionGrant
      ? {
          scopeChoice: {
            default: "subagent",
            labels: {
              subagent: options.sessionScope.subagentLabel,
              servingSession: options.sessionScope.servingSessionLabel,
            },
          },
        }
      : {}),
  };
}

/** The decision a valid answer stands for, or why the answer is invalid. */
export type ResponderAnswerReading =
  | { valid: true; decision: UnattributedDecision }
  | { valid: false; cause: string };

/**
 * Read a responder's answer against the prompt it was handed.
 *
 * All-or-nothing: an option the prompt did not offer, a scope on an ask that
 * offered no scope choice, or a malformed field makes the whole answer invalid
 * rather than a guessed decision.
 */
export function readResponderAnswer(
  prompt: PromptForResponder,
  answer: unknown,
): ResponderAnswerReading {
  const parsed = parseAnswer(prompt, answer);
  if ("cause" in parsed) {
    return { valid: false, cause: parsed.cause };
  }
  return {
    valid: true,
    decision: decisionFor(parsed, prompt.sessionGrants),
  };
}

/** A responder answer whose every field checked out against the prompt. */
interface ParsedAnswer {
  option: PromptResponderOption;
  scope: PromptResponderScope | undefined;
  reason: string | undefined;
}

function parseAnswer(
  prompt: PromptForResponder,
  answer: unknown,
): ParsedAnswer | { cause: string } {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) {
    return { cause: "answer is not an object" };
  }
  const { optionId, scope, reason } = answer as Record<string, unknown>;
  const option = prompt.options.find((entry) => entry.id === optionId);
  if (!option) {
    return { cause: `option ${JSON.stringify(optionId)} was not offered` };
  }
  if (reason !== undefined && typeof reason !== "string") {
    return { cause: "reason is not a string" };
  }
  const scopeProblem = scopeProblemOf(prompt, scope);
  if (scopeProblem) {
    return { cause: scopeProblem };
  }
  return {
    option,
    scope: scope as PromptResponderScope | undefined,
    reason,
  };
}

function scopeProblemOf(
  prompt: PromptForResponder,
  scope: unknown,
): string | undefined {
  if (scope === undefined) return undefined;
  if (!prompt.scopeChoice) {
    return "scope answered on an ask with no scope choice";
  }
  return scope === "subagent" || scope === "servingSession"
    ? undefined
    : `scope ${JSON.stringify(scope)} is unknown`;
}

function decisionFor(
  { option, scope, reason }: ParsedAnswer,
  sessionGrants: readonly ApprovalGrant[] | undefined,
): UnattributedDecision {
  switch (option.id) {
    case "approve":
      return { approved: true, state: "approved" };
    case "approveSession":
    case "approveSessionBoth":
      return sessionApproval(
        scope === "servingSession"
          ? "approved_for_serving_session"
          : "approved_for_session",
        option.id === "approveSessionBoth" ? "family" : "proven",
        sessionGrants,
      );
    case "deny":
      return createDeniedPermissionDecision();
    case "denyWithReason":
      return createDeniedPermissionDecision(
        reason === undefined ? undefined : toOneLine(reason),
      );
  }
}

/** The first valid answer a responder gave, with the name it answered under. */
export interface ResponderWin {
  responder: string;
  decision: UnattributedDecision;
}

/**
 * Present `prompt` to every responder concurrently and settle on the first
 * valid answer, or `undefined` once every responder has withdrawn.
 *
 * A responder that resolves `undefined`, throws, or answers invalidly
 * withdraws; `onWithdrew` records why. Answers arriving after `signal` aborts
 * are ignored, because the prompt has already closed.
 *
 * Each responder is handed its own deep copy, and every answer is read
 * against `prompt` itself: `readonly` is erased at run time, so a responder
 * that edited a shared object could add the option it then answers with, and
 * the copy also cuts the link to the request the local dialog renders.
 */
export function askPromptResponders(
  responders: readonly NamedPromptResponder[],
  prompt: PromptForResponder,
  signal: AbortSignal,
  onWithdrew: (name: string, cause: string) => void,
): Promise<ResponderWin | undefined> {
  const { promise, resolve } = Promise.withResolvers<
    ResponderWin | undefined
  >();
  let pending = responders.length;
  const withdraw = (name: string, cause: string): void => {
    if (!signal.aborted) onWithdrew(name, cause);
    pending -= 1;
    if (pending === 0) resolve(undefined);
  };
  if (pending === 0) resolve(undefined);
  for (const { name, responder } of responders) {
    let answered: Promise<PromptResponderAnswer | undefined>;
    try {
      answered = Promise.resolve(
        responder.present(structuredClone(prompt), signal),
      );
    } catch (error) {
      withdraw(name, `present threw: ${describeError(error)}`);
      continue;
    }
    answered.then(
      (answer) => {
        if (signal.aborted) return;
        if (answer === undefined) {
          withdraw(name, "no answer");
          return;
        }
        const reading = readResponderAnswer(prompt, answer);
        if (reading.valid) {
          resolve({ responder: name, decision: reading.decision });
        } else {
          withdraw(name, reading.cause);
        }
      },
      (error: unknown) => {
        withdraw(name, `present rejected: ${describeError(error)}`);
      },
    );
  }
  return promise;
}

/**
 * A remote reason as the local reason editor would have produced it: one line
 * of plain text. The local editor is single-line and collapses a pasted
 * newline; a remote surface is not, so its newlines and every other control
 * character (an escape sequence's introducer included) collapse to one space
 * before the reason reaches the agent and the review log.
 */
function toOneLine(reason: string): string {
  return Array.from(reason, (char) => (isControlCharacter(char) ? " " : char))
    .join("")
    .replace(/ {2,}/g, " ");
}

/** C0 controls, DEL, and C1 controls. */
function isControlCharacter(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
