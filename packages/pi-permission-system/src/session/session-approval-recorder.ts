import type { SessionGrantedBy } from "#src/policy/rule";
import type { SessionApproval } from "./session-approval";

/**
 * Records a granted session-scoped approval into the session ruleset, with
 * how it was granted, which each rule it records names in its origin.
 */
export interface SessionApprovalRecorder {
  recordSessionApproval(
    approval: SessionApproval,
    grantedBy: SessionGrantedBy,
  ): void;
}
