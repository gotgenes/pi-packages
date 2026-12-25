import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PermissionQuery } from "#src/service";
import {
  type AuthorizerSelectionDeps,
  type NamedAuthorizer,
  type SelectedAuthority,
  selectAuthorizer,
  type TerminalAuthorizer,
} from "./authorizer";
import { composeAuthorizerChain } from "./authorizer-chain";
import type { UnregisteredLinkAuditor } from "./authorizer-chain-audit";
import type { AuthorizerLookup } from "./authorizer-registry";
import {
  type AutoApproveGrants,
  AutoApprovingAuthorizer,
} from "./auto-approval";
import { encloseInDelegationEnvelope } from "./delegation-envelope";
import type { PermissionPromptDecision } from "./permission-dialog";
import type { PermissionForwardingTarget } from "./permission-forwarding";
import type {
  PermissionPrompterApi,
  PromptPermissionDetails,
} from "./permission-prompter";

/**
 * The lifecycle slice of the selection owner that PermissionSession drives.
 *
 * PermissionSession calls activate/deactivate to keep the selection's stored
 * context in sync with its own — the same pattern the former
 * PromptingGatewayLifecycle used.
 */
export interface AuthorizerSelectionLifecycle {
  activate(ctx: ExtensionContext): void;
  deactivate(): void;
}

/**
 * The ask-escalation seam `GateRunner` depends on: escalate a single ask to
 * the session's selected `Authorizer` and return its decision.
 *
 * Replaces the two-method `GatePrompter` role (#556). There is no
 * "can anyone answer" pre-check: absent authority is the `DenyingAuthorizer`,
 * which answers by denying with a `confirmationUnavailable` marker.
 */
export interface AskEscalator {
  escalate(details: PromptPermissionDetails): Promise<PermissionPromptDecision>;
}

/**
 * The node's chain role, as a fact a collaborator can read: does this node's
 * authorizer chain run, or does it relay its asks to a serving node
 * (ADR 0007 §7)?
 *
 * Consumed by the service lifecycle (which broadcasts it on `permissions:ready`
 * so a sibling extension learns it without knowing what a subagent is) and by
 * the registration observer (which records a link registered where no chain
 * runs). Constraint: both depend on this single-method view rather than the
 * selection itself, and neither may re-derive the role from `ctx.hasUI` or
 * `detection.isSubagent(ctx)`: a node with a UI relays when it names another
 * session that is draining its inbox, and decides locally otherwise (#909).
 *
 * Because the selection is remade on every activation, the answer can change
 * within one session — a node stops relaying as soon as its declared parent
 * stops serving.
 */
export interface AdjudicationRole {
  adjudicatesLocally(): boolean;
}

/**
 * Everything {@link AuthorizerSelection} is constructed with: the
 * {@link AuthorizerSelectionDeps} `selectAuthorizer` itself needs, plus the
 * collaborators only the class uses to resolve and run the chain.
 *
 * Named rather than left anonymous on the constructor because the test
 * fixtures mirror it: an addition here is otherwise an addition in two places.
 * `selectAuthorizer` keeps the narrower parameter type (ISP) — it resolves no
 * links and must not see the chain collaborators.
 */
export type AuthorizerSelectionConstructorDeps = AuthorizerSelectionDeps & {
  prompter: PermissionPrompterApi;
  /** The session-scoped query injected into each chain link (ADR 0007 §3). */
  getPermissionQuery: () => PermissionQuery;
  /** Read-only lookup of registered links by name. */
  authorizerRegistry: AuthorizerLookup;
  /** The operator's configured link names, read live per ask. */
  getAuthorizerChain: () => readonly string[];
  /** Told about each configured name the registry could not resolve. */
  chainAudit: UnregisteredLinkAuditor;
  /**
   * This session's auto-approve state, asked per ask whether a scope covers
   * it (ADR 0016 §5). Read live, so a toggle applies to the next ask.
   */
  autoApproval: AutoApproveGrants;
};

