import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BashProgram } from "#src/access-intent/bash/program";
import {
  type ProtectedRoot,
  projectSelfProtectedRoots,
} from "#src/config/extension-paths";
import type {
  GateDescriptor,
  GateResult,
} from "#src/handlers/gates/descriptor";
import { isGateDescriptor } from "#src/handlers/gates/descriptor";
import { describeSelfProtectionGate } from "#src/handlers/gates/self-protection";
import { posixPathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";
import { ProtectedPaths } from "#src/path/protected-paths";
import { PermissionResolver } from "#src/policy/permission-resolver";
import { SessionApproval } from "#src/session/session-approval";
import { SessionRules } from "#src/session/session-rules";
import { ToolAccessExtractorRegistry } from "#src/tool-input/tool-access-extractor-registry";
import type { ScopeConfig, SelfProtection } from "#src/types";
import { makeTcc } from "#test/helpers/gate-fixtures";
import { createInMemoryGlobalManager } from "#test/helpers/manager-harness";

describe("describeSelfProtectionGate", () => {
  let root: string;
  let repo: string;
  let normalizer: PathNormalizer;
  let roots: ProtectedRoot[];

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "self-protection-")));
    repo = join(root, "repo");
    mkdirSync(join(repo, ".pi", "agents"), { recursive: true });
    mkdirSync(join(repo, ".pi", "extensions", "pi-permission-system"), {
      recursive: true,
    });
    normalizer = new PathNormalizer(posixPathFlavor, repo);
    roots = [
      ...projectSelfProtectedRoots(repo),
      { path: join(root, "agent", "agents"), kind: "policy-file" },
      { path: join(root, "forwarding"), kind: "forwarding-tree" },
    ];
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function resolverOver(
    permission: ScopeConfig["permission"] = { "*": "allow" },
    sessionRules = new SessionRules(),
  ): PermissionResolver {
    return new PermissionResolver(
      createInMemoryGlobalManager({ permission }),
      sessionRules,
    );
  }

  function protectedPaths(): ProtectedPaths<SelfProtection> {
    return new ProtectedPaths(normalizer, roots);
  }

  function toolGate(
    toolName: string,
    input: Record<string, unknown>,
    options: {
      resolver?: PermissionResolver;
      extractors?: ToolAccessExtractorRegistry;
    } = {},
  ): GateResult {
    return describeSelfProtectionGate(
      makeTcc({ toolName, input, cwd: repo }),
      null,
      options.resolver ?? resolverOver(),
      normalizer,
      protectedPaths(),
      { extractors: options.extractors },
    );
  }

  async function bashGate(
    command: string,
    resolver = resolverOver(),
  ): Promise<GateResult> {
    const program = await BashProgram.parse(command, normalizer);
    return describeSelfProtectionGate(
      makeTcc({ toolName: "bash", input: { command }, cwd: repo }),
      program,
      resolver,
      normalizer,
      protectedPaths(),
    );
  }

  function descriptorOf(gate: GateResult): GateDescriptor {
    if (!isGateDescriptor(gate)) throw new Error("expected a descriptor");
    return gate;
  }

  describe("a file tool", () => {
    it("asks on a write to the project config, naming the protection everywhere it is read", () => {
      const configPath = join(
        repo,
        ".pi",
        "extensions",
        "pi-permission-system",
        "config.json",
      );
      const gate = descriptorOf(toolGate("write", { path: configPath }));

      expect(gate.preCheck?.state).toBe("ask");
      expect(gate.preCheck?.matchedPattern).toBe("<policy-file>");
      expect(gate.surface).toBe("path_write");
      expect(gate.promptDetails.accessIntent?.selfProtection).toBe(
        "policy-file",
      );
      expect(gate.logContext.selfProtection).toBe("policy-file");
      expect(gate.payload.request.matchedPattern).toBe("<policy-file>");
      expect(gate.payload.evidence).toContainEqual({
        label: "Self-protection",
        text: "a permission policy file; only a human may approve this write",
        detail: null,
      });
    });

    it("offers no session option, so every protected write asks", () => {
      const gate = descriptorOf(
        toolGate("write", { path: join(repo, ".pi", "agents", "a.md") }),
      );

      expect(gate.sessionApproval).toBeUndefined();
    });

    it("asks on an edit under the project agents directory", () => {
      const gate = descriptorOf(toolGate("edit", { path: ".pi/agents/a.md" }));

      expect(gate.preCheck?.state).toBe("ask");
      expect(gate.surface).toBe("path");
    });

    it("names the forwarding tree for a write under it", () => {
      const gate = descriptorOf(
        toolGate("write", {
          path: join(root, "forwarding", "s", "responses", "r.json"),
        }),
      );

      expect(gate.promptDetails.accessIntent?.selfProtection).toBe(
        "forwarding-tree",
      );
      expect(gate.preCheck?.matchedPattern).toBe("<forwarding-tree>");
    });

    it("raises nothing for a read of a protected file", () => {
      expect(toolGate("read", { path: ".pi/agents/a.md" })).toBeNull();
    });

    it("raises nothing for a write elsewhere", () => {
      expect(toolGate("write", { path: "src/index.ts" })).toBeNull();
    });

    it("asks on an extension tool whose registered extractor names a protected path", () => {
      const extractors = new ToolAccessExtractorRegistry();
      extractors.register("notes_save", (input) => String(input.file));

      const gate = descriptorOf(
        toolGate(
          "notes_save",
          { file: join(root, "agent", "agents", "x.md") },
          { extractors },
        ),
      );

      expect(gate.preCheck?.state).toBe("ask");
    });

    it("asks even when a session grant covers the write", () => {
      const sessionRules = new SessionRules();
      sessionRules.recordSessionApproval(
        SessionApproval.single("path_write", `${repo}/*`),
        "prompt",
      );
      const gate = descriptorOf(
        toolGate(
          "write",
          { path: join(repo, ".pi", "agents", "a.md") },
          { resolver: resolverOver({ "*": "allow" }, sessionRules) },
        ),
      );

      expect(gate.preCheck?.state).toBe("ask");
    });

    it("denies what a deny rule covers", () => {
      const gate = descriptorOf(
        toolGate(
          "write",
          { path: join(repo, ".pi", "agents", "a.md") },
          {
            resolver: resolverOver({
              "*": "allow",
              path_write: { [`${repo}/.pi/*`]: "deny" },
            }),
          },
        ),
      );

      expect(gate.preCheck?.state).toBe("deny");
    });
  });

  describe("a shell", () => {
    it("asks on a redirect into the agents directory", async () => {
      const gate = descriptorOf(await bashGate("echo x > .pi/agents/a.md"));

      expect(gate.preCheck?.state).toBe("ask");
      expect(gate.promptDetails.accessIntent?.selfProtection).toBe(
        "policy-file",
      );
    });

    it("asks on a token whose effect is unproven", async () => {
      const gate = descriptorOf(await bashGate("git add .pi/agents/a.md"));

      expect(gate.preCheck?.state).toBe("ask");
    });

    it("raises nothing for a proven read", async () => {
      expect(await bashGate("cat .pi/agents/a.md")).toBeNull();
    });

    it("raises nothing for a parent directory of a protected root", async () => {
      expect(await bashGate("rm -rf .pi")).toBeNull();
    });

    it("asks on an absolute path into the global agents directory", async () => {
      const gate = descriptorOf(
        await bashGate(`echo x > ${join(root, "agent", "agents", "a.md")}`),
      );

      expect(gate.preCheck?.state).toBe("ask");
    });

    describe("after a cd beneath the home directory", () => {
      beforeEach(() => {
        vi.stubEnv("HOME", root);
      });
      afterEach(() => {
        vi.unstubAllEnvs();
      });

      it.each([
        "cd ~/agent/agents && echo x > a.md",
        'cd "$HOME/agent" && echo x > agents/a.md',
      ])(
        "asks on a relative write into the agents directory (%s)",
        async (command) => {
          const gate = descriptorOf(await bashGate(command));

          expect(gate.preCheck?.state).toBe("ask");
          expect(gate.promptDetails.accessIntent?.selfProtection).toBe(
            "policy-file",
          );
        },
      );
    });

    it("asks on a launch of pi with a relaxing flag", async () => {
      const gate = descriptorOf(await bashGate("pi --auto-approve -p hi"));

      expect(gate.preCheck?.matchedPattern).toBe("<relaxed-pi-launch>");
      expect(gate.promptDetails.accessIntent?.selfProtection).toBe(
        "relaxed-launch",
      );
      expect(gate.sessionApproval).toBeUndefined();
    });

    it("asks on a relaxed launch inside an inline shell", async () => {
      const gate = descriptorOf(await bashGate("sh -c 'pi --unrestricted'"));

      expect(gate.preCheck?.matchedPattern).toBe("<relaxed-pi-launch>");
    });

    it("raises nothing for a plain command", async () => {
      expect(await bashGate("ls -la")).toBeNull();
    });

    it("lets a deny on one target decide over a protected ask on another", async () => {
      const gate = descriptorOf(
        await bashGate(
          "echo x > .pi/agents/a.md && pi --auto-approve",
          resolverOver({ "*": "allow", bash: { "pi *": "deny" } }),
        ),
      );

      expect(gate.preCheck?.state).toBe("deny");
    });
  });
});
