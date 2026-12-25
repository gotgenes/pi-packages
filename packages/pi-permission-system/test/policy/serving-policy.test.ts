import { homedir } from "node:os";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { warmBashParser } from "#src/access-intent/bash/parser";
import type { ForwardedAccessIntent } from "#src/authority/permission-forwarding";
import { PermissionManager } from "#src/policy/permission-manager";
import { PermissionResolver } from "#src/policy/permission-resolver";
import type { ConfigRule } from "#src/policy/rule-suspension";
import { ResolverServingPolicy } from "#src/policy/serving-policy";
import {
  NO_SUSPENSION_AUDIT,
  SuspensionAudit,
} from "#src/policy/suspension-audit";
import { SessionApproval } from "#src/session/session-approval";
import { SessionRules } from "#src/session/session-rules";
import { SuspendedRules } from "#src/session/suspended-rules";
import type {
  PermissionCheckResult,
  PermissionState,
  ScopeConfig,
} from "#src/types";
import { makeForwardedAccessIntent } from "#test/helpers/forwarding-fixtures";
import { decideBashChain } from "#test/helpers/gate-fixtures";
import {
  createInMemoryGlobalManager,
  createInMemoryPolicyLoader,
  createManagerWithConfig,
} from "#test/helpers/manager-harness";

const WRAPPER = "<indirection-bash-wrapper>";

/** Resolves a request under one id, for tests whose claim does not name it. */
interface RequestJudge {
  resolve(intent: ForwardedAccessIntent): PermissionCheckResult;
}

function judgeOver(resolver: PermissionResolver): RequestJudge {
  const policy = new ResolverServingPolicy(resolver, NO_SUSPENSION_AUDIT);
  return { resolve: (intent) => policy.resolve(intent, "request-1") };
}

describe("ResolverServingPolicy over real recorded authority", () => {
  // The serving composition index.ts constructs, over a filesystem-backed
  // PermissionManager: the surface-family fold is what keeps a parent's
  // recorded `path` deny answering a child's bare-surface request. Resolving
  // an emptied bare surface would fall through to the universal default and
  // escalate a hard deny into an approvable prompt (#712, #806).
  function servingPolicyOver(
    permission: Record<string, unknown>,
  ): RequestJudge & { cleanup: () => void } {
    const { manager, cleanup } = createManagerWithConfig(permission);
    const judge = judgeOver(
      new PermissionResolver(manager, new SessionRules()),
    );
    return { ...judge, cleanup };
  }

  /**
   * The child-fixed match set a real child sends for `/secrets/id_rsa`: an
   * out-of-cwd absolute path has no cwd-relative alias, so `matchValues()`
   * yields the one entry.
   */
  const secretMatchValues = ["/secrets/id_rsa"];

  test("hard-denies a bare-surface child request the parent's bare path config denies", () => {
    const policy = servingPolicyOver({
      "*": "allow",
      path: { "/secrets/*": "deny" },
    });
    try {
      const result = policy.resolve(
        makeForwardedAccessIntent({
          surface: "path",
          matchValues: secretMatchValues,
          boundaryValue: "/secrets/id_rsa",
        }),
      );
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("/secrets/*");
    } finally {
      policy.cleanup();
    }
  });

  test("hard-denies when only one direction of the parent's config denies", () => {
    const policy = servingPolicyOver({
      "*": "allow",
      path_write: { "/secrets/*": "deny" },
    });
    try {
      const result = policy.resolve(
        makeForwardedAccessIntent({
          surface: "path",
          matchValues: secretMatchValues,
          boundaryValue: "/secrets/id_rsa",
        }),
      );
      expect(result.state).toBe("deny");
      expect(result.toolName).toBe("path_write");
    } finally {
      policy.cleanup();
    }
  });

  test("answers a child that already named a direction on that surface alone", () => {
    const policy = servingPolicyOver({
      "*": "allow",
      external_directory: { "*": "ask" },
      external_directory_read: { "/dev-root/*": "allow" },
    });
    try {
      const forRead = policy.resolve(
        makeForwardedAccessIntent({
          surface: "external_directory_read",
          matchValues: ["/dev-root/x"],
          boundaryValue: "/dev-root/x",
        }),
      );
      expect(forRead.state).toBe("allow");

      const forWrite = policy.resolve(
        makeForwardedAccessIntent({
          surface: "external_directory_write",
          matchValues: ["/dev-root/x"],
          boundaryValue: "/dev-root/x",
        }),
      );
      expect(forWrite.state).toBe("ask");
    } finally {
      policy.cleanup();
    }
  });

  test("hard-denies a directional child request the parent's bare path config denies (#807)", () => {
    // Since #807 a child's bash gate can prove a direction, so `path_read` is
    // the first surface a *bash* child sends. The parent's config names only
    // the bare family, and the deny must still reach it — here through
    // load-time sugar expansion rather than through the resolver's fold, which
    // a directional request bypasses entirely.
    const policy = servingPolicyOver({
      "*": "allow",
      path: { "/secrets/*": "deny" },
    });
    try {
      const result = policy.resolve(
        makeForwardedAccessIntent({
          surface: "path_read",
          matchValues: secretMatchValues,
          boundaryValue: "/secrets/id_rsa",
        }),
      );
      expect(result.state).toBe("deny");
      expect(result.matchedPattern).toBe("/secrets/*");
    } finally {
      policy.cleanup();
    }
  });

  test("leaves an unmatched path request without a pattern, so no gate fires (#58)", () => {
    const policy = servingPolicyOver({ "*": "allow", read: "allow" });
    try {
      const result = policy.resolve(
        makeForwardedAccessIntent({
          surface: "path",
          matchValues: ["/some/file.ts"],
          boundaryValue: "/some/file.ts",
        }),
      );
      expect(result.matchedPattern).toBeUndefined();
    } finally {
      policy.cleanup();
    }
  });
});

