import { describe, expect, it } from "vitest";
import { narrowAsk } from "#src/authority/ask-narrowing";
import type { PromptPermissionDetails } from "#src/authority/permission-prompter";
import type { AskingBashUnit } from "#src/types";
import { makeDenyCoverage } from "#test/helpers/gate-fixtures";
import {
  type BashChainAskOptions,
  makeBashChainPromptDetails,
  makePromptDetails,
} from "#test/helpers/prompt-details-fixtures";

const assignment = { command: 'F="a b"', matchedPattern: "*" };
const commit = { command: "git commit -m x", matchedPattern: "git commit *" };
const tests = { command: "npm test", matchedPattern: "*" };
const wrapper = {
  command: "sudo rm y",
  matchedPattern: "<indirection-bash-wrapper>",
  floor: "<indirection-bash-wrapper>",
};
const commandLine = `${assignment.command} && git commit -m x && npm test`;

/**
 * The oracle for a narrowed ask is the ask the gate would have raised had the
 * settled units never asked: the same command line, with only the rest asking.
 */
function askFor(
  units: readonly AskingBashUnit[],
  options: BashChainAskOptions = {},
) {
  return makeBashChainPromptDetails(units, {
    command: commandLine,
    ...options,
  });
}

/**
 * The ask without its chain-level floor: a narrowed ask leaves each floor on
 * the unit that carries it, so its oracle is the gate's ask without one.
 */
function withoutChainFloor(
  details: PromptPermissionDetails,
): PromptPermissionDetails {
  if (details.accessIntent === undefined) return details;
  const { floor: _floor, ...accessIntent } = details.accessIntent;
  return { ...details, accessIntent };
}

