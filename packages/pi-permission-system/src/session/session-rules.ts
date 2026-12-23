import { surfaceFamilyMembers } from "#src/access-intent/path-surfaces";
import type { Rule, Ruleset, SessionGrantedBy } from "#src/policy/rule";
import type { SessionApproval } from "./session-approval";
import type { SessionApprovalRecorder } from "./session-approval-recorder";

/**
 * Ephemeral in-memory store of the session layer's rules.
 *
 * An approval is stored as a `Rule` with `action: "allow"`; the rules view may
 * then remove a rule or give it any action. The ruleset is directly usable
 * with `evaluate()` — no custom matching engine needed.
 *
 * Constraint: a rule is keyed by its surface and pattern. Placing one removes
 * any rule with the same key and appends it, so a re-grant moves the rule last
 * and the latest decision wins among session rules.
 *
 * Cleared on session_shutdown — never persisted to disk.
 */
export class SessionRules implements SessionApprovalRecorder {
  private rules: Ruleset = [];

  /**
   * Record a wildcard pattern as approved for the given surface.
   *
   * A session approval is a policy source under ADR 0013 §9, so it expands the
   * same way a config key does: an approval on a bare family surface becomes
   * one rule per directional member, and one on a directional surface stays a
   * single rule. Without the expansion an approval would sit on a surface no
   * query names, and the next ask for the same path would prompt again.
   *
   * Constraint: see constraints.md, "No rule sits on a bare path family".
   */
  approve(surface: string, pattern: string, grantedBy: SessionGrantedBy): void {
    for (const target of surfaceFamilyMembers(surface) ?? [surface]) {
      this.place({
        surface: target,
        pattern,
        action: "allow",
        origin: { layer: "session", grantedBy },
      });
    }
  }

  /**
   * Remove the rule keyed by `surface` and `pattern`; returns it, or
   * `undefined` when the session layer holds none.
   */
  remove(surface: string, pattern: string): Rule | undefined {
    const removed = this.find(surface, pattern);
    if (removed !== undefined) {
      this.rules = this.rules.filter((rule) => rule !== removed);
    }
    return removed;
  }

  /**
   * Give the rule keyed by `surface` and `pattern` a new action, moved last
   * and granted by the command; returns it before and after, or `undefined`
   * when the session layer holds none.
   */
  setAction(
    surface: string,
    pattern: string,
    action: Rule["action"],
  ): { before: Rule; after: Rule } | undefined {
    const before = this.find(surface, pattern);
    if (before === undefined) return undefined;
    const after: Rule = {
      surface,
      pattern,
      action,
      origin: { layer: "session", grantedBy: "command" },
    };
    this.place(after);
    return { before, after };
  }

  /** Return a defensive copy of the current session ruleset. */
  getRuleset(): Ruleset {
    return [...this.rules];
  }

  /**
   * Record every grant from a `SessionApproval` value object.
   *
   * The loop lives here so callers never need to know how many grants an
   * approval carries — they just tell the store to record it. Constraint: each
   * grant is recorded on the surface it names, so an ask whose paths proved
   * different directions grants each path only its own (#810).
   */
  recordSessionApproval(
    approval: SessionApproval,
    grantedBy: SessionGrantedBy,
  ): void {
    for (const { surface, pattern } of approval.grants) {
      this.approve(surface, pattern, grantedBy);
    }
  }

  /** Remove all session approvals. */
  clear(): void {
    this.rules = [];
  }

  private find(surface: string, pattern: string): Rule | undefined {
    return this.rules.find(
      (rule) => rule.surface === surface && rule.pattern === pattern,
    );
  }

  /** Append `rule`, replacing any rule with the same surface and pattern. */
  private place(rule: Rule): void {
    this.rules = this.rules.filter(
      (existing) =>
        existing.surface !== rule.surface || existing.pattern !== rule.pattern,
    );
    this.rules.push(rule);
  }
}
