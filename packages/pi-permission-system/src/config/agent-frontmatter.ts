import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { toRecord } from "#src/value-guards";
import {
  normalizeFlatPermissionValue,
  type UnifiedConfigLoadResult,
  unreadableConfig,
} from "./config-loader";

/**
 * An agent definition's `permission:` block, read from its frontmatter.
 *
 * The frontmatter is YAML, parsed as pi-subagents parses the same file, so a
 * frontmatter that is not valid YAML is a read failure. It carries keys other
 * than `permission` (name, description, model, …), so only the block is
 * extracted, and its malformed entries are dropped.
 */
export function parseAgentFrontmatter(
  markdown: string,
): UnifiedConfigLoadResult {
  let frontmatter: unknown;
  try {
    ({ frontmatter } = parseFrontmatter(markdown));
  } catch (error) {
    return unreadableConfig(error);
  }
  // A scalar or list root holds no keys, so no `permission` block.
  const permission = normalizeFlatPermissionValue(
    toRecord(frontmatter).permission,
  );
  return {
    config: permission === undefined ? {} : { permission },
    issues: [],
  };
}
