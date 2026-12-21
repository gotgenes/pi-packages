import { describe, expect, it } from "vitest";
import {
  asDecider,
  type Decider,
  effectiveDecider,
  MAX_DECIDER_DEPTH,
} from "#src/authority/decider";

/** Wrap `inner` in `depth` nested `forwarded` frames. */
function nest(depth: number, inner: Decider): Decider {
  let source = inner;
  for (let i = 0; i < depth; i++) {
    source = {
      kind: "forwarded",
      responderSessionId: `session-${i}`,
      decision: source,
    };
  }
  return source;
}

describe("asDecider", () => {
  describe("round-trips every variant", () => {
    const variants: readonly Decider[] = [
      { kind: "user", via: "dialog" },
      { kind: "user", via: "select" },
      {
        kind: "authorizer",
        name: "model-judge",
        verdict: "deny",
        reason: "reads outside the project",
      },
      {
        kind: "authorizer",
        name: "model-judge",
        verdict: "allow",
        reason: null,
      },
      {
        kind: "rule",
        surface: "external_directory",
        pattern: "/tmp/*",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      },
      { kind: "rule", surface: "bash", pattern: null, origin: null },
      {
        kind: "rule",
        surface: "bash",
        pattern: "git *",
        origin: {
          layer: "config",
          scope: "project-agent",
          file: "/project/.pi/agents/coder.md",
        },
      },
      {
        kind: "rule",
        surface: "read",
        pattern: null,
        origin: { layer: "default" },
      },
      {
        kind: "rule",
        surface: "read",
        pattern: null,
        origin: {
          layer: "default",
          scope: "global-local",
          file: "/config.local.json",
        },
      },
      {
        kind: "rule",
        surface: "mcp",
        pattern: "mcp_status",
        origin: { layer: "baseline" },
      },
      {
        kind: "rule",
        surface: "bash",
        pattern: "npm test*",
        origin: { layer: "session", grantedBy: "prompt" },
      },
      {
        kind: "rule",
        surface: "bash",
        pattern: "npm test*",
        origin: { layer: "session", grantedBy: "serving" },
      },
      {
        kind: "rule",
        surface: "bash",
        pattern: "npm test*",
        origin: { layer: "session", grantedBy: "command" },
      },
      {
        kind: "session_approval",
        surface: "external_directory",
        pattern: "/tmp/*",
      },
      { kind: "session_approval", surface: "bash", pattern: null },
      { kind: "auto_approve", setter: "flag", scope: "own" },
      { kind: "auto_approve", setter: "command", scope: "forwarded" },
      { kind: "auto_approve", setter: "command", scope: "agent" },
      { kind: "unrestricted", setter: "flag", scope: "spawned" },
      { kind: "unrestricted", setter: "command", scope: "own" },
      { kind: "infrastructure_read" },
      {
        kind: "unavailable",
        reason: "Session 'abc' did not answer within 600s",
      },
      { kind: "gate_error", reason: "boom" },
      { kind: "unanswered", timeoutMs: 60000 },
      { kind: "unanswered", timeoutMs: 1500 },
      {
        kind: "forwarded",
        responderSessionId: "019ff969-c34c-70be-9034-fae19c852932",
        decision: { kind: "unanswered", timeoutMs: 60000 },
      },
      {
        kind: "forwarded",
        responderSessionId: "019ff969-c34c-70be-9034-fae19c852932",
        decision: { kind: "user", via: "dialog" },
      },
      { kind: "forwarded", responderSessionId: null, decision: null },
    ];

    for (const variant of variants) {
      it(`admits ${variant.kind} (${JSON.stringify(variant)})`, () => {
        expect(asDecider(JSON.parse(JSON.stringify(variant)))).toEqual(variant);
      });
    }
  });

  it("keeps only the fields a rule origin defines", () => {
    expect(
      asDecider({
        kind: "rule",
        surface: "bash",
        pattern: "git *",
        origin: {
          layer: "session",
          grantedBy: "prompt",
          scope: "global",
          ruleFloor: "fail-closed",
        },
      }),
    ).toEqual({
      kind: "rule",
      surface: "bash",
      pattern: "git *",
      origin: { layer: "session", grantedBy: "prompt" },
    });
  });

  describe("rejects malformed input", () => {
    it.each([
      ["null", null],
      ["a string", "user"],
      ["an array", [{ kind: "user", via: "dialog" }]],
      ["an unknown kind", { kind: "telepathy" }],
      ["a missing kind", { via: "dialog" }],
      ["an unknown user surface", { kind: "user", via: "smoke-signal" }],
      ["a missing user surface", { kind: "user" }],
      [
        "an unknown authorizer verdict",
        { kind: "authorizer", name: "j", verdict: "defer", reason: null },
      ],
      [
        "a missing authorizer name",
        { kind: "authorizer", verdict: "allow", reason: null },
      ],
      [
        "a non-string authorizer name",
        { kind: "authorizer", name: 7, verdict: "allow", reason: null },
      ],
      ["a missing rule surface", { kind: "rule", pattern: null, origin: null }],
      [
        "a non-nullable-string rule pattern",
        { kind: "rule", surface: "bash", pattern: 7, origin: null },
      ],
      [
        "a string rule origin, from a serving node older than the structured origin",
        { kind: "rule", surface: "bash", pattern: "git *", origin: "global" },
      ],
      [
        "a rule decider with no origin key",
        { kind: "rule", surface: "bash", pattern: null },
      ],
      [
        "a default rule origin naming a file but no scope",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "default", file: "/global.json" },
        },
      ],
      [
        "a config rule origin naming an inherited property as its scope",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "config", scope: "toString", file: "/x.json" },
        },
      ],
      [
        "a session rule origin naming an inherited property as its grant",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "session", grantedBy: "__proto__" },
        },
      ],
      [
        "a session rule origin naming no grant",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "session" },
        },
      ],
      [
        "a session rule origin naming an unknown grant",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "session", grantedBy: "edit" },
        },
      ],
      [
        "a rule origin in an unknown layer",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "x" },
        },
      ],
      [
        "a config rule origin naming an unknown scope",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "config", scope: "team", file: "/team.json" },
        },
      ],
      [
        "a config rule origin with no file",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "config", scope: "global" },
        },
      ],
      [
        "a default rule origin naming a scope but no file",
        {
          kind: "rule",
          surface: "bash",
          pattern: null,
          origin: { layer: "default", scope: "global" },
        },
      ],
      [
        "a missing session_approval surface",
        { kind: "session_approval", pattern: null },
      ],
      ["a retired yolo record", { kind: "yolo", pattern: null }],
      [
        "an unknown auto_approve setter",
        { kind: "auto_approve", setter: "config", scope: "own" },
      ],
      [
        "an unknown auto_approve scope",
        { kind: "auto_approve", setter: "flag", scope: "everything" },
      ],
      ["a missing auto_approve setter", { kind: "auto_approve", scope: "own" }],
      [
        "an unknown unrestricted setter",
        { kind: "unrestricted", setter: "config", scope: "own" },
      ],
      [
        "an auto_approve scope on an unrestricted record",
        { kind: "unrestricted", setter: "flag", scope: "forwarded" },
      ],
      [
        "a missing unrestricted scope",
        { kind: "unrestricted", setter: "flag" },
      ],
      ["a missing unavailable reason", { kind: "unavailable" }],
      ["a non-string gate_error reason", { kind: "gate_error", reason: null }],
      ["a missing unanswered timeoutMs", { kind: "unanswered" }],
      ["a zero unanswered timeoutMs", { kind: "unanswered", timeoutMs: 0 }],
      [
        "a negative unanswered timeoutMs",
        { kind: "unanswered", timeoutMs: -1 },
      ],
      [
        "an infinite unanswered timeoutMs",
        { kind: "unanswered", timeoutMs: Number.POSITIVE_INFINITY },
      ],
      [
        "a NaN unanswered timeoutMs",
        { kind: "unanswered", timeoutMs: Number.NaN },
      ],
      [
        "a string unanswered timeoutMs",
        { kind: "unanswered", timeoutMs: "60000" },
      ],
      [
        "a missing forwarded decision",
        { kind: "forwarded", responderSessionId: "s" },
      ],
      [
        "a non-nullable-string responderSessionId",
        { kind: "forwarded", responderSessionId: 7, decision: null },
      ],
    ])("rejects %s", (_label, value) => {
      expect(asDecider(value)).toBeUndefined();
    });

    it("rejects the whole value when a nested decision is malformed", () => {
      // All-or-nothing, like `asPromptPayload`: a half-parsed provenance record
      // would assert a decider that never decided.
      expect(
        asDecider({
          kind: "forwarded",
          responderSessionId: "session-1",
          decision: { kind: "user", via: "smoke-signal" },
        }),
      ).toBeUndefined();
    });

    it("drops unknown properties rather than rejecting", () => {
      expect(asDecider({ kind: "user", via: "dialog", clicks: 2 })).toEqual({
        kind: "user",
        via: "dialog",
      });
    });
  });

  describe("bounds nesting depth", () => {
    it("admits nesting up to the bound", () => {
      const source = nest(MAX_DECIDER_DEPTH, {
        kind: "user",
        via: "dialog",
      });

      expect(asDecider(JSON.parse(JSON.stringify(source)))).toEqual(source);
    });

    it("rejects nesting past the bound", () => {
      const source = nest(MAX_DECIDER_DEPTH + 1, {
        kind: "user",
        via: "dialog",
      });

      expect(asDecider(JSON.parse(JSON.stringify(source)))).toBeUndefined();
    });
  });
});

