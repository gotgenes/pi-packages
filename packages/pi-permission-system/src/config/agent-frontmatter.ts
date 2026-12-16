import {
  normalizeFlatPermissionValue,
  type UnifiedConfigLoadResult,
} from "./config-loader";
import { extractFrontmatter, parseSimpleYamlMap } from "./yaml-frontmatter";

/**
 * An agent definition's `permission:` block, read from its frontmatter.
 *
 * The frontmatter carries keys other than `permission` (name, description,
 * model, …), so only the block is extracted, and its malformed entries are
 * dropped.
 */
export function parseAgentFrontmatter(
  markdown: string,
): UnifiedConfigLoadResult {
  const frontmatter = extractFrontmatter(markdown);
  if (!frontmatter) {
    return { config: {}, issues: [] };
  }
  const permission = normalizeFlatPermissionValue(
    parseSimpleYamlMap(frontmatter).permission,
  );
  return {
    config: permission === undefined ? {} : { permission },
    issues: [],
  };
}
