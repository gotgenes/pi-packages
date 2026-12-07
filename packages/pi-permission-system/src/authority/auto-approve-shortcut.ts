/**
 * auto-approve-shortcut.ts — one keypress toggles this session's auto-approve.
 *
 * The third setter beside the `--auto-approve` launch flag and
 * `/permission-system:auto-approve`: a keypress is needed precisely when the
 * session has just become unattended, and typing a 37-character command at that
 * moment is the gap this fills.
 *
 * Pi's `keybindings.json` cannot carry the binding alone. It maps only the
 * actions in core's static `KEYBINDINGS`, and pi-tui's `KeybindingsManager`
 * skips any user binding whose id is absent from the definitions it was built
 * with, so an extension-invented id there is dropped silently. The key is
 * therefore read from the file here, once, at factory time — the only point at
 * which `pi.registerShortcut()` can be called.
 *
 * A binding that cannot be used never costs the session its toggle: every
 * failure falls back to the default key and reports once, where the operator is
 * reachable, rather than at factory time when nothing can be shown.
 */
import { readFileSync } from "node:fs";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Key, type KeyId } from "@earendil-works/pi-tui";
import {
  type AutoApproveCommandContext,
  type AutoApproveCommandController,
  type AutoApproveRequest,
  applyAutoApprove,
} from "./auto-approve-command";

/**
 * The `keybindings.json` id an operator overrides to choose the toggle's key.
 *
 * Kept stable and documented: a user binding written against this id keeps
 * working if core later lets an extension contribute keybinding definitions, at
 * which point this file read is deleted and the id is registered instead.
 */
export const AUTO_APPROVE_KEYBINDING_ID = "permission.autoApprove";

/** The key the toggle uses when `keybindings.json` names no usable one. */
export const DEFAULT_AUTO_APPROVE_SHORTCUT =
  "ctrl+alt+y" as const satisfies KeyId;

/** The key to register, and why a configured binding was not used. */
export interface AutoApproveShortcutResolution {
  key: KeyId;
  /** Set when `keybindings.json` named something unusable, for the operator. */
  notice?: string;
}

/** The result of reading the file: its bindings, or why it could not be. */
type KeybindingsFile =
  | { bindings: Record<string, unknown>; problem?: undefined }
  | { bindings?: undefined; problem: string };

const MODIFIER_NAMES = ["ctrl", "shift", "alt", "super"] as const;

/** pi-tui's base-key vocabulary — the list core's `KeyIdSchema` compiles. */
const BASE_KEYS: readonly string[] = (
  Object.values(Key) as readonly unknown[]
).filter((value): value is string => typeof value === "string");

/**
 * A key identifier exactly as core validates one.
 *
 * Verbs, then one base key, with no modifier repeated; core's own pattern in
 * `dist/core/keybindings.js` (`KeyIdSchema`). It is a pattern rather than a
 * `split("+")` because `+` is itself a base key: core accepts `+` and
 * `ctrl++`, and splitting reads both as malformed.
 */
const KEY_ID_PATTERN = new RegExp(
  `^(?!.*(?:${MODIFIER_NAMES.map((name) => `${name}\\+.*${name}\\+`).join("|")}))` +
    `(?:(?:${MODIFIER_NAMES.join("|")})\\+){0,4}` +
    `(?:[a-z0-9]|${BASE_KEYS.map(escapeRegExp).join("|")})$`,
);

/** Whether `value` is a key identifier core's own grammar would accept. */
export function isKeyId(value: string): value is KeyId {
  return KEY_ID_PATTERN.test(value);
}

/**
 * Resolve the toggle's key from the keybindings file at `keybindingsPath`.
 *
 * An absent file, an absent id, and an empty list are the operator saying
 * nothing, so they fall back in silence. Anything present but unusable falls
 * back with a notice, because a key that silently does nothing is exactly the
 * failure this setter exists to avoid.
 *
 * Within a list the first entry decides: an unusable first entry falls back
 * rather than reading the second, so the file means what a reader of it expects.
 */
