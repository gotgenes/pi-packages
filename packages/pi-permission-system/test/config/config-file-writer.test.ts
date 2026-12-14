import {
  chmodSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { parse as parseJsonc } from "jsonc-parser";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ConfigWriteTarget,
  previewConfigRules,
  writeConfigRules,
  writeConfigValues,
} from "#src/config/config-file-writer";
import { createTmpFixture, type TmpFixture } from "#test/helpers/tmp-fixture";

describe("writeConfigValues", () => {
  let fixture: TmpFixture;
  let dir: string;
  let path: string;
  let target: ConfigWriteTarget;

  beforeEach(() => {
    fixture = createTmpFixture();
    dir = fixture.dir("config-file-writer-");
    path = join(dir, "config.json");
    target = { path, root: dir };
  });

  afterEach(() => {
    fixture.cleanup();
  });

  function readBack(): unknown {
    return JSON.parse(readFileSync(path, "utf-8"));
  }

  describe("a file it may write", () => {
    it("creates an absent file holding the values", () => {
      expect(writeConfigValues(target, { debugLog: true })).toEqual({
        kind: "written",
      });
      expect(readBack()).toEqual({ debugLog: true });
    });

    it("keeps the keys of a valid file it does not set", () => {
      fixture.file(
        dir,
        "config.json",
        JSON.stringify({
          permission: { bash: { "rm *": "deny" } },
          debugLog: true,
        }),
      );

      expect(writeConfigValues(target, { debugLog: false })).toEqual({
        kind: "written",
      });
      expect(readBack()).toEqual({
        permission: { bash: { "rm *": "deny" } },
        debugLog: false,
      });
    });
  });

  describe("a JSONC file", () => {
    it("keeps every original line, putting new keys at the top in the order given", () => {
      fixture.file(
        dir,
        "config.json",
        '{\n  // c\n  "permission": { "*": "ask" },\n  "promptMaxRows": 10 // rows\n}\n',
      );

      expect(
        writeConfigValues(target, {
          permissionReviewLog: true,
          debugLog: false,
          doublePressToConfirm: false,
        }),
      ).toEqual({ kind: "written" });

      expect(readFileSync(path, "utf-8")).toBe(
        [
          "{",
          '  "permissionReviewLog": true,',
          '  "debugLog": false,',
          '  "doublePressToConfirm": false,',
          "  // c",
          '  "permission": { "*": "ask" },',
          '  "promptMaxRows": 10 // rows',
          "}",
          "",
        ].join("\n"),
      );
    });

    it("changes an existing key's value in place", () => {
      fixture.file(
        dir,
        "config.json",
        '{\n  "debugLog": true, // was on\n  "permission": { "*": "ask" }\n}\n',
      );

      expect(writeConfigValues(target, { debugLog: false })).toEqual({
        kind: "written",
      });

      expect(readFileSync(path, "utf-8")).toBe(
        '{\n  "debugLog": false, // was on\n  "permission": { "*": "ask" }\n}\n',
      );
    });

    // `modify` edits a duplicated key's first occurrence, but `JSON.parse`
    // reads the last, so the edit would not change the value the loader sees.
    it("is refused when the edit would not produce the values given", () => {
      const original = '{"debugLog": true, "debugLog": true}';
      fixture.file(dir, "config.json", original);

      const result = writeConfigValues(target, { debugLog: false });

      expect(result.kind).toBe("refused");
      expect(readFileSync(path, "utf-8")).toBe(original);
    });
  });

  describe("an existing file that fails to read, parse, or validate", () => {
    it("is refused when it holds an unknown key, and left byte-identical", () => {
      const original =
        '{\n  "permission": { "bash": { "rm *": "deny" } },\n  "typoKey": true\n}\n';
      fixture.file(dir, "config.json", original);

      expect(writeConfigValues(target, { debugLog: true })).toEqual({
        kind: "refused",
        issues: ["Unrecognized config key 'typoKey'."],
      });
      expect(readFileSync(path, "utf-8")).toBe(original);
    });

    it("is refused when it is not JSON, and left byte-identical", () => {
      fixture.file(dir, "config.json", "not valid json {{{");

      const result = writeConfigValues(target, { debugLog: true });

      expect(result.kind).toBe("refused");
      // The message comes from the JSON parser, so only its lead is ours.
      expect(result.kind === "refused" && result.issues).toEqual([
        expect.stringMatching(/^Failed to read config: /),
      ]);
      expect(readFileSync(path, "utf-8")).toBe("not valid json {{{");
    });

    it("is refused when it is empty", () => {
      fixture.file(dir, "config.json", "");

      expect(writeConfigValues(target, { debugLog: true }).kind).toBe(
        "refused",
      );
      expect(readFileSync(path, "utf-8")).toBe("");
    });

    it("is refused when the path is a directory", () => {
      fixture.subdir(dir, "config.json");

      const result = writeConfigValues(target, { debugLog: true });

      expect(result.kind).toBe("refused");
      // The message comes from `fs`, so only its lead is ours.
      expect(result.kind === "refused" && result.issues).toEqual([
        expect.stringMatching(/^Failed to read config: /),
      ]);
    });
  });

  describe("a result that would not validate", () => {
    it("is refused, and nothing is written", () => {
      expect(writeConfigValues(target, { debugLog: "on" })).toEqual({
        kind: "refused",
        issues: [
          "Invalid config value at 'debugLog': Invalid input: expected boolean, received string",
        ],
      });
      expect(existsSync(path)).toBe(false);
    });
  });

  // POSIX file modes; win32 reports them differently.
  describe.skipIf(process.platform === "win32")("the written file", () => {
    it("is owner-only, even when it replaces a world-readable file", () => {
      fixture.file(dir, "config.json", "{}");
      chmodSync(path, 0o644);

      expect(writeConfigValues(target, { debugLog: true })).toEqual({
        kind: "written",
      });

      expect(statSync(path).mode & 0o777).toBe(0o600);
    });

    it("is written past a stale temporary file a crashed save left behind", () => {
      fixture.file(dir, "config.json.tmp", "stale");

      expect(writeConfigValues(target, { debugLog: true })).toEqual({
        kind: "written",
      });

      expect(readBack()).toEqual({ debugLog: true });
    });
  });

  describe("a write that fails", () => {
    it("reports the failure", () => {
      // A parent that is a regular file: creating the directory fails.
      const parent = fixture.file(dir, "not-a-directory");
      const result = writeConfigValues(
        { path: join(parent, "config.json"), root: dir },
        { debugLog: true },
      );
      expect(result.kind).toBe("failed");
    });
  });

  describe("a write that does not read back", () => {
    const unreadable = () => ({
      config: {},
      issues: ["Failed to read config: torn"],
    });

    it("restores an existing file byte-identical", () => {
      const original = '{\n  // mine\n  "debugLog": false\n}\n';
      fixture.file(dir, "config.json", original);

      expect(writeConfigValues(target, { debugLog: true }, unreadable)).toEqual(
        {
          kind: "restored",
          message: `'${path}' did not read back after the save (Failed to read config: torn); the original was restored.`,
        },
      );
      expect(readFileSync(path, "utf-8")).toBe(original);
    });

    it("removes a file the save created", () => {
      expect(
        writeConfigValues(target, { debugLog: true }, unreadable).kind,
      ).toBe("restored");
      expect(existsSync(path)).toBe(false);
    });

    it("keeps the new content when the file reads back clean", () => {
      const clean = () => ({ config: {}, issues: [] });

      expect(writeConfigValues(target, { debugLog: true }, clean)).toEqual({
        kind: "written",
      });
      expect(readBack()).toEqual({ debugLog: true });
    });
  });

  // POSIX symlinks; creating one on win32 needs a privilege CI lacks.
  describe.skipIf(process.platform === "win32")("a destination", () => {
    it("is refused when it is a symbolic link, leaving the link and its target as they were", () => {
      const elsewhere = fixture.file(fixture.dir(), "mine.json", "{}");
      fixture.symlink(dir, "config.json", elsewhere);

      expect(writeConfigValues(target, { debugLog: true })).toEqual({
        kind: "misplaced",
        message: `'${path}' is a symbolic link; saving would replace the link rather than the file it points to.`,
      });
      expect(lstatSync(path).isSymbolicLink()).toBe(true);
      expect(readFileSync(elsewhere, "utf-8")).toBe("{}");
    });

    it("is refused when a dangling symbolic link sits at its path", () => {
      fixture.symlink(dir, "config.json", join(dir, "absent.json"));

      expect(writeConfigValues(target, { debugLog: true }).kind).toBe(
        "misplaced",
      );
      expect(lstatSync(path).isSymbolicLink()).toBe(true);
    });

    it("is refused when its directory resolves outside its root", () => {
      const root = fixture.subdir(dir, "root");
      const elsewhere = fixture.dir();
      fixture.symlink(root, "extension", elsewhere);
      const escaping = join(root, "extension", "config.json");

      expect(
        writeConfigValues({ path: escaping, root }, { debugLog: true }),
      ).toEqual({
        kind: "misplaced",
        message: `'${escaping}' resolves outside '${root}'.`,
      });
      expect(readdirSync(elsewhere)).toEqual([]);
    });

    it("is refused when a directory it would create sits under a link leading outside its root", () => {
      const root = fixture.subdir(dir, "root");
      fixture.symlink(root, "extension", fixture.dir());
      const escaping = join(root, "extension", "nested", "config.json");

      expect(
        writeConfigValues({ path: escaping, root }, { debugLog: true }).kind,
      ).toBe("misplaced");
    });

    it("is written when its root is itself a symbolic link", () => {
      const real = fixture.subdir(dir, "real");
      const linked = fixture.symlink(dir, "linked", real);

      expect(
        writeConfigValues(
          { path: join(linked, "config.json"), root: linked },
          { debugLog: true },
        ),
      ).toEqual({ kind: "written" });
      expect(readFileSync(join(real, "config.json"), "utf-8")).toContain(
        '"debugLog": true',
      );
    });

    it("is written when its path and root spell one directory differently", () => {
      // On darwin the temporary directory is `/var/…`, a link to
      // `/private/var/…`, so the two spellings differ there.
      expect(
        writeConfigValues(
          { path, root: realpathSync(dir) },
          { debugLog: true },
        ),
      ).toEqual({ kind: "written" });
      expect(
        writeConfigValues(
          { path: join(realpathSync(dir), "config.json"), root: dir },
          { debugLog: false },
        ),
      ).toEqual({ kind: "written" });
    });

    it("is written when neither it nor its root exists yet", () => {
      const root = join(dir, "absent", "extension");

      expect(
        writeConfigValues(
          { path: join(root, "config.json"), root },
          { debugLog: true },
        ),
      ).toEqual({ kind: "written" });
    });
  });
});

