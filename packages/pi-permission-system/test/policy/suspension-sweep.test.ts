import { expect, test } from "vitest";
import { surfaceFamilyMembers } from "#src/access-intent/path-surfaces";
import { PermissionManager } from "#src/policy/permission-manager";
import type { ScopeName } from "#src/policy/rule";
import {
  type ConfigRule,
  NO_SUSPENSION,
  type RuleSuspension,
} from "#src/policy/rule-suspension";
import { SuspendedRules } from "#src/session/suspended-rules";
import type { PermissionState } from "#src/types";
import { createInMemoryPolicyLoader } from "#test/helpers/manager-harness";

/**
 * Checks over random policies that suspending the rules of one line answers
 * every check as deleting that line from its file does (ADR 0016 §8).
 *
 * The policies are seeded, so a failure repeats. Raise `POLICIES` to search
 * wider by hand.
 *
 * No policy holds a wildcard surface that reaches a path family (`path_*`).
 * There a suspended key still marks where its family's other rules sit, the
 * exception ADR 0016 §8 accepts.
 */
const POLICIES = 2000;

const SURFACES = [
  "*",
  "path",
  "path_read",
  "path_write",
  "external_directory",
  "external_directory_read",
  "bash",
  "mcp",
  "mcp__srv__x",
  "mcp__srv__*",
  "mcp__foo",
];
const PATTERNS: Readonly<Record<string, readonly string[]>> = {
  bash: ["*", "rm *", "rm x"],
  mcp: ["*", "mcp__srv__x", "mcp__srv__*", "srv:*"],
};
const PATH_PATTERNS = ["*", "/x/*", "/x/a"];
const ACTIONS: readonly PermissionState[] = ["allow", "ask", "deny"];

/** Each check's surface and the values that name what is accessed. */
const CHECKS: ReadonlyArray<readonly [surface: string, value: string]> = [
  ...["path_read", "path_write", "external_directory_read"].flatMap((surface) =>
    ["/x/a", "/x/b", "/y"].map((value) => [surface, value] as const),
  ),
  ...["rm x", "rm y", "ls"].map((value) => ["bash", value] as const),
  ...["mcp__srv__x", "mcp__srv__y", "srv:q", "mcp_status"].map(
    (value) => ["mcp", value] as const,
  ),
  ["mcp__foo", "*"],
];

type PolicyFile = Record<
  string,
  PermissionState | Record<string, PermissionState>
>;

type Pick = <T>(options: readonly T[]) => T;

/**
 * A seeded chooser over a small linear congruential generator.
 *
 * Constraint: the product is taken with `Math.imul`. As a plain `*` it passes
 * 2^53 and is rounded, and the generator then repeats after about 10,000 draws,
 * so a wider search would revisit the same policies.
 */
function seededPick(seed: number): Pick {
  let state = seed;
  return (options) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return options[(state >>> 16) % options.length];
  };
}

function writePolicy(pick: Pick): PolicyFile {
  const file: PolicyFile = {};
  for (let entries = pick([1, 2, 3, 4, 5, 6]); entries > 0; entries--) {
    const surface = pick(SURFACES);
    const isToolKey = surface === "*" || surface.startsWith("mcp__");
    if (isToolKey || pick([true, false, false, false])) {
      file[surface] = pick(ACTIONS);
      continue;
    }
    const patterns: Record<string, PermissionState> = {};
    for (let lines = pick([1, 2, 3]); lines > 0; lines--) {
      patterns[pick(PATTERNS[surface] ?? PATH_PATTERNS)] = pick(ACTIONS);
    }
    file[surface] = patterns;
  }
  return file;
}

/** One line of a policy file, as the file writes it. */
interface PolicyLine {
  surface: string;
  pattern: string;
  action: PermissionState;
}

/** Every line that writes a rule; the universal `"*"` writes none. */
function linesOf(file: PolicyFile): PolicyLine[] {
  return Object.entries(file)
    .filter(([surface]) => surface !== "*")
    .flatMap(([surface, value]) =>
      Object.entries(typeof value === "string" ? { "*": value } : value).map(
        ([pattern, action]) => ({ surface, pattern, action }),
      ),
    );
}

