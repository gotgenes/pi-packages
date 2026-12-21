import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { labeledRule } from "#src/session/labeled-rule";

const SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const stripAnsi = (text: string): string => text.replace(SGR, "");

/** Leaves the rule unstyled, so outputs compare as plain strings. */
const plain = (rule: string): string => rule;

const POSITION = "rows 1–12 of 40";
const HINTS = "↑/↓ move · Enter details · Escape close";

describe("labeledRule", () => {
  describe("fit", () => {
    it("embeds a left label after a two-dash lead-in and fills the rest", () => {
      expect(labeledRule(30, plain, ["Rules in effect"])).toBe(
        `── Rules in effect ${"─".repeat(11)}`,
      );
    });

    it("embeds a right label before a two-dash trailer", () => {
      expect(labeledRule(80, plain, [POSITION], [HINTS])).toBe(
        `── ${POSITION} ${"─".repeat(18)} ${HINTS} ──`,
      );
    });

    it("keeps both labels at the narrowest width that leaves one dash between them", () => {
      // 3 + 15 + 1 + 1 + 1 + 39 + 3 = 63
      expect(labeledRule(63, plain, [POSITION], [HINTS])).toBe(
        `── ${POSITION} ─ ${HINTS} ──`,
      );
    });
  });

  describe("fallback", () => {
    it("drops the right label before the left one falls back, even when a shorter left label would fit with it", () => {
      expect(labeledRule(56, plain, [POSITION, "1–12"], [HINTS])).toBe(
        `── ${POSITION} ${"─".repeat(37)}`,
      );
    });

    it("drops the right label one column below the width that fits both", () => {
      expect(labeledRule(62, plain, [POSITION], [HINTS])).toBe(
        `── ${POSITION} ${"─".repeat(43)}`,
      );
    });

    it("tries the left candidates in order, taking the first that fits", () => {
      const candidates = [
        "Rules in effect · 12 of 40 · evaluation order",
        "Rules in effect · 12 of 40",
        "12 of 40",
      ];
      expect(labeledRule(60, plain, candidates)).toBe(
        `── ${candidates[0]} ${"─".repeat(11)}`,
      );
      expect(labeledRule(40, plain, candidates)).toBe(
        `── ${candidates[1]} ${"─".repeat(10)}`,
      );
      expect(labeledRule(20, plain, candidates)).toBe(
        `── 12 of 40 ${"─".repeat(8)}`,
      );
    });
  });

  describe("truncation", () => {
    it("truncates the last left candidate with an ellipsis when none fits", () => {
      // pi-tui's truncateToWidth brackets the ellipsis in SGR resets; compare the visible text.
      expect(stripAnsi(labeledRule(12, plain, ["Evaluation order"]))).toBe(
        "── Evalua… ─",
      );
    });
  });

  describe("painting", () => {
    it("styles only the rule's own characters, never the labels", () => {
      const bracket = (rule: string): string => `<${rule}>`;
      expect(labeledRule(40, bracket, [POSITION], ["hints"])).toBe(
        `<── >${POSITION}< ${"─".repeat(12)} >hints< ──>`,
      );
    });
  });

  describe("width", () => {
    const cases: Array<[string, string[], string[]]> = [
      ["left only", ["Rules in effect"], []],
      ["left and right", [POSITION], [HINTS]],
      [
        "left fallbacks",
        ["Rules in effect · 12 of 40 · evaluation order", "12 of 40"],
        [],
      ],
      ["wide glyphs", ["审查 the rules"], ["↑↓"]],
    ];

    it.each(cases)(
      "spans exactly the width it is given (%s)",
      (_name, left, right) => {
        for (let width = 6; width <= 120; width++) {
          expect(
            visibleWidth(labeledRule(width, plain, left, right)),
            `width ${width}`,
          ).toBe(width);
        }
      },
    );
  });
});