describe("writeConfigRules", () => {
  let fixture: TmpFixture;
  let dir: string;
  let path: string;
  let target: ConfigWriteTarget;

  beforeEach(() => {
    fixture = createTmpFixture();
    dir = fixture.dir("config-rule-writer-");
    path = join(dir, "config.local.json");
    target = { path, root: dir };
  });

  afterEach(() => {
    fixture.cleanup();
  });

  /** The written file, parsed; key order is what last-match-wins reads. */
  function parsed(): { permission: Record<string, unknown> } {
    return parseJsonc(readFileSync(path, "utf-8")) as {
      permission: Record<string, unknown>;
    };
  }

  it("creates an absent file holding the rule", () => {
    expect(
      writeConfigRules(target, [
        { surface: "bash", pattern: "git push *", action: "allow" },
      ]),
    ).toEqual({ kind: "written" });
    expect(parsed()).toEqual({
      permission: { bash: { "git push *": "allow" } },
    });
  });

  it("appends a rule as the last key of its surface, keeping comments and other surfaces", () => {
    fixture.file(
      dir,
      "config.local.json",
      '{\n  // mine\n  "permission": {\n    "bash": { "*": "ask", "git *": "ask" },\n    "read": "allow"\n  }\n}\n',
    );

    expect(
      writeConfigRules(target, [
        { surface: "bash", pattern: "git push *", action: "deny" },
      ]),
    ).toEqual({ kind: "written" });

    const text = readFileSync(path, "utf-8");
    expect(text).toContain("// mine");
    expect(parsed().permission).toEqual({
      bash: { "*": "ask", "git *": "ask", "git push *": "deny" },
      read: "allow",
    });
    expect(Object.keys(parsed().permission.bash as object)).toEqual([
      "*",
      "git *",
      "git push *",
    ]);
  });

  it("moves an existing key with another action to the end of its surface", () => {
    fixture.file(
      dir,
      "config.local.json",
      JSON.stringify({
        permission: { bash: { "git push *": "deny", "git *": "ask" } },
      }),
    );

    expect(
      writeConfigRules(target, [
        { surface: "bash", pattern: "git push *", action: "allow" },
      ]),
    ).toEqual({ kind: "written" });

    expect(Object.entries(parsed().permission.bash as object)).toEqual([
      ["git *", "ask"],
      ["git push *", "allow"],
    ]);
  });

  it("expands a surface written as one action before adding to it", () => {
    fixture.file(
      dir,
      "config.local.json",
      JSON.stringify({ permission: { bash: "ask" } }),
    );

    expect(
      writeConfigRules(target, [
        { surface: "bash", pattern: "git push *", action: "deny" },
      ]),
    ).toEqual({ kind: "written" });

    expect(Object.entries(parsed().permission.bash as object)).toEqual([
      ["*", "ask"],
      ["git push *", "deny"],
    ]);
  });

  it("writes rules on two surfaces in one save, and a repeated rule once", () => {
    expect(
      writeConfigRules(target, [
        { surface: "path_read", pattern: "/r/a", action: "allow" },
        { surface: "path_read", pattern: "/r/a/*", action: "allow" },
        { surface: "bash", pattern: "ls *", action: "allow" },
        { surface: "path_read", pattern: "/r/a", action: "allow" },
      ]),
    ).toEqual({ kind: "written" });

    expect(parsed().permission).toEqual({
      path_read: { "/r/a": "allow", "/r/a/*": "allow" },
      bash: { "ls *": "allow" },
    });
  });

  it("is refused over an invalid file, leaving it byte-identical", () => {
    const original = '{ "permission": {}, "typoKey": true }';
    fixture.file(dir, "config.local.json", original);

    expect(
      writeConfigRules(target, [
        { surface: "bash", pattern: "ls *", action: "allow" },
      ]),
    ).toEqual({
      kind: "refused",
      issues: ["Unrecognized config key 'typoKey'."],
    });
    expect(readFileSync(path, "utf-8")).toBe(original);
  });
});

