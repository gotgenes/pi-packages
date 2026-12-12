import { describe, expect, it } from "vitest";
import { AccessPath } from "#src/access-intent/access-path";
import { PathSessionSuggester } from "#src/handlers/gates/path-session-suggester";
import { posixPathFlavor } from "#src/path/path-flavor";

/** An accessed path, resolved against a fixed cwd. */
function accessed(pathValue: string): AccessPath {
  return AccessPath.forPath(pathValue, {
    cwd: "/proj",
    flavor: posixPathFlavor,
  });
}

/**
 * A normalizer whose approval patterns come from a table keyed by the path's
 * lexical value, so a directory pair needs no filesystem stat.
 */
function normalizerFrom(table: Readonly<Record<string, readonly string[]>>) {
  return {
    approvalPatternsFor: (path: AccessPath): readonly string[] =>
      table[path.value()] ?? [],
  };
}

describe("PathSessionSuggester", () => {
  describe("suggest", () => {
    it("grants a file's enclosing directory on its surface", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom({ "/proj/src/a.ts": ["/proj/src/*"] }),
      );

      const { approval } = suggester.suggest([
        { surface: "path_write", path: accessed("/proj/src/a.ts") },
      ]);

      expect(approval.grants).toStrictEqual([
        { surface: "path_write", pattern: "/proj/src/*" },
      ]);
    });

    it("grants a directory itself and its contents", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom({ "/proj/src": ["/proj/src", "/proj/src/*"] }),
      );

      const { approval } = suggester.suggest([
        { surface: "path_read", path: accessed("/proj/src") },
      ]);

      expect(approval.grants).toStrictEqual([
        { surface: "path_read", pattern: "/proj/src" },
        { surface: "path_read", pattern: "/proj/src/*" },
      ]);
    });

    it("records each request's patterns on that request's own surface", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom({
          "/out/a.ts": ["/out/*"],
          "/elsewhere/b.ts": ["/elsewhere/*"],
        }),
      );

      const { approval } = suggester.suggest([
        { surface: "external_directory_read", path: accessed("/out/a.ts") },
        {
          surface: "external_directory_write",
          path: accessed("/elsewhere/b.ts"),
        },
      ]);

      expect(approval.grants).toStrictEqual([
        { surface: "external_directory_read", pattern: "/out/*" },
        { surface: "external_directory_write", pattern: "/elsewhere/*" },
      ]);
    });
  });
});
