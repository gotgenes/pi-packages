import { type TuiMouseEvent, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { SETTINGS_OVERLAY, SettingsModal } from "#src/config/settings-modal";

function openSettings() {
  const terminal = { rows: 24 };
  const theme = {
    fg: vi.fn((_token: string, text: string) => text),
    bg: vi.fn((_token: string, text: string) => text),
    bold: vi.fn((text: string) => text),
  };
  const change = vi.fn();
  const close = vi.fn();
  const modal = new SettingsModal(
    [
      {
        id: "autoApprove",
        label: "Auto-approve (this session)",
        currentValue: "off",
        values: ["on", "off"],
        description:
          "Only for this session and its subagents. Never saved to a file.",
      },
      {
        id: "debugLog",
        label: "Debug logging",
        currentValue: "on",
        values: ["on", "off"],
        description: "Write diagnostics",
      },
    ],
    theme,
    terminal,
    change,
    close,
  );
  return { modal, theme, terminal, change, close };
}

function click(
  x: number,
  y: number,
  width: number,
  height: number,
): TuiMouseEvent {
  return {
    type: "click",
    button: "left",
    x,
    y,
    screenX: x,
    screenY: y,
    width,
    height,
    shift: false,
    alt: false,
    ctrl: false,
  };
}

describe("permission settings overlay", () => {
  it("frames the settings, description and Pi's key hints with the supplied theme", () => {
    const { modal, theme } = openSettings();
    const lines = modal.render(SETTINGS_OVERLAY.width);
    const rule = "─".repeat(80);
    expect(lines[0]).toBe(" ".repeat(86));
    expect(lines.at(-1)).toBe(lines[0]);
    expect(lines[1]).toBe(`  ╭${rule}╮  `);
    expect(lines.at(-2)).toBe(`  ╰${rule}╯  `);
    expect(lines.filter((line) => line === `  ├${rule}┤  `)).toHaveLength(3);
    expect(lines[2].slice(3, -3).trim()).toBe("Permission system · Settings");
    expect(theme.bold).toHaveBeenCalledExactlyOnceWith(
      "Permission system · Settings",
    );
    expect(theme.fg).toHaveBeenCalledWith("border", `╭${rule}╮`);
    expect(theme.fg).toHaveBeenCalledWith("accent", "› ");
    expect(theme.fg).toHaveBeenCalledWith(
      "accent",
      "Auto-approve (this session)",
    );
    expect(theme.fg).toHaveBeenCalledWith("accent", "off");
    expect(theme.bg).not.toHaveBeenCalled();
    expect(theme.fg).toHaveBeenCalledWith(
      "muted",
      expect.stringContaining("Never saved"),
    );
    // The exact key labels are supplied by the installed pi-tui.
    expect(theme.fg).toHaveBeenCalledWith(
      "muted",
      expect.stringContaining("to change"),
    );
    expect(lines.at(-3)).toMatch(/to change .* to cancel/);
  });

  it("wraps descriptions without breaking the edges on resize", () => {
    const { modal, terminal } = openSettings();
    for (const width of [82, 38, 82]) {
      const lines = modal.render(width);
      for (const line of lines) expect(visibleWidth(line)).toBe(width);
      expect(lines.find((line) => line.includes("Auto-approve"))).toMatch(
        /off +│ *$/,
      );
      expect(
        lines.map((line) => line.trim().slice(1, -1).trim()).join(" "),
      ).toContain(
        "Only for this session and its subagents. Never saved to a file.",
      );
    }
    terminal.rows = 10;
    const compact = modal.render(82);
    expect(compact.length).toBeLessThanOrEqual(8);
    expect(compact.at(-1)?.trim()).toMatch(/^╰─+╯$/);
    expect(compact.at(-2)).toMatch(/to cancel/);
  });

  it("reclaims the frame and gutter for controls when the terminal is too short", () => {
    const { modal, terminal, change } = openSettings();
    modal.render(82);
    terminal.rows = 5;
    const compact = modal.render(38);
    expect(compact).toHaveLength(3);
    expect(compact[0].trimEnd()).toBe("› Auto-approve (this session)  off");
    modal.handleMouse(click(0, 1, 38, compact.length));
    expect(change).toHaveBeenCalledExactlyOnceWith("debugLog", "off");
  });

  it("does not clip a complete keyboard hint when widening past the gutter threshold", () => {
    const { modal } = openSettings();
    for (const width of [43, 44]) {
      const hint = modal
        .render(width)
        .find((line) => line.includes("to change"));
      expect(hint).toMatch(/to change .* to cancel +│ *$/);
    }
  });

  it("shortens labels before hiding a value, then restores them when widened", () => {
    const { modal } = openSettings();
    const narrow = modal.render(35);
    expect(narrow.find((line) => line.includes("Auto-approve"))).toMatch(
      /^│ › Auto-approve.*… +off +│$/,
    );
    expect(narrow.find((line) => line.includes("Debug logging"))).toMatch(
      /Debug logging +on +│$/,
    );
    expect(
      modal.render(82).find((line) => line.includes("Auto-approve")),
    ).toMatch(/^ {2}│ › Auto-approve \(this session\) +off +│ {2}$/);
  });

  it("keeps the list's selection, toggle and cancel behavior", () => {
    const { modal, theme, change, close } = openSettings();
    modal.handleInput("\u001b[B");
    modal.render(82);
    expect(change).not.toHaveBeenCalled();
    expect(theme.fg).toHaveBeenCalledWith(
      "accent",
      expect.stringMatching(/^Debug logging +$/),
    );
    expect(theme.fg).toHaveBeenCalledWith("accent", "on");
    expect(theme.fg).toHaveBeenCalledWith("muted", "off");
    modal.handleInput(" ");
    expect(change).toHaveBeenCalledExactlyOnceWith("debugLog", "off");
    const lines = modal.render(82);
    expect(lines.find((line) => line.includes("›"))).toMatch(
      /› Debug logging +off/,
    );
    expect(
      lines.find((line) => line.includes("Write diagnostics"))?.trim(),
    ).toMatch(/^│ +Write diagnostics +│$/);
    modal.handleInput("\u001b");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("navigates without toggling when the wheel is over the description", () => {
    const { modal, change } = openSettings();
    const lines = modal.render(82);
    const y = lines.findIndex((line) => line.includes("Never saved"));
    expect(y).toBeGreaterThan(0);
    const result = modal.handleMouse({
      ...click(6, y, 82, lines.length),
      type: "wheel",
      button: "none",
      wheelDelta: 1,
    });
    expect(result?.handled).toBe(true);
    expect(modal.render(82).find((line) => line.includes("›"))).toMatch(
      /› Debug logging +on/,
    );
    expect(change).not.toHaveBeenCalled();
  });

  it("activates the pressed setting when the new description changes the frame before release", () => {
    const { modal, terminal, change } = openSettings();
    terminal.rows = 12;
    const before = modal.render(50);
    const y = before.findIndex((line) => line.includes("Debug logging"));
    const point = click(6, y, 50, before.length);
    modal.handleMouse({ ...point, type: "press" });
    const after = modal.render(50);
    expect(
      after.findIndex((line) => line.includes("› Debug logging")),
    ).toBeGreaterThan(y);
    expect(change).not.toHaveBeenCalled();
    modal.handleMouse({ ...point, type: "release" });
    modal.handleMouse(point);
    expect(change).toHaveBeenCalledExactlyOnceWith("debugLog", "off");
  });

  it.each([24, 10])(
    "maps only clicks inside list rows at %i terminal rows",
    (rows) => {
      const { modal, terminal, change } = openSettings();
      terminal.rows = rows;
      const lines = modal.render(82);
      const debugRow = lines.findIndex((line) =>
        line.includes("Debug logging"),
      );
      // Outer gutter, rail and inner padding on both sides.
      for (const x of [0, 1, 2, 3, 78, 79, 80, 81]) {
        modal.handleMouse(click(x, debugRow, 82, lines.length));
      }
      for (const y of [0, debugRow - 2, debugRow + 1, lines.length - 1]) {
        modal.handleMouse(click(5, y, 82, lines.length));
      }
      expect(change).not.toHaveBeenCalled();
      modal.handleMouse(click(4, debugRow, 82, lines.length));
      expect(change).toHaveBeenCalledExactlyOnceWith("debugLog", "off");
      expect(modal.render(82).find((line) => line.includes("›"))).toMatch(
        /› Debug logging +off/,
      );
    },
  );
});