/** The rules one line writes: two for a path shorthand, one per direction. */
function rulesOf(
  { surface, pattern, action }: PolicyLine,
  scope: ScopeName,
): ConfigRule[] {
  return (surfaceFamilyMembers(surface) ?? [surface]).map((member) => ({
    surface: member,
    pattern,
    action,
    origin: { layer: "config", scope, file: `/in-memory/${scope}.json` },
  }));
}

/** `file` with `lines` deleted, and any key they leave empty deleted too. */
function withoutLines(
  file: PolicyFile,
  lines: readonly PolicyLine[],
): PolicyFile {
  const isDeleted = (surface: string, pattern: string): boolean =>
    lines.some((line) => line.surface === surface && line.pattern === pattern);
  return Object.fromEntries(
    Object.entries(file).flatMap(
      ([surface, value]): Array<[string, PolicyFile[string]]> => {
        if (typeof value === "string") {
          return isDeleted(surface, "*") ? [] : [[surface, value]];
        }
        const kept = Object.entries(value).filter(
          ([pattern]) => !isDeleted(surface, pattern),
        );
        return kept.length === 0 ? [] : [[surface, Object.fromEntries(kept)]];
      },
    ),
  );
}

/** What a policy answers to every check, the rule that decided included. */
function answersOf(
  files: Readonly<Record<"global" | "project", PolicyFile>>,
  hasInvalidAgentFile: boolean,
  suspension: RuleSuspension,
): unknown[] {
  const manager = new PermissionManager({
    policyLoader: createInMemoryPolicyLoader([
      {
        name: "global",
        config: { permission: files.global },
        floorsWhenInvalid: false,
      },
      {
        name: "project",
        config: { permission: files.project },
        floorsWhenInvalid: true,
      },
      {
        name: "agent",
        config: { invalid: hasInvalidAgentFile },
        floorsWhenInvalid: true,
      },
    ]),
    suspension,
  });
  return CHECKS.map(([surface, value]) => {
    const { state, matchedPattern, origin } = manager.check(
      surface === "bash"
        ? { kind: "bash-command", surface, command: value, spellings: [] }
        : { kind: "path-values", surface, values: [value] },
    );
    return { check: [surface, value], state, matchedPattern, origin };
  });
}

test("suspending a line's rules answers every check as deleting the line does", () => {
  const pick = seededPick(1201);
  let compared = 0;
  let changedAnAnswer = 0;

  for (let policy = 0; policy < POLICIES; policy++) {
    const files = { global: writePolicy(pick), project: writePolicy(pick) };
    const hasInvalidAgentFile = pick([true, false, false, false]);
    const scope = pick(["global", "project"] as const);
    const lines = linesOf(files[scope]);
    if (lines.length === 0) continue;

    const suspension = new SuspendedRules();
    for (const rule of rulesOf(pick(lines), scope)) suspension.suspend(rule);
    // Lines that state the same rule are suspended together. One suspended in
    // one direction only has no line of its own that could be deleted.
    const suspendedRulesOf = (line: PolicyLine) =>
      rulesOf(line, scope).filter((rule) => suspension.isSuspended(rule));
    const suspended = lines.filter((line) => suspendedRulesOf(line).length > 0);
    if (
      suspended.some(
        (line) => suspendedRulesOf(line).length < rulesOf(line, scope).length,
      )
    ) {
      continue;
    }

    const answers = answersOf(files, hasInvalidAgentFile, suspension);
    const deleted = {
      ...files,
      [scope]: withoutLines(files[scope], suspended),
    };
    expect(answers, JSON.stringify({ files, suspended })).toEqual(
      answersOf(deleted, hasInvalidAgentFile, NO_SUSPENSION),
    );
    compared++;
    const asWritten = answersOf(files, hasInvalidAgentFile, NO_SUSPENSION);
    if (JSON.stringify(answers) !== JSON.stringify(asWritten)) {
      changedAnAnswer++;
    }
  }

  // The sweep would prove nothing if few suspensions reached a check.
  expect(compared).toBeGreaterThan(POLICIES / 2);
  expect(changedAnAnswer).toBeGreaterThan(POLICIES / 4);
});
