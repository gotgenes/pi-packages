import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEBUG_LOG_FILENAME,
  getGlobalAgentsDir,
  getGlobalConfigDir,
  getGlobalConfigPath,
  getGlobalLocalConfigPath,
  getGlobalLogsDir,
  getLegacyGlobalPolicyPath,
  getLegacyProjectPolicyPath,
  getProjectAgentsDir,
  getProjectConfigPath,
  getProjectLocalConfigPath,
  REVIEW_LOG_FILENAME,
} from "#src/config/config-paths";

describe("config-paths", () => {
  const agentDir = "/home/user/.pi/agent";
  const cwd = "/projects/my-app";

  describe("new layout paths", () => {
    it("getGlobalConfigDir returns extensions/pi-permission-system under agentDir", () => {
      expect(getGlobalConfigDir(agentDir)).toBe(
        join(agentDir, "extensions", "pi-permission-system"),
      );
    });

    it("getGlobalConfigPath returns config.json under the global config dir", () => {
      expect(getGlobalConfigPath(agentDir)).toBe(
        join(agentDir, "extensions", "pi-permission-system", "config.json"),
      );
    });

    it("getGlobalLogsDir returns logs under the global config dir", () => {
      expect(getGlobalLogsDir(agentDir)).toBe(
        join(agentDir, "extensions", "pi-permission-system", "logs"),
      );
    });

    it("getProjectConfigPath returns .pi/extensions/pi-permission-system/config.json under cwd", () => {
      expect(getProjectConfigPath(cwd)).toBe(
        join(cwd, ".pi", "extensions", "pi-permission-system", "config.json"),
      );
    });

    it("getGlobalAgentsDir returns agents under agentDir", () => {
      expect(getGlobalAgentsDir(agentDir)).toBe("/home/user/.pi/agent/agents");
    });

    it("getProjectAgentsDir returns .pi/agents under cwd", () => {
      expect(getProjectAgentsDir(cwd)).toBe(join(cwd, ".pi", "agents"));
    });
  });

  describe("machine-local files", () => {
    it("getGlobalLocalConfigPath returns config.local.json beside the global config.json", () => {
      expect(getGlobalLocalConfigPath(agentDir)).toBe(
        join(
          agentDir,
          "extensions",
          "pi-permission-system",
          "config.local.json",
        ),
      );
    });

    it("getProjectLocalConfigPath returns config.local.json beside the project config.json", () => {
      expect(getProjectLocalConfigPath(cwd)).toBe(
        join(
          cwd,
          ".pi",
          "extensions",
          "pi-permission-system",
          "config.local.json",
        ),
      );
    });
  });

  describe("legacy paths", () => {
    it("getLegacyGlobalPolicyPath returns pi-permissions.jsonc under agentDir", () => {
      expect(getLegacyGlobalPolicyPath(agentDir)).toBe(
        join(agentDir, "pi-permissions.jsonc"),
      );
    });

    it("getLegacyProjectPolicyPath returns .pi/agent/pi-permissions.jsonc under cwd", () => {
      expect(getLegacyProjectPolicyPath(cwd)).toBe(
        join(cwd, ".pi", "agent", "pi-permissions.jsonc"),
      );
    });
  });

  describe("log filenames", () => {
    it("DEBUG_LOG_FILENAME is a .jsonl file", () => {
      expect(DEBUG_LOG_FILENAME).toBe("pi-permission-system-debug.jsonl");
    });

    it("REVIEW_LOG_FILENAME is a .jsonl file", () => {
      expect(REVIEW_LOG_FILENAME).toBe(
        "pi-permission-system-permission-review.jsonl",
      );
    });
  });
});
