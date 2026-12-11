import type { ExecutedBashCommand, PermissionCheckResult } from "#src/types";
import type { ScopedPermissionResolver } from "./permission-resolver";

/**
 * The first deny a rule gives a command a wrapper unit runs, or `undefined`
 * when no rule denies one (ADR 0013 §10's wrapper combinator, its tightening
 * half).
 *
 * Walks the executed commands depth-first in source order, so a payload holding
 * a wrapper reaches the command that wrapper runs in turn, and the first deny
 * decides; a command's own deny stops the walk before the commands it runs.
 * Each command resolves as a `bash-command` intent in the spellings it carries.
 *
 * Only a `deny` is read: an `ask` or `allow` there never reaches the wrapper
 * unit, so a misread executed command can deny too much and never relieve
 * anything. The result names the denied command; the caller renames it onto
 * the wrapper unit it judges.
 *
 * Shared by the local gate and a serving node judging a forwarded asking unit,
 * so the two read the executed commands identically.
 */
export function firstExecutedCommandDeny(
  executed: readonly ExecutedBashCommand[],
  agentName: string | undefined,
  resolver: ScopedPermissionResolver,
): PermissionCheckResult | undefined {
  for (const node of executed) {
    const own = resolver.resolve({
      kind: "bash-command",
      surface: "bash",
      command: node.command,
      spellings: node.spellings ?? [],
      agentName,
    });
    const denied =
      own.state === "deny"
        ? own
        : firstExecutedCommandDeny(
            node.executedCommands ?? [],
            agentName,
            resolver,
          );
    if (denied) return denied;
  }
  return undefined;
}
