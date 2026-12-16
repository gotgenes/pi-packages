import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import {
  type Document,
  isAlias,
  isMap,
  isNode,
  isScalar,
  parseDocument,
  visit,
} from "yaml";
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
  const markers = yamlMarkersInPermissionBlock(markdown);
  if (markers.length > 0) {
    return {
      config: {},
      issues: markers.map(
        (marker) =>
          `Invalid config value at 'permission': ${marker} is not allowed; ` +
          "quote a key or value that starts with '!', '&', or '*'.",
      ),
    };
  }
  // An empty `permission:` key is YAML `null`, which the schema rejects: an
  // indentation slip that empties the block must not read as no rules.
  return validateUnifiedConfig({ permission: record.permission });
}

/**
 * Each YAML tag, anchor, and alias inside the `permission:` block, described.
 *
 * YAML strips these markers from the values it returns, so an unquoted
 * pattern starting with `!` or `&` vanishes and its action lands on the
 * surface itself (`bash: { !x: allow }` reads as `bash: allow`). The values
 * cannot show it, so the block's syntax tree is read for them.
 */
function yamlMarkersInPermissionBlock(markdown: string): string[] {
  const text = frontmatterText(markdown);
  if (text === null) return [];
  const document = parseDocument(text);
  // A root key spelled through an alias (`*k :`) that resolves to
  // `permission` is invisible to the tree lookup: it finds no node, or finds
  // a literal `permission` key the alias's block shadows in Pi's parse. Then
  // the block cannot be told apart, so every marker in the frontmatter
  // counts, and the alias key is always among them.
  const block = document.get("permission", true);
  const blockIsKnown =
    isNode(block) && !hasAliasKeySpellingPermission(document);
  const markers: string[] = [];
  visit(blockIsKnown ? block : document, {
    Node(_key, node) {
      if (isAlias(node)) {
        markers.push(`YAML alias '*${node.source}'`);
        return;
      }
      if (node.tag) markers.push(`YAML tag '${node.tag}'`);
      if (node.anchor) markers.push(`YAML anchor '&${node.anchor}'`);
    },
  });
  return markers;
}

function hasAliasKeySpellingPermission(document: Document): boolean {
  const root = document.contents;
  return (
    isMap(root) &&
    root.items.some(({ key }) => {
      if (!isAlias(key)) return false;
      const resolved = key.resolve(document);
      return isScalar(resolved) && resolved.value === "permission";
    })
  );
}

/**
 * The frontmatter's YAML text, delimited as `parseFrontmatter` delimits it
 * (a leading BOM stripped, line endings normalized, `---` to the next line
 * opening with `---`), or `null` when there is none.
 */
function frontmatterText(markdown: string): string | null {
  const normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!normalized.startsWith("---")) return null;
  const end = normalized.indexOf("\n---", 3);
  return end === -1 ? null : normalized.slice(4, end);
}
