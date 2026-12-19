import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import type { UnrestrictedScopeKind } from "./decider";
import type { UnrestrictedMode } from "./unrestricted-mode";

/** The command's name, inside the package's `/permission-system:` namespace. */
export const UNRESTRICTED_COMMAND = "permission-system:unrestricted";

/** What the arguments asked for; parsed purely so it is testable without a host. */
export type UnrestrictedRequest =
  | { kind: "on"; scopes: UnrestrictedScopeKind[] }
  | { kind: "off"; scope?: UnrestrictedScopeKind }
  | { kind: "status" }
  | { kind: "help" }
  | { kind: "usage" };

const USAGE_TEXT =
  `Usage: /${UNRESTRICTED_COMMAND} [on|off] [own|spawned|both] | status | help\n` +
  "  on       allow every tool call in this session and its in-process subagents\n" +
  "  on own | on spawned   turn on one scope\n" +
  "  off      turn every scope off, the launch flag's included; off <scope> turns one off\n" +
  "Every check that resolves to deny or ask is allowed, logged, and attributed; nothing prompts. Nothing is written to a file.";

const ENABLE_WARNING =
  "Unrestricted mode is on: config denies no longer hold, and nothing prompts. Use it only inside an isolation boundary such as a container or VM.";

const BOTH_SCOPES: UnrestrictedScopeKind[] = ["own", "spawned"];

const COMMAND_ARGUMENTS = [
  {
    value: "on",
    label: "Turn unrestricted on",
    description:
      "Allow every tool call in this session and its in-process subagents",
  },
  {
    value: "off",
    label: "Turn unrestricted off",
    description: "Enforce the configured policy again",
  },
  {
    value: "status",
    label: "Show unrestricted",
    description: "Report which scopes are on and what set each",
  },
  {
    value: "help",
    label: "Show help",
    description: "Display command usage",
  },
] as const;

/** Parse the command's arguments into a request. */
export function parseUnrestrictedArgs(args: string): UnrestrictedRequest {
  const [verb = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
  switch (verb.toLowerCase()) {
    case "":
    case "status":
      return rest.length === 0 ? { kind: "status" } : { kind: "usage" };
    case "help":
      return { kind: "help" };
    case "on": {
      const scopes = parseScopes(rest);
      return scopes === undefined ? { kind: "usage" } : { kind: "on", scopes };
    }
    case "off": {
      const scopes = parseScopes(rest);
      if (scopes === undefined) return { kind: "usage" };
      return scopes.length === 1
        ? { kind: "off", scope: scopes[0] }
        : { kind: "off" };
    }
    default:
      return { kind: "usage" };
  }
}

/** No word, or `both`, names both scopes; one scope word names that scope. */
function parseScopes(
  words: readonly string[],
): UnrestrictedScopeKind[] | undefined {
  if (words.length === 0) return BOTH_SCOPES;
  if (words.length > 1) return undefined;
  switch (words[0].toLowerCase()) {
    case "both":
      return BOTH_SCOPES;
    case "own":
      return ["own"];
    case "spawned":
      return ["spawned"];
    default:
      return undefined;
  }
}

function getArgumentCompletions(
  argumentPrefix: string,
): Array<{ value: string; label: string; description: string }> | null {
  const normalized = argumentPrefix.trim().toLowerCase();
  if (normalized.includes(" ")) {
    return null;
  }
  const filtered = COMMAND_ARGUMENTS.filter((item) =>
    item.value.startsWith(normalized),
  );
  return filtered.length > 0 ? [...filtered] : null;
}

/** What the command drives: this node's unrestricted state. */
export interface UnrestrictedCommandController {
  mode: Pick<
    UnrestrictedMode,
    "enable" | "disable" | "describe" | "syncStatus"
  >;
}

/** The part of a command context the command uses: notify and the status bar. */
export interface UnrestrictedCommandContext {
  ui: Pick<ExtensionCommandContext["ui"], "notify" | "setStatus">;
}

/** Carry out one request against this node's state. */
export function handleUnrestrictedCommand(
  args: string,
  ctx: UnrestrictedCommandContext,
  controller: UnrestrictedCommandController,
): void {
  const request = parseUnrestrictedArgs(args);
  const { mode } = controller;
  switch (request.kind) {
    case "usage":
      ctx.ui.notify(USAGE_TEXT, "warning");
      return;
    case "help":
      ctx.ui.notify(USAGE_TEXT, "info");
      return;
    case "status":
      ctx.ui.notify(`unrestricted: ${mode.describe()}`, "info");
      return;
    case "on":
      for (const scope of request.scopes) {
        mode.enable(scope, "command");
      }
      break;
    case "off":
      mode.disable(request.scope);
      break;
  }
  mode.syncStatus(ctx);
  ctx.ui.notify(`unrestricted: ${mode.describe()}`, "info");
  if (request.kind === "on") {
    ctx.ui.notify(ENABLE_WARNING, "warning");
  }
}

/** Register `/permission-system:unrestricted`. */
export function registerUnrestrictedCommand(
  pi: Pick<ExtensionAPI, "registerCommand">,
  controller: UnrestrictedCommandController,
): void {
  pi.registerCommand(UNRESTRICTED_COMMAND, {
    description:
      "Allow every tool call, denies included, while still logging each one",
    getArgumentCompletions,
    handler: (args, ctx) => {
      handleUnrestrictedCommand(args, ctx, controller);
      return Promise.resolve();
    },
  });
}
