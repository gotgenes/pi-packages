import type {
  AccessIntent,
  PathValuesAccessIntent,
} from "#src/access-intent/access-intent";
import type { PermissionCheckResult } from "#src/types";
import type { Rule } from "./rule";
import {
  type ConfigRule,
  configRuleIdentity,
  NO_SUSPENSION,
  type RuleSuspension,
} from "./rule-suspension";

/** Any intent a check is made with, a forwarded request's included. */
type CheckedIntent = AccessIntent | PathValuesAccessIntent;

/** What answers a check, over the intents `I` its caller makes. */
interface CheckResolver<I extends CheckedIntent> {
  resolve(intent: I): PermissionCheckResult;
}

/** Names the suspended rule a check would have been decided by. */
export interface SuspendedDeciders {
  suspendedRuleDeciding(intent: CheckedIntent): ConfigRule | null;
}

interface ReviewLog {
  review(event: string, details: Record<string, unknown>): void;
}

/**
 * Records, once per request, the suspended rules that would have decided one of
 * its checks.
 *
 * A call that runs because of a suspension is decided by whatever rule is left,
 * and that rule's own record cannot say a suspension was involved. Nor could a
 * check result carry it: the path gate returns nothing when only the default
 * matched, and a bash chain and a path family each keep one of several checks.
 */
export class SuspensionAudit {
  constructor(
    private readonly suspension: Pick<RuleSuspension, "isActive">,
    private readonly deciders: SuspendedDeciders,
    private readonly log: ReviewLog,
  ) {}

  /** A witness for one request, answering its checks through `resolver`. */
  witness<I extends CheckedIntent>(
    resolver: CheckResolver<I>,
  ): SuspensionWitness<I> {
    return new SuspensionWitness(
      resolver,
      this.suspension,
      this.deciders,
      this.log,
    );
  }
}

/**
 * The resolver one request's checks go through, which notes the suspended rules
 * they would have been decided by. Constraint: it never changes an answer.
 */
export class SuspensionWitness<I extends CheckedIntent>
  implements CheckResolver<I>
{
  /** Whether any check ran while a rule was suspended. */
  private checked = false;
  private readonly suspendedRules = new Map<string, ConfigRule>();

  constructor(
    private readonly resolver: CheckResolver<I>,
    private readonly suspension: Pick<RuleSuspension, "isActive">,
    private readonly deciders: SuspendedDeciders,
    private readonly log: ReviewLog,
  ) {}

  resolve(intent: I): PermissionCheckResult {
    if (this.suspension.isActive()) {
      this.checked = true;
      const rule = this.deciders.suspendedRuleDeciding(intent);
      if (rule !== null) {
        this.suspendedRules.set(configRuleIdentity(rule), rule);
      }
    }
    return this.resolver.resolve(intent);
  }

  /**
   * Write the request's one entry, under the fields that name the request.
   *
   * Constraint: an empty list is written too. It says the request was checked
   * and no suspended rule would have decided a check, which no entry at all
   * could not. It does not say the suspension changed nothing: suspending an
   * `mcp` rule can add or withdraw the MCP baseline, and suspending an `allow`
   * or an `ask` can leave a config `deny` that is final over a session rule.
   */
  report(request: Record<string, unknown>): void {
    if (!this.checked) return;
    this.log.review("config_rule.suspensions_checked", {
      ...request,
      suspendedRules: [...this.suspendedRules.values()].map(ruleRecord),
    });
  }
}

function ruleRecord({
  surface,
  pattern,
  action,
  origin,
}: ConfigRule): Pick<Rule, "surface" | "pattern" | "action" | "origin"> {
  return { surface, pattern, action, origin };
}

/** The audit of a policy no rule of which can be suspended. */
export const NO_SUSPENSION_AUDIT = new SuspensionAudit(
  NO_SUSPENSION,
  { suspendedRuleDeciding: () => null },
  { review: () => {} },
);
