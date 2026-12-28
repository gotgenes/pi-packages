import type { PromptAction } from "#src/config/dialog-keys";

/** A copy of one decision step. Never pass references to mutable policy data. */
export interface PromptFrame {
  readonly title: string;
  readonly tool: string | null;
  readonly surface: string;
  readonly lines: readonly string[];
  readonly selected: PromptAction;
  readonly hint: string;
  readonly actions: readonly {
    readonly action: PromptAction;
    readonly label: string;
    readonly key: string | undefined;
  }[];
}

/**
 * A trusted companion display. Only the host can commit a choice.
 * The handle belongs to one visit to the decision step, not to a session.
 */
export interface PromptDisplay {
  update(frame: PromptFrame): void;
  close(): void;
}

export interface PromptControls {
  /** Acknowledge the displayed frame, or restore the inline dialog. */
  visible(shown: boolean): void;
  /** Move the cursor only. Does not engage the clock or arm a hotkey. */
  select(action: PromptAction): void;
}

export type PromptPresenter = (
  controls: PromptControls,
) => PromptDisplay | undefined;

/** Isolate disposal and stale callbacks from the lifetime of the host dialog. */
export class CompanionDisplay {
  private display: PromptDisplay | undefined;
  private shown = false;
  private generation = 0;

  constructor(
    private readonly presenter: PromptPresenter,
    private readonly requestRender: () => void,
    private readonly select: PromptControls["select"],
  ) {}

  get visible(): boolean {
    return this.shown;
  }

  private setVisible(shown: boolean): void {
    if (this.shown !== shown) {
      this.shown = shown;
      this.requestRender();
    }
  }

  update(frame: PromptFrame): void {
    try {
      if (!this.display) {
        const generation = ++this.generation;
        const display = this.presenter({
          visible: (shown) => {
            if (this.display && generation === this.generation)
              this.setVisible(shown);
          },
          select: (action) => {
            if (this.display && generation === this.generation && this.shown) {
              this.select(action);
            }
          },
        });
        this.display = display;
      }
      this.display?.update(frame);
    } catch {
      this.close();
    }
  }

  close(): void {
    const display = this.display;
    this.generation++;
    this.display = undefined;
    this.setVisible(false);
    try {
      display?.close();
    } catch {
      // A disconnected frontend must not prevent completion or fallback.
    }
  }
}
