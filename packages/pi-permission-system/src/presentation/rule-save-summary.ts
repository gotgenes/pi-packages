/**
 * What the human reads around a rule saved from the prompt (ADR 0016 §4): the
 * save step's rows and header, the summary before writing, the notice after,
 * and the banner when a save did not land.
 */
import type { ConfigRulePreview } from "#src/config/config-file-writer";
import type { SaveScope } from "#src/config/rule-saver";
import type { ApprovalGrant } from "#src/session/approval-grant";
import { describeGrantTarget } from "./pattern-suggest";

/** One row of the save step: what to save as, and where. */
export interface SaveRow {
  readonly action: "allow" | "deny";
  readonly scope: SaveScope;
}

const SCOPE_PHRASES: Record<SaveScope, string> = {
  project: "in this project",
  global: "everywhere",
};

export function saveRowLabel({ action, scope }: SaveRow): string {
  const verb = action === "allow" ? "Allow" : "Deny";
  return `${verb} ${SCOPE_PHRASES[scope]}`;
}

/** The save step's header, naming what is about to be saved. */
export function saveStepHeader(grants: readonly ApprovalGrant[]): string {
  return `Save ${describeGrantTarget(grants)} as:`;
}

const SCOPE_NAMES: Record<SaveScope, string> = {
  project: "this project",
  global: "everywhere (global)",
};

/**
 * The summary shown before a save writes: each exact rule, with the action it
 * replaces when the file already holds the pattern, then the scope and file.
 */
export function describeRuleSave(save: {
  readonly scope: SaveScope;
  readonly file: string;
  readonly rules: readonly ConfigRulePreview[];
}): string[] {
  return [
    ...save.rules.map(({ action, surface, pattern, replaces }) =>
      replaces === undefined
        ? `${action}  ${surface}  ${pattern}`
        : `${action}  ${surface}  ${pattern}  (replaces ${replaces})`,
    ),
    "",
    `Scope: ${SCOPE_NAMES[save.scope]}`,
    `File:  ${save.file}`,
  ];
}

/**
 * The notice after a save landed: the file it went to, and how to share it,
 * since a `config.local.json` belongs to this machine alone.
 */
export function ruleSaveNotice(save: {
  readonly scope: SaveScope;
  readonly action: "allow" | "deny";
  readonly rules: readonly { surface: string; pattern: string }[];
  readonly file: string;
  readonly sharedFile: string;
}): string {
  const rules = save.rules
    .map(({ surface, pattern }) => `${surface} "${pattern}"`)
    .join(", ");
  const share =
    save.scope === "project"
      ? "To share it with everyone who uses this project"
      : "To share it";
  return `Saved ${save.action} ${rules} to ${save.file}. ${share}, move it into ${save.sharedFile}, by hand or by asking the agent.`;
}

/**
 * The banner a re-shown prompt opens with when a save was chosen on a
 * subagent's request, which only that subagent's own prompt may save.
 */
export const FORWARDED_SAVE_BANNER =
  "A subagent's request cannot be saved as a rule; nothing was saved.";

/** The banner a re-shown prompt opens with after a save did not land. */
export function ruleSaveFailureBanner(file: string, message: string): string {
  return `Could not save to ${file}: ${message}`;
}
