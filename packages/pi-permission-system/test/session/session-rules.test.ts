import { describe, expect, it } from "vitest";
import { posixPathFlavor } from "#src/path/path-flavor";
import { evaluate } from "#src/policy/rule";
import { SessionApproval } from "#src/session/session-approval";
import type { SessionApprovalRecorder } from "#src/session/session-approval-recorder";
import { SessionRules } from "#src/session/session-rules";

// ── SessionRules ───────────────────────────────────────────────────────────

describe("SessionRules", () => {
  describe("getRuleset", () => {
    it("returns an empty ruleset initially", () => {
      const rules = new SessionRules();
      expect(rules.getRuleset()).toEqual([]);
    });

    it("returns a ruleset containing approved rules", () => {
      const rules = new SessionRules();
      rules.approve("bash", "git *", "prompt");
      expect(rules.getRuleset()).toEqual([
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
      ]);
    });

    it("returns a defensive copy — mutations do not affect internal state", () => {
      const rules = new SessionRules();
      rules.approve("external_directory_read", "/other/project/*", "prompt");
      const copy = rules.getRuleset();
      copy.push({
        surface: "bash",
        pattern: "*",
        action: "deny",
        origin: { layer: "session", grantedBy: "prompt" },
      });
      expect(rules.getRuleset()).toHaveLength(1);
    });

    it("accumulates multiple approved patterns", () => {
      const rules = new SessionRules();
      rules.approve("external_directory_read", "/project-a/*", "prompt");
      rules.approve("external_directory_read", "/project-b/*", "prompt");
      expect(rules.getRuleset()).toHaveLength(2);
    });
  });

  describe("keyed by surface and pattern", () => {
    it("keeps one rule when the same surface and pattern is approved twice", () => {
      const rules = new SessionRules();
      rules.approve("bash", "git *", "prompt");
      rules.approve("bash", "git *", "prompt");
      expect(rules.getRuleset()).toEqual([
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
      ]);
    });

    it("moves a re-approved rule last, with the new origin", () => {
      const rules = new SessionRules();
      rules.approve("bash", "git *", "prompt");
      rules.approve("bash", "npm *", "prompt");
      rules.approve("bash", "git *", "serving");
      expect(rules.getRuleset()).toEqual([
        {
          surface: "bash",
          pattern: "npm *",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "session", grantedBy: "serving" },
        },
      ]);
    });

    it("keeps the same pattern on two surfaces apart", () => {
      const rules = new SessionRules();
      rules.approve("read", "/a/*", "prompt");
      rules.approve("path_read", "/a/*", "prompt");
      expect(
        rules.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
      ).toEqual([
        ["read", "/a/*"],
        ["path_read", "/a/*"],
      ]);
    });

    it("keys a bare family approval per member, so re-approving one member moves only it", () => {
      const rules = new SessionRules();
      rules.approve("path", "/a/*", "prompt");
      rules.approve("path_read", "/a/*", "forwarded");
      expect(
        rules
          .getRuleset()
          .map(({ surface, origin }) => [
            surface,
            origin.layer === "session" ? origin.grantedBy : origin.layer,
          ]),
      ).toEqual([
        ["path_write", "prompt"],
        ["path_read", "forwarded"],
      ]);
    });
  });

  describe("remove", () => {
    it("drops the rule keyed by surface and pattern and returns it", () => {
      const rules = new SessionRules();
      rules.approve("bash", "git *", "prompt");
      rules.approve("bash", "npm *", "serving");

      expect(rules.remove("bash", "git *")).toEqual({
        surface: "bash",
        pattern: "git *",
        action: "allow",
        origin: { layer: "session", grantedBy: "prompt" },
      });
      expect(
        rules.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
      ).toEqual([["bash", "npm *"]]);
    });

    it("returns undefined and changes nothing for an absent key", () => {
      const rules = new SessionRules();
      rules.approve("bash", "git *", "prompt");

      expect(rules.remove("read", "git *")).toBeUndefined();
      expect(rules.getRuleset()).toHaveLength(1);
    });

    it("removes one member of a family grant and leaves its sibling", () => {
      const rules = new SessionRules();
      rules.approve("path", "/a/*", "prompt");

      rules.remove("path_read", "/a/*");

      expect(
        rules.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
      ).toEqual([["path_write", "/a/*"]]);
    });
  });

  describe("setAction", () => {
    it("gives the rule the new action, granted by the command, and returns before and after", () => {
      const rules = new SessionRules();
      rules.approve("bash", "git *", "prompt");

      expect(rules.setAction("bash", "git *", "deny")).toEqual({
        before: {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
        after: {
          surface: "bash",
          pattern: "git *",
          action: "deny",
          origin: { layer: "session", grantedBy: "command" },
        },
      });
    });

    it("moves the edited rule last", () => {
      const rules = new SessionRules();
      rules.approve("bash", "git *", "prompt");
      rules.approve("bash", "npm *", "prompt");

      rules.setAction("bash", "git *", "ask");

      expect(rules.getRuleset()).toEqual([
        {
          surface: "bash",
          pattern: "npm *",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
        {
          surface: "bash",
          pattern: "git *",
          action: "ask",
          origin: { layer: "session", grantedBy: "command" },
        },
      ]);
    });

    it("returns undefined and changes nothing for an absent key", () => {
      const rules = new SessionRules();
      rules.approve("bash", "git *", "prompt");

      expect(rules.setAction("bash", "npm *", "deny")).toBeUndefined();
      expect(rules.getRuleset()).toEqual([
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
      ]);
    });

    it("edits one member of a family grant and leaves its sibling", () => {
      const rules = new SessionRules();
      rules.approve("path", "/a/*", "prompt");

      rules.setAction("path_read", "/a/*", "deny");

      expect(
        rules.getRuleset().map(({ surface, action }) => [surface, action]),
      ).toEqual([
        ["path_write", "allow"],
        ["path_read", "deny"],
      ]);
    });
  });

  describe("directional sugar expansion", () => {
    it("records an approval on a bare family surface as one rule per member", () => {
      const rules = new SessionRules();
      rules.approve("external_directory", "/other/project/*", "prompt");
      expect(rules.getRuleset()).toEqual([
        {
          surface: "external_directory_read",
          pattern: "/other/project/*",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
        {
          surface: "external_directory_write",
          pattern: "/other/project/*",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
      ]);
    });

    it("records an approval on a directional surface as a single rule", () => {
      const rules = new SessionRules();
      rules.approve("path_read", "/other/project/*", "prompt");
      expect(rules.getRuleset()).toEqual([
        {
          surface: "path_read",
          pattern: "/other/project/*",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
      ]);
    });

    it("expands a multi-pattern approval on a bare family surface", () => {
      const rules = new SessionRules();
      rules.recordSessionApproval(
        SessionApproval.forGrants([
          { surface: "path", pattern: "/a/*" },
          { surface: "path", pattern: "/b/*" },
        ]),
        "prompt",
      );
      expect(
        rules.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
      ).toEqual([
        ["path_read", "/a/*"],
        ["path_write", "/a/*"],
        ["path_read", "/b/*"],
        ["path_write", "/b/*"],
      ]);
    });

    it("covers both directions when evaluated, so an approval is not half-granted", () => {
      const session = new SessionRules();
      session.approve("path", "/other/project/*", "prompt");
      for (const surface of ["path_read", "path_write"]) {
        expect(
          evaluate(
            surface,
            "/other/project/src/foo.ts",
            session.getRuleset(),
            posixPathFlavor,
          ).action,
        ).toBe("allow");
      }
    });
  });

  describe("clear", () => {
    it("removes all session rules", () => {
      const rules = new SessionRules();
      rules.approve("external_directory_read", "/other/project/*", "prompt");
      rules.approve("external_directory_read", "/another/path/*", "prompt");
      rules.clear();
      expect(rules.getRuleset()).toEqual([]);
    });

    it("allows new approvals after clearing", () => {
      const rules = new SessionRules();
      rules.approve("external_directory_read", "/old/path/*", "prompt");
      rules.clear();
      rules.approve("external_directory_read", "/new/path/*", "prompt");
      expect(rules.getRuleset()).toHaveLength(1);
      expect(rules.getRuleset()[0].pattern).toBe("/new/path/*");
    });
  });

  describe("recordSessionApproval", () => {
    it("satisfies the SessionApprovalRecorder interface", () => {
      const rules: SessionApprovalRecorder = new SessionRules();
      expect(typeof rules.recordSessionApproval).toBe("function");
    });

    it("records a single-pattern approval as one rule", () => {
      const rules = new SessionRules();
      rules.recordSessionApproval(
        SessionApproval.single("bash", "git *"),
        "prompt",
      );
      expect(rules.getRuleset()).toEqual([
        {
          surface: "bash",
          pattern: "git *",
          action: "allow",
          origin: { layer: "session", grantedBy: "prompt" },
        },
      ]);
    });

    it("names on each rule how its approval was granted", () => {
      const rules = new SessionRules();
      rules.recordSessionApproval(
        SessionApproval.single("bash", "git *"),
        "serving",
      );
      rules.recordSessionApproval(
        SessionApproval.single("bash", "npm *"),
        "forwarded",
      );
      expect(rules.getRuleset().map((rule) => rule.origin)).toEqual([
        { layer: "session", grantedBy: "serving" },
        { layer: "session", grantedBy: "forwarded" },
      ]);
    });

    it("records a multi-pattern approval as one rule per pattern", () => {
      const rules = new SessionRules();
      rules.recordSessionApproval(
        SessionApproval.forGrants([
          { surface: "external_directory_read", pattern: "/outside/a/*" },
          { surface: "external_directory_read", pattern: "/outside/b/*" },
        ]),
        "prompt",
      );
      expect(rules.getRuleset()).toHaveLength(2);
      expect(rules.getRuleset()[0].pattern).toBe("/outside/a/*");
      expect(rules.getRuleset()[1].pattern).toBe("/outside/b/*");
    });

    it("records each rule with the correct surface", () => {
      const rules = new SessionRules();
      rules.recordSessionApproval(
        SessionApproval.forGrants([
          { surface: "external_directory_read", pattern: "/outside/a/*" },
          { surface: "external_directory_read", pattern: "/outside/b/*" },
        ]),
        "prompt",
      );
      for (const rule of rules.getRuleset()) {
        expect(rule.surface).toBe("external_directory_read");
      }
    });

    it("records each grant on its own surface when they disagree", () => {
      const rules = new SessionRules();
      rules.recordSessionApproval(
        SessionApproval.forGrants([
          { surface: "external_directory_read", pattern: "/outside/*" },
          { surface: "external_directory_write", pattern: "/elsewhere/*" },
        ]),
        "prompt",
      );
      expect(
        rules.getRuleset().map(({ surface, pattern }) => [surface, pattern]),
      ).toEqual([
        ["external_directory_read", "/outside/*"],
        ["external_directory_write", "/elsewhere/*"],
      ]);
    });

    it("records nothing for an empty grant list", () => {
      const rules = new SessionRules();
      rules.recordSessionApproval(SessionApproval.forGrants([]), "prompt");
      expect(rules.getRuleset()).toEqual([]);
    });
  });

  describe("evaluate() integration", () => {
    it("returns allow for a path under an approved directory", () => {
      const session = new SessionRules();
      session.approve("external_directory_read", "/other/project/*", "prompt");
      const result = evaluate(
        "external_directory_read",
        "/other/project/src/foo.ts",
        session.getRuleset(),
        posixPathFlavor,
      );
      expect(result.action).toBe("allow");
    });

    it("returns ask (default) for a path outside approved directories", () => {
      const session = new SessionRules();
      session.approve("external_directory_read", "/other/project/*", "prompt");
      const result = evaluate(
        "external_directory_read",
        "/other/unrelated/file.ts",
        session.getRuleset(),
        posixPathFlavor,
      );
      // No rule matches — evaluate returns synthetic rule with default action "ask"
      expect(result.action).toBe("ask");
    });

    it("does not match a sibling directory that shares a string prefix", () => {
      const session = new SessionRules();
      session.approve("external_directory_read", "/other/project/*", "prompt");
      const result = evaluate(
        "external_directory_read",
        "/other/project-b/foo.ts",
        session.getRuleset(),
        posixPathFlavor,
      );
      expect(result.action).toBe("ask");
    });

    it("matches the directory itself (trailing slash)", () => {
      const session = new SessionRules();
      session.approve(
        "external_directory_read",
        "/other/project/src/*",
        "prompt",
      );
      // The * in wildcardMatch maps to .* which matches zero chars — so /src/ is covered.
      const result = evaluate(
        "external_directory_read",
        "/other/project/src/",
        session.getRuleset(),
        posixPathFlavor,
      );
      expect(result.action).toBe("allow");
    });

    it("handles multiple approved directories", () => {
      const session = new SessionRules();
      session.approve("external_directory_read", "/project-a/*", "prompt");
      session.approve("external_directory_read", "/project-b/*", "prompt");
      expect(
        evaluate(
          "external_directory_read",
          "/project-a/foo.ts",
          session.getRuleset(),
          posixPathFlavor,
        ).action,
      ).toBe("allow");
      expect(
        evaluate(
          "external_directory_read",
          "/project-b/bar.ts",
          session.getRuleset(),
          posixPathFlavor,
        ).action,
      ).toBe("allow");
      expect(
        evaluate(
          "external_directory_read",
          "/project-c/baz.ts",
          session.getRuleset(),
          posixPathFlavor,
        ).action,
      ).toBe("ask");
    });

    it("does not match a different surface", () => {
      const session = new SessionRules();
      session.approve("external_directory_read", "/other/project/*", "prompt");
      const result = evaluate(
        "bash",
        "/other/project/foo.ts",
        session.getRuleset(),
        posixPathFlavor,
      );
      expect(result.action).toBe("ask");
    });

    it("returns allow after clearing and re-approving", () => {
      const session = new SessionRules();
      session.approve("external_directory_read", "/old/project/*", "prompt");
      session.clear();
      session.approve("external_directory_read", "/new/project/*", "prompt");
      expect(
        evaluate(
          "external_directory_read",
          "/old/project/file.ts",
          session.getRuleset(),
          posixPathFlavor,
        ).action,
      ).toBe("ask");
      expect(
        evaluate(
          "external_directory_read",
          "/new/project/file.ts",
          session.getRuleset(),
          posixPathFlavor,
        ).action,
      ).toBe("allow");
    });
  });
});
