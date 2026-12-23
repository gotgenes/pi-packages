import { dirname, join } from "node:path";

const EXTENSION_ID = "pi-permission-system";

/** A scope's machine-local file, read after its `config.json` (ADR 0016 §2). */
const LOCAL_CONFIG_FILENAME = "config.local.json";

export const DEBUG_LOG_FILENAME = `${EXTENSION_ID}-debug.jsonl`;
export const REVIEW_LOG_FILENAME = `${EXTENSION_ID}-permission-review.jsonl`;

export function getGlobalConfigDir(agentDir: string): string {
  return join(agentDir, "extensions", EXTENSION_ID);
}

export function getGlobalConfigPath(agentDir: string): string {
  return join(getGlobalConfigDir(agentDir), "config.json");
}

export function getGlobalLocalConfigPath(agentDir: string): string {
  return getLocalConfigPathBeside(getGlobalConfigPath(agentDir));
}

export function getGlobalLogsDir(agentDir: string): string {
  return join(getGlobalConfigDir(agentDir), "logs");
}

export function getProjectConfigPath(cwd: string): string {
  return join(cwd, ".pi", "extensions", EXTENSION_ID, "config.json");
}

export function getProjectLocalConfigPath(cwd: string): string {
  return getLocalConfigPathBeside(getProjectConfigPath(cwd));
}

/**
 * The machine-local file that sits beside a scope's `config.json`. Constraint:
 * every caller gets the filename here, so no scope's local file can sit
 * anywhere but beside its `config.json`.
 */
export function getLocalConfigPathBeside(configPath: string): string {
  return join(dirname(configPath), LOCAL_CONFIG_FILENAME);
}

/**
 * Directory holding global custom agent definition files: the directory the
 * policy loader reads agent frontmatter from, and the one self-protection
 * guards.
 */
export function getGlobalAgentsDir(agentDir: string): string {
  return join(agentDir, "agents");
}

/**
 * Directory holding project-scoped custom agent definition files.
 *
 * `<cwd>/.pi/agents` is a Pi platform convention, also encoded by
 * `@gotgenes/pi-subagents`' `loadCustomAgents` (`config/custom-agents.ts`).
 * The two packages encode it independently — pi-permission-system has no
 * dependency on pi-subagents (ADR-0002) — so this is this package's
 * authoritative copy.
 */
export function getProjectAgentsDir(cwd: string): string {
  return join(cwd, ".pi", "agents");
}

export function getLegacyGlobalPolicyPath(agentDir: string): string {
  return join(agentDir, "pi-permissions.jsonc");
}

export function getLegacyProjectPolicyPath(cwd: string): string {
  return join(cwd, ".pi", "agent", "pi-permissions.jsonc");
}
