import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigFileReader } from "#src/config/config-file-reader";
import {
  detectDeprecatedPreviewCaps,
  detectPermissiveBashFallback,
  detectUnusableDialogKeys,
  findLegacyPolicyFiles,
  loadAndMergeConfigs,
  loadUnifiedConfig,
  mergeUnifiedConfigs,
  stripJsonComments,
  type UnifiedPermissionConfig,
} from "#src/config/config-loader";
import {
  getGlobalConfigPath,
  getGlobalLocalConfigPath,
  getProjectConfigPath,
  getProjectLocalConfigPath,
} from "#src/config/config-paths";

describe("stripJsonComments", () => {
  it("returns empty string for empty input", () => {
    expect(stripJsonComments("")).toBe("");
  });

  it("passes through plain JSON unchanged", () => {
    const input = '{"key": true}';
    expect(stripJsonComments(input)).toBe(input);
  });

  it("drops a line comment body and preserves the trailing newline", () => {
    // The space before // is emitted; the comment body is dropped; \n is kept.
    expect(stripJsonComments('{ // comment\n"k": 1}')).toBe('{ \n"k": 1}');
  });

  it("drops a line comment that runs to EOF with no trailing newline", () => {
    expect(stripJsonComments('{"k": 1} // trailing')).toBe('{"k": 1} ');
  });

  it("drops a block comment and nothing else", () => {
    expect(stripJsonComments('{ /* block */ "k": 1}')).toBe('{  "k": 1}');
  });

  it("drops an unterminated block comment to EOF", () => {
    expect(stripJsonComments("{ /* no close")).toBe("{ ");
  });

  it("preserves // inside a double-quoted string", () => {
    expect(stripJsonComments('{"url": "http://example.com"}')).toBe(
      '{"url": "http://example.com"}',
    );
  });

  it("preserves block-comment markers inside a double-quoted string", () => {
    expect(stripJsonComments('{"v": "a /* b */ c"}')).toBe(
      '{"v": "a /* b */ c"}',
    );
  });

  it("preserves // inside a single-quoted string", () => {
    expect(stripJsonComments("{'url': 'http://x.com'}")).toBe(
      "{'url': 'http://x.com'}",
    );
  });

  it("preserves block-comment markers inside a single-quoted string", () => {
    expect(stripJsonComments("{'v': 'a /* b */ c'}")).toBe(
      "{'v': 'a /* b */ c'}",
    );
  });

  it("honors a backslash-escaped quote so it does not close the string", () => {
    // The string value is: a\"b (backslash-escaped double quote)
    expect(stripJsonComments('{"k": "a\\"b"}')).toBe('{"k": "a\\"b"}');
  });

  it("emits an unterminated string to EOF verbatim", () => {
    expect(stripJsonComments('{"k": "unterminated')).toBe(
      '{"k": "unterminated',
    );
  });

  it("preserves a lone slash that is not part of // or /*", () => {
    expect(stripJsonComments('{"v": 1/2}')).toBe('{"v": 1/2}');
  });

  it("handles a combined JSONC document that round-trips to valid JSON", () => {
    const jsonc = [
      "{",
      '  "debugLog": true, // runtime knob',
      '  "permission": { /* the policy */ "*": "ask" }',
      "}",
    ].join("\n");
    const stripped = stripJsonComments(jsonc);
    // Must parse without throwing
    const parsed = JSON.parse(stripped) as Record<string, unknown>;
    expect(parsed.debugLog).toBe(true);
    expect(parsed.permission).toEqual({ "*": "ask" });
  });
});

