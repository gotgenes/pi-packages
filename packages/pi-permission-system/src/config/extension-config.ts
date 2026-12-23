import { mkdirSync } from "node:fs";
import {
  OWNER_ONLY_DIRECTORY_MODE,
  restrictExistingPathToOwner,
} from "#src/logging/log-file-permissions";
import type { DeepReadonly } from "#src/types";
import type { ReadonlyUnifiedConfig, ShellToolsConfig } from "./config-loader";
import type { PromptNotificationChannel } from "./config-schema";
import type { DialogKeyOverrides } from "./dialog-keys";

export const EXTENSION_ID = "pi-permission-system";

export interface PermissionSystemExtensionConfig {
  debugLog: boolean;
  permissionReviewLog: boolean;
  /** Require a confirming second press of a decision hotkey in the inline TUI dialog. Defaults to true. */
  doublePressToConfirm: boolean;
  /** Show the summary before saving a rule into this project; a global save always does. */
  projectSaveSummary: boolean;
  /** Additional directories to auto-allow for reads as Pi infrastructure. */
  piInfrastructureReadPaths?: string[];
  /** How long a subagent waits for the parent's answer to a forwarded ask, in ms. Defaults to 600000. */
  forwardingTimeoutMs?: number;
  /** How long a shown permission prompt waits for an answer before denying, in ms. Absent means no timer. */
  promptTimeoutMs?: number;
  /** Max rows a permission prompt renders before eliding its evidence. Defaults to 24. */
  promptMaxRows?: number;
  /** Max characters of any one field shown in a permission prompt. Defaults to 400. */
  promptFieldMaxWidth?: number;
  /** Max characters of any one value written to the permission review log. Defaults to 1000. */
  reviewLogFieldMaxWidth?: number;
  /** The inline dialog's hotkey bindings, as configured; resolved at prompt time. */
  permissionDialogKeys?: DialogKeyOverrides;
  /** Terminal notifications the inline dialog emits as it opens; absent means none. */
  promptNotifications?: PromptNotificationChannel[];
  /** Non-bash tools that carry shell semantics, keyed by tool name. */
  shellTools?: ShellToolsConfig;
  /** Ordered names of registered live-authority chain links to consult before the terminal authorizer. */
  authorizerChain?: string[];
}

/**
 * The runtime config as the store hands it out: read-only all the way down,
 * since its nested values are the config parse every reader of a file shares.
 *
 * Constraint: see constraints.md, "Every view of a parsed config is read-only".
 */
export type ReadonlyExtensionConfig =
  DeepReadonly<PermissionSystemExtensionConfig>;

export const DEFAULT_EXTENSION_CONFIG: PermissionSystemExtensionConfig = {
  debugLog: false,
  permissionReviewLog: true,
  doublePressToConfirm: true,
  projectSaveSummary: true,
};

/**
 * The boolean runtime knobs the `/permission-system:settings` modal edits, in
 * display order. Constraint: this is the one ordered list of them, which the
 * modal's rows and `show` summary and `ConfigStore.save` each iterate.
 */
export const RUNTIME_KNOB_KEYS = [
  "permissionReviewLog",
  "debugLog",
  "doublePressToConfirm",
  "projectSaveSummary",
] as const;

export type RuntimeKnob = (typeof RUNTIME_KNOB_KEYS)[number];

export type RuntimeKnobValues = Pick<
  PermissionSystemExtensionConfig,
  RuntimeKnob
>;

export function isRuntimeKnob(id: string): id is RuntimeKnob {
  return (RUNTIME_KNOB_KEYS as readonly string[]).includes(id);
}

/** The runtime knobs of `config`, and nothing else. */
export function runtimeKnobValues(
  config: RuntimeKnobValues,
): RuntimeKnobValues {
  return {
    permissionReviewLog: config.permissionReviewLog,
    debugLog: config.debugLog,
    doublePressToConfirm: config.doublePressToConfirm,
    projectSaveSummary: config.projectSaveSummary,
  };
}

const PERMISSION_POLICY_KEYS: ReadonlySet<string> = new Set([
  "defaultPolicy",
  "tools",
  "bash",
  "mcp",
  "skills",
  "special",
  "external_directory",
]);

export function detectMisplacedPermissionKeys(
  raw: Record<string, unknown>,
): string[] {
  return Object.keys(raw).filter((key) => PERMISSION_POLICY_KEYS.has(key));
}

export function normalizePermissionSystemConfig(
  raw: ReadonlyUnifiedConfig,
): ReadonlyExtensionConfig {
  // Its own keys are assigned below; its nested values stay the shared parse.
  const result: {
    -readonly [K in keyof ReadonlyExtensionConfig]: ReadonlyExtensionConfig[K];
  } = {
    debugLog: raw.debugLog === true,
    permissionReviewLog: raw.permissionReviewLog !== false,
    doublePressToConfirm: raw.doublePressToConfirm !== false,
    projectSaveSummary: raw.projectSaveSummary !== false,
  };
  if (raw.piInfrastructureReadPaths !== undefined) {
    result.piInfrastructureReadPaths = raw.piInfrastructureReadPaths;
  }
  if (raw.forwardingTimeoutMs !== undefined) {
    result.forwardingTimeoutMs = raw.forwardingTimeoutMs;
  }
  if (raw.promptTimeoutMs !== undefined) {
    result.promptTimeoutMs = raw.promptTimeoutMs;
  }
  if (raw.promptMaxRows !== undefined) {
    result.promptMaxRows = raw.promptMaxRows;
  }
  if (raw.promptFieldMaxWidth !== undefined) {
    result.promptFieldMaxWidth = raw.promptFieldMaxWidth;
  }
  if (raw.reviewLogFieldMaxWidth !== undefined) {
    result.reviewLogFieldMaxWidth = raw.reviewLogFieldMaxWidth;
  }
  // `toolInputPreviewMaxLength` / `toolTextSummaryMaxLength` are deliberately
  // absent: the schema and the merge still accept them so the deprecation
  // detector can see an operator's setting, but no runtime consumer may read
  // one (ADR 0011 §5, #745).
  if (raw.permissionDialogKeys !== undefined) {
    result.permissionDialogKeys = raw.permissionDialogKeys;
  }
  if (raw.promptNotifications !== undefined) {
    result.promptNotifications = raw.promptNotifications;
  }
  if (raw.shellTools !== undefined) {
    result.shellTools = raw.shellTools;
  }
  if (raw.authorizerChain !== undefined) {
    result.authorizerChain = raw.authorizerChain;
  }
  return result;
}

export function ensurePermissionSystemLogsDirectory(
  logsDir: string,
): string | undefined {
  try {
    // `recursive` applies the mode to every directory this creates, so a fresh
    // install also gets an owner-only extension config dir. Directories that
    // already exist are untouched by `mkdirSync`, hence the explicit tighten.
    mkdirSync(logsDir, { recursive: true, mode: OWNER_ONLY_DIRECTORY_MODE });
    restrictExistingPathToOwner(logsDir, OWNER_ONLY_DIRECTORY_MODE);
    return undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `Failed to create permission-system log directory '${logsDir}': ${message}`;
  }
}
