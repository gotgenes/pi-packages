import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getGlobalConfigDir,
  getGlobalConfigPath,
  getGlobalLocalConfigPath,
  getProjectConfigPath,
  getProjectLocalConfigPath,
} from "#src/config/config-paths";
import { RuleSaver } from "#src/config/rule-saver";
import { createTmpFixture, type TmpFixture } from "#test/helpers/tmp-fixture";

describe("RuleSaver", () => {
  let fixture: TmpFixture;
  let agentDir: string;
  let cwd: string;
  let trusted: boolean;
  let logger: {
    review: ReturnType<
      typeof vi.fn<(event: string, details?: Record<string, unknown>) => void>
    >;
  };

  function makeSaver(): RuleSaver {
    return new RuleSaver({
      agentDir,
      cwd,
      isProjectTrusted: () => trusted,
      logger,
    });
  }

  function readJson(path: string): unknown {
    return JSON.parse(readFileSync(path, "utf-8"));
  }

  beforeEach(() => {
    fixture = createTmpFixture();
    agentDir = fixture.dir("rule-saver-agent-");
    cwd = fixture.dir("rule-saver-project-");
    trusted = true;
    logger = { review: vi.fn() };
  });

  afterEach(() => {
    fixture.cleanup();
  });

  describe("destinations()", () => {
    it("offers this project and everywhere in a trusted project", () => {
      expect(makeSaver().destinations()).toEqual(["project", "global"]);
    });

    it("offers only everywhere in an untrusted project", () => {
      trusted = false;
      expect(makeSaver().destinations()).toEqual(["global"]);
    });
  });

  describe("save()", () => {
    it("writes a global save to the global config.local.json and logs it", () => {
      const file = getGlobalLocalConfigPath(agentDir);

      expect(
        makeSaver().save(
          {
            scope: "global",
            action: "allow",
            rules: [{ surface: "bash", pattern: "git push *" }],
          },
          "req-1",
        ),
      ).toEqual({
        kind: "written",
        file,
        sharedFile: getGlobalConfigPath(agentDir),
      });

      expect(readJson(file)).toEqual({
        permission: { bash: { "git push *": "allow" } },
      });
      expect(logger.review).toHaveBeenCalledTimes(1);
      expect(logger.review).toHaveBeenCalledWith("permission_rule.saved", {
        requestId: "req-1",
        scope: "global",
        file,
        rules: [{ surface: "bash", pattern: "git push *", action: "allow" }],
        outcome: "written",
      });
    });

    it("writes a project save to the project config.local.json, naming what it replaced", () => {
      const file = fixture.file(
        cwd,
        ".pi/extensions/pi-permission-system/config.local.json",
        JSON.stringify({ permission: { bash: { "rm *": "allow" } } }),
      );

      expect(
        makeSaver().save(
          {
            scope: "project",
            action: "deny",
            rules: [{ surface: "bash", pattern: "rm *" }],
          },
          "req-2",
        ),
      ).toEqual({
        kind: "written",
        file,
        sharedFile: getProjectConfigPath(cwd),
      });

      expect(readJson(getProjectLocalConfigPath(cwd))).toEqual({
        permission: { bash: { "rm *": "deny" } },
      });
      expect(logger.review).toHaveBeenCalledWith("permission_rule.saved", {
        requestId: "req-2",
        scope: "project",
        file,
        rules: [
          {
            surface: "bash",
            pattern: "rm *",
            action: "deny",
            replaces: "allow",
          },
        ],
        outcome: "written",
      });
    });

    it("refuses a project save once the project is no longer trusted, writing nothing", () => {
      const saver = makeSaver();
      trusted = false;
      const file = getProjectLocalConfigPath(cwd);

      expect(
        saver.save(
          {
            scope: "project",
            action: "allow",
            rules: [{ surface: "bash", pattern: "ls *" }],
          },
          "req-3",
        ),
      ).toEqual({
        kind: "refused",
        file,
        message: "This project is no longer trusted; nothing was saved.",
      });
      expect(readdirSync(cwd)).toEqual([]);
      expect(logger.review).toHaveBeenCalledWith(
        "permission_rule.save_failed",
        {
          requestId: "req-3",
          scope: "project",
          file,
          rules: [{ surface: "bash", pattern: "ls *", action: "allow" }],
          outcome: "refused",
          message: "This project is no longer trusted; nothing was saved.",
        },
      );
    });

    // POSIX symlinks; creating one on win32 needs a privilege CI lacks.
    it.skipIf(process.platform === "win32")(
      "refuses a project directory that resolves outside the project",
      () => {
        const elsewhere = fixture.dir();
        fixture.symlink(cwd, ".pi", elsewhere);
        const file = getProjectLocalConfigPath(cwd);

        expect(
          makeSaver().save(
            {
              scope: "project",
              action: "allow",
              rules: [{ surface: "bash", pattern: "ls *" }],
            },
            "req-4",
          ),
        ).toEqual({
          kind: "refused",
          file,
          message: `'${file}' resolves outside '${cwd}'.`,
        });
        expect(readdirSync(elsewhere)).toEqual([]);
      },
    );

    it("refuses over an invalid file and logs the refusal", () => {
      const file = fixture.file(
        getGlobalConfigDir(agentDir),
        "config.local.json",
        '{ "typoKey": true }',
      );

      expect(
        makeSaver().save(
          {
            scope: "global",
            action: "allow",
            rules: [{ surface: "bash", pattern: "ls *" }],
          },
          "req-5",
        ),
      ).toEqual({
        kind: "refused",
        file,
        message: "Unrecognized config key 'typoKey'.",
      });
      expect(logger.review).toHaveBeenCalledWith(
        "permission_rule.save_failed",
        {
          requestId: "req-5",
          scope: "global",
          file,
          rules: [{ surface: "bash", pattern: "ls *", action: "allow" }],
          outcome: "refused",
          message: "Unrecognized config key 'typoKey'.",
        },
      );
    });
  });

  describe("preview()", () => {
    it("names the file and each rule's replaced action", () => {
      const file = fixture.file(
        getGlobalConfigDir(agentDir),
        "config.local.json",
        JSON.stringify({ permission: { bash: { "git push *": "deny" } } }),
      );

      expect(
        makeSaver().preview({
          scope: "global",
          action: "allow",
          rules: [
            { surface: "bash", pattern: "git push *" },
            { surface: "bash", pattern: "ls *" },
          ],
        }),
      ).toEqual({
        kind: "ready",
        file,
        rules: [
          {
            surface: "bash",
            pattern: "git push *",
            action: "allow",
            replaces: "deny",
          },
          { surface: "bash", pattern: "ls *", action: "allow" },
        ],
      });
      expect(logger.review).not.toHaveBeenCalled();
    });

    it("refuses a project preview in an untrusted project", () => {
      trusted = false;

      expect(
        makeSaver().preview({
          scope: "project",
          action: "allow",
          rules: [{ surface: "bash", pattern: "ls *" }],
        }),
      ).toEqual({
        kind: "refused",
        file: getProjectLocalConfigPath(cwd),
        issues: ["This project is no longer trusted; nothing was saved."],
      });
    });
  });
});
