import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigFileReader } from "#src/config/config-file-reader";
import type { UnifiedConfigLoadResult } from "#src/config/config-loader";
import {
  advanceStamp,
  createTmpFixture,
  type TmpFixture,
} from "#test/helpers/tmp-fixture";

describe("ConfigFileReader", () => {
  let fixture: TmpFixture;
  let dir: string;

  beforeEach(() => {
    fixture = createTmpFixture();
    dir = fixture.dir("config-file-reader-");
  });

  afterEach(() => {
    fixture.cleanup();
  });

  describe("an unchanged file", () => {
    it("is parsed once: a second read returns the same result", () => {
      const path = fixture.file(dir, "config.json", '{ "debugLog": true }');
      const reader = new ConfigFileReader();

      const first = reader.read(path);
      const second = reader.read(path);

      expect(first.config).toEqual({ debugLog: true });
      expect(second).toBe(first);
    });
  });

  describe("a file whose stamp changes", () => {
    it("is parsed again, under its new stamp", () => {
      const path = fixture.file(dir, "config.json", '{ "debugLog": true }');
      const reader = new ConfigFileReader();
      const first = reader.read(path);

      advanceStamp(path, '{ "debugLog": false }');
      const second = reader.read(path);

      expect(second.config).toEqual({ debugLog: false });
      expect(second.issues).toEqual([]);
      expect(second.stamp).not.toBe(first.stamp);
    });
  });

  describe("a file edited while it is being read", () => {
    it("is read again, so the edit is never cached as already seen", () => {
      const path = fixture.file(dir, "config.json", "before");
      const reader = new ConfigFileReader((raw) => {
        // The save lands after the text was read and before the read returns.
        if (raw === "before") advanceStamp(path, "after");
        return { config: { debugLog: raw === "after" }, issues: [] };
      });

      expect(reader.read(path).config).toEqual({ debugLog: false });
      expect(reader.read(path).config).toEqual({ debugLog: true });
    });
  });

  describe("an absent file", () => {
    it("reads as an empty config with no issues, stamped missing", () => {
      const reader = new ConfigFileReader();

      expect(reader.read(join(dir, "config.json"))).toStrictEqual({
        config: {},
        issues: [],
        stamp: "missing",
      });
    });

    it("is read once it is created", () => {
      const path = join(dir, "config.json");
      const reader = new ConfigFileReader();
      reader.read(path);

      fixture.file(dir, "config.json", '{ "debugLog": true }');

      expect(reader.read(path).config).toEqual({ debugLog: true });
    });
  });

  describe("an invalid file", () => {
    it("answers its issues from the one parse until its stamp changes", () => {
      const path = fixture.file(dir, "config.json", '{ "debugLo": true }');
      const reader = new ConfigFileReader();

      const first = reader.read(path);
      const second = reader.read(path);

      expect(first.config).toEqual({});
      expect(first.issues).toEqual(["Unrecognized config key 'debugLo'."]);
      expect(second).toBe(first);
    });
  });

  describe("a reader given its own parser", () => {
    it("parses a file's text through that parser", () => {
      const path = fixture.file(dir, "agent.md", "not json");
      const parse = vi.fn(
        (raw: string): UnifiedConfigLoadResult => ({
          config: { debugLog: raw === "not json" },
          issues: [],
        }),
      );
      const reader = new ConfigFileReader(parse);

      expect(reader.read(path).config).toEqual({ debugLog: true });
      expect(parse).toHaveBeenCalledWith("not json");
    });

    it("reads an absent file as empty without calling the parser", () => {
      const parse = vi.fn(
        (): UnifiedConfigLoadResult => ({ config: {}, issues: ["parsed"] }),
      );
      const reader = new ConfigFileReader(parse);

      expect(reader.read(join(dir, "agent.md"))).toStrictEqual({
        config: {},
        issues: [],
        stamp: "missing",
      });
      expect(parse).not.toHaveBeenCalled();
    });

    it("reads an unreadable file as a read failure without calling the parser", () => {
      const path = fixture.subdir(dir, "agent.md");
      const parse = vi.fn(
        (): UnifiedConfigLoadResult => ({ config: {}, issues: ["parsed"] }),
      );
      const reader = new ConfigFileReader(parse);

      expect(reader.read(path).issues).toEqual([
        expect.stringMatching(/^Failed to read config: EISDIR/),
      ]);
      expect(parse).not.toHaveBeenCalled();
    });
  });

  describe("stamp()", () => {
    it("answers the stamp a read would carry", () => {
      const path = fixture.file(dir, "config.json", "{}");
      const reader = new ConfigFileReader();

      expect(reader.stamp(path)).toBe(reader.read(path).stamp);
      expect(reader.stamp(join(dir, "absent.json"))).toBe("missing");
    });
  });

  describe("the shared parse", () => {
    it("is typed read-only, so a write into it fails to compile", () => {
      // Never called: the claims are the `@ts-expect-error` directives, which
      // `tsc` reports as unused if a write here ever compiles.
      const writeInto = (reader: ConfigFileReader, path: string): void => {
        const { config, issues } = reader.read(path);
        // @ts-expect-error the cached config is read-only
        config.debugLog = true;
        if (config.permission) {
          // @ts-expect-error the cached permission block is read-only
          config.permission.bash = "allow";
        }
        // @ts-expect-error the cached issue list is read-only
        issues.push("added");
      };
      expect(writeInto).toBeTypeOf("function");
    });
  });
});