describe("loadUnifiedConfig", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "config-loader-test-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("parses a valid JSON file with runtime knobs and flat permission", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        debugLog: true,
        permissionReviewLog: false,
        yoloMode: true,
        permission: {
          "*": "ask",
          read: "allow",
          bash: { "git status": "allow" },
        },
      }),
    );

    const result = loadUnifiedConfig(configPath);
    expect(result.issues).toEqual([]);
    expect(result.config.debugLog).toBe(true);
    expect(result.config.permissionReviewLog).toBe(false);
    expect(result.config.yoloMode).toBe(true);
    expect(result.config.permission).toEqual({
      "*": "ask",
      read: "allow",
      bash: { "git status": "allow" },
    });
  });

  it("rejects the whole file when an array exceeds 1,000 entries, with one issue", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        piInfrastructureReadPaths: Array.from({ length: 1001 }, () => ""),
      }),
    );

    expect(loadUnifiedConfig(configPath)).toEqual({
      config: {},
      issues: [
        "Invalid config value at 'piInfrastructureReadPaths': Too big: expected array to have <=1000 items",
      ],
    });
  });

  it("strips JSONC comments before parsing", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      `{
  // This is a comment
  "debugLog": true,
  /* block comment */
  "permission": { "*": "ask" }
}`,
    );

    const result = loadUnifiedConfig(configPath);
    expect(result.issues).toEqual([]);
    expect(result.config.debugLog).toBe(true);
    expect(result.config.permission).toEqual({ "*": "ask" });
  });

  it("rejects unknown keys with a clear issue and empty config", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        debugLog: false,
        unknownField: "ignored",
        anotherRandom: 42,
      }),
    );

    const result = loadUnifiedConfig(configPath);
    expect(result.issues.join("\n")).toContain("unknownField");
    expect(result.issues.join("\n")).toContain("anotherRandom");
    // Fail-closed: the whole scope is rejected, dropping the valid field too.
    expect(result.config).toEqual({});
  });

  it("returns empty config and no issues when the file does not exist", () => {
    const configPath = join(tempDir, "nonexistent.json");
    const result = loadUnifiedConfig(configPath);
    expect(result.issues).toEqual([]);
    expect(result.config.debugLog).toBeUndefined();
    expect(result.config.permission).toBeUndefined();
  });

  it("returns empty config and an issue when the file contains invalid JSON", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, "not valid json {{{");

    const result = loadUnifiedConfig(configPath);
    expect(result.config).toEqual({});
    expect(result.issues).toHaveLength(1);
    // The parser's message follows; the merge prefixes the file's path.
    expect(result.issues[0]).toMatch(/^Failed to read config: /);
  });

  it("rejects non-boolean runtime knobs with a clear issue", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        debugLog: "yes",
        permissionReviewLog: 1,
        yoloMode: null,
      }),
    );

    const result = loadUnifiedConfig(configPath);
    expect(result.config).toEqual({});
    expect(result.issues.join("\n")).toContain("debugLog");
  });

  it("fails closed: an invalid field contributes no permission rules", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        permission: { "*": "allow", read: "allow" },
        toolInputPreviewMaxLength: -5,
      }),
    );

    const result = loadUnifiedConfig(configPath);
    // Even though permission carried `allow` rules, the invalid knob rejects
    // the whole scope so no `allow` leaks through — downstream falls to `ask`.
    expect(result.config).toEqual({});
    expect(result.config.permission).toBeUndefined();
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it("rejects an invalid PermissionState inside a permission map", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        permission: {
          read: "allow",
          write: "invalid",
          bash: { "git *": "ask", "rm -rf": 42 },
        },
      }),
    );

    const result = loadUnifiedConfig(configPath);
    expect(result.config).toEqual({});
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it("rejects a pattern map under the universal fallback", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({ permission: { "*": { "*": "deny" } } }),
    );

    expect(loadUnifiedConfig(configPath)).toEqual({
      config: {},
      issues: ["Invalid config value at 'permission.*': Invalid input"],
    });
  });

  it("accepts permission as object with mixed string and object values", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        permission: {
          "*": "ask",
          read: "allow",
          bash: { "*": "ask", "git *": "allow" },
          external_directory: "ask",
        },
      }),
    );

    const result = loadUnifiedConfig(configPath);
    expect(result.issues).toEqual([]);
    expect(result.config.permission).toEqual({
      "*": "ask",
      read: "allow",
      bash: { "*": "ask", "git *": "allow" },
      external_directory: "ask",
    });
  });

  it("preserves a deny-with-reason object inside a pattern map", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        permission: {
          bash: {
            "git *": "allow",
            "npm *": { action: "deny", reason: "Use pnpm instead" },
          },
        },
      }),
    );

    const result = loadUnifiedConfig(configPath);
    expect(result.config.permission).toEqual({
      bash: {
        "git *": "allow",
        "npm *": { action: "deny", reason: "Use pnpm instead" },
      },
    });
  });

  it("rejects a deny object with a non-string reason", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        permission: {
          bash: {
            "git *": "allow",
            "npm *": { action: "deny", reason: 42 },
          },
        },
      }),
    );

    const result = loadUnifiedConfig(configPath);
    expect(result.config).toEqual({});
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it("returns no permission when the permission field is absent", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ debugLog: false }));

    const result = loadUnifiedConfig(configPath);
    expect(result.config.permission).toBeUndefined();
  });

  it("rejects a non-object permission field", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ permission: "allow" }));

    const result = loadUnifiedConfig(configPath);
    expect(result.config).toEqual({});
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it("parses forwardingTimeoutMs when a valid positive integer is present", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ forwardingTimeoutMs: 120_000 }));
    const result = loadUnifiedConfig(configPath);
    expect(result.config.forwardingTimeoutMs).toBe(120_000);
  });

  it("rejects a non-positive forwardingTimeoutMs", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ forwardingTimeoutMs: 0 }));
    const result = loadUnifiedConfig(configPath);
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it("parses promptTimeoutMs when a valid positive integer is present", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ promptTimeoutMs: 60_000 }));
    const result = loadUnifiedConfig(configPath);
    expect(result.issues).toEqual([]);
    expect(result.config.promptTimeoutMs).toBe(60_000);
  });

  it.each([
    ["zero", 0],
    ["a fraction", 1.5],
    ["a string", "60000"],
  ])("rejects %s as promptTimeoutMs", (_label, value) => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ promptTimeoutMs: value }));
    const result = loadUnifiedConfig(configPath);
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it("parses toolInputPreviewMaxLength when a valid positive integer is present", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({ toolInputPreviewMaxLength: 1000 }),
    );
    const result = loadUnifiedConfig(configPath);
    expect(result.config.toolInputPreviewMaxLength).toBe(1000);
  });

  it("parses toolTextSummaryMaxLength when a valid positive integer is present", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({ toolTextSummaryMaxLength: 120 }),
    );
    const result = loadUnifiedConfig(configPath);
    expect(result.config.toolTextSummaryMaxLength).toBe(120);
  });

  it("omits toolInputPreviewMaxLength when absent", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ debugLog: false }));
    const result = loadUnifiedConfig(configPath);
    expect(result.config).not.toHaveProperty("toolInputPreviewMaxLength");
  });

  it("omits toolTextSummaryMaxLength when absent", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ debugLog: false }));
    const result = loadUnifiedConfig(configPath);
    expect(result.config).not.toHaveProperty("toolTextSummaryMaxLength");
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["float", 1.5],
    ["string", "200"],
    ["boolean", true],
  ] as const)(
    "rejects invalid toolInputPreviewMaxLength: %s",
    (_label, value) => {
      const configPath = join(tempDir, "config.json");
      writeFileSync(
        configPath,
        JSON.stringify({ toolInputPreviewMaxLength: value }),
      );
      const result = loadUnifiedConfig(configPath);
      expect(result.config).toEqual({});
      expect(result.issues.length).toBeGreaterThan(0);
    },
  );

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["float", 1.5],
    ["string", "80"],
    ["boolean", false],
  ] as const)(
    "rejects invalid toolTextSummaryMaxLength: %s",
    (_label, value) => {
      const configPath = join(tempDir, "config.json");
      writeFileSync(
        configPath,
        JSON.stringify({ toolTextSummaryMaxLength: value }),
      );
      const result = loadUnifiedConfig(configPath);
      expect(result.config).toEqual({});
      expect(result.issues.length).toBeGreaterThan(0);
    },
  );

  it("parses piInfrastructureReadPaths when a valid string array is present", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({ piInfrastructureReadPaths: ["/extra/path"] }),
    );
    const result = loadUnifiedConfig(configPath);
    expect(result.config.piInfrastructureReadPaths).toEqual(["/extra/path"]);
  });

  it("parses piInfrastructureReadPaths as empty array when set to []", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({ piInfrastructureReadPaths: [] }),
    );
    const result = loadUnifiedConfig(configPath);
    expect(result.config.piInfrastructureReadPaths).toEqual([]);
  });

  it("omits piInfrastructureReadPaths when absent", () => {
    const configPath = join(tempDir, "config.json");
    writeFileSync(configPath, JSON.stringify({ debugLog: false }));
    const result = loadUnifiedConfig(configPath);
    expect(result.config).not.toHaveProperty("piInfrastructureReadPaths");
  });

  it.each([
    ["string", "not-an-array"],
    ["number", 42],
    ["mixed-type array", ["a", 1]],
    ["object", { a: "b" }],
  ] as const)(
    "rejects invalid piInfrastructureReadPaths: %s",
    (_label, value) => {
      const configPath = join(tempDir, "config.json");
      writeFileSync(
        configPath,
        JSON.stringify({ piInfrastructureReadPaths: value }),
      );
      const result = loadUnifiedConfig(configPath);
      expect(result.config).toEqual({});
      expect(result.issues.length).toBeGreaterThan(0);
    },
  );
});

