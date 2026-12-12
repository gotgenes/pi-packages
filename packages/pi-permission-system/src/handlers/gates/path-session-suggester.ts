import type { AccessPath } from "#src/access-intent/access-path";
import type { PathNormalizer } from "#src/path/path-normalizer";
import { SessionApproval } from "#src/session/session-approval";

/** One accessed path and the surface its session grant is proven on. */
export interface PathGrantRequest {
  readonly surface: string;
  readonly path: AccessPath;
}

/** The session grant a path ask offers. */
export interface PathSessionSuggestion {
  readonly approval: SessionApproval;
}

/**
 * Suggests the session grant for the paths a gate asked about.
 *
 * Every path-family gate asks this one collaborator, so a grant's derivation
 * has one home: the patterns come from the normalizer, which owns the
 * session's `PathFlavor` (#655), and each is recorded on the surface its own
 * request proved (#810).
 */
export class PathSessionSuggester {
  constructor(
    private readonly normalizer: Pick<PathNormalizer, "approvalPatternsFor">,
  ) {}

  /** One grant per approval pattern of each request, on that request's surface. */
  suggest(requests: readonly PathGrantRequest[]): PathSessionSuggestion {
    return {
      approval: SessionApproval.forGrants(
        requests.flatMap(({ surface, path }) =>
          this.normalizer
            .approvalPatternsFor(path)
            .map((pattern) => ({ surface, pattern })),
        ),
      ),
    };
  }
}
