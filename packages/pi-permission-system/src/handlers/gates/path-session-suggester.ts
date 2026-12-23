import type { AccessPath } from "#src/access-intent/access-path";
import { surfaceFamilyOf } from "#src/access-intent/path-surfaces";
import type { PathNormalizer } from "#src/path/path-normalizer";
import type { DenyCoverage } from "#src/policy/permission-resolver";
import type {
  ApprovalGrant,
  CoveredDeniesByWidth,
} from "#src/session/approval-grant";
import { SessionApproval } from "#src/session/session-approval";

/** One accessed path and the surface its session grant is proven on. */
export interface PathGrantRequest {
  readonly surface: string;
  readonly path: AccessPath;
}

/** The session grant a path ask offers, and the config denies it would cover. */
export interface PathSessionSuggestion {
  readonly approval: SessionApproval;
  /** Per width, the config denies its directory grant would cover. */
  readonly coveredDenies: CoveredDeniesByWidth;
}

/**
 * Suggests the session grant for the paths a gate asked about, deny-aware
 * (ADR 0016 §7).
 *
 * Constraint: every path-family gate asks this one collaborator, so a grant's
 * derivation has one home. The patterns come from the normalizer, which owns
 * the session's `PathFlavor` (#655). Constraint: each is recorded on the
 * surface its own request proved (#810).
 *
 * Constraint: a path whose directory grant would cover a config deny on its
 * surface is granted exactly instead, and the deny is reported so the label can
 * name it. The deny outranks the session layer either way; this only keeps the
 * offered grant from claiming a reach it does not have. Without `denyCoverage`
 * nothing is reported covered.
 */
export class PathSessionSuggester {
  constructor(
    private readonly normalizer: Pick<
      PathNormalizer,
      "approvalPatternsFor" | "approvalPatternSpellings"
    >,
    private readonly denyCoverage?: DenyCoverage,
    private readonly agentName?: string,
  ) {}

  /**
   * One grant per pattern of each request, on that request's surface: its
   * directory scope, or the exact path when that scope covers a deny.
   *
   * Each width's denies are those the broad scope covers on that width's
   * surface: the proven surface explains why the default went exact, and the
   * bare family names what the both-directions grant reaches. The widened
   * grant keeps the final patterns, since widening changes the surface and
   * never the pattern.
   */
  suggest(requests: readonly PathGrantRequest[]): PathSessionSuggestion {
    const choices = requests.map((request) => this.choose(request));
    return {
      approval: SessionApproval.forGrants(
        choices.flatMap((choice) => choice.grants),
      ),
      coveredDenies: {
        proven: distinct(choices.flatMap((choice) => choice.proven)),
        family: distinct(choices.flatMap((choice) => choice.family)),
      },
    };
  }

  /** One request's grants, and the denies its directory scope would cover. */
  private choose({ surface, path }: PathGrantRequest): {
    grants: ApprovalGrant[];
    proven: readonly string[];
    family: readonly string[];
  } {
    const broad = this.normalizer.approvalPatternsFor(path);
    const proven = this.coveredBy(surface, broad);
    const familySurface = surfaceFamilyOf(surface);
    const family =
      familySurface === surface ? proven : this.coveredBy(familySurface, broad);
    const patterns = proven.length > 0 ? [path.value()] : broad;
    return {
      grants: patterns.map((pattern) => ({ surface, pattern })),
      proven,
      family,
    };
  }

  /** The config denies on `surface` any of `patterns` would cover. */
  private coveredBy(
    surface: string,
    patterns: readonly string[],
  ): readonly string[] {
    const { denyCoverage } = this;
    if (!denyCoverage) return [];
    return distinct(
      patterns.flatMap((pattern) =>
        denyCoverage.denyPatternsCoveredBy(
          surface,
          this.normalizer.approvalPatternSpellings(pattern),
          this.agentName,
        ),
      ),
    );
  }
}

/**
 * The covered denies as a prompt-details fact. Constraint: absent when no width
 * covers any, so an ask with nothing to name keeps its exact shape.
 */
export function coveredDeniesFact(coveredDenies: CoveredDeniesByWidth): {
  coveredDenies?: CoveredDeniesByWidth;
} {
  return coveredDenies.proven.length === 0 && coveredDenies.family.length === 0
    ? {}
    : { coveredDenies };
}

/** Each value once, in first-seen order. */
function distinct(values: readonly string[]): string[] {
  return [...new Set(values)];
}