export function resolveAutoApproveShortcut(
  keybindingsPath: string,
): AutoApproveShortcutResolution {
  const { bindings, problem } = readKeybindings(keybindingsPath);
  if (bindings === undefined) {
    return fallback(
      `auto-approve: ${AUTO_APPROVE_KEYBINDING_ID} in ${keybindingsPath} ${problem}.`,
    );
  }
  const binding = bindings[AUTO_APPROVE_KEYBINDING_ID];
  if (binding === undefined) return { key: DEFAULT_AUTO_APPROVE_SHORTCUT };
  if (Array.isArray(binding) && binding.length === 0) {
    return { key: DEFAULT_AUTO_APPROVE_SHORTCUT };
  }

  const candidate: unknown = Array.isArray(binding) ? binding[0] : binding;
  if (typeof candidate === "string" && isKeyId(candidate)) {
    return { key: candidate };
  }
  return fallback(
    `auto-approve: ${AUTO_APPROVE_KEYBINDING_ID} in ${keybindingsPath} ${describeUnusable(binding, candidate)}.`,
  );
}

/**
 * Turn this session's auto-approve on when nothing is on, and every scope off
 * otherwise — the action of `/permission-system:auto-approve on` and `off`.
 *
 * Routed through the command's own apply step, so the notify text, the
 * relaying-session warning, and the status-bar sync cannot drift apart between
 * the two routes.
 */
export function toggleAutoApprove(
  ctx: AutoApproveCommandContext,
  controller: AutoApproveCommandController,
): void {
  const request: AutoApproveRequest = controller.approval.isActive()
    ? { kind: "off" }
    : { kind: "on", scopes: [{ kind: "own" }, { kind: "forwarded" }] };
  applyAutoApprove(request, ctx, controller, "shortcut");
}

/** The deferred half of registration: the notice, once the operator is reachable. */
export interface AutoApproveShortcutHandle {
  /**
   * Tell the operator once that the binding fell back, through a context bound
   * at `session_start`; a session switch rebuilds the factory, so a still-broken
   * file is reported again to the new session.
   */
  reportFallback(ctx: AutoApproveCommandContext): void;
}

/**
 * Register the toggle, resolving its key from `keybindingsPath` now.
 *
 * `pi.registerShortcut()` can be called nowhere but the factory, which is why
 * the file is read here and the notice is deferred rather than dropped.
 */
export function registerAutoApproveShortcut(
  pi: Pick<ExtensionAPI, "registerShortcut">,
  controller: AutoApproveCommandController,
  keybindingsPath: string,
): AutoApproveShortcutHandle {
  const { key, notice } = resolveAutoApproveShortcut(keybindingsPath);
  pi.registerShortcut(key, {
    description:
      "Toggle auto-approve for this session's own and forwarded asks",
    handler: (ctx: ExtensionContext) => {
      toggleAutoApprove(ctx, controller);
    },
  });

  let pending = notice;
  return {
    reportFallback(ctx): void {
      if (pending === undefined) return;
      const message = pending;
      pending = undefined;
      ctx.ui.notify(message, "warning");
    },
  };
}

function fallback(notice: string): AutoApproveShortcutResolution {
  return {
    key: DEFAULT_AUTO_APPROVE_SHORTCUT,
    notice: `${notice} The auto-approve toggle stays on ${DEFAULT_AUTO_APPROVE_SHORTCUT}.`,
  };
}

/**
 * Read and parse the file; `bindings` and `problem` are mutually exclusive.
 *
 * An absent file yields empty bindings rather than a problem: naming no binding
 * is the common case and no mistake.
 */
function readKeybindings(keybindingsPath: string): KeybindingsFile {
  let text: string;
  try {
    text = readFileSync(keybindingsPath, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { bindings: {} };
    const code = errorCode(error);
    return {
      problem: `could not be read${code === undefined ? "" : ` (${code})`}`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(text));
  } catch {
    return { problem: "is not valid JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { problem: "is not a JSON object" };
  }
  return { bindings: parsed as Record<string, unknown> };
}

/** Why a present-but-unusable binding was unusable, without quoting it back. */
function describeUnusable(binding: unknown, candidate: unknown): string {
  if (typeof binding === "string") {
    return `is not a key identifier`;
  }
  if (Array.isArray(binding) && candidate !== undefined) {
    return "has a first entry that is not a key identifier";
  }
  return "is neither a key identifier nor a list of them";
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const { code } = error;
  return typeof code === "string" ? code : undefined;
}

/** Escape a base key for a regex alternation: `\\`, `[`, `]`, `+`, and `$` are all keys. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