describe("mergeUnifiedConfigs", () => {
  it("deep-merges permission objects so project overrides global per-key", () => {
    const merged = mergeUnifiedConfigs(
      {
        permission: {
          "*": "ask",
          read: "allow",
          bash: { "git status": "allow" },
        },
      },
      {
        permission: {
          "*": "allow",
          bash: { "rm -rf *": "deny" },
        },
      },
    );

    expect(merged.permission).toEqual({
      "*": "allow",
      read: "allow",
      bash: { "git status": "allow", "rm -rf *": "deny" },
    });
  });

  it("string permission value in override replaces base string for same key", () => {
    const merged = mergeUnifiedConfigs(
      { permission: { read: "ask" } },
      { permission: { read: "allow" } },
    );
    expect(merged.permission).toEqual({ read: "allow" });
  });

  it("object replaces string when override uses object for same surface", () => {
    const merged = mergeUnifiedConfigs(
      { permission: { bash: "ask" } },
      { permission: { bash: { "*": "allow", "rm -rf *": "deny" } } },
    );
    expect(merged.permission).toEqual({
      bash: { "*": "allow", "rm -rf *": "deny" },
    });
  });

  it("string replaces object when override uses string for same surface", () => {
    const merged = mergeUnifiedConfigs(
      { permission: { bash: { "git *": "allow" } } },
      { permission: { bash: "deny" } },
    );
    expect(merged.permission).toEqual({ bash: "deny" });
  });

  it("does not report bash ungated when an earlier scope's bash catch-all still covers it", () => {
    const merged = mergeUnifiedConfigs(
      { permission: { "*": "allow", bash: "ask" } },
      { permission: { bash: { "git *": "allow" } } },
    );
    expect(detectPermissiveBashFallback(merged.permission)).toBeUndefined();
  });

  it("replaces scalar runtime knobs (project wins)", () => {
    const merged = mergeUnifiedConfigs(
      {
        debugLog: true,
        permissionReviewLog: true,
        yoloMode: false,
        doublePressToConfirm: true,
      },
      { debugLog: false, yoloMode: true, doublePressToConfirm: false },
    );

    expect(merged.debugLog).toBe(false);
    expect(merged.permissionReviewLog).toBe(true);
    expect(merged.yoloMode).toBe(true);
    expect(merged.doublePressToConfirm).toBe(false);
  });

  it("replaces the prompt-budget scalars (project wins)", () => {
    const merged = mergeUnifiedConfigs(
      { promptMaxRows: 24, promptFieldMaxWidth: 400 },
      { promptMaxRows: 10 },
    );

    expect(merged.promptMaxRows).toBe(10);
    expect(merged.promptFieldMaxWidth).toBe(400);
  });

  it("replaces the prompt timeout (project wins)", () => {
    expect(
      mergeUnifiedConfigs(
        { promptTimeoutMs: 60_000 },
        { promptTimeoutMs: 5_000 },
      ).promptTimeoutMs,
    ).toBe(5_000);
  });

  it("carries the prompt timeout from the base when unoverridden", () => {
    expect(
      mergeUnifiedConfigs({ promptTimeoutMs: 60_000 }, {}).promptTimeoutMs,
    ).toBe(60_000);
  });

  it("replaces the review-log field width (project wins)", () => {
    expect(
      mergeUnifiedConfigs(
        { reviewLogFieldMaxWidth: 1000 },
        { reviewLogFieldMaxWidth: 200 },
      ).reviewLogFieldMaxWidth,
    ).toBe(200);
  });

  it("carries the review-log field width from the base when unoverridden", () => {
    expect(
      mergeUnifiedConfigs({ reviewLogFieldMaxWidth: 200 }, {})
        .reviewLogFieldMaxWidth,
    ).toBe(200);
  });

  it("returns base unchanged when override is empty", () => {
    const base = {
      debugLog: true,
      permission: { read: "allow" as const },
    };
    const merged = mergeUnifiedConfigs(base, {});

    expect(merged.debugLog).toBe(true);
    expect(merged.permission).toEqual({ read: "allow" });
  });

  it("returns override unchanged when base is empty", () => {
    const override = {
      yoloMode: true,
      permission: { bash: { "rm -rf *": "deny" as const } },
    };
    const merged = mergeUnifiedConfigs({}, override);

    expect(merged.yoloMode).toBe(true);
    expect(merged.permission).toEqual({ bash: { "rm -rf *": "deny" } });
  });

  it("does not set undefined keys in the merged result", () => {
    const merged = mergeUnifiedConfigs({ debugLog: true }, { yoloMode: false });

    expect(merged.debugLog).toBe(true);
    expect(merged.yoloMode).toBe(false);
    expect(merged).not.toHaveProperty("permissionReviewLog");
    expect(merged).not.toHaveProperty("permission");
  });

  it("override toolInputPreviewMaxLength replaces base value", () => {
    const merged = mergeUnifiedConfigs(
      { toolInputPreviewMaxLength: 200 },
      { toolInputPreviewMaxLength: 1000 },
    );
    expect(merged.toolInputPreviewMaxLength).toBe(1000);
  });

  it("base toolInputPreviewMaxLength survives when override omits it", () => {
    const merged = mergeUnifiedConfigs(
      { toolInputPreviewMaxLength: 500 },
      { debugLog: true },
    );
    expect(merged.toolInputPreviewMaxLength).toBe(500);
  });

  it("toolInputPreviewMaxLength is absent when both base and override omit it", () => {
    const merged = mergeUnifiedConfigs({ debugLog: true }, { yoloMode: false });
    expect(merged).not.toHaveProperty("toolInputPreviewMaxLength");
  });

  it("override toolTextSummaryMaxLength replaces base value", () => {
    const merged = mergeUnifiedConfigs(
      { toolTextSummaryMaxLength: 80 },
      { toolTextSummaryMaxLength: 200 },
    );
    expect(merged.toolTextSummaryMaxLength).toBe(200);
  });

  it("base toolTextSummaryMaxLength survives when override omits it", () => {
    const merged = mergeUnifiedConfigs(
      { toolTextSummaryMaxLength: 120 },
      { debugLog: false },
    );
    expect(merged.toolTextSummaryMaxLength).toBe(120);
  });

  it("toolTextSummaryMaxLength is absent when both base and override omit it", () => {
    const merged = mergeUnifiedConfigs({}, { permissionReviewLog: true });
    expect(merged).not.toHaveProperty("toolTextSummaryMaxLength");
  });

  it("override piInfrastructureReadPaths replaces base array", () => {
    const merged = mergeUnifiedConfigs(
      { piInfrastructureReadPaths: ["/base/path"] },
      { piInfrastructureReadPaths: ["/override/path"] },
    );
    expect(merged.piInfrastructureReadPaths).toEqual(["/override/path"]);
  });

  it("base piInfrastructureReadPaths survives when override omits it", () => {
    const merged = mergeUnifiedConfigs(
      { piInfrastructureReadPaths: ["/kept/path"] },
      { debugLog: true },
    );
    expect(merged.piInfrastructureReadPaths).toEqual(["/kept/path"]);
  });

  it("piInfrastructureReadPaths is absent when both base and override omit it", () => {
    const merged = mergeUnifiedConfigs({ debugLog: true }, { yoloMode: false });
    expect(merged).not.toHaveProperty("piInfrastructureReadPaths");
  });

  it("override piInfrastructureReadPaths as empty array replaces non-empty base", () => {
    const merged = mergeUnifiedConfigs(
      { piInfrastructureReadPaths: ["/base/path"] },
      { piInfrastructureReadPaths: [] },
    );
    expect(merged.piInfrastructureReadPaths).toEqual([]);
  });

  it("override authorizerChain replaces base array", () => {
    const merged = mergeUnifiedConfigs(
      { authorizerChain: ["base-judge"] },
      { authorizerChain: ["override-judge"] },
    );
    expect(merged.authorizerChain).toEqual(["override-judge"]);
  });

  it("override promptResponders replaces base array", () => {
    const merged = mergeUnifiedConfigs(
      { promptResponders: ["base-remote"] },
      { promptResponders: ["un-bien"] },
    );
    expect(merged.promptResponders).toEqual(["un-bien"]);
  });

  it("base authorizerChain survives when override omits it", () => {
    const merged = mergeUnifiedConfigs(
      { authorizerChain: ["kept-judge"] },
      { debugLog: true },
    );
    expect(merged.authorizerChain).toEqual(["kept-judge"]);
  });

  it("override promptNotifications replaces the base list whole", () => {
    const merged = mergeUnifiedConfigs(
      { promptNotifications: ["osc777"] },
      { promptNotifications: ["bell"] },
    );
    expect(merged.promptNotifications).toEqual(["bell"]);
  });

  it("base promptNotifications survives when override omits it", () => {
    const merged = mergeUnifiedConfigs(
      { promptNotifications: ["bell", "osc777"] },
      { debugLog: true },
    );
    expect(merged.promptNotifications).toEqual(["bell", "osc777"]);
  });

  it("an empty override promptNotifications turns a base list off", () => {
    const merged = mergeUnifiedConfigs(
      { promptNotifications: ["bell"] },
      { promptNotifications: [] },
    );
    expect(merged.promptNotifications).toEqual([]);
  });

  // Whole-object replacement rather than the shellTools shallow merge: a
  // key map is validated as a unit, and merging two valid maps could produce
  // a collision neither file's own validation could see.
  it("override permissionDialogKeys replaces the base map entirely", () => {
    const merged = mergeUnifiedConfigs(
      { permissionDialogKeys: { approve: "1", deny: "4" } },
      { permissionDialogKeys: { deny: "8" } },
    );
    expect(merged.permissionDialogKeys).toEqual({ deny: "8" });
  });

  it("base permissionDialogKeys survives when override omits it", () => {
    const merged = mergeUnifiedConfigs(
      { permissionDialogKeys: { approve: "1" } },
      { debugLog: true },
    );
    expect(merged.permissionDialogKeys).toEqual({ approve: "1" });
  });

  it("permissionDialogKeys is absent when both base and override omit it", () => {
    const merged = mergeUnifiedConfigs({ debugLog: true }, { yoloMode: false });
    expect(merged).not.toHaveProperty("permissionDialogKeys");
  });

  it("base shellTools survives when override omits it", () => {
    const merged = mergeUnifiedConfigs(
      { shellTools: { exec_command: { commandArgument: "cmd" } } },
      {},
    );
    expect(merged.shellTools).toEqual({
      exec_command: { commandArgument: "cmd" },
    });
  });

  it("override shellTools survives when base omits it", () => {
    const merged = mergeUnifiedConfigs(
      {},
      { shellTools: { exec_command: { commandArgument: "cmd" } } },
    );
    expect(merged.shellTools).toEqual({
      exec_command: { commandArgument: "cmd" },
    });
  });

  it("shallow-merges shellTools by tool name: override adds without dropping base", () => {
    const merged = mergeUnifiedConfigs(
      { shellTools: { exec_command: { commandArgument: "cmd" } } },
      { shellTools: { run_shell: { commandArgument: "script" } } },
    );
    expect(merged.shellTools).toEqual({
      exec_command: { commandArgument: "cmd" },
      run_shell: { commandArgument: "script" },
    });
  });

  it("override shellTools replaces a colliding tool's alias wholesale", () => {
    const merged = mergeUnifiedConfigs(
      {
        shellTools: {
          exec_command: { commandArgument: "cmd", workdirArgument: "workdir" },
        },
      },
      { shellTools: { exec_command: { commandArgument: "command" } } },
    );
    expect(merged.shellTools).toEqual({
      exec_command: { commandArgument: "command" },
    });
  });

  it("shellTools is absent when both base and override omit it", () => {
    const merged = mergeUnifiedConfigs({ debugLog: true }, { yoloMode: false });
    expect(merged).not.toHaveProperty("shellTools");
  });

  describe("override-wins keys", () => {
    const rows: {
      key: keyof UnifiedPermissionConfig;
      base: UnifiedPermissionConfig;
      override: UnifiedPermissionConfig;
    }[] = [
      {
        key: "debugLog",
        base: { debugLog: true },
        override: { debugLog: false },
      },
      {
        key: "permissionReviewLog",
        base: { permissionReviewLog: false },
        override: { permissionReviewLog: true },
      },
      {
        key: "yoloMode",
        base: { yoloMode: true },
        override: { yoloMode: false },
      },
      {
        key: "doublePressToConfirm",
        base: { doublePressToConfirm: true },
        override: { doublePressToConfirm: false },
      },
      {
        key: "projectSaveSummary",
        base: { projectSaveSummary: true },
        override: { projectSaveSummary: false },
      },
      {
        key: "forwardingTimeoutMs",
        base: { forwardingTimeoutMs: 1000 },
        override: { forwardingTimeoutMs: 2000 },
      },
      {
        key: "promptTimeoutMs",
        base: { promptTimeoutMs: 3000 },
        override: { promptTimeoutMs: 4000 },
      },
      {
        key: "promptMaxRows",
        base: { promptMaxRows: 10 },
        override: { promptMaxRows: 20 },
      },
      {
        key: "promptFieldMaxWidth",
        base: { promptFieldMaxWidth: 100 },
        override: { promptFieldMaxWidth: 200 },
      },
      {
        key: "reviewLogFieldMaxWidth",
        base: { reviewLogFieldMaxWidth: 500 },
        override: { reviewLogFieldMaxWidth: 600 },
      },
      {
        key: "toolInputPreviewMaxLength",
        base: { toolInputPreviewMaxLength: 300 },
        override: { toolInputPreviewMaxLength: 400 },
      },
      {
        key: "toolTextSummaryMaxLength",
        base: { toolTextSummaryMaxLength: 700 },
        override: { toolTextSummaryMaxLength: 800 },
      },
      {
        key: "piInfrastructureReadPaths",
        base: { piInfrastructureReadPaths: ["/base"] },
        override: { piInfrastructureReadPaths: ["/override"] },
      },
      {
        key: "authorizerChain",
        base: { authorizerChain: ["base-judge"] },
        override: { authorizerChain: ["override-judge"] },
      },
      {
        key: "promptResponders",
        base: { promptResponders: ["base-remote"] },
        override: { promptResponders: ["un-bien"] },
      },
      {
        key: "permissionDialogKeys",
        base: { permissionDialogKeys: { approve: "1" } },
        override: { permissionDialogKeys: { deny: "8" } },
      },
      {
        key: "promptNotifications",
        base: { promptNotifications: ["bell"] },
        override: { promptNotifications: ["osc9"] },
      },
    ];

    it.each(rows)("$key: the override's value wins", ({ base, override }) => {
      expect(mergeUnifiedConfigs(base, override)).toStrictEqual(override);
    });

    it.each(rows)(
      "$key: the base's value carries when the override omits it",
      ({ base }) => {
        expect(mergeUnifiedConfigs(base, {})).toStrictEqual(base);
      },
    );

    it.each(rows)("$key: stays absent when both omit it", ({ key }) => {
      expect(mergeUnifiedConfigs({}, {})).not.toHaveProperty(key);
    });
  });
});

