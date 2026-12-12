import { describe, expect, it } from "vitest";
import { AccessPath } from "#src/access-intent/access-path";
import {
  coveredDeniesFact,
  PathSessionSuggester,
} from "#src/handlers/gates/path-session-suggester";
import { posixPathFlavor } from "#src/path/path-flavor";
import { makeDenyCoverage } from "#test/helpers/gate-fixtures";

/** An accessed path, resolved against a fixed cwd. */
function accessed(pathValue: string): AccessPath {
  return AccessPath.forPath(pathValue, {
    cwd: "/proj",
    flavor: posixPathFlavor,
  });
}

/**
 * A normalizer whose approval patterns come from a table keyed by the path's
 * lexical value, so a directory pair needs no filesystem stat. A pattern
 * under `/proj/` is also spelled relative to it, as the real normalizer
 * spells one inside its cwd.
 */
function normalizerFrom(table: Readonly<Record<string, readonly string[]>>) {
  return {
    approvalPatternsFor: (path: AccessPath): readonly string[] =>
      table[path.value()] ?? [],
    approvalPatternSpellings: (pattern: string): readonly string[] =>
      pattern.startsWith("/proj/")
        ? [pattern, pattern.slice("/proj/".length)]
        : [pattern],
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

  describe("covered denies", () => {
    const fileTable = { "/proj/src/a.ts": ["/proj/src/*"] };

    it("grants the exact path when its directory scope covers a deny", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom(fileTable),
        makeDenyCoverage({
          path_write: { "/proj/src/*": ["/proj/src/secrets/*"] },
          path: { "/proj/src/*": ["/proj/src/secrets/*"] },
        }),
      );

      const suggestion = suggester.suggest([
        { surface: "path_write", path: accessed("/proj/src/a.ts") },
      ]);

      expect(suggestion.approval.grants).toStrictEqual([
        { surface: "path_write", pattern: "/proj/src/a.ts" },
      ]);
      expect(suggestion.coveredDenies).toStrictEqual({
        proven: ["/proj/src/secrets/*"],
        family: ["/proj/src/secrets/*"],
      });
    });

    it("narrows a directory pair to the directory itself", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom({ "/proj/src": ["/proj/src", "/proj/src/*"] }),
        makeDenyCoverage({
          path_read: { "/proj/src/*": ["/proj/src/secrets/*"] },
        }),
      );

      const { approval } = suggester.suggest([
        { surface: "path_read", path: accessed("/proj/src") },
      ]);

      expect(approval.grants).toStrictEqual([
        { surface: "path_read", pattern: "/proj/src" },
      ]);
    });

    it("keeps the directory scope when it covers nothing", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom(fileTable),
        makeDenyCoverage({}),
      );

      const suggestion = suggester.suggest([
        { surface: "path_write", path: accessed("/proj/src/a.ts") },
      ]);

      expect(suggestion.approval.grants).toStrictEqual([
        { surface: "path_write", pattern: "/proj/src/*" },
      ]);
      expect(suggestion.coveredDenies).toStrictEqual({
        proven: [],
        family: [],
      });
    });

    it("reports a relative deny through the scope's cwd-relative spelling", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom(fileTable),
        makeDenyCoverage({ path_write: { "src/*": ["src/secrets/*"] } }),
      );

      const suggestion = suggester.suggest([
        { surface: "path_write", path: accessed("/proj/src/a.ts") },
      ]);

      expect(suggestion.approval.grants).toStrictEqual([
        { surface: "path_write", pattern: "/proj/src/a.ts" },
      ]);
      expect(suggestion.coveredDenies.proven).toStrictEqual(["src/secrets/*"]);
    });

    it("reports the same denies for both widths on a bare family surface", () => {
      const denyCoverage = makeDenyCoverage({
        path: { "/proj/src/*": ["/proj/src/secrets/*"] },
      });
      const suggester = new PathSessionSuggester(
        normalizerFrom(fileTable),
        denyCoverage,
      );

      const { coveredDenies } = suggester.suggest([
        { surface: "path", path: accessed("/proj/src/a.ts") },
      ]);

      expect(coveredDenies).toStrictEqual({
        proven: ["/proj/src/secrets/*"],
        family: ["/proj/src/secrets/*"],
      });
    });

    it("names a deny only the family reaches without narrowing the proven grant", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom(fileTable),
        makeDenyCoverage({
          path: { "/proj/src/*": ["/proj/src/secrets/*"] },
        }),
      );

      const suggestion = suggester.suggest([
        { surface: "path_read", path: accessed("/proj/src/a.ts") },
      ]);

      expect(suggestion.approval.grants).toStrictEqual([
        { surface: "path_read", pattern: "/proj/src/*" },
      ]);
      expect(suggestion.coveredDenies).toStrictEqual({
        proven: [],
        family: ["/proj/src/secrets/*"],
      });
      expect(suggestion.approval.atWidth("family").grants).toStrictEqual([
        { surface: "path", pattern: "/proj/src/*" },
      ]);
    });

    it("narrows only the request whose scope covers a deny", () => {
      const suggester = new PathSessionSuggester(
        normalizerFrom({
          "/out/a.ts": ["/out/*"],
          "/elsewhere/b.ts": ["/elsewhere/*"],
        }),
        makeDenyCoverage({
          external_directory_write: { "/elsewhere/*": ["/elsewhere/keep/*"] },
        }),
      );

      const suggestion = suggester.suggest([
        { surface: "external_directory_read", path: accessed("/out/a.ts") },
        {
          surface: "external_directory_write",
          path: accessed("/elsewhere/b.ts"),
        },
      ]);

      expect(suggestion.approval.grants).toStrictEqual([
        { surface: "external_directory_read", pattern: "/out/*" },
        { surface: "external_directory_write", pattern: "/elsewhere/b.ts" },
      ]);
      expect(suggestion.coveredDenies.proven).toStrictEqual([
        "/elsewhere/keep/*",
      ]);
    });

    it("asks the coverage as the agent it was built for", () => {
      const denyCoverage = makeDenyCoverage({});
      const suggester = new PathSessionSuggester(
        normalizerFrom(fileTable),
        denyCoverage,
        "ops",
      );

      suggester.suggest([
        { surface: "path_write", path: accessed("/proj/src/a.ts") },
      ]);

      expect(denyCoverage.denyPatternsCoveredBy).toHaveBeenCalledWith(
        "path_write",
        ["/proj/src/*", "src/*"],
        "ops",
      );
    });

    it("reports nothing covered without deny coverage", () => {
      const suggester = new PathSessionSuggester(normalizerFrom(fileTable));

      expect(
        suggester.suggest([
          { surface: "path_write", path: accessed("/proj/src/a.ts") },
        ]).coveredDenies,
      ).toStrictEqual({ proven: [], family: [] });
    });
  });
});

describe("coveredDeniesFact", () => {
  it("is absent when no width covers a deny", () => {
    expect(coveredDeniesFact({ proven: [], family: [] })).toStrictEqual({});
  });

  it("carries both lists when either width covers one", () => {
    const coveredDenies = { proven: [], family: ["/proj/src/secrets/*"] };
    expect(coveredDeniesFact(coveredDenies)).toStrictEqual({ coveredDenies });
  });
});
