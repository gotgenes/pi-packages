import { describe, expect, it } from "vitest";
import {
  describeRuleSave,
  ruleSaveFailureBanner,
  ruleSaveNotice,
  saveRowLabel,
  saveStepHeader,
} from "#src/presentation/rule-save-summary";

describe("saveRowLabel", () => {
  it.each([
    ["allow", "project", "Allow in this project"],
    ["allow", "global", "Allow everywhere"],
    ["deny", "project", "Deny in this project"],
    ["deny", "global", "Deny everywhere"],
  ] as const)("labels %s at %s scope", (action, scope, label) => {
    expect(saveRowLabel({ action, scope })).toBe(label);
  });
});

describe("saveStepHeader", () => {
  it("names the proposal's targets", () => {
    expect(
      saveStepHeader([
        { surface: "bash", pattern: "git push *" },
        { surface: "bash", pattern: "ls *" },
      ]),
    ).toBe('Save "git push *", "ls *" as:');
  });

  it("names a directory approval by its contents", () => {
    expect(
      saveStepHeader([
        { surface: "path_read", pattern: "/r" },
        { surface: "path_read", pattern: "/r/*" },
      ]),
    ).toBe('Save "/r/*" as:');
  });
});

describe("describeRuleSave", () => {
  it("lists each rule, a replacement, the scope, and the file", () => {
    expect(
      describeRuleSave({
        scope: "project",
        file: "/w/.pi/extensions/pi-permission-system/config.local.json",
        rules: [
          {
            surface: "bash",
            pattern: "git push *",
            action: "allow",
            replaces: "deny",
          },
          { surface: "bash", pattern: "ls *", action: "allow" },
        ],
      }),
    ).toEqual([
      "allow  bash  git push *  (replaces deny)",
      "allow  bash  ls *",
      "",
      "Scope: this project",
      "File:  /w/.pi/extensions/pi-permission-system/config.local.json",
    ]);
  });

  it("names the global scope", () => {
    expect(
      describeRuleSave({
        scope: "global",
        file: "/a/config.local.json",
        rules: [{ surface: "read", pattern: "*", action: "deny" }],
      }).slice(-2),
    ).toEqual(["Scope: everywhere (global)", "File:  /a/config.local.json"]);
  });
});

describe("ruleSaveNotice", () => {
  it("names the file and how to share a project rule", () => {
    expect(
      ruleSaveNotice({
        scope: "project",
        action: "allow",
        rules: [{ surface: "bash", pattern: "git push *" }],
        file: "/w/.pi/extensions/pi-permission-system/config.local.json",
        sharedFile: "/w/.pi/extensions/pi-permission-system/config.json",
      }),
    ).toBe(
      'Saved allow bash "git push *" to /w/.pi/extensions/pi-permission-system/config.local.json. To share it with everyone who uses this project, move it into /w/.pi/extensions/pi-permission-system/config.json, by hand or by asking the agent.',
    );
  });

  it("names every rule and the global config.json for a global save", () => {
    expect(
      ruleSaveNotice({
        scope: "global",
        action: "deny",
        rules: [
          { surface: "bash", pattern: "rm *" },
          { surface: "path_write", pattern: "/etc/*" },
        ],
        file: "/a/config.local.json",
        sharedFile: "/a/config.json",
      }),
    ).toBe(
      'Saved deny bash "rm *", path_write "/etc/*" to /a/config.local.json. To share it, move it into /a/config.json, by hand or by asking the agent.',
    );
  });
});

describe("ruleSaveFailureBanner", () => {
  it("names the file and why the save did not land", () => {
    expect(
      ruleSaveFailureBanner(
        "/a/config.local.json",
        "Unrecognized config key 'typoKey'.",
      ),
    ).toBe(
      "Could not save to /a/config.local.json: Unrecognized config key 'typoKey'.",
    );
  });
});
