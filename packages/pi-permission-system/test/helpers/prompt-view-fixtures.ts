/**
 * Shared fixtures for the prompt-presentation surfaces a test constructs.
 *
 * `PromptPreferences` is read live at prompt time and threaded through
 * `LocalUserAuthorizer` into the dialog, so several files build one. Building
 * it here means a new preference is added in one place and the compiler finds
 * every consumer, rather than each inline literal silently keeping the old
 * shape.
 */

import type { PromptPreferences } from "#src/authority/permission-prompt-component";
import { DEFAULT_DIALOG_KEYS } from "#src/config/dialog-keys";
import { DEFAULT_RENDER_BUDGET } from "#src/presentation/dialog-renderer";
import type { PromptNotice } from "#src/presentation/prompt-notification";

/** The live prompt preferences, override-driven. */
export function makePromptPreferences(
  overrides: Partial<PromptPreferences> = {},
): PromptPreferences {
  return {
    doublePressToConfirm: true,
    projectSaveSummary: true,
    budget: DEFAULT_RENDER_BUDGET,
    dialogKeys: DEFAULT_DIALOG_KEYS,
    promptNotifications: [],
    ...overrides,
  };
}

/** A prompt notification's text, override-driven. */
export function makePromptNotice(
  overrides: Partial<PromptNotice> = {},
): PromptNotice {
  return { title: "pi", body: "Permission Required", ...overrides };
}