describe("findLegacyPolicyFiles", () => {
  let tempDir: string;
  let agentDir: string;
  let cwd: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "legacy-files-test-"));
    agentDir = join(tempDir, "agent");
    cwd = join(tempDir, "project");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  function writeFile(dir: string, name: string): string {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, name);
    writeFileSync(path, "{}");
    return path;
  }

  it("finds nothing when neither file exists", () => {
    expect(findLegacyPolicyFiles(agentDir, cwd)).toStrictEqual({});
  });

  it("finds the global file alone", () => {
    const global = writeFile(agentDir, "pi-permissions.jsonc");

    expect(findLegacyPolicyFiles(agentDir, cwd)).toStrictEqual({ global });
  });

  it("finds both files", () => {
    const global = writeFile(agentDir, "pi-permissions.jsonc");
    const project = writeFile(
      join(cwd, ".pi", "agent"),
      "pi-permissions.jsonc",
    );

    expect(findLegacyPolicyFiles(agentDir, cwd)).toStrictEqual({
      global,
      project,
    });
  });

  it("reports a file once, as global, when the cwd's legacy file is the global one", () => {
    const home = join(tempDir, "home");
    const homeAgentDir = join(home, ".pi", "agent");
    const global = writeFile(homeAgentDir, "pi-permissions.jsonc");

    expect(findLegacyPolicyFiles(homeAgentDir, home)).toStrictEqual({ global });
  });

  it("reports a file once when the agent dir reaches it through a symlinked home", () => {
    const realHome = join(tempDir, "real-home");
    writeFile(join(realHome, ".pi", "agent"), "pi-permissions.jsonc");
    const linkedHome = join(tempDir, "linked-home");
    symlinkSync(realHome, linkedHome);
    const linkedAgentDir = join(linkedHome, ".pi", "agent");

    expect(findLegacyPolicyFiles(linkedAgentDir, realHome)).toStrictEqual({
      global: join(linkedAgentDir, "pi-permissions.jsonc"),
    });
  });

  it("skips the project file when no cwd is given", () => {
    const global = writeFile(agentDir, "pi-permissions.jsonc");

    expect(findLegacyPolicyFiles(agentDir, undefined)).toStrictEqual({
      global,
    });
  });
});

