import { isDeepStrictEqual } from "node:util";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { isAlias, isNode, parseDocument, visit } from "yaml";
import { isPlainRecord, toRecord } from "#src/value-guards";
import {
  type UnifiedConfigLoadResult,
  unreadableConfig,
  validateUnifiedConfig,
} from "./config-loader";

/**
 * An agent definition's `permission:` block, validated as a config file's
 * `permission` object is, with the same per-issue messages.
 *
 * The frontmatter is YAML, parsed as pi-subagents parses the same file.
 * Constraint: a frontmatter that is not valid YAML is a read failure, and so is
 * one that opens with `---` and never closes: Pi would read it as no
 * frontmatter, and its rules as none. Constraint: its other keys (name,
 * description, model, …) are not read; only the block is handed to the config
 * schema, so the rest of the document stays free-form.
 */
export function parseAgentFrontmatter(
  markdown: string,
): UnifiedConfigLoadResult {
  const block = delimitFrontmatter(markdown);
  if (block.kind === "unclosed") {
    return unreadableConfig(
      "the frontmatter opened with '---' has no closing '---'",
    );
  }
  if (block.kind === "none") return { config: {}, issues: [] };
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
  const markers = yamlMarkersInPermissionBlock(block.yaml, record.permission);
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
  // Constraint: an own `permission` key is validated whatever its value. An
  // empty `permission:` key is YAML `null`, which the schema rejects: an
  // indentation slip that empties the block must not read as no rules.
  return validateUnifiedConfig({ permission: record.permission });
}

/**
 * Each YAML tag, anchor, and alias inside the `permission:` block, described.
 *
 * Constraint: any one of them is an issue, found in the block's syntax tree.
 * YAML strips these markers from the values it returns, so an unquoted pattern
 * starting with `!` or `&` vanishes and its action lands on the surface itself
 * (`bash: { !x: allow }` reads as `bash: allow`), and the values cannot show
 * it.
 *
 * Constraint: the `yaml` package is pinned to the exact version Pi depends on,
 * so the tree read here and the value Pi's parse returned come from one parser.
 *
 * `yaml` is the frontmatter's text, and `permission` is the value Pi's parse
 * returned for the block. Constraint: the tree's `permission` node is read only
 * when it holds that value. A key spelled another way (an alias `*k :`, a
 * `!!binary` key) can resolve to `permission` and shadow the literal key, or
 * stand in for a missing one, so when the found node is not the block Pi
 * returned, or there is none, every marker in the frontmatter counts. The key
 * that shadowed it is itself one.
 */
function yamlMarkersInPermissionBlock(
  yaml: string,
  permission: unknown,
): string[] {
  const document = parseDocument(yaml);
  const block = document.get("permission", true);
  const isReturnedBlock =
    isNode(block) && isSamePolicy(block.toJS(document), permission);
  const markers: string[] = [];
  visit(isReturnedBlock ? block : document, {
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

/**
 * Whether two parsed blocks are the same policy. Constraint: equal values, and
 * every map's keys in the same order, since the last matching pattern wins and
 * `isDeepStrictEqual` ignores key order.
 */
function isSamePolicy(left: unknown, right: unknown): boolean {
  return isDeepStrictEqual(left, right) && haveSameKeyOrder(left, right);
}

function haveSameKeyOrder(left: unknown, right: unknown): boolean {
  if (!isPlainRecord(left) || !isPlainRecord(right)) return true;
  const keys = Object.keys(left);
  return (
    isDeepStrictEqual(keys, Object.keys(right)) &&
    keys.every((key) => haveSameKeyOrder(left[key], right[key]))
  );
}

/** An agent definition's frontmatter, delimited as Pi's `parseFrontmatter` delimits it. */
type DelimitedFrontmatter =
  /** The text does not open with `---`. */
  | { kind: "none" }
  /** It opens with `---`, and no later line opens with `---`. */
  | { kind: "unclosed" }
  /** `yaml` is the text between the two delimiters. */
  | { kind: "closed"; yaml: string };

/**
 * The frontmatter. Constraint: delimited as `parseFrontmatter` delimits it (a
 * leading BOM stripped, line endings normalized, `---` to the next line opening
 * with `---`), or the syntax tree is read over other text than Pi parsed.
 */
function delimitFrontmatter(markdown: string): DelimitedFrontmatter {
  const normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!normalized.startsWith("---")) return { kind: "none" };
  const end = normalized.indexOf("\n---", 3);
  if (end === -1) return { kind: "unclosed" };
  return { kind: "closed", yaml: normalized.slice(4, end) };
}