describe("previewConfigRules", () => {
  let fixture: TmpFixture;
  let dir: string;
  let target: ConfigWriteTarget;

  beforeEach(() => {
    fixture = createTmpFixture();
    dir = fixture.dir("config-rule-preview-");
    target = { path: join(dir, "config.local.json"), root: dir };
  });

  afterEach(() => {
    fixture.cleanup();
  });

  it("names the action a changed rule replaces, and nothing for an unchanged or new one", () => {
    fixture.file(
      dir,
      "config.local.json",
      JSON.stringify({
        permission: {
          bash: {
            "git push *": { action: "deny", reason: "ask first" },
            "ls *": "allow",
          },
          read: "ask",
        },
      }),
    );

    expect(
      previewConfigRules(target, [
        { surface: "bash", pattern: "git push *", action: "allow" },
        { surface: "bash", pattern: "ls *", action: "allow" },
        { surface: "bash", pattern: "cat *", action: "allow" },
        { surface: "read", pattern: "*", action: "allow" },
      ]),
    ).toEqual({
      kind: "ready",
      rules: [
        {
          surface: "bash",
          pattern: "git push *",
          action: "allow",
          replaces: "deny",
        },
        { surface: "bash", pattern: "ls *", action: "allow" },
        { surface: "bash", pattern: "cat *", action: "allow" },
        { surface: "read", pattern: "*", action: "allow", replaces: "ask" },
      ],
    });
  });

  it("previews an absent file as all new rules", () => {
    expect(
      previewConfigRules(target, [
        { surface: "bash", pattern: "ls *", action: "deny" },
      ]),
    ).toEqual({
      kind: "ready",
      rules: [{ surface: "bash", pattern: "ls *", action: "deny" }],
    });
  });

  it("refuses an invalid file", () => {
    fixture.file(dir, "config.local.json", '{ "typoKey": true }');

    expect(
      previewConfigRules(target, [
        { surface: "bash", pattern: "ls *", action: "deny" },
      ]),
    ).toEqual({
      kind: "refused",
      issues: ["Unrecognized config key 'typoKey'."],
    });
  });

  // POSIX symlinks; creating one on win32 needs a privilege CI lacks.
  it.skipIf(process.platform === "win32")(
    "reports a destination that is a symbolic link as misplaced",
    () => {
      const path = fixture.symlink(
        dir,
        "config.local.json",
        fixture.file(fixture.dir(), "mine.json", "{}"),
      );

      expect(
        previewConfigRules(target, [
          { surface: "bash", pattern: "ls *", action: "deny" },
        ]),
      ).toEqual({
        kind: "misplaced",
        message: `'${path}' is a symbolic link; saving would replace the link rather than the file it points to.`,
      });
    },
  );
});