describe("narrowAsk", () => {
  describe("an ask the named units do not touch", () => {
    it("is unchanged when the ask lists no asking units", () => {
      expect(narrowAsk(makePromptDetails(), ["ls"])).toStrictEqual({
        kind: "unchanged",
      });
    });

    it("is unchanged when no named unit is asking", () => {
      const details = askFor([assignment, commit]);
      expect(narrowAsk(details, ["npm test"])).toStrictEqual({
        kind: "unchanged",
      });
    });

    it("is unchanged when the asking units ride an ask on another surface", () => {
      const details = askFor([assignment, commit]);
      const forged = {
        ...details,
        accessIntent: {
          surface: "external_directory",
          matchValues: ["/Sheet1/B1"],
          boundaryValue: "/Sheet1/B1",
          askingUnits: [assignment, commit],
          delegationLicense: "nothing-on-disk" as const,
        },
      };
      expect(narrowAsk(forged, [assignment.command])).toStrictEqual({
        kind: "unchanged",
      });
    });

    it("is unchanged when no unit is named", () => {
      expect(narrowAsk(askFor([assignment, commit]), [])).toStrictEqual({
        kind: "unchanged",
      });
    });
  });

  describe("an ask whose every unit is named", () => {
    it("is settled", () => {
      const details = askFor([assignment, commit]);
      expect(
        narrowAsk(details, [assignment.command, commit.command]),
      ).toStrictEqual({
        kind: "settled",
        allowedUnits: [assignment.command, commit.command],
      });
    });

    it("settles every unit with the named text, so a repeated command goes too", () => {
      const echo = { command: "echo a", matchedPattern: "*" };
      const details = makeBashChainPromptDetails([echo, echo], {
        command: "echo a; echo a",
      });
      expect(narrowAsk(details, ["echo a"])).toStrictEqual({
        kind: "settled",
        allowedUnits: ["echo a", "echo a"],
      });
    });
  });

  describe("a local ask narrowed to the units still asking", () => {
    it("names the next unit, its rule, and the session grant for the rest", () => {
      const narrowed = narrowAsk(askFor([assignment, commit, tests]), [
        assignment.command,
      ]);
      expect(narrowed).toStrictEqual({
        kind: "narrowed",
        details: askFor([commit, tests]),
        allowedUnits: [assignment.command],
        remainingUnits: [commit.command, tests.command],
      });
    });

    it("keeps the value's facts when a later unit is the one settled", () => {
      const narrowed = narrowAsk(askFor([assignment, commit, tests]), [
        commit.command,
      ]);
      expect(narrowed).toStrictEqual({
        kind: "narrowed",
        details: askFor([assignment, tests]),
        allowedUnits: [commit.command],
        remainingUnits: [assignment.command, tests.command],
      });
    });

    it("leaves the floor of a unit still asking on that unit alone", () => {
      const narrowed = narrowAsk(askFor([assignment, wrapper]), [
        assignment.command,
      ]);
      expect(narrowed).toStrictEqual({
        kind: "narrowed",
        details: withoutChainFloor(askFor([wrapper])),
        allowedUnits: [assignment.command],
        remainingUnits: [wrapper.command],
      });
    });

    it("names no chain floor for a unit whose floor raised nothing", () => {
      const ruleAsked = { ...wrapper, matchedPattern: "*" };
      const narrowed = narrowAsk(askFor([assignment, ruleAsked]), [
        assignment.command,
      ]);
      if (narrowed.kind !== "narrowed") throw new Error(narrowed.kind);
      expect(narrowed.details.accessIntent).not.toHaveProperty("floor");
      expect(narrowed.details.accessIntent?.askingUnits).toStrictEqual([
        ruleAsked,
      ]);
    });

    it("drops the floor of the unit settled", () => {
      const narrowed = narrowAsk(askFor([wrapper, tests]), [wrapper.command]);
      expect(narrowed).toStrictEqual({
        kind: "narrowed",
        details: askFor([tests]),
        allowedUnits: [wrapper.command],
        remainingUnits: [tests.command],
      });
    });

    it("offers no session grant when no unit left suggests a pattern", () => {
      const comment = { command: "# note", matchedPattern: "*" };
      const narrowed = narrowAsk(askFor([assignment, comment]), [
        assignment.command,
      ]);
      if (narrowed.kind !== "narrowed") throw new Error(narrowed.kind);
      expect(narrowed.details).not.toHaveProperty("sessionApproval");
      expect(narrowed.details).not.toHaveProperty("sessionLabel");
      expect(narrowed.details.payload.request.value).toBe("# note");
    });
  });

  describe("an ask that offered no session grant", () => {
    it("gains none when it is narrowed", () => {
      const { sessionApproval: _offered, ...details } = askFor(
        [assignment, commit],
        { forwarded: true },
      );
      const narrowed = narrowAsk(details, [assignment.command]);
      if (narrowed.kind !== "narrowed") throw new Error(narrowed.kind);
      expect(narrowed.details).not.toHaveProperty("sessionApproval");
    });
  });

  describe("a unit whose pattern would cover a config deny", () => {
    const restart = { command: "systemctl restart nginx", matchedPattern: "*" };
    const denyCoverage = makeDenyCoverage({
      bash: { "systemctl restart *": ["systemctl restart trader"] },
    });

    it("keeps the gate's exact command and the deny on a local ask's label", () => {
      const narrowed = narrowAsk(
        askFor([assignment, restart, tests], { denyCoverage }),
        [assignment.command],
      );
      expect(narrowed).toStrictEqual({
        kind: "narrowed",
        details: askFor([restart, tests], { denyCoverage }),
        allowedUnits: [assignment.command],
        remainingUnits: [restart.command, tests.command],
      });
      if (narrowed.kind !== "narrowed") throw new Error(narrowed.kind);
      expect(narrowed.details.sessionLabel).toBe(
        'Yes, allow bash "systemctl restart nginx", "npm test*" for this session (config denies "systemctl restart trader")',
      );
    });

    it("keeps the gate's exact command on a forwarded ask, which gains no label", () => {
      const narrowed = narrowAsk(
        askFor([assignment, restart, tests], { denyCoverage, forwarded: true }),
        [assignment.command],
      );
      expect(narrowed).toStrictEqual({
        kind: "narrowed",
        details: askFor([restart, tests], { denyCoverage, forwarded: true }),
        allowedUnits: [assignment.command],
        remainingUnits: [restart.command, tests.command],
      });
      if (narrowed.kind !== "narrowed") throw new Error(narrowed.kind);
      expect(narrowed.details.sessionApproval?.grants).toStrictEqual([
        { surface: "bash", pattern: "systemctl restart nginx" },
        { surface: "bash", pattern: "npm test*" },
      ]);
    });
  });

  describe("a grant the original ask never offered", () => {
    const restart = { command: "systemctl restart nginx", matchedPattern: "*" };
    const denyCoverage = makeDenyCoverage({
      bash: { "systemctl restart *": ["systemctl restart trader"] },
    });

    /** The ask with every asking unit's covered denies taken off its facts. */
    function withoutCoveredDenies(
      details: PromptPermissionDetails,
    ): PromptPermissionDetails {
      const { accessIntent } = details;
      if (accessIntent?.askingUnits === undefined) return details;
      return {
        ...details,
        accessIntent: {
          ...accessIntent,
          askingUnits: accessIntent.askingUnits.map(
            ({ coveredDenies: _denies, ...unit }) => unit,
          ),
        },
      };
    }

    it("is not offered for a unit whose exact grant arrives without its covered denies", () => {
      // A requesting node that offered the exact command but predates the
      // per-unit fact: its arity pattern was never offered.
      const details = withoutCoveredDenies(
        askFor([assignment, restart, tests], { denyCoverage, forwarded: true }),
      );
      const narrowed = narrowAsk(details, [assignment.command]);
      if (narrowed.kind !== "narrowed") throw new Error(narrowed.kind);
      expect(narrowed.details).not.toHaveProperty("sessionApproval");
      expect(narrowed.details).not.toHaveProperty("sessionLabel");
      expect(narrowed.details.payload.request.value).toBe(restart.command);
    });

    it("is offered for a unit without its covered denies when a sibling was offered its arity pattern", () => {
      // The guard checks each pattern against every grant offered, not the one
      // offered for that unit: `ls *` was offered as its own exact command.
      const listAll = { command: "ls *", matchedPattern: "*" };
      const listFoo = { command: "ls foo", matchedPattern: "*" };
      const details = withoutCoveredDenies(
        askFor([assignment, listAll, listFoo], {
          command: `${assignment.command} && ls * && ls foo`,
          denyCoverage: makeDenyCoverage({ bash: { "ls *": ["ls secret"] } }),
          forwarded: true,
        }),
      );
      expect(details.sessionApproval?.grants).toContainEqual({
        surface: "bash",
        pattern: "ls foo",
      });
      const narrowed = narrowAsk(details, [
        assignment.command,
        listAll.command,
      ]);
      if (narrowed.kind !== "narrowed") throw new Error(narrowed.kind);
      expect(narrowed.details.sessionApproval?.grants).toStrictEqual([
        { surface: "bash", pattern: "ls *" },
      ]);
    });

    it("is not offered for a unit whose covered denies the original grant never reflected", () => {
      const forged = {
        ...restart,
        coveredDenies: ["systemctl restart trader"],
      };
      const original = askFor([assignment, restart, tests]);
      const details = {
        ...original,
        accessIntent: {
          surface: "bash",
          matchValues: [assignment.command],
          boundaryValue: null,
          askingUnits: [assignment, forged, tests],
        },
      };
      const narrowed = narrowAsk(details, [assignment.command]);
      if (narrowed.kind !== "narrowed") throw new Error(narrowed.kind);
      expect(original.sessionApproval?.grants).toContainEqual({
        surface: "bash",
        pattern: "systemctl restart *",
      });
      expect(narrowed.details).not.toHaveProperty("sessionApproval");
      expect(narrowed.details).not.toHaveProperty("sessionLabel");
    });
  });

  describe("a forwarded ask narrowed to the units still asking", () => {
    it("replaces the display value and gains no session label", () => {
      const narrowed = narrowAsk(
        askFor([assignment, commit, tests], { forwarded: true }),
        [assignment.command],
      );
      expect(narrowed).toStrictEqual({
        kind: "narrowed",
        details: askFor([commit, tests], { forwarded: true }),
        allowedUnits: [assignment.command],
        remainingUnits: [commit.command, tests.command],
      });
    });
  });
});