describe("ResolverServingPolicy honors the floor the child raised", () => {
  const flooredIntent = makeForwardedAccessIntent({
    surface: "bash",
    matchValues: ["sudo rm x"],
    floor: WRAPPER,
  });

  test("clamps an allow rule to an ask naming the floor", () => {
    const result = servingPolicyOver({ "*": "allow" }).resolve(flooredIntent);
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe(WRAPPER);
    expect(result.floor).toBe(WRAPPER);
  });

  test("clamps an asking unit's allow to an ask naming that unit's floor", () => {
    const result = servingPolicyOver({ "*": "allow" }).resolve(
      unitsIntent({
        command: "sudo rm x",
        matchedPattern: "*",
        floor: WRAPPER,
      }),
    );
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe(WRAPPER);
    expect(result.floor).toBe(WRAPPER);
  });

  test("answers the same intent from the allow rule when no floor was raised", () => {
    const { floor: _floor, ...unfloored } = flooredIntent;
    const result = servingPolicyOver({ "*": "allow" }).resolve(unfloored);
    expect(result.state).toBe("allow");
    expect(result.matchedPattern).toBe("*");
  });

  test("still denies what a deny rule covers", () => {
    const result = servingPolicyOver({
      "*": "allow",
      "sudo *": "deny",
    }).resolve(flooredIntent);
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("sudo *");
  });

  test("leaves an ask rule's own pattern", () => {
    const result = servingPolicyOver({ "*": "ask" }).resolve(flooredIntent);
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("*");
    expect(result.floor).toBeUndefined();
  });

  test("approves a command the serving session already granted", () => {
    const sessionRules = new SessionRules();
    sessionRules.recordSessionApproval(
      SessionApproval.single("bash", "sudo rm x"),
      "prompt",
    );
    const result = servingPolicyOver(
      { "*": "allow" },
      { sessionRules },
    ).resolve(flooredIntent);
    expect(result.state).toBe("allow");
    expect(result.source).toBe("session");
  });

  test("does not let a whole-session grant override the serving node's config deny", () => {
    const sessionRules = new SessionRules();
    sessionRules.recordSessionApproval(
      SessionApproval.single("bash", "systemctl restart *"),
      "serving",
    );
    const result = servingPolicyOver(
      { "*": "ask", "systemctl restart trader": "deny" },
      { sessionRules },
    ).resolve(
      makeForwardedAccessIntent({
        surface: "bash",
        matchValues: ["systemctl restart trader"],
      }),
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("systemctl restart trader");
  });
});

describe("ResolverServingPolicy judges every unit the child left asking", () => {
  const chainIntent = makeForwardedAccessIntent({
    surface: "bash",
    matchValues: ["ls"],
    askingUnits: [{ command: "ls" }, { command: "rm -rf /tmp/x" }],
  });

  test("asks when a unit the parent's rules never allowed rides an allowed one", () => {
    const result = servingPolicyOver({ "*": "ask", "ls*": "allow" }).resolve(
      chainIntent,
    );
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("*");
  });

  test("denies when the parent's rules deny a unit that did not win on the child", () => {
    const result = servingPolicyOver({
      "*": "ask",
      "ls*": "allow",
      "rm *": "deny",
    }).resolve(chainIntent);
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("rm *");
  });

  test("approves when the parent's rules allow every unit", () => {
    const result = servingPolicyOver({ "*": "allow" }).resolve(chainIntent);
    expect(result.state).toBe("allow");
  });

  test("a session grant covering one unit leaves a floored sibling asking", () => {
    const result = servingPolicyOver(
      { "*": "allow" },
      { sessionRules: sessionGranting("git push *") },
    ).resolve(
      makeForwardedAccessIntent({
        surface: "bash",
        matchValues: ["git push origin main"],
        floor: WRAPPER,
        askingUnits: [
          { command: "git push origin main" },
          { command: "sudo rm y", floor: WRAPPER },
        ],
      }),
    );
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe(WRAPPER);
  });

  test("honors each unit's own floor rather than the chain's", () => {
    const result = servingPolicyOver(
      { "*": "allow" },
      { sessionRules: sessionGranting("sudo rm y") },
    ).resolve(
      makeForwardedAccessIntent({
        surface: "bash",
        matchValues: ["ls"],
        floor: WRAPPER,
        askingUnits: [
          { command: "ls" },
          { command: "sudo rm y", floor: WRAPPER },
        ],
      }),
    );
    expect(result.state).toBe("allow");
  });

  test("judges the single value alone when the request carries no units", () => {
    const { askingUnits: _askingUnits, ...singleValue } = chainIntent;
    const result = servingPolicyOver({ "*": "ask", "ls*": "allow" }).resolve(
      singleValue,
    );
    expect(result.state).toBe("allow");
    expect(result.matchedPattern).toBe("ls*");
  });
});

describe("ResolverServingPolicy matches each unit in the spellings the child fixed", () => {
  // A home no host has, so a match proves the spelling was used as the child
  // fixed it rather than recomputed on this node.
  const spelledTool = {
    command: "~/bin/tool",
    spellings: ["/child-home/bin/tool"],
  };
  const homeDeny: Record<string, PermissionState> = {
    "*": "allow",
    "/child-home/bin/*": "deny",
  };

  test("denies a unit a deny reaches only through its spelling", () => {
    const result = servingPolicyOver(homeDeny).resolve(
      unitsIntent(spelledTool),
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("/child-home/bin/*");
  });

  test("answers the same unit as typed when the child sent no spellings", () => {
    const result = servingPolicyOver(homeDeny).resolve(
      unitsIntent({ command: "~/bin/tool" }),
    );
    expect(result.state).toBe("allow");
    expect(result.matchedPattern).toBe("*");
  });

  test("denies a relative argument a rule names in its absolute spelling", () => {
    const result = servingPolicyOver({
      "*": "allow",
      "rm /tmp/builds/*": "deny",
    }).resolve(
      unitsIntent({ command: "rm builds/x", spellings: ["rm /tmp/builds/x"] }),
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("rm /tmp/builds/*");
  });

  test("approves a unit a session grant written with ~ covers", () => {
    const sessionRules = new SessionRules();
    sessionRules.recordSessionApproval(
      SessionApproval.single("bash", "~/bin/tool"),
      "prompt",
    );
    const result = servingPolicyOver({ "*": "ask" }, { sessionRules }).resolve(
      unitsIntent({
        command: "~/bin/tool",
        spellings: [`${homedir()}/bin/tool`],
      }),
    );
    expect(result.state).toBe("allow");
    expect(result.source).toBe("session");
  });

  test("still asks on a floored unit an allow reaches through its spelling", () => {
    const result = servingPolicyOver({
      "*": "ask",
      "sudo /child-home/bin/*": "allow",
    }).resolve(
      unitsIntent({
        command: "sudo ~/bin/x",
        spellings: ["sudo /child-home/bin/x"],
        floor: WRAPPER,
      }),
    );
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe(WRAPPER);
  });

  test("denies a chain whose spelled unit the parent denies", () => {
    const result = servingPolicyOver(homeDeny).resolve(
      unitsIntent({ command: "ls" }, spelledTool),
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("/child-home/bin/*");
  });
});

describe("ResolverServingPolicy denies a unit whose executed command its rules deny", () => {
  /** `sudo rm x` as a child under `bash: {"*": "ask"}` forwards it. */
  const sudoRm = {
    command: "sudo rm x",
    matchedPattern: "*",
    executedCommands: [{ command: "rm x" }],
  };

  test.each<[string, Record<string, PermissionState>]>([
    ["a permissive catch-all", { "*": "allow", "rm *": "deny" }],
    ["an asking catch-all", { "*": "ask", "rm *": "deny" }],
  ])("denies under %s, named on the unit", (_, bash) => {
    const result = servingPolicyOver(bash).resolve(unitsIntent(sudoRm));
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("rm *");
    expect(result.command).toBe("sudo rm x");
  });

  test("denies before the floor the child raised is honored", () => {
    const result = servingPolicyOver({ "*": "allow", "rm *": "deny" }).resolve(
      unitsIntent({ ...sudoRm, floor: WRAPPER }),
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("rm *");
  });

  test("denies past the serving session's grant on the unit", () => {
    const result = servingPolicyOver(
      { "*": "ask", "rm *": "deny" },
      { sessionRules: sessionGranting("sudo rm x") },
    ).resolve(unitsIntent(sudoRm));
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("rm *");
  });

  test("reports the unit's own deny when its own rule denies too", () => {
    const result = servingPolicyOver({
      "*": "allow",
      "sudo *": "deny",
      "rm *": "deny",
    }).resolve(unitsIntent(sudoRm));
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("sudo *");
  });

  test("denies through a command an executed command runs in turn", () => {
    const result = servingPolicyOver({ "*": "allow", "rm *": "deny" }).resolve(
      unitsIntent({
        command: "bash -c 'sudo rm x'",
        executedCommands: [
          { command: "sudo rm x", executedCommands: [{ command: "rm x" }] },
        ],
      }),
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("rm *");
  });

  test("matches an executed command in the spellings the child fixed", () => {
    const result = servingPolicyOver({
      "*": "allow",
      "/child-home/bin/*": "deny",
    }).resolve(
      unitsIntent({
        command: "sudo ~/bin/tool",
        executedCommands: [
          { command: "~/bin/tool", spellings: ["/child-home/bin/tool"] },
        ],
      }),
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("/child-home/bin/*");
  });

  test("keeps the floor's ask when the parent only asks about the executed command", () => {
    const result = servingPolicyOver({ "*": "allow", "rm *": "ask" }).resolve(
      unitsIntent({ ...sudoRm, floor: WRAPPER }),
    );
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe(WRAPPER);
  });

  test("denies a chain whose wrapper unit runs a denied command", () => {
    const result = servingPolicyOver({ "*": "allow", "rm *": "deny" }).resolve(
      unitsIntent({ command: "ls", matchedPattern: "*" }, sudoRm),
    );
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("rm *");
  });

  test("answers a unit from an older child, which carries no executed commands, as before", () => {
    const { executedCommands: _executedCommands, ...olderChild } = sudoRm;
    const result = servingPolicyOver({ "*": "allow", "rm *": "deny" }).resolve(
      unitsIntent(olderChild),
    );
    expect(result.state).toBe("allow");
    expect(result.matchedPattern).toBe("*");
  });
});

describe("a forwarded unit is floored as the serving node's own gate floors it", () => {
  // The child's real gate under a catch-all ask forwards its asking units; the
  // serving node's answer to them must be the answer its own gate gives the
  // same command.
  beforeAll(async () => {
    await warmBashParser();
  });

  function servedFromChild(
    command: string,
    parent: Record<string, PermissionState>,
  ): PermissionCheckResult {
    const child = decideBashChain({ "*": "ask" }, command);
    return servingPolicyOver(parent).resolve(
      unitsIntent(...(child.askingUnits ?? [])),
    );
  }

  const commands = [
    "sudo rm x",
    "xargs rm",
    "bash -c 'git status'",
    "eval ls",
    "git commit -F - <<'MSG' 2>&1 | tail -4\nmsg\nMSG",
    "cat <<EOF ; rm -rf /tmp/x\nb\nEOF",
    "sudo ls",
    "xargs grep -l foo",
    "time rm x",
    "env",
    "ls",
    "ls && sudo rm x",
  ];
  const parents: Record<string, PermissionState>[] = [
    { "*": "allow" },
    { "*": "ask" },
    { "*": "allow", "sudo *": "deny" },
  ];

  test.each(
    commands.flatMap((command) =>
      parents.map((parent) => ({ command, parent })),
    ),
  )("$command under $parent", ({ command, parent }) => {
    const own = decideBashChain(parent, command);
    const served = servedFromChild(command, parent);
    expect({
      state: served.state,
      matchedPattern: served.matchedPattern,
    }).toStrictEqual({ state: own.state, matchedPattern: own.matchedPattern });
  });

  // An exempt wrapper's allow is handed to the command it runs, which the
  // wire does not carry, so a serving `allow` stands where the serving node's
  // own gate asks on the inner command's rule. Tracked as a residual of its own.
  test.fails("time rm x under a parent that asks on rm", () => {
    const parent: Record<string, PermissionState> = {
      "*": "allow",
      "rm *": "ask",
    };
    expect(servedFromChild("time rm x", parent).state).toBe(
      decideBashChain(parent, "time rm x").state,
    );
  });
});

/** A forwarded bash intent whose value is its first asking unit. */
function unitsIntent(
  ...askingUnits: NonNullable<ForwardedAccessIntent["askingUnits"]>
): ForwardedAccessIntent {
  return makeForwardedAccessIntent({
    surface: "bash",
    matchValues: [askingUnits[0]?.command ?? ""],
    askingUnits,
  });
}

/** Serving session rules holding one `bash` grant for `pattern`. */
function sessionGranting(pattern: string): SessionRules {
  const sessionRules = new SessionRules();
  sessionRules.recordSessionApproval(
    SessionApproval.single("bash", pattern),
    "prompt",
  );
  return sessionRules;
}

function servingPolicyOver(
  bash: Record<string, PermissionState>,
  options: { sessionRules?: SessionRules } = {},
): RequestJudge {
  return judgeOver(
    new PermissionResolver(
      createInMemoryGlobalManager({ permission: { bash } }),
      options.sessionRules ?? new SessionRules(),
    ),
  );
}

describe("a forwarded request a suspended rule would have decided", () => {
  const rmDeny: ConfigRule = {
    surface: "bash",
    pattern: "rm *",
    action: "deny",
    origin: {
      layer: "config",
      scope: "global",
      file: "/in-memory/global.json",
    },
  };

  /** The serving policy over `rm *` denied, and the log its audit writes to. */
  function auditedPolicy() {
    const suspension = new SuspendedRules();
    const resolver = new PermissionResolver(
      new PermissionManager({
        policyLoader: createInMemoryPolicyLoader([
          {
            name: "global",
            config: { permission: { bash: { "*": "allow", "rm *": "deny" } } },
            floorsWhenInvalid: false,
          },
        ]),
        suspension,
      }),
      new SessionRules(),
    );
    const review =
      vi.fn<(event: string, details: Record<string, unknown>) => void>();
    const policy = new ResolverServingPolicy(
      resolver,
      new SuspensionAudit(suspension, resolver, { review }),
    );
    return { policy, suspension, review };
  }

  const rmRequest = makeForwardedAccessIntent({
    matchValues: ["rm x"],
    principal: { sessionId: "child-7", agentName: "Explore" },
  });

  test("is answered by the remaining rules and recorded under its own id", () => {
    const { policy, suspension, review } = auditedPolicy();
    suspension.suspend(rmDeny);

    expect(policy.resolve(rmRequest, "req-42").state).toBe("allow");

    expect(review.mock.calls).toEqual([
      [
        "config_rule.suspensions_checked",
        {
          source: "forwarded_request",
          requestId: "req-42",
          requesterAgentName: "Explore",
          requesterSessionId: "child-7",
          suspendedRules: [rmDeny],
        },
      ],
    ]);
  });

  test("records the rule of each asking unit of a chain", () => {
    const { policy, suspension, review } = auditedPolicy();
    suspension.suspend(rmDeny);

    policy.resolve(
      makeForwardedAccessIntent({
        matchValues: ["ls"],
        askingUnits: [{ command: "ls" }, { command: "rm x" }],
      }),
      "req-43",
    );

    expect(review).toHaveBeenCalledExactlyOnceWith(
      "config_rule.suspensions_checked",
      expect.objectContaining({ suspendedRules: [rmDeny] }),
    );
  });

  test("records nothing while no rule is suspended", () => {
    const { policy, review } = auditedPolicy();

    expect(policy.resolve(rmRequest, "req-44").state).toBe("deny");

    expect(review).not.toHaveBeenCalled();
  });
});

describe("a self-protected forwarded ask reaches a human", () => {
  const configPath = "/repo/.pi/extensions/pi-permission-system/config.json";

  function servingPolicyWith(
    permission: ScopeConfig["permission"],
    sessionRules = new SessionRules(),
  ): RequestJudge {
    return judgeOver(
      new PermissionResolver(
        createInMemoryGlobalManager({ permission }),
        sessionRules,
      ),
    );
  }

  const protectedWrite = makeForwardedAccessIntent({
    surface: "path_write",
    matchValues: [configPath],
    boundaryValue: configPath,
    selfProtection: "policy-file",
  });

  test("floors the serving node's allow to an ask naming the protection", () => {
    const result = servingPolicyWith({ "*": "allow" }).resolve(protectedWrite);
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("<policy-file>");
  });

  test("answers the same write from the allow rule when it is not protected", () => {
    const { selfProtection: _protection, ...unprotected } = protectedWrite;
    const result = servingPolicyWith({ "*": "allow" }).resolve(unprotected);
    expect(result.state).toBe("allow");
  });

  test("floors a serving session grant that covers the write", () => {
    const sessionRules = new SessionRules();
    sessionRules.recordSessionApproval(
      SessionApproval.single("path_write", "/repo/*"),
      "serving",
    );
    const result = servingPolicyWith({ "*": "ask" }, sessionRules).resolve(
      protectedWrite,
    );
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("<policy-file>");
  });

  test("still denies what a serving deny covers", () => {
    const result = servingPolicyWith({
      "*": "allow",
      path_write: { "/repo/.pi/*": "deny" },
    }).resolve(protectedWrite);
    expect(result.state).toBe("deny");
    expect(result.matchedPattern).toBe("/repo/.pi/*");
  });

  test("floors a relaxed pi launch the serving node's bash rules allow", () => {
    const result = servingPolicyWith({ "*": "allow" }).resolve(
      makeForwardedAccessIntent({
        surface: "bash",
        matchValues: ["pi --auto-approve"],
        selfProtection: "relaxed-launch",
      }),
    );
    expect(result.state).toBe("ask");
    expect(result.matchedPattern).toBe("<relaxed-pi-launch>");
  });
});
