import { surfaceFamilyMembers } from "#src/access-intent/path-surfaces";
import {
  isPiMcpToolName,
  PI_MCP_TOOL_PREFIX,
} from "#src/access-intent/tool-kind";
import type { FlatPermissionConfig } from "#src/types";
import { isDenyWithReason, isPermissionState } from "#src/types";
import type { Rule, Ruleset } from "./rule";

/**
 * A surface's value in a flat permission config: a catch-all or a pattern map.
 * `NonNullable` because the four named directional properties are optional.
 */
type SurfaceValue = NonNullable<FlatPermissionConfig[string]>;

/** One surface and what a policy file says about it. */
export type SurfaceEntry = readonly [surface: string, value: SurfaceValue];

/**
 * One scope's flat permission object as surface entries, with the bare `path`
 * and `external_directory` sugar keys replaced by their directional members
 * (ADR 0013 §4).
 *
 * After expansion **no rule lives on a bare family surface at all** — that is
 * what makes `PermissionResolver`'s family fold the read path.
 *
 * Constraint: see constraints.md, "No rule sits on a bare path family".
 *
 * Constraint: the intra-surface order is normative. A directional surface the
 * file writes both ways has two entries, the sugar-derived one first and the
 * explicit one right after it, whatever the keys' textual order in the file, so
 * a config and its key-order-swapped twin mean the same thing. Both sit where
 * the first of the two keys was written, since a wildcard surface between them
 * (`path_*`) is decided by textual order.
 *
 * Constraint: a pattern both entries define stays in both; composition drops the
 * redefined one. See constraints.md, "A suspended rule redefines nothing".
 *
 * Called per scope at load, before composition — so each rule it yields is
 * attributed to the scope that wrote it.
 */
export function expandDirectionalSugar(
  permission: FlatPermissionConfig,
): SurfaceEntry[] {
  const valuesBySurface = new Map<string, SurfaceValue[]>();
  const valuesOf = (surface: string): SurfaceValue[] => {
    const values = valuesBySurface.get(surface) ?? [];
    valuesBySurface.set(surface, values);
    return values;
  };
  for (const [surface, value] of Object.entries(permission)) {
    // A key present with an explicit `undefined` value carries no rules.
    // `Object.entries` resolves to the catchall's non-optional value type, so
    // the type cannot see this case even though a named optional surface
    // admits it; dropping the guard expands `{ path: undefined }` into two
    // empty directional surfaces. Pinned in `normalize.test.ts`.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime-reachable; see above
    if (value === undefined) continue;
    const members = surfaceFamilyMembers(surface);
    if (members === null) {
      valuesOf(surface).push(value);
      continue;
    }
    for (const member of members) {
      valuesOf(member).unshift(value);
    }
  }
  return [...valuesBySurface].flatMap(([surface, values]) =>
    values.map((value): SurfaceEntry => [surface, value]),
  );
}

/**
 * Convert a policy file's surface entries into rule bodies, which the caller
 * stamps with the provenance only it knows.
 *
 * A string value is shorthand for `{ "*": action }`. An object value maps
 * patterns to actions.
 * A pattern value may be a PermissionState string or a `DenyWithReason`
 * object (`{ action: "deny", reason?: string }`).
 * Invalid action values are silently skipped.
 *
 * The universal fallback surface `"*"` is included if present — callers
 * that use `"*"` only for `synthesizeDefaults()` should strip it before
 * calling this function.
 */
export function normalizeFlatConfig(
  entries: readonly SurfaceEntry[],
): Omit<Rule, "origin" | "layer">[] {
  const rules: Omit<Rule, "origin" | "layer">[] = [];
  for (const [surface, value] of entries) {
    if (typeof value === "string") {
      if (isPermissionState(value)) {
        rules.push({ surface, pattern: "*", action: value });
      }
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive null check; value type does not include null but runtime JSON may
    } else if (typeof value === "object" && value !== null) {
      for (const [pattern, action] of Object.entries(value)) {
        if (isDenyWithReason(action)) {
          rules.push({
            surface,
            pattern,
            action: "deny",
            reason: action.reason,
          });
        } else if (isPermissionState(action)) {
          rules.push({ surface, pattern, action });
        }
      }
    }
  }
  return rules;
}

/** The rules with relocated copies appended, and the keys that were copied. */
export interface McpToolKeyRelocation {
  rules: Ruleset;
  /** Each relocated surface key, in rule order. */
  relocatedKeys: string[];
}

/**
 * Copy the catch-all rule of every top-level key that can name a Pi MCP tool
 * onto the `mcp` surface, with the key as its pattern.
 *
 * A Pi MCP tool (`mcp__<server>__<tool>`) once resolved on its own name, so a
 * top-level key naming it (or a surface wildcard such as `mcp__srv__*`) was the
 * only rule that reached it. The tool now resolves on `mcp`, where its full
 * name is one of its candidates, so the same key is the same rule there.
 *
 * Constraint: the copies are appended after every other rule, in their original
 * order. The key was the only rule that applied to the tool before, so it keeps
 * the final say over the `mcp` rules that newly reach it.
 *
 * Constraint: the original rule stays where it was, because a key such as
 * `mcp__*` also matches tools that still resolve on their own name
 * (`mcp__foo`), and moving it would drop them. A key that can name no Pi MCP
 * tool (`mcp__foo`) is not copied, and a non-`*` pattern under any key never
 * matched (a tool surface is evaluated with `*`).
 */
export function relocateMcpToolKeyRules(rules: Ruleset): McpToolKeyRelocation {
  const relocated = rules.flatMap((rule) => mcpSurfaceCopyOf(rule) ?? []);
  return {
    rules: [...rules, ...relocated],
    relocatedKeys: relocated.map((rule) => rule.pattern),
  };
}

/**
 * The copy {@link relocateMcpToolKeyRules} makes of `rule` on the `mcp`
 * surface, or `null` for a rule it does not copy.
 */
export function mcpSurfaceCopyOf(rule: Rule): Rule | null {
  if (rule.pattern !== "*" || !canNamePiMcpTool(rule.surface)) return null;
  return { ...rule, surface: "mcp", pattern: rule.surface };
}

/**
 * Whether a top-level surface key can match a Pi MCP tool name: the name
 * itself, or an `mcp__`-prefixed wildcard.
 */
function canNamePiMcpTool(surfaceKey: string): boolean {
  if (isPiMcpToolName(surfaceKey)) return true;
  return surfaceKey.startsWith(PI_MCP_TOOL_PREFIX) && /[*?]/.test(surfaceKey);
}