describe("effectiveDecider", () => {
  describe("a source that decided here", () => {
    it.each([
      ["user", { kind: "user", via: "dialog" }],
      [
        "authorizer",
        {
          kind: "authorizer",
          name: "model-judge",
          verdict: "deny",
          reason: "outside the project",
        },
      ],
      ["rule", { kind: "rule", surface: "bash", pattern: "*", origin: null }],
      [
        "auto_approve",
        { kind: "auto_approve", setter: "flag", scope: "forwarded" },
      ],
      ["unavailable", { kind: "unavailable", reason: "nobody answered" }],
      ["gate_error", { kind: "gate_error", reason: "boom" }],
    ] as const)("returns a %s source unchanged", (_label, source) => {
      expect(effectiveDecider(source)).toEqual(source);
    });
  });

  describe("a source that decided elsewhere", () => {
    it("unwraps one hop to the decider inside the responding session", () => {
      const inner: Decider = {
        kind: "rule",
        surface: "external_directory",
        pattern: "/tmp/*",
        origin: { layer: "config", scope: "global", file: "/global.json" },
      };

      expect(effectiveDecider(nest(1, inner))).toEqual(inner);
    });

    it("unwraps a relay hop to the innermost decider", () => {
      const inner: Decider = {
        kind: "authorizer",
        name: "model-judge",
        verdict: "allow",
        reason: null,
      };

      expect(effectiveDecider(nest(2, inner))).toEqual(inner);
    });

    it("returns the innermost hop when a relayed responder named no decider", () => {
      // Two hops bottoming out in the no-decider case: the relay must not stop
      // at the frame it can see through and report the outer session.
      const inner: Decider = {
        kind: "forwarded",
        responderSessionId: "grandparent-1",
        decision: null,
      };

      expect(effectiveDecider(nest(1, inner))).toEqual(inner);
    });

    it("returns the hop itself when the responder named no decider", () => {
      // An older responder sends no `decidedBy`. The hop is still a fact, and
      // "decided somewhere else, by something unnamed" is all that is known.
      const hop: Decider = {
        kind: "forwarded",
        responderSessionId: "session-1",
        decision: null,
      };

      expect(effectiveDecider(hop)).toEqual(hop);
    });

    it("stops at the nesting bound rather than descending without limit", () => {
      const source = nest(MAX_DECIDER_DEPTH + 2, {
        kind: "user",
        via: "dialog",
      });

      expect(effectiveDecider(source).kind).toBe("forwarded");
    });
  });
});
