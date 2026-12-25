import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createSubagentSessionDirResolver,
  deriveSubagentSessionDir,
} from "#src/session/session-dir";

describe("deriveSubagentSessionDir", () => {
  it("returns a tasks/ subdirectory nested under the parent session basename", () => {
    const result = deriveSubagentSessionDir(
      "/home/user/.pi/agent/sessions/--project--/2026-05-20T12-00-00Z_.jsonl",
      "/home/user/project",
    );
    expect(result).toBe(
      "/home/user/.pi/agent/sessions/--project--/2026-05-20T12-00-00Z_/tasks",
    );
  });

  it("strips the .jsonl extension from the parent session basename", () => {
    const result = deriveSubagentSessionDir(
      "/sessions/abc123.jsonl",
      "/tmp",
    );
    expect(result).toBe("/sessions/abc123/tasks");
  });

  it("handles parent session files without a .jsonl extension", () => {
    const result = deriveSubagentSessionDir(
      "/sessions/abc123",
      "/tmp",
    );
    // basename is "abc123" (no extension to strip)
    expect(result).toBe("/sessions/abc123/tasks");
  });

  it("returns a temp directory when parentSessionFile is undefined", () => {
    const result = deriveSubagentSessionDir(undefined, "/home/user/project");
    // Should contain pi-subagents prefix, encoded cwd, and end with tasks
    expect(result).toMatch(/pi-subagents/);
    expect(result).toContain("home-user-project");
    expect(result).toMatch(/tasks$/);
  });

  it("uses the provided fallbackRoot when parentSessionFile is undefined", () => {
    const result = deriveSubagentSessionDir(undefined, "/home/user/project", "/custom/tmp-root");
    expect(result).toBe("/custom/tmp-root/home-user-project/tasks");
  });
});

describe("createSubagentSessionDirResolver", () => {
  it("delegates persisted sessions directly without allocating a temp directory and cleanup is a no-op", () => {
    const resolver = createSubagentSessionDirResolver();
    const dir = resolver.derive("/sessions/parent.jsonl", "/home/user/project");

    expect(dir).toBe("/sessions/parent/tasks");
    expect(() => resolver.cleanup()).not.toThrow();
  });

  it("lazily allocates one unique temp root per resolver for unpersisted sessions and removes it idempotently", () => {
    const resolverA = createSubagentSessionDirResolver();
    const resolverB = createSubagentSessionDirResolver();

    try {
      const dirA1 = resolverA.derive(undefined, "/home/user/project");
      const dirA2 = resolverA.derive("", "/home/user/project");
      const dirB = resolverB.derive(undefined, "/home/user/project");

      // Same resolver reuses one temp root across spawns; concurrent resolvers never collide.
      expect(dirA1).toBe(dirA2);
      expect(dirA1).not.toBe(dirB);

      const rootA = dirname(dirname(dirA1));
      const rootB = dirname(dirname(dirB));
      expect(existsSync(rootA)).toBe(true);
      expect(existsSync(rootB)).toBe(true);

      // Transcript files written inside remain readable mid-session.
      mkdirSync(dirA1, { recursive: true });
      const transcript = join(dirA1, "child.jsonl");
      writeFileSync(transcript, '{"type":"session"}\n');
      expect(existsSync(transcript)).toBe(true);

      // cleanup() removes the entire temp root tree and is safe to call repeatedly.
      resolverA.cleanup();
      expect(existsSync(rootA)).toBe(false);
      expect(existsSync(rootB)).toBe(true);
      expect(() => resolverA.cleanup()).not.toThrow();
    } finally {
      resolverA.cleanup();
      resolverB.cleanup();
    }
  });
});
