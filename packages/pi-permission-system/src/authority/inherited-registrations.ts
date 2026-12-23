/**
 * inherited-registrations.ts — Complete a child node's fact-shaping lookups
 * from its ancestors in the same process.
 *
 * Registrations are node-local (ADR 0012 decision 1): an extractor or formatter
 * lands in the registry of the node whose extension registered it. That is
 * unchanged here. What this module adds is the decision's fact-shaping clause —
 * a **lookup** may cross an in-process node boundary, because an extractor
 * produces a path and a formatter produces display text, and neither decides
 * anything.
 *
 * The gap it closes is the split-provider condition (#793). Excluding a package
 * from child sessions normally removes its tools and their extractors together,
 * so nothing is weakened. But when package A registers a tool whose path lives
 * under a non-standard key and package B registers the extractor for it,
 * excluding B alone leaves the child with the tool and no way to see its path:
 * the `path` and `external_directory` gates never run for that call, and the
 * parent's own gating is unaffected, so the weakening is visible nowhere.
 *
 * Why this direction is safe, and why it stops here:
 *
 * - It is monotone. Without an extractor the gate does not run at all, so
 *   resolving one can only add a check, and the four path layers compose
 *   most-restrictive-wins — an inherited extractor can never loosen a decision.
 * - It carries no authority. Constraint: there is **no** equivalent for the
 *   authorizer registry, because live authority converges at the adjudicating
 *   node (ADR 0007 §7): a link returns a verdict, and inheriting one would run
 *   authority an operator's own `excludedExtensionPackages` removed.
 *
 * In-process only, by construction: an out-of-process child shares no
 * `globalThis`, so it reaches no ancestor service, and an extractor is a
 * closure that cannot be serialized to one.
 *
 * The walk is transitive (`AncestorNodes`, `ancestor-nodes.ts`): an exclusion
 * applies to every descendant equally, so in a nested spawn the grandchild's
 * own parent is missing the same registration it is.
 */

import type { PermissionsService } from "#src/service";
import type {
  ResolvedToolAccessExtractor,
  ToolAccessExtractorLookup,
} from "#src/tool-input/tool-access-extractor-registry";
import type {
  ToolInputFormatter,
  ToolInputFormatterLookup,
} from "#src/tool-input/tool-input-formatter-registry";
import type { AncestorNodes } from "./ancestor-nodes";

/**
 * An extractor lookup that falls back to this node's ancestors.
 *
 * Constraint: the local registry always wins, here and in the formatter lookup
 * below, so a child that registers its own extractor for a tool keeps it, and
 * the fallback is consulted only on a miss.
 */
export class InheritingToolAccessExtractorLookup
  implements ToolAccessExtractorLookup
{
  constructor(
    private readonly local: ToolAccessExtractorLookup,
    private readonly ancestors: AncestorNodes<PermissionsService>,
  ) {}

  resolve(toolName: string): ResolvedToolAccessExtractor | undefined {
    const own = this.local.resolve(toolName);
    if (own) {
      return own;
    }
    const inherited = this.ancestors.findFirst((service) =>
      service.getToolAccessExtractor(toolName),
    );
    return inherited
      ? { extractor: inherited, origin: "inherited" }
      : undefined;
  }
}

/**
 * A formatter lookup that falls back to this node's ancestors.
 *
 * Unlike the extractor above it reports no origin, because its consumer records
 * none: a formatter's effect is the rendered preview itself, and the child
 * builds that preview and forwards it to whichever node renders the ask.
 */
export class InheritingToolInputFormatterLookup
  implements ToolInputFormatterLookup
{
  constructor(
    private readonly local: ToolInputFormatterLookup,
    private readonly ancestors: AncestorNodes<PermissionsService>,
  ) {}

  get(toolName: string): ToolInputFormatter | undefined {
    return (
      this.local.get(toolName) ??
      this.ancestors.findFirst((service) =>
        service.getToolInputFormatter(toolName),
      )
    );
  }
}
