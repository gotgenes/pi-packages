import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { toRecord } from "#src/value-guards";
import {
  type UnifiedConfigLoadResult,
  unreadableConfig,
  validateUnifiedConfig,
} from "./config-loader";

/**
 * An agent definition's `permission:` block, validated as a config file's
 * `permission` object is, with the same per-issue messages.
 *
 * The frontmatter is YAML, parsed as pi-subagents parses the same file, so a
 * frontmatter that is not valid YAML is a read failure. Its other keys (name,
 * description, model, …) are not read: only the block is handed to the
 * config schema, so the rest of the document stays free-form.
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
  const record = toRecord(frontmatter);
  if (!Object.hasOwn(record, "permission")) {
    return { config: {}, issues: [] };
  }
  // An empty `permission:` key is YAML `null`, which the schema rejects: an
  // indentation slip that empties the block must not read as no rules.
  return validateUnifiedConfig({ permission: record.permission });
}
