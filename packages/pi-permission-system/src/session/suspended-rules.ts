import type { Rule } from "#src/policy/rule";
import {
  type ConfigRule,
  configRuleIdentity,
  isConfigRule,
  type RuleSuspension,
} from "#src/policy/rule-suspension";

/**
 * Ephemeral in-memory store of the config rules the human suspended.
 *
 * It holds identities rather than rules, so a rule deleted from its file and
 * put back unchanged is still suspended (see {@link configRuleIdentity}).
 *
 * Cleared on session_shutdown — never persisted to disk.
 */
export class SuspendedRules implements RuleSuspension {
  private readonly identities = new Set<string>();
  private changes = 0;

  get revision(): number {
    return this.changes;
  }

  isActive(): boolean {
    return this.identities.size > 0;
  }

  isSuspended(rule: Rule): boolean {
    return isConfigRule(rule) && this.identities.has(configRuleIdentity(rule));
  }

  /** Suspend `rule`; returns whether it was not suspended already. */
  suspend(rule: ConfigRule): boolean {
    if (this.isSuspended(rule)) return false;
    this.identities.add(configRuleIdentity(rule));
    this.changes += 1;
    return true;
  }

  /** Put `rule` back in effect; returns whether it was suspended. */
  restore(rule: ConfigRule): boolean {
    if (!this.identities.delete(configRuleIdentity(rule))) return false;
    this.changes += 1;
    return true;
  }

  /** Put every suspended rule back in effect. */
  clear(): void {
    if (!this.isActive()) return;
    this.identities.clear();
    this.changes += 1;
  }
}
