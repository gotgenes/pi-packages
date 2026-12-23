import { capabilitySurfaceForTool } from "#src/access-intent/path-surfaces";
import { getToolInputPath } from "#src/access-intent/tool-input-path";
import type { PathNormalizer } from "#src/path/path-normalizer";
import type { ScopedPermissionResolver } from "#src/policy/permission-resolver";
import { buildPathAskPayload } from "#src/presentation/path-ask-payload";
import type { ToolAccessExtractorLookup } from "#src/tool-input/tool-access-extractor-registry";
import type { GateDescriptor, GateResult } from "./descriptor";
import {
  accessFactsFromPath,
  buildPathGateLogContext,
  buildPathGatePromptDetails,
} from "./helpers";
import {
  coveredDeniesFact,
  PathSessionSuggester,
} from "./path-session-suggester";
import type { ToolCallContext } from "./types";

/** What else the path gate is handed, when the pipeline has it. */
interface PathGateOptions {
  /** Extractors other extensions registered for their tools' paths. */
  extractors?: ToolAccessExtractorLookup;
  /** The session's path-grant suggester; absent, one over `normalizer` alone. */
  suggester?: PathSessionSuggester;
}

/**
 * Build a pure descriptor for the cross-cutting path permission gate (tools).
 *
 * Returns `null` when the gate does not apply (tool is not path-bearing,
 * no extractable path, the `path` surface evaluates to `allow`, or no
 * explicit `path` rule matched — i.e. only the universal default fired).
 * Returns a `GateDescriptor` when the path matches a `deny` or `ask` rule.
 */
export function describePathGate(
  tcc: ToolCallContext,
  resolver: ScopedPermissionResolver,
  normalizer: PathNormalizer,
  {
    extractors,
    suggester = new PathSessionSuggester(normalizer),
  }: PathGateOptions = {},
): GateResult {
  const { path: filePath, source: pathSource } = getToolInputPath(
    tcc.toolName,
    tcc.input,
    extractors,
  );
  if (!filePath) return null;

  // The narrowest `path`-family surface this tool's identity proves. A tool
  // that proves nothing narrower emits the bare family name, which the
  // resolver folds over both directional members (ADR 0013 §10).
  const surface = capabilitySurfaceForTool("path", tcc.toolName);

  // Constraint: emit an access-path intent, so the resolver matches the lexical
  // aliases *and* the canonical (symlink-resolved) form, the same set
  // `external_directory` matches (#418, #486). Constraint: a built-in tool's
  // path is the file Pi's resolver opens, not the spelling the model typed.
  const accessPath = normalizer.forToolPath(tcc.toolName, filePath);
  const check = resolver.resolve({
    kind: "access-path",
    surface,
    path: accessPath,
    agentName: tcc.agentName ?? undefined,
  });

  if (check.state === "allow") return null;

  // No explicit path rule matched — only the universal default fired.
  // Skip the gate to preserve backward compatibility: configs without a
  // "path" key should not trigger path-level prompts (#58).
  if (check.matchedPattern === undefined) return null;

  const { approval, coveredDenies } = suggester.suggest([
    { surface, path: accessPath },
  ]);

  const payload = buildPathAskPayload({
    toolName: tcc.toolName,
    pathValue: filePath,
    resolvedPath: accessPath.resolvedAlias(),
    agentName: tcc.agentName,
    matchedPattern: check.matchedPattern,
    surface,
  });

  const descriptor: GateDescriptor = {
    surface,
    input: { path: filePath },
    payload,
    sessionApproval: approval,
    promptDetails: {
      ...buildPathGatePromptDetails(
        tcc,
        filePath,
        accessFactsFromPath(surface, accessPath),
      ),
      ...coveredDeniesFact(coveredDenies),
    },
    logContext: buildPathGateLogContext(tcc, filePath, pathSource),
    decision: {
      surface,
      value: filePath,
    },
    preCheck: check,
  };

  return descriptor;
}