describe("loadAndMergeConfigs", () => {
  let tempDir: string;
  let agentDir: string;
  let cwd: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "config-merge-test-"));
    agentDir = join(tempDir, "agent");
    cwd = join(tempDir, "project");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  function writeGlobal(content: Record<string, unknown>): void {
    const dir = join(agentDir, "extensions", "pi-permission-system");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "config.json"), JSON.stringify(content));
  }

  function writeProject(content: Record<string, unknown>): void {
    const dir = join(cwd, ".pi", "extensions", "pi-permission-system");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "config.json"), JSON.stringify(content));
  }

  function writeGlobalLocal(content: Record<string, unknown>): void {
    const path = getGlobalLocalConfigPath(agentDir);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(content));
  }

  function writeProjectLocal(content: Record<string, unknown>): void {
    const path = getProjectLocalConfigPath(cwd);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(content));
  }

  function writeLegacyGlobalPolicy(content: Record<string, unknown>): void {
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(
      join(agentDir, "pi-permissions.jsonc"),
      JSON.stringify(content),
    );
  }

  function writeLegacyProjectPolicy(content: Record<string, unknown>): void {
    const dir = join(cwd, ".pi", "agent");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pi-permissions.jsonc"), JSON.stringify(content));
  }

  describe("sources", () => {
    const globalPath = () => getGlobalConfigPath(agentDir);
    const globalLocalPath = () => getGlobalLocalConfigPath(agentDir);
    const projectPath = () => getProjectConfigPath(cwd);
    const projectLocalPath = () => getProjectLocalConfigPath(cwd);

    it("names every config file with the stamp it was read at when the project is trusted", () => {
      writeGlobal({ debugLog: true });
      writeGlobalLocal({ debugLog: false });
      writeProject({ debugLog: false });
      writeProjectLocal({ debugLog: true });
      const files = new ConfigFileReader();

      const { sources } = loadAndMergeConfigs(files, agentDir, cwd);

      expect(sources).toStrictEqual([
        { path: globalPath(), stamp: files.stamp(globalPath()) },
        { path: globalLocalPath(), stamp: files.stamp(globalLocalPath()) },
        { path: projectPath(), stamp: files.stamp(projectPath()) },
        {
          path: projectLocalPath(),
          stamp: files.stamp(projectLocalPath()),
        },
      ]);
    });

    it("names only the global files when the project scope is withheld", () => {
      writeGlobal({ debugLog: true });
      writeProject({ debugLog: false });
      const files = new ConfigFileReader();

      const { sources } = loadAndMergeConfigs(files, agentDir, cwd, {
        includeProjectScope: false,
      });

      expect(sources).toStrictEqual([
        { path: globalPath(), stamp: files.stamp(globalPath()) },
        { path: globalLocalPath(), stamp: "missing" },
      ]);
    });

    it("names an absent file as missing, so its creation is seen", () => {
      const { sources } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(sources).toStrictEqual([
        { path: globalPath(), stamp: "missing" },
        { path: globalLocalPath(), stamp: "missing" },
        { path: projectPath(), stamp: "missing" },
        { path: projectLocalPath(), stamp: "missing" },
      ]);
    });
  });

  describe("machine-local files", () => {
    it("applies the global local file over the global config.json", () => {
      writeGlobal({ debugLog: false, permissionReviewLog: false });
      writeGlobalLocal({ debugLog: true });

      const { merged } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(merged).toEqual({ debugLog: true, permissionReviewLog: false });
    });

    it("applies the project config.json over the global local file", () => {
      writeGlobalLocal({ debugLog: true });
      writeProject({ debugLog: false });

      const { merged } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(merged).toEqual({ debugLog: false });
    });

    it("merges the project local file's shellTools over the project's", () => {
      writeProject({
        shellTools: { exec_command: { commandArgument: "cmd" } },
      });
      writeProjectLocal({
        shellTools: { run: { commandArgument: "script" } },
      });

      const { merged } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(merged).toEqual({
        shellTools: {
          exec_command: { commandArgument: "cmd" },
          run: { commandArgument: "script" },
        },
      });
    });

    it("reads no project local file when the project scope is withheld", () => {
      writeGlobalLocal({ debugLog: false });
      writeProjectLocal({ debugLog: true });

      const { merged } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
        { includeProjectScope: false },
      );

      expect(merged).toEqual({ debugLog: false });
    });

    it("stamps each local file's commandEffects with its own scope", () => {
      writeGlobal({ commandEffects: { a: { effects: "read" } } });
      writeGlobalLocal({ commandEffects: { b: { effects: "read" } } });
      writeProject({ commandEffects: { c: { effects: "read" } } });
      writeProjectLocal({ commandEffects: { d: { effects: "read" } } });

      const { declaredCommandEffects } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(declaredCommandEffects).toEqual({
        a: { scope: "global", entry: { effects: "read" } },
        b: { scope: "global-local", entry: { effects: "read" } },
        c: { scope: "project", entry: { effects: "read" } },
        d: { scope: "project-local", entry: { effects: "read" } },
      });
    });
  });

  describe("issue order", () => {
    it("lists legacy notices, then each file's issues in scope order, then the detectors", () => {
      writeLegacyGlobalPolicy({});
      writeGlobal({ globalTypo: true });
      writeProject({ projectTypo: true, yoloMode: true });

      const { issues } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(issues).toHaveLength(3);
      expect(issues[0]).toContain("pi-permissions.jsonc' is no longer read");
      expect(issues.slice(1)).toEqual([
        `'${getGlobalConfigPath(agentDir)}': Unrecognized config key 'globalTypo'.`,
        `'${getProjectConfigPath(cwd)}': Unrecognized config key 'projectTypo'.`,
      ]);
    });

    it("lists the detectors after every file's issues", () => {
      writeGlobal({ globalTypo: true });
      writeProject({ yoloMode: true });

      const { issues } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(issues).toHaveLength(2);
      expect(issues[0]).toBe(
        `'${getGlobalConfigPath(agentDir)}': Unrecognized config key 'globalTypo'.`,
      );
      expect(issues[1]).toContain("'yoloMode', which is no longer read");
    });
  });

  describe("a file's issues", () => {
    it("name the file they were found in", () => {
      writeGlobalLocal({ debugLo: true });

      const { issues } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(issues).toEqual([
        `'${getGlobalLocalConfigPath(agentDir)}': Unrecognized config key 'debugLo'.`,
      ]);
    });

    it("stay apart when two files share a mistake", () => {
      writeGlobal({ debugLo: true });
      writeGlobalLocal({ debugLo: true });

      const { issues } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(issues).toEqual([
        `'${getGlobalConfigPath(agentDir)}': Unrecognized config key 'debugLo'.`,
        `'${getGlobalLocalConfigPath(agentDir)}': Unrecognized config key 'debugLo'.`,
      ]);
    });

    it("name an unreadable file once", () => {
      const path = getProjectLocalConfigPath(cwd);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "{ not json");

      const { issues } = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
      );

      expect(issues).toHaveLength(1);
      expect(issues[0]?.startsWith(`'${path}': Failed to read config: `)).toBe(
        true,
      );
      expect(issues[0]?.split(path)).toHaveLength(2);
    });
  });

  it("merges global and project new-layout configs", () => {
    writeGlobal({
      debugLog: true,
      permission: { "*": "ask", read: "allow" },
    });
    writeProject({
      permission: { "*": "allow", write: "deny" },
    });

    const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);
    // The merged config leaves a permissive top-level '*' with no bash '*' policy,
    // so the bash-fallback footgun warning is expected.
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toContain("bash");
    expect(result.merged.debugLog).toBe(true);
    expect(result.merged.permission).toEqual({
      "*": "allow",
      read: "allow",
      write: "deny",
    });
  });

  it("emits no issues when no legacy files exist and no new files exist", () => {
    const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);
    expect(result.issues).toEqual([]);
  });

  describe("legacy config files", () => {
    const GUIDE =
      "https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/migration/legacy-to-flat.md#legacy-file-locations";

    function globalNotice(): string {
      const legacy = join(agentDir, "pi-permissions.jsonc");
      const replacement = join(
        agentDir,
        "extensions",
        "pi-permission-system",
        "config.json",
      );
      return `'${legacy}' is no longer read; move its settings to '${replacement}' — see ${GUIDE}`;
    }

    function projectNotice(): string {
      const legacy = join(cwd, ".pi", "agent", "pi-permissions.jsonc");
      const replacement = join(
        cwd,
        ".pi",
        "extensions",
        "pi-permission-system",
        "config.json",
      );
      return `'${legacy}' is no longer read; move its settings to '${replacement}' — see ${GUIDE}`;
    }

    it("reads nothing from a global legacy file, and notices it", () => {
      writeLegacyGlobalPolicy({
        debugLog: true,
        commandEffects: { strings: { effects: "read" } },
        permission: { "*": "ask" },
      });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.issues).toEqual([globalNotice()]);
      expect(result.merged).toStrictEqual({});
      expect(result.declaredCommandEffects).toStrictEqual({});
    });

    it("reads nothing from a trusted project's legacy file, and notices it", () => {
      writeLegacyProjectPolicy({
        permissionReviewLog: false,
        commandEffects: { git: { effects: "read" } },
        permission: { "*": "ask" },
      });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.issues).toEqual([projectNotice()]);
      expect(result.merged).toStrictEqual({});
      expect(result.declaredCommandEffects).toStrictEqual({});
    });

    it("says nothing about an untrusted project's legacy file", () => {
      writeLegacyProjectPolicy({ debugLog: true });

      const result = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
        {
          includeProjectScope: false,
        },
      );

      expect(result.issues).toEqual([]);
      expect(result.merged).toStrictEqual({});
    });

    it("only notices a legacy-format file, raising no validation issue", () => {
      writeLegacyGlobalPolicy({
        defaultPolicy: { tools: "allow" },
        tools: { read: "allow" },
      });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.issues).toEqual([globalNotice()]);
    });

    it("applies the new-layout file beside a legacy one, and notices the legacy one", () => {
      writeGlobal({ debugLog: false });
      writeLegacyGlobalPolicy({ debugLog: true });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.merged).toStrictEqual({ debugLog: false });
      expect(result.issues).toEqual([globalNotice()]);
    });
  });

  it("warns when the merged config leaves bash inheriting a permissive top-level '*'", () => {
    writeGlobal({
      permission: { "*": "allow", read: "allow" },
    });

    const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);
    expect(result.issues.some((i) => i.includes("bash"))).toBe(true);
  });

  it("does not warn about bash fallback when bash is explicitly gated", () => {
    writeGlobal({
      permission: { "*": "allow", bash: { "*": "ask" } },
    });

    const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);
    expect(result.issues).toEqual([]);
  });

  describe("the retired yoloMode", () => {
    const RETIRED =
      "Permission config sets 'yoloMode', which is no longer read. Auto-approve is set per session: launch with 'pi --auto-approve' or run '/permission-system:auto-approve on'; remove the setting.";

    it("warns, without rejecting the file, when the global config sets it", () => {
      writeGlobal({ permission: { "*": "ask" }, yoloMode: true });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.issues).toEqual([RETIRED]);
      expect(result.merged.permission).toEqual({ "*": "ask" });
    });

    it("warns when a trusted project's config sets it", () => {
      writeProject({ permission: { "*": "ask" }, yoloMode: false });

      expect(
        loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd).issues,
      ).toEqual([RETIRED]);
    });

    it("says nothing when no config sets it", () => {
      writeGlobal({ permission: { "*": "ask" } });

      expect(
        loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd).issues,
      ).toEqual([]);
    });
  });

  describe("includeProjectScope", () => {
    it("omits the new project config when includeProjectScope is false", () => {
      writeGlobal({
        permission: { "*": "ask", bash: "deny" },
      });
      writeProject({
        permission: { bash: "allow" },
      });

      const result = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
        {
          includeProjectScope: false,
        },
      );

      // The untrusted project's `bash: allow` must not override global `deny`.
      expect(result.merged.permission).toEqual({ "*": "ask", bash: "deny" });
    });

    it("includes the project config when includeProjectScope is true", () => {
      writeGlobal({ permission: { "*": "ask", bash: "deny" } });
      writeProject({ permission: { bash: "allow" } });

      const result = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
        {
          includeProjectScope: true,
        },
      );

      expect(result.merged.permission).toEqual({ "*": "ask", bash: "allow" });
    });

    it("includes the project config by default (option omitted)", () => {
      writeGlobal({ permission: { "*": "ask", bash: "deny" } });
      writeProject({ permission: { bash: "allow" } });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.merged.permission).toEqual({ "*": "ask", bash: "allow" });
    });
  });

  describe("commandEffects declarations", () => {
    it("merges global and project declarations by command, stamping each scope", () => {
      writeGlobal({
        commandEffects: {
          git: { subcommands: { log: "read", diff: "read" } },
          officecli: { effects: [] },
        },
      });
      writeProject({
        commandEffects: { git: { subcommands: { status: "read" } } },
      });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.declaredCommandEffects).toEqual({
        git: { scope: "project", entry: { subcommands: { status: "read" } } },
        officecli: { scope: "global", entry: { effects: [] } },
      });
      expect(result.issues).toEqual([]);
    });

    it("loads no project declaration when the project scope is withheld", () => {
      writeGlobal({ commandEffects: { strings: { effects: "read" } } });
      writeProject({ commandEffects: { rm: { effects: [] } } });
      writeLegacyProjectPolicy({ commandEffects: { mv: { effects: [] } } });

      const result = loadAndMergeConfigs(
        new ConfigFileReader(),
        agentDir,
        cwd,
        {
          includeProjectScope: false,
        },
      );

      expect(result.declaredCommandEffects).toEqual({
        strings: { scope: "global", entry: { effects: "read" } },
      });
    });

    it("keeps declarations out of the merged config, which holds no scope", () => {
      writeGlobal({ commandEffects: { strings: { effects: "read" } } });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.merged).toEqual({});
    });
  });

  describe("deprecated tool-preview caps", () => {
    it("notices a config that sets either cap", () => {
      writeGlobal({
        permission: { "*": "ask" },
        toolInputPreviewMaxLength: 400,
      });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.issues).toHaveLength(1);
      expect(result.issues[0]).toContain("toolInputPreviewMaxLength");
    });

    it("keeps accepting the config rather than rejecting it fail-closed", () => {
      writeGlobal({
        permission: { "*": "ask", bash: "deny" },
        toolTextSummaryMaxLength: 120,
      });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.merged.permission).toEqual({ "*": "ask", bash: "deny" });
    });

    it("stays silent when neither cap is set", () => {
      writeGlobal({ permission: { "*": "ask", bash: "deny" } });

      const result = loadAndMergeConfigs(new ConfigFileReader(), agentDir, cwd);

      expect(result.issues).toEqual([]);
    });
  });
});

