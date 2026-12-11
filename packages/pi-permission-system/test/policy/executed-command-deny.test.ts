import { describe, expect, it } from "vitest";
import { firstExecutedCommandDeny } from "#src/policy/executed-command-deny";
import { PermissionResolver } from "#src/policy/permission-resolver";
import { SessionRules } from "#src/session/session-rules";
import type { PermissionState } from "#src/types";
import { createInMemoryGlobalManager } from "#test/helpers/manager-harness";

function resolverOver(bash: Record<string, PermissionState>) {
  return new PermissionResolver(
    createInMemoryGlobalManager({ permission: { bash } }),
    new SessionRules(),
  );
}

describe("firstExecutedCommandDeny", () => {
  it("finds no deny among no executed commands", () => {
    expect(
      firstExecutedCommandDeny([], undefined, resolverOver({ "*": "deny" })),
    ).toBeUndefined();
  });

  it("returns the rule that denies an executed command, naming that command", () => {
    const denied = firstExecutedCommandDeny(
      [{ command: "rm x" }],
      undefined,
      resolverOver({ "*": "allow", "rm *": "deny" }),
    );
    expect(denied?.state).toBe("deny");
    expect(denied?.matchedPattern).toBe("rm *");
    expect(denied?.command).toBe("rm x");
  });

  it("reports the first denied command in source order", () => {
    const denied = firstExecutedCommandDeny(
      [{ command: "git push x" }, { command: "rm x" }],
      undefined,
      resolverOver({ "*": "allow", "git push *": "deny", "rm *": "deny" }),
    );
    expect(denied?.matchedPattern).toBe("git push *");
  });

  it("reports a command's own deny before any deny on the commands it runs", () => {
    const denied = firstExecutedCommandDeny(
      [{ command: "sudo rm x", executedCommands: [{ command: "rm x" }] }],
      undefined,
      resolverOver({ "*": "allow", "sudo *": "deny", "rm *": "deny" }),
    );
    expect(denied?.matchedPattern).toBe("sudo *");
  });

  it("denies through a command an executed command runs in turn", () => {
    const denied = firstExecutedCommandDeny(
      [{ command: "sudo rm x", executedCommands: [{ command: "rm x" }] }],
      undefined,
      resolverOver({ "*": "allow", "rm *": "deny" }),
    );
    expect(denied?.matchedPattern).toBe("rm *");
    expect(denied?.command).toBe("rm x");
  });

  it("matches an executed command in the spellings it carries", () => {
    const denied = firstExecutedCommandDeny(
      [{ command: "~/bin/tool", spellings: ["/child-home/bin/tool"] }],
      undefined,
      resolverOver({ "*": "allow", "/child-home/bin/*": "deny" }),
    );
    expect(denied?.matchedPattern).toBe("/child-home/bin/*");
  });

  it("reads nothing but a deny", () => {
    const denied = firstExecutedCommandDeny(
      [{ command: "rm x" }, { command: "ls" }],
      undefined,
      resolverOver({ "*": "allow", "rm *": "ask" }),
    );
    expect(denied).toBeUndefined();
  });
});