/**
 * Context-owning selection root for the Authorizer spine.
 *
 * The rewrite of `PromptingGateway`: owns the stored `ExtensionContext`, runs
 * `selectAuthorizer` once per activation, and implements `AskEscalator` by
 * delegating to the selected `Authorizer` via `PermissionPrompter`.
 *
 * `selectAuthorizer` encodes the liveness decision in *which* `Authorizer` it
 * returns (`LocalUserAuthorizer` / `ParentAuthorizer` when authority is
 * reachable, `DenyingAuthorizer` otherwise), so no separate confirmability
 * predicate survives (#556 dissolved `canConfirm()`).
 */
export class AuthorizerSelection
  implements AskEscalator, AuthorizerSelectionLifecycle, AdjudicationRole
{
  private authority: SelectedAuthority | null = null;
  private relayTarget: PermissionForwardingTarget | null = null;

  constructor(private readonly deps: AuthorizerSelectionConstructorDeps) {}

  /**
   * Select the live authority for `ctx` and store it. The non-terminal
   * chain is composed per ask in {@link escalate}, not here: ADR 0007 §4 lets a
   * link register in a `permissions:ready` handler that may fire after
   * activation, so link resolution is deferred to the session's first ask.
   */
  activate(ctx: ExtensionContext): void {
    const authority = selectAuthorizer(ctx, this.deps);
    this.recordRelayTransition(authority.relayTarget ?? null);
    this.authority = authority;
  }

  /**
   * Record that this node started, stopped, or redirected its relaying.
   *
   * `activate` runs on every turn event, so only a change is worth a line: the
   * pair reads beside the serving node's own
   * `forwarded_permission.serving_started`/`serving_stopped`, which is what
   * makes a misdirected relay a one-line diff across the two sessions. A node
   * that never relays writes nothing at all.
   */
  private recordRelayTransition(
    target: PermissionForwardingTarget | null,
  ): void {
    const previous = this.relayTarget;
    if (previous?.sessionId === target?.sessionId) {
      return;
    }
    this.relayTarget = target;
    if (previous !== null) {
      this.deps.logger.review("forwarded_permission.relay_stopped", {
        targetSessionId: previous.sessionId,
      });
    }
    if (target !== null) {
      this.deps.logger.review("forwarded_permission.relay_started", {
        targetSessionId: target.sessionId,
        channel: target.source,
      });
    }
  }

  /**
   * The chain links for this ask.
   *
   * A node that adjudicates locally resolves its configured names.
   *
   * Constraint: a relaying node resolves none. Its terminal hands the ask to a
   * serving node, which resolves the request against its own recorded authority
   * and escalates it through *its* chain over the same child-fixed facts (#635)
   * — so running links here would adjudicate one ask twice, and a relaying node
   * cannot host a link in the first place (#699). The delegation is recorded
   * rather than reported as a fail-safe skip: an absent link is the design
   * here, not the misconfiguration `authorizer_chain_unregistered_link` exists
   * to surface.
   */
  private linksFor(
    authority: SelectedAuthority,
    requestId: string,
  ): NamedAuthorizer[] {
    const configured = this.deps.getAuthorizerChain();
    if (configured.length === 0) {
      return [];
    }
    if (!authority.adjudicatesLocally) {
      this.deps.logger.review("authorizer_chain_delegated", {
        requestId,
        links: configured,
      });
      return [];
    }
    return this.resolveConfiguredLinks(configured, requestId);
  }

  /**
   * Resolve the operator's `authorizerChain` names to registered links, in
   * config order (ADR 0007 invariant 1).
   *
   * Constraint: an unregistered name is skipped fail-safe (invariant 2 — more
   * prompting, never less) and handed to the chain audit, which records it and
   * tells the operator once per name.
   *
   * Constraint: each resolved link is wrapped in the bounded-delegation
   * envelope so an `allow` on an excluded surface cannot exceed the operator's
   * policy.
   *
   * Constraint: the resolved names are recorded against the ask before any link
   * runs — a link that defers decides nothing and would otherwise leave no
   * evidence it was consulted at all, which is what makes "the judge never ran"
   * and "the judge ran and deferred" indistinguishable in the review log.
   */
  private resolveConfiguredLinks(
    configured: readonly string[],
    requestId: string,
  ): NamedAuthorizer[] {
    const links: NamedAuthorizer[] = [];
    const resolved: string[] = [];
    for (const name of configured) {
      const authorize = this.deps.authorizerRegistry.get(name);
      if (authorize === undefined) {
        this.deps.chainAudit.auditUnregisteredLink({ requestId, name });
        continue;
      }
      resolved.push(name);
      links.push({
        name,
        authorize: encloseInDelegationEnvelope(name, authorize),
      });
    }
    if (resolved.length > 0) {
      this.deps.logger.review("authorizer_chain_resolved", {
        requestId,
        links: resolved,
      });
    }
    return links;
  }

  /**
   * Whether this node adjudicates its own asks. Implements
   * {@link AdjudicationRole}.
   *
   * Reports `true` with no selection stored — before activation, or after
   * deactivation. Production never reads it there (`activate` runs inside
   * `PermissionSession.resetForNewSession`, ahead of every consumer), and
   * "this node adjudicates" is the fail-soft answer: it tells a sibling to
   * register, which a relaying node accepts and records rather than refusing
   * (ADR 0012 decision 4).
   */
  adjudicatesLocally(): boolean {
    return this.authority?.adjudicatesLocally ?? true;
  }

  /** Clear the stored selection. */
  deactivate(): void {
    this.recordRelayTransition(null);
    this.authority = null;
  }

  /**
   * Escalate an ask through the composed chain and return its decision.
   *
   * Resolves this ask's links freshly (so a link registered any time before
   * this first ask is honored) and composes them ahead of the selected
   * terminal. With zero links — no chain configured, or a relaying node that
   * delegates adjudication to the serving node — the composed value **is** the
   * terminal instance, so behavior is identical to a bare terminal escalation.
   *
   * Rejects if no terminal has been selected — i.e. before the session was
   * activated. Implements {@link AskEscalator}.
   */
  escalate(
    details: PromptPermissionDetails,
  ): Promise<PermissionPromptDecision> {
    const authority = this.authority;
    if (authority === null) {
      return Promise.reject(
        new Error("escalate called before the session was activated"),
      );
    }
    const chain = composeAuthorizerChain(
      this.linksFor(authority, details.requestId),
      this.terminalFor(authority, details),
      this.deps.getPermissionQuery(),
      this.deps.logger,
    );
    return this.deps.prompter.prompt(chain, details);
  }

  /**
   * The terminal for this ask: the auto-approve terminal when this node
   * adjudicates and one of its auto-approve scopes covers the ask, the
   * selected terminal otherwise.
   *
   * Constraint: a relaying node never auto-approves. Its ask is adjudicated by
   * the serving node, where auto-approve is set and scoped by requester (ADR
   * 0016 §5). It records the relay when its own auto-approve would have
   * answered, so an operator who turned it on here can see why it did not
   * apply.
   *
   * Constraint: a self-protected ask is never auto-approved (ADR 0016 §9). The
   * selected terminal answers it, a human or, with none reachable, a denial,
   * and the refusal is recorded beside the request.
   *
   * Constraint: see constraints.md, "A self-protected ask stays marked".
   */
  private terminalFor(
    authority: SelectedAuthority,
    details: PromptPermissionDetails,
  ): TerminalAuthorizer {
    const grant = this.deps.autoApproval.grantFor(details);
    if (grant === null) {
      return authority.terminal;
    }
    const selfProtection = details.accessIntent?.selfProtection;
    if (selfProtection !== undefined) {
      this.deps.logger.review("auto_approve_refused", {
        requestId: details.requestId,
        selfProtection,
      });
      return authority.terminal;
    }
    if (details.accessIntentUnparseable) {
      this.deps.logger.review("auto_approve_refused", {
        requestId: details.requestId,
        reason: "unparseable_access_intent",
      });
      return authority.terminal;
    }
    if (!authority.adjudicatesLocally) {
      this.deps.logger.review("auto_approve_delegated", {
        requestId: details.requestId,
      });
      return authority.terminal;
    }
    return new AutoApprovingAuthorizer(grant);
  }
}
