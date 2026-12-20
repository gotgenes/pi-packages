import { homedir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDiscoverGlobalNodeModulesRoot } = vi.hoisted(() => ({
  mockDiscoverGlobalNodeModulesRoot: vi.fn<() => string | null>(),
}));

vi.mock("#src/path/node-modules-discovery", () => ({
  discoverGlobalNodeModulesRoot: mockDiscoverGlobalNodeModulesRoot,
}));

import { getGlobalLogsDir } from "#src/config/config-paths";
import {
  computeExtensionPaths,
  projectSelfProtectedRoots,
} from "#src/config/extension-paths";

describe("computeExtensionPaths", () => {
  beforeEach(() => {
    mockDiscoverGlobalNodeModulesRoot.mockReset();
    mockDiscoverGlobalNodeModulesRoot.mockReturnValue(
      "/mock/global/node_modules",
    );
  });

  it("derives subagentSessionsDir as agentDir/subagent-sessions", () => {
    const paths = computeExtensionPaths("/test/agent");
    expect(paths.subagentSessionsDir).toBe("/test/agent/subagent-sessions");
  });

  it("derives forwardingDir as agentDir/sessions/permission-forwarding", () => {
    const paths = computeExtensionPaths("/test/agent");
    expect(paths.forwardingDir).toBe(
      join("/test/agent/sessions", "permission-forwarding"),
    );
  });

  describe("forwarding directory", () => {
    it("roots at a relocated session dir", () => {
      const paths = computeExtensionPaths("/test/agent", {
        sessionDir: "/data/pi",
      });
      expect(paths.forwardingDir).toBe("/data/pi/permission-forwarding");
    });

    it("expands a leading ~ in a relocated session dir", () => {
      const paths = computeExtensionPaths("/test/agent", {
        sessionDir: "~/pi-data",
      });
      expect(paths.forwardingDir).toBe(
        join(homedir(), "pi-data", "permission-forwarding"),
      );
    });

    it("ignores an empty session dir, as Pi does", () => {
      const paths = computeExtensionPaths("/test/agent", { sessionDir: "" });
      expect(paths.forwardingDir).toBe(
        "/test/agent/sessions/permission-forwarding",
      );
    });

    it("passes a relative session dir through, as Pi does", () => {
      const paths = computeExtensionPaths("/test/agent", {
        sessionDir: "rel/dir",
      });
      expect(paths.forwardingDir).toBe(
        join("rel/dir", "permission-forwarding"),
      );
    });

    it("leaves every other path under agentDir", () => {
      const paths = computeExtensionPaths("/test/agent", {
        sessionDir: "/data/pi",
      });
      expect(paths.subagentSessionsDir).toBe("/test/agent/subagent-sessions");
      expect(paths.globalLogsDir).toBe(getGlobalLogsDir("/test/agent"));
      expect(paths.piInfrastructureExcludedDirs).toEqual([
        getGlobalLogsDir("/test/agent"),
      ]);
    });
  });

  it("derives globalLogsDir via getGlobalLogsDir(agentDir)", () => {
    const paths = computeExtensionPaths("/test/agent");
    expect(paths.globalLogsDir).toBe(getGlobalLogsDir("/test/agent"));
  });

  it("excludes the package's own logs dir from infrastructure reads", () => {
    const paths = computeExtensionPaths("/test/agent");
    expect(paths.piInfrastructureExcludedDirs).toEqual([
      getGlobalLogsDir("/test/agent"),
    ]);
  });

  /** Pi's harness entries under agentDir, in the order the list carries them. */
  const HARNESS_ENTRIES = [
    "/test/agent/agents",
    "/test/agent/extensions",
    "/test/agent/git",
    "/test/agent/npm",
    "/test/agent/prompts",
    "/test/agent/skills",
    "/test/agent/themes",
    "/test/agent/settings.json",
    "/test/agent/SYSTEM.md",
    "/test/agent/APPEND_SYSTEM.md",
    "/test/agent/AGENTS.md",
  ];

  it("lists Pi's harness entries, the discovered root, and piPackageDir", () => {
    const paths = computeExtensionPaths("/test/agent", {
      piPackageDir: "/pi/install",
    });
    expect(paths.piInfrastructureDirs).toEqual([
      ...HARNESS_ENTRIES,
      "/mock/global/node_modules",
      "/pi/install",
    ]);
  });

  it("does not list agentDir itself, so its other entries are not infrastructure", () => {
    const paths = computeExtensionPaths("/test/agent");
    expect(paths.piInfrastructureDirs).not.toContain("/test/agent");
  });

  it("omits global node_modules from piInfrastructureDirs when discovery returns null", () => {
    mockDiscoverGlobalNodeModulesRoot.mockReturnValue(null);
    const paths = computeExtensionPaths("/test/agent");
    expect(paths.piInfrastructureDirs).toEqual(HARNESS_ENTRIES);
  });

  it("omits piPackageDir when not provided", () => {
    const paths = computeExtensionPaths("/test/agent");
    expect(paths.piInfrastructureDirs).toEqual([
      ...HARNESS_ENTRIES,
      "/mock/global/node_modules",
    ]);
  });

  it("omits piPackageDir when given an empty string", () => {
    const paths = computeExtensionPaths("/test/agent", { piPackageDir: "" });
    expect(paths.piInfrastructureDirs).not.toContain("");
  });

  it("two calls with different agentDirs produce independent results", () => {
    const a = computeExtensionPaths("/agent/a");
    const b = computeExtensionPaths("/agent/b");
    expect(a.forwardingDir).toBe("/agent/a/sessions/permission-forwarding");
    expect(b.forwardingDir).toBe("/agent/b/sessions/permission-forwarding");
  });

  describe("global self-protected roots", () => {
    it("lists both config files, the agents directory, and the forwarding tree, each with its kind", () => {
      const paths = computeExtensionPaths("/test/agent");
      expect(paths.globalSelfProtectedRoots).toEqual([
        {
          path: "/test/agent/extensions/pi-permission-system/config.json",
          kind: "policy-file",
        },
        {
          path: "/test/agent/extensions/pi-permission-system/config.local.json",
          kind: "policy-file",
        },
        { path: "/test/agent/agents", kind: "policy-file" },
        {
          path: "/test/agent/sessions/permission-forwarding",
          kind: "forwarding-tree",
        },
      ]);
    });

    it("protects the forwarding tree at a relocated session dir", () => {
      const paths = computeExtensionPaths("/test/agent", {
        sessionDir: "/data/pi",
      });
      expect(paths.globalSelfProtectedRoots).toContainEqual({
        path: "/data/pi/permission-forwarding",
        kind: "forwarding-tree",
      });
    });
  });
});

describe("projectSelfProtectedRoots", () => {
  it("lists the project's two config files and its agents directory", () => {
    expect(projectSelfProtectedRoots("/projects/app")).toEqual([
      {
        path: "/projects/app/.pi/extensions/pi-permission-system/config.json",
        kind: "policy-file",
      },
      {
        path: "/projects/app/.pi/extensions/pi-permission-system/config.local.json",
        kind: "policy-file",
      },
      { path: "/projects/app/.pi/agents", kind: "policy-file" },
    ]);
  });
});