// ── detectDeprecatedPreviewCaps ────────────────────────────────────────────

describe("detectDeprecatedPreviewCaps", () => {
  it("names the input-preview cap when it alone is set", () => {
    const notice = detectDeprecatedPreviewCaps({
      toolInputPreviewMaxLength: 400,
    });
    expect(notice).toContain("toolInputPreviewMaxLength");
    expect(notice).not.toContain("toolTextSummaryMaxLength");
  });

  it("names the text-summary cap when it alone is set", () => {
    const notice = detectDeprecatedPreviewCaps({
      toolTextSummaryMaxLength: 120,
    });
    expect(notice).toContain("toolTextSummaryMaxLength");
    expect(notice).not.toContain("toolInputPreviewMaxLength");
  });

  it("names both caps when both are set", () => {
    const notice = detectDeprecatedPreviewCaps({
      toolInputPreviewMaxLength: 400,
      toolTextSummaryMaxLength: 120,
    });
    expect(notice).toContain("toolInputPreviewMaxLength");
    expect(notice).toContain("toolTextSummaryMaxLength");
  });

  it("returns undefined when neither cap is set", () => {
    expect(detectDeprecatedPreviewCaps({})).toBeUndefined();
  });
});

// ── detectUnusableDialogKeys ───────────────────────────────────────────────

describe("detectUnusableDialogKeys", () => {
  it("returns undefined when no dialog keys are configured", () => {
    expect(detectUnusableDialogKeys({})).toBeUndefined();
  });

  it("returns undefined when every configured binding is usable", () => {
    expect(
      detectUnusableDialogKeys({
        permissionDialogKeys: { approve: "1", deny: "4" },
      }),
    ).toBeUndefined();
  });

  it("names the decision, the refused character, and the default it keeps", () => {
    const notice = detectUnusableDialogKeys({
      permissionDialogKeys: { deny: "j" },
    });
    expect(notice).toBe(
      'permissionDialogKeys.deny: "j" is reserved for moving the ' +
        `dialog's highlight; keeping the default "n".`,
    );
  });

  it("joins one sentence per refused binding", () => {
    const notice = detectUnusableDialogKeys({
      permissionDialogKeys: { approve: "A", deny: "k" },
    });
    expect(notice).toContain("permissionDialogKeys.approve");
    expect(notice).toContain("permissionDialogKeys.deny");
  });
});
