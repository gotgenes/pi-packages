import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  type SettingItem,
  SettingsList,
  stripTerminalSequences,
  type Terminal,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";

const HEIGHT_PERCENT = 85;
const SIDE_GAP = 2;
const INSET = 2; // Rail and one space on each side.
// Pi wraps descriptions at list width minus four. Keep at least one cell.
const MIN_LIST_WIDTH = 5;
// SettingsList reserves two cells each for the cursor, separator and trailing space.
const VALUE_SPACE = 6 + visibleWidth("off");

export const SETTINGS_OVERLAY = {
  anchor: "center",
  width: 82 + 2 * SIDE_GAP,
  maxHeight: `${HEIGHT_PERCENT}%`,
  margin: 1,
} as const;

/** Frame Pi's list without taking over its selection, hints or toggle handling. */
export class SettingsModal extends SettingsList {
  private listOrigin = { left: 0, top: 0 };
  private pressOrigin?: { left: number; top: number };
  private readonly entries: (SettingItem & { fullLabel: string })[];
  private readonly minFrameWidth: number;
  private hintWidth = 0;

  constructor(
    items: SettingItem[],
    private readonly colors: Pick<Theme, "fg" | "bold">,
    private readonly terminal: Pick<Terminal, "rows">,
    change: (id: string, value: string) => void,
    close: () => void,
  ) {
    const entries = items.map((item) => ({ ...item, fullLabel: item.label }));
    super(
      entries,
      entries.length,
      {
        get cursor() {
          return colors.fg("accent", "› ");
        },
        label: (text, selected) =>
          colors.fg(selected ? "accent" : "text", text),
        value: (text, selected) =>
          colors.fg(selected ? "accent" : "muted", text),
        description: (text) => colors.fg("muted", text),
        hint: (text) => {
          // Pi supplies the user's keybindings here, before clipping the hint.
          this.hintWidth = visibleWidth(text);
          return colors.fg("muted", text);
        },
      },
      change,
      close,
    );
    this.entries = entries;
    this.minFrameWidth =
      Math.max(...items.map((item) => visibleWidth(item.label))) +
      VALUE_SPACE +
      2 * INSET;
  }

  override render(width: number): string[] {
    // Pi clips overlays from the bottom. Omit decoration before losing controls.
    const rows = this.terminal.rows;
    const height = Math.max(
      1,
      Math.min(
        rows - 2 * SETTINGS_OVERLAY.margin,
        Math.floor((rows * HEIGHT_PERCENT) / 100),
      ),
    );
    const gaps =
      width >= this.minFrameWidth + 2 * SIDE_GAP ? [SIDE_GAP, 0] : [0];
    for (const gap of gaps) {
      const listWidth = width - 2 * (gap + INSET);
      if (listWidth < MIN_LIST_WIDTH) break;
      const lines = this.renderList(listWidth);
      if (gap > 0 && this.hintWidth > listWidth) continue;
      const body = lines.length + 2 <= height ? lines : lines.filter(Boolean);
      if (body.length + 2 <= height) {
        return this.frame(body, listWidth, height, gap);
      }
    }

    this.listOrigin = { left: 0, top: 0 };
    return this.renderList(Math.max(MIN_LIST_WIDTH, width))
      .filter(Boolean)
      .slice(0, height)
      .map((line) => truncateToWidth(line, width, "…", true));
  }

  private frame(
    body: readonly string[],
    listWidth: number,
    height: number,
    gap: number,
  ): string[] {
    const left = gap + INSET;
    const border = (text: string): string => this.colors.fg("border", text);
    const rail = border("│");
    const row = (text: string): string =>
      `${rail} ${truncateToWidth(text, listWidth, "…", true)} ${rail}`;
    const rule = "─".repeat(listWidth + 2);
    const divider = border(`├${rule}┤`);
    const frame = [border(`╭${rule}╮`)];
    if (body.length + 4 <= height) {
      const title = this.colors.bold("Permission system · Settings");
      frame.push(row(`  ${this.colors.fg("text", title)}`), divider);
    }
    const listTop = frame.length;
    // Turn the list's blank spacers into rules, leaving Pi's own key hints intact.
    frame.push(
      ...body.map((line) => (line === "" ? divider : row(line))),
      border(`╰${rule}╯`),
    );

    // Overlay margins constrain placement but don't erase the surrounding transcript.
    const pad = " ".repeat(gap);
    const padded = frame.map((line) => pad + line + pad);
    const verticalGap = padded.length + 2 <= height;
    this.listOrigin = { left, top: listTop + (verticalGap ? 1 : 0) };
    if (!verticalGap) return padded;
    const blank = " ".repeat(listWidth + 2 * left);
    return [blank, ...padded, blank];
  }

  private renderList(width: number): readonly string[] {
    // Pi clips values before labels. Preserve the state of each toggle instead.
    for (const entry of this.entries) {
      entry.label = stripTerminalSequences(
        truncateToWidth(entry.fullLabel, width - VALUE_SPACE, "…"),
      );
    }
    return super.render(width);
  }

  override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type === "wheel") return super.handleMouse(event);

    // Pi sends the click in the press frame's coordinates, even if selecting
    // that row on press changed the description height and moved the list.
    if (event.type === "press") this.pressOrigin = this.listOrigin;
    const { left, top } =
      event.type === "click"
        ? (this.pressOrigin ?? this.listOrigin)
        : this.listOrigin;
    if (event.type === "click") this.pressOrigin = undefined;

    // SettingsList checks the row, but treats every column as clickable.
    const width = event.width - 2 * left;
    const x = event.x - left;
    if (x < 0 || x >= width) return undefined;
    return super.handleMouse({
      ...event,
      x,
      y: event.y - top,
      width,
      height: this.entries.length,
    });
  }
}
