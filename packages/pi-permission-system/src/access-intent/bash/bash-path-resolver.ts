import type { AccessPath } from "#src/access-intent/access-path";
import {
  mergeTokenEffects,
  type TokenEffect,
  UNPROVEN_EFFECT,
} from "#src/access-intent/effect";
import { normalizePathPolicyLiteral } from "#src/access-intent/path-normalization";
import {
  type DeclaredCommandEffects,
  NO_DECLARED_COMMAND_EFFECTS,
} from "#src/config/command-effects-config";
import type { PathNormalizer } from "#src/path/path-normalizer";
import { isSafeSystemPath } from "#src/path/safe-system-paths";
import type { ArgumentSpeller } from "./command-enumeration";
import { timedSubshellOf } from "./nested-execution";
import { SKIP_SUBTREE_TYPES, type WordReader } from "./node-text";
import type { TSNode } from "./parser";
import { REDIRECT_NODE_TYPES } from "./redirect-analysis";
import {
  classifyBareTokenCandidate,
  classifyTokenAsPathCandidate,
  classifyTokenAsRuleCandidate,
} from "./token-classification";
import {
  COMMAND_PREFIX_TYPES,
  collectCommandTokens,
  collectPathCandidateTokens,
  collectRedirectTokens,
  extractCommandName,
  type PathToken,
  type SourceSpan,
  type TokenRole,
} from "./token-collection";

// ── Internal types ───────────────────────────────────────────────────────────

/**
 * The working directory in force where a path candidate appears.
 *
 * A `known` base carries an `offset` to be joined with `cwd` at resolution
 * time: a relative-or-absolute path string built by folding the targets of
 * current-shell `cd` commands (`""` = `cwd`); an absolute offset (from
 * `cd /abs`, `cd ~/x`, or a bare `cd`) ignores `cwd` at resolution time.
 * An `unknown` base marks a `cd` target the source does not settle
 * (`cd "$DIR"`, `cd $(…)`, `cd -`, `cd ~user`, `cd ~/a*`) that made the
 * effective directory unresolvable.
 */
type EffectiveBase =
  | { readonly kind: "known"; readonly offset: string }
  | { readonly kind: "unknown" };

/**
 * A collected {@link PathToken} — its text, the effect its position proved,
 * the role its collector gave it, and its source span when it is a whole
 * argument — paired with the effective working directory projected onto the
 * point in the command stream where it appears.
 */
interface PathCandidate extends PathToken {
  readonly base: EffectiveBase;
}

/** The walk of one parsed tree: what it collects, and what it may read. */
interface PathWalk {
  readonly candidates: PathCandidate[];
  /**
   * The text the tree's spans index into, or `undefined` for a salvaged
   * region, whose spans index its own re-parse.
   *
   * Constraint: a salvaged region has no source to check, so only a literal
   * `cd` target folds there.
   */
  readonly source: SourceText | undefined;
}

/** A promoted bare token and its resolved path, before an effect is attached. */
interface ProbedToken {
  readonly token: string;
  readonly path: AccessPath;
}

// ── Public output types ──────────────────────────────────────────────────────

export interface BashPathRuleCandidate {
  /** Raw path-like token shown in prompts, logs, and session approvals. */
  readonly token: string;
  /** The path's lexical and canonical forms for permission policy matching. */
  readonly path: AccessPath;
  /** The attributed effect that routes the token to a directional surface. */
  readonly effect: TokenEffect;
}

/** A path resolving outside the working directory, with its attributed effect. */
export interface BashExternalPath {
  readonly path: AccessPath;
  readonly effect: TokenEffect;
  /**
   * Present when `path` is not where the command reaches.
   *
   * Constraint: no filesystem fact may be read from a path that carries this.
   *
   * It is `unknown-base` for a token relative to a working directory the parse
   * could not determine (after a non-literal `cd`), which is resolved against
   * the session cwd for display and matching only, and `not-verbatim` for any
   * other token not spelled as the absolute path it names (a relative spelling,
   * a `.` or `..` segment, or a glob, brace, parameter or command substitution,
   * or escape the shell rewrites at run time).
   */
  readonly unlocated?: Unlocated;
}

/**
 * The filesystem paths a bash program references, resolved against the working
 * directory and platform — the two typed slices {@link BashProgram} exposes.
 */
export interface ResolvedBashPaths {
  /** Deduplicated accesses resolving outside the working directory (#418). */
  readonly externalAccesses: readonly BashExternalPath[];
  /** Every path-rule token paired with its cd-aware policy values (#393). */
  readonly ruleCandidates: readonly BashPathRuleCandidate[];
  /**
   * The absolute spelling of each primary-tree argument node a rule candidate
   * resolved to an absolute path, for the command enumerator to spell a unit
   * with (#910). See {@link BashPathResolver.resolve} for what is left out.
   */
  readonly argumentSpellings: ArgumentSpeller;
}

// ── Walk-time constants ──────────────────────────────────────────────────────

/** The working directory in force at the start of a program (`cwd`). */
const CWD_BASE: EffectiveBase = { kind: "known", offset: "" };

/** The effective directory after a `cd` whose target the source does not settle. */
const UNKNOWN_BASE: EffectiveBase = { kind: "unknown" };

/**
 * Resolves the filesystem paths a parsed bash program references.
 *
 * Holds a {@link PathNormalizer} (platform + cwd baked in) as its primary
 * collaborator.
 *
 * Constraint: all platform/cwd-dependent questions are answered through it —
 * `cd`-base folding (`isAbsolute`/`joinBase`), per-candidate resolution
 * (`forPath`/`forLiteral`/`resolveBase`), and the outside-cwd boundary decision
 * — so no walk step re-reads the platform or threads the cwd.
 *
 * A bare token that fails both shape gates is admitted when the normalizer's
 * existence probe says it names a real filesystem entry (ADR 0009, #645). A
 * redirect's own target needs neither: its collector proved it names a file, so
 * its `redirect-destination` role admits it whether or not the file exists yet
 * (#609).
 *
 * Constraint: the resolver consults no ruleset. Candidacy is a syntax and
 * filesystem question, and the policy decision belongs to the gates downstream
 * (ADR 0009).
 *
 * Tell-don't-ask: callers hand it a parsed tree and receive the resolved
 * {@link ResolvedBashPaths} slices in one {@link resolve} call; the AST walk,
 * the `cd`-folding state, and the intermediate path candidates stay private.
 * One instance per parse ({@link BashProgram.parse} constructs it with the
 * session normalizer).
 */
export class BashPathResolver {
  constructor(
    private readonly normalizer: PathNormalizer,
    private readonly words: WordReader,
    private readonly workdir?: string,
    private readonly declared: DeclaredCommandEffects = NO_DECLARED_COMMAND_EFFECTS,
  ) {}

  /**
   * Resolve a parsed bash program's path references into its external-path and
   * rule-candidate slices, walking the AST exactly once.
   *
   * Constraint: when a `workdir` is set (an aliased shell tool's working
   * directory, #574), it seeds the initial effective base — as if the program were prefixed with
   * `cd <workdir>` — so relative tokens resolve against it, and the `workdir`
   * itself is added to the external paths when it resolves outside the cwd.
   *
   * Constraint: containment is always measured against the session cwd baked
   * into the normalizer, so a `workdir` outside the cwd does not widen the
   * sandbox.
   *
   * `salvagedRoots` are regions the primary parse could not resolve, re-parsed
   * cleanly on their own (`unresolved-salvage.ts`, #875). Their candidates are
   * collected into the same array before projection runs, so a path both a
   * salvaged region and the primary parse name folds to one entry rather than
   * showing twice in the prompt.
   *
   * Constraint: each is walked under the **unknown** base. A fragment carries
   * no record of the `cd` in force where it sat, and resolving `cat rel.txt`
   * against the session cwd after `cd /outside` would name a different file
   * than the one that runs — a rule for that other path could then allow this
   * access. #393's unknown base declines the claim instead, keeping an absolute
   * token literal-only and unconditionally external while a relative one is not
   * projected at all.
   *
   * Constraint: a token spelled from a `HOME` the program rebinds leaves both
   * slices before projection. Path normalization would otherwise expand its
   * `~`/`$HOME` prefix to the startup home, naming a directory the shell never
   * touches.
   *
   * The argument spellings come from the same projection as the rule
   * candidates, keyed by the source span of a whole-argument token.
   *
   * Constraint: a salvaged fragment's tokens carry no span and so are never
   * spelled, because its indices are its own re-parse's and would collide with
   * the primary tree's.
   *
   * `source` is the whole command the primary tree was parsed from, not the
   * root node's text, which drops trailing whitespace a word boundary may sit
   * on; spans index into it.
   */
  resolve(
    rootNode: TSNode,
    salvagedRoots: readonly TSNode[],
    source: string,
  ): ResolvedBashPaths {
    const initialBase =
      this.workdir === undefined
        ? CWD_BASE
        : this.deriveBaseFromCdTarget(CWD_BASE, this.workdir);
    const text = new SourceText(source);
    const collected = this.collectPathCandidates(rootNode, initialBase, text);
    for (const salvaged of salvagedRoots) {
      const fragment = this.collectPathCandidates(
        salvaged,
        UNKNOWN_BASE,
        undefined,
      );
      collected.push(...fragment.map(withoutSpan));
    }
    const candidates = collected.filter(
      ({ token }) => !this.words.spellsReboundHome(token),
    );
    const { ruleCandidates, argumentSpellings } =
      this.projectRuleCandidates(candidates);
    return {
      externalAccesses: this.withWorkdirExternal(
        this.projectExternalPaths(candidates, text),
      ),
      ruleCandidates,
      argumentSpellings,
    };
  }

  /**
   * Prepend the `workdir`'s own {@link AccessPath} to the external paths when it
   * resolves outside the cwd. A real `cd /etc` flags `/etc` via its argument
   * token; the seeded base carries no such token, so it is added explicitly and
   * deduplicated against the command's own external tokens (#574).
   *
   * Constraint: it carries {@link UNPROVEN_EFFECT}, since no command word was
   * observed for it and no redirect proved it. When the command's own tokens
   * already named it, the token's attribution stands — an implicit base is not
   * evidence against a proof.
   */
  private withWorkdirExternal(
    tokenExternals: readonly BashExternalPath[],
  ): BashExternalPath[] {
    if (this.workdir === undefined) return [...tokenExternals];
    const wdPath = this.normalizer.forBashToken(this.workdir);
    const canonical = wdPath.boundaryValue();
    const isExternal = canonical
      ? this.normalizer.isBoundaryOutsideWorkingDirectory(canonical)
      : true;
    if (!isExternal) return [...tokenExternals];
    const key = canonical || wdPath.value();
    const alreadyPresent = tokenExternals.some(
      ({ path }) => (path.boundaryValue() || path.value()) === key,
    );
    return alreadyPresent
      ? [...tokenExternals]
      : [{ path: wdPath, effect: UNPROVEN_EFFECT }, ...tokenExternals];
  }

  // ── AST walk — collect PathCandidates ──────────────────────────────────

  /**
   * Walk the AST once, collecting every path-candidate token tagged with the
   * effective working directory projected onto its position.
   *
   * The effective directory is stateful: it starts at `cwd` and each
   * current-shell `cd` (joined by `&&`, `||`, `;`, or a newline) folds into it
   * for subsequent commands, as {@link foldCd} describes.
   * A `cd` inside a pipeline or a backgrounded command runs in a subshell and
   * does not update the running directory; subshell and brace-group interiors
   * inherit the enclosing base without folding their own `cd`s (a conservative
   * first tier).
   * A subshell timed by `time`, which the grammar reads as the argument of a
   * command named `time`, is walked as a bare subshell is.
   */
  private collectPathCandidates(
    rootNode: TSNode,
    initialBase: EffectiveBase,
    source: SourceText | undefined,
  ): PathCandidate[] {
    const walk: PathWalk = { candidates: [], source };
    this.walkForCandidates(rootNode, initialBase, walk);
    return walk.candidates;
  }

  /**
   * Collect a single node's candidates tagged with `base`, returning the
   * effective base in force *after* the node (the input base unless the node is
   * a current-shell `cd` that moves the running directory).
   */
  private walkForCandidates(
    node: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): EffectiveBase {
    switch (node.type) {
      case "program":
      case "list":
        return this.walkCurrentShellSequence(node, base, walk);
      case "redirected_statement":
        return this.walkRedirectedStatement(node, base, walk);
      case "command": {
        const timed = timedSubshellOf(node);
        if (timed !== null) {
          return this.walkTimedSubshell(node, timed, base, walk);
        }
        tagTokens(
          collectCommandTokens(node, this.words, this.declared),
          base,
          walk,
        );
        return this.foldCd(node, base, walk);
      }
      case "pipeline":
        // tree-sitter-bash mis-groups a redirect-bearing `&&`/`;` list as the
        // first stage of a pipeline (`cd a && pnpm x 2>&1 | tail` parses as
        // `(cd a && pnpm x 2>&1) | tail`), burying a current-shell `cd` inside
        // a node the `default` case treats as non-folding. Recover bash operator
        // precedence (`|` binds tighter than `&&`/`||`/`;`): fold the first
        // stage's leading current-shell commands while keeping its terminal
        // command and every downstream stage as non-folding subshells (#454).
        return this.walkPipeline(node, base, walk);
      case "subshell":
        // A subshell runs in a child shell: its interior `cd`s fold within the
        // subshell but reset on exit, so the folded base is discarded.
        this.walkCurrentShellSequence(node, base, walk);
        return base;
      case "compound_statement":
        // A `{ … }` brace group runs in the current shell, so its `cd`s persist
        // to following commands — thread and return the folded base.
        return this.walkCurrentShellSequence(node, base, walk);
      default:
        // Pipelines, control-flow bodies, redirect targets, and command/process
        // substitution interiors: collect every candidate in the subtree tagged
        // with the enclosing base and do not fold their internal `cd`s, so a
        // path after one is resolved against the wrong directory (#1181).
        tagTokens(
          collectPathCandidateTokens(node, this.words, this.declared),
          base,
          walk,
        );
        return base;
    }
  }

  /**
   * Walk `time ( … )`, returning the base in force after it, which is `base`.
   *
   * The subshell is walked as a subshell, so its `cd`s fold for the commands
   * after them inside it and reset on exit. Every other named child but the
   * `time` name, such as a redirect the command hosts (`2>err time ( … )`),
   * is collected against `base`.
   *
   * Constraint: see constraints.md, "Both bash surfaces recognize a timed subshell".
   */
  private walkTimedSubshell(
    command: TSNode,
    subshell: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): EffectiveBase {
    for (let i = 0; i < command.childCount; i++) {
      const child = command.child(i);
      if (!child?.isNamed || child.type === "command_name") continue;
      if (child.startIndex === subshell.startIndex) continue;
      tagTokens(
        collectPathCandidateTokens(child, this.words, this.declared),
        base,
        walk,
      );
    }
    this.walkForCandidates(subshell, base, walk);
    return base;
  }

  /**
   * Fold a current-shell sequence (`program` / `list` / a `{ … }` group):
   * thread the effective base left-to-right through the children so a `cd`
   * updates the base for following siblings.
   * A statement immediately followed by the background operator (`&`) runs in a
   * subshell, so its folded base is discarded.
   */
  private walkCurrentShellSequence(
    seqNode: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): EffectiveBase {
    let current = base;
    for (let i = 0; i < seqNode.childCount; i++) {
      const child = seqNode.child(i);
      if (!child?.isNamed) continue;
      if (SKIP_SUBTREE_TYPES.has(child.type)) continue;
      const after = this.walkForCandidates(child, current, walk);
      current = isBackgrounded(seqNode, i) ? current : after;
    }
    return current;
  }

  /**
   * Walk a statement and the redirects on it, returning the base in force after
   * it.
   *
   * Constraint: a redirect resolves against the base its command starts in, not
   * the one it leaves. bash opens a redirect before it runs the command the
   * redirect is on, so `cd sub > ../f` writes beside the directory it started
   * in.
   */
  private walkRedirectedStatement(
    node: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): EffectiveBase {
    let opened = base;
    let after = base;
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (!child?.isNamed || SKIP_SUBTREE_TYPES.has(child.type)) continue;
      if (REDIRECT_NODE_TYPES.has(child.type)) {
        this.walkForCandidates(child, opened, walk);
      } else {
        ({ opened, after } = this.walkRedirectedBody(child, after, walk));
      }
    }
    return after;
  }

  /**
   * Walk what a redirect is on, returning the base in force where the redirect
   * is opened and the one in force after it.
   *
   * The grammar hangs the redirect of a list's or a pipeline's last command on
   * the whole of it, so there it is opened after the commands ahead of that
   * one. A pipeline's own base is already the one its last stage starts in.
   */
  private walkRedirectedBody(
    node: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): { opened: EffectiveBase; after: EffectiveBase } {
    if (node.type === "list") {
      const leading = this.foldLeadingCommands(node, base, walk);
      return leading.terminal
        ? this.walkRedirectedBody(leading.terminal, leading.base, walk)
        : { opened: leading.base, after: leading.base };
    }
    const after = this.walkForCandidates(node, base, walk);
    return { opened: node.type === "pipeline" ? after : base, after };
  }

  /**
   * Walk a `pipeline` node, returning the effective base in force after it.
   *
   * Each stage of a true pipeline (`A | B | C`) runs in a subshell, so a `cd`
   * inside any stage must not leak — the base normally passes through unchanged.
   * The exception is the first stage: tree-sitter-bash wraps a redirect-bearing
   * current-shell `&&`/`;` list (`cd a && pnpm x 2>&1 | tail`) as that stage,
   * and bash precedence makes the list's leading commands current-shell, so they
   * fold and the folded base persists past the pipeline to following siblings.
   *
   * The terminal command of the first stage is the real pipe stage (a subshell)
   * and must not fold; every stage after a `|` is a downstream subshell stage
   * and collects tokens against the folded base without folding (#454).
   */
  private walkPipeline(
    node: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): EffectiveBase {
    let current = base;
    let first = true;
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (!child?.isNamed) continue;
      if (SKIP_SUBTREE_TYPES.has(child.type)) continue;
      if (first) {
        current = this.foldPipelineFirstStage(child, current, walk);
        first = false;
        continue;
      }
      // Downstream stage (after a `|`): subshell — collect against the folded
      // base, do not fold.
      tagTokens(
        collectPathCandidateTokens(child, this.words, this.declared),
        current,
        walk,
      );
    }
    return current;
  }

  /**
   * Collect the first pipe stage's candidates, folding its leading current-shell
   * `cd` commands when tree-sitter wrapped a `list` or `redirected_statement`
   * around them.
   * The terminal command of that container is the real pipe stage (a subshell)
   * and is collected without folding.
   * A bare `command` first stage (a true pipeline first stage such as
   * `cd nested | cat ../b`) is a subshell: it collects against the input base
   * and does not fold.
   */
  private foldPipelineFirstStage(
    node: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): EffectiveBase {
    if (node.type === "list")
      return this.foldListExceptTerminal(node, base, walk);
    if (node.type === "redirected_statement") {
      let current = base;
      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        if (!child?.isNamed) continue;
        if (child.type === "file_redirect") {
          // Redirect destinations are part of the piped stage; collect them
          // against the folded base without folding.
          tagTokens(
            collectRedirectTokens(child, this.words, this.declared),
            current,
            walk,
          );
          continue;
        }
        // The inner statement is the `list`/`command` being redirected; fold its
        // leading current-shell commands via the terminal-excluding walk.
        current = this.foldPipelineFirstStage(child, current, walk);
      }
      return current;
    }
    // Bare `command` or any other shape: a true subshell first stage.
    tagTokens(
      collectPathCandidateTokens(node, this.words, this.declared),
      base,
      walk,
    );
    return base;
  }

  /**
   * Fold a `list`'s leading current-shell commands; the terminal child is the
   * real pipe stage and is collected without folding.
   */
  private foldListExceptTerminal(
    node: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): EffectiveBase {
    const leading = this.foldLeadingCommands(node, base, walk);
    if (leading.terminal) {
      tagTokens(
        collectPathCandidateTokens(leading.terminal, this.words, this.declared),
        leading.base,
        walk,
      );
    }
    return leading.base;
  }

  /**
   * Fold every named, non-skip child of a `list` except the last, threading the
   * effective base left-to-right through them. Returns the last child, left
   * for the caller to walk, and the base in force where it starts.
   */
  private foldLeadingCommands(
    node: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): { base: EffectiveBase; terminal: TSNode | undefined } {
    const namedChildren: TSNode[] = [];
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (child?.isNamed && !SKIP_SUBTREE_TYPES.has(child.type)) {
        namedChildren.push(child);
      }
    }
    let current = base;
    for (const child of namedChildren.slice(0, -1)) {
      current = this.walkForCandidates(child, current, walk);
    }
    return { base: current, terminal: namedChildren.at(-1) };
  }

  /**
   * Compute the effective base after a command runs, taking a `cd` to succeed.
   * Returns `base` unchanged unless the command is `cd`:
   *
   * - `cd /abs` (absolute literal) → a fresh known base, recovering from an
   *   earlier unknown base. On win32 a drive-mount target (`cd /c/x`) folds to
   *   its translated Windows base, while a non-mount POSIX absolute
   *   (`cd /tmp`) is not deterministically resolvable and yields unknown (#533).
   * - `cd rel` (relative literal) → fold into a known base, or stay unknown if
   *   the base was already unknown.
   * - `cd ~` / `cd ~/x` / `cd "$HOME/x"` / bare `cd` → beneath the startup
   *   home, while the program leaves `HOME` alone and the source shows no more
   *   of the target than the tree does ({@link settledTarget}).
   * - `cd "$DIR"` / `cd $(…)` / `cd "$PWD"` / `cd -` / `cd ~user` / `cd ~/a*`,
   *   a target the source does not settle → unknown.
   * - `-L`, `-P`, and `-e` ahead of the target are skipped; any other option
   *   (`cd -@ x`, `cd -P/etc`) → unknown.
   *
   * The target's platform/MSYS interpretation is delegated to the
   * {@link PathNormalizer}; this method owns only the base-folding state.
   */
  private foldCd(
    commandNode: TSNode,
    base: EffectiveBase,
    walk: PathWalk,
  ): EffectiveBase {
    if (extractCommandName(commandNode, this.words) !== "cd") return base;
    const argument = cdArgument(commandNode);
    if (argument.kind === "unread-option") return UNKNOWN_BASE;
    const { operand } = argument;
    const target =
      (operand && literalTextOf(operand)) ??
      this.settledTarget(commandNode, operand, walk);
    if (target === undefined) return UNKNOWN_BASE;
    return this.deriveBaseFromCdTarget(base, target);
  }

  /**
   * Where a `cd` goes when its operand is not literal: the operand's exact
   * value, or the home directory when it has none. `undefined` unless the
   * source and the startup home settle it.
   *
   * The tree alone is not evidence of what `cd` receives: the grammar can split
   * a word, or drop an argument with or without an error.
   *
   * Constraint: only blanks and plain redirects may surround the arguments the
   * tree shows, which refuses `cd - 2>/dev/null` and `cd <> /dev/null /etc`.
   *
   * Constraint: the operand must stand alone in the source as a whole word.
   */
  private settledTarget(
    commandNode: TSNode,
    operand: TSNode | null,
    { source }: PathWalk,
  ): string | undefined {
    if (!source?.showsEveryArgument(commandNode, operand)) return undefined;
    if (operand === null) return this.words.spellHomeAtStart("~");
    const span = { start: operand.startIndex, end: operand.endIndex };
    if (!source.standsAlone(span)) return undefined;
    const value = this.words.exactValue(operand);
    // An option, or the previous directory.
    return value?.startsWith("-") ? undefined : value;
  }

  /**
   * Fold a literal `cd`/working-directory target string into the effective
   * base, delegating the platform/MSYS interpretation to the
   * {@link PathNormalizer}. Owns only the base-folding state:
   *
   * - `absolute` → a fresh known base (recovers from an earlier unknown base).
   * - `unknown` → the base becomes conservatively unknown.
   * - `relative` → join into a known base, or stay unknown if already unknown.
   *
   * Shared by {@link foldCd} (inline `cd` commands) and the initial-base seed
   * (an aliased shell tool's `workdir`, an implicit leading `cd <workdir>`).
   */
  private deriveBaseFromCdTarget(
    base: EffectiveBase,
    target: string,
  ): EffectiveBase {
    const interpreted = this.normalizer.interpretBashCdTarget(target);
    switch (interpreted.kind) {
      case "absolute":
        return { kind: "known", offset: interpreted.value };
      case "unknown":
        return UNKNOWN_BASE;
      case "relative":
        if (base.kind === "unknown") return UNKNOWN_BASE;
        return {
          kind: "known",
          offset: this.normalizer.joinBase(base.offset, target),
        };
    }
  }

  // ── Projection ─────────────────────────────────────────────────────────

  /**
   * Project the collected candidates into deduplicated external paths.
   *
   * Filters candidates through the strict path classifier
   * (`classifyTokenAsPathCandidate`) unless their role already admits them,
   * resolves each against its effective working
   * directory base, and returns only paths that resolve outside the baked cwd in
   * their lexical (as-typed, normalized but not symlink-resolved) form.
   *
   * The outside-cwd decision and the dedup identity use the canonical
   * (symlink-resolved) form so `external_directory` config patterns match the
   * path as the user typed it (#418).
   */
  private projectExternalPaths(
    candidates: readonly PathCandidate[],
    source: SourceText,
  ): BashExternalPath[] {
    const seen = new Map<string, number>();
    const externalPaths: BashExternalPath[] = [];

    for (const { token, base, effect, role, span } of candidates) {
      if (withdrawnByRole(role)) continue;
      const location = locationOfSpelling(token, span, source);
      const candidate = admittedByRole(role)
        ? token
        : classifyTokenAsPathCandidate(token);
      if (!candidate) {
        // A bare token the strict shape gate rejects can still escape the tree
        // through a symlink, so probe it and apply the ordinary boundary
        // decision to whatever it resolves to (#645).
        const probed = this.probeBareToken(token, base);
        if (probed) {
          this.collectIfExternal(
            probed.path,
            effect,
            seen,
            externalPaths,
            location,
          );
        }
        continue;
      }

      // Unknown effective directory: a relative candidate could resolve
      // anywhere, so flag it conservatively (resolved against the baked cwd
      // only for a display path). Absolute / `~` candidates are base-independent
      // below.
      if (base.kind === "unknown" && this.isRelativeCandidate(candidate)) {
        const accessPath = this.normalizer.forPath(candidate);
        const canonical = accessPath.boundaryValue();
        if (canonical && !isSafeSystemPath(canonical)) {
          recordExternal(accessPath, effect, canonical, seen, externalPaths, {
            unlocated: "unknown-base",
          });
        }
        continue;
      }

      const resolveBase =
        base.kind === "known"
          ? this.normalizer.resolveBase(base.offset)
          : undefined;
      this.collectIfExternal(
        this.normalizer.forBashToken(candidate, { resolveBase }),
        effect,
        seen,
        externalPaths,
        location,
      );
    }

    return externalPaths;
  }

  /**
   * Record `accessPath` when it resolves outside the working directory and has
   * not already been collected.
   *
   * The boundary decision and dedup identity use the canonical
   * (symlink-resolved) form the {@link AccessPath} already derived, while the
   * stored value keeps the lexical form so config patterns match the path as
   * the user typed it (#418). A win32 device path preserves `/dev/null` as its
   * boundary value, so `isBoundaryOutsideWorkingDirectory` reaches the
   * safe-path exclusion (#533).
   *
   * A literal-only bash token (a win32 non-mount POSIX absolute like `/tmp`)
   * has no canonical form. Constraint: it is foreign to the win32 cwd, so it is
   * always external. Its lexical value is the dedup identity so two distinct
   * literal-only paths do not collapse (#533).
   */
  private collectIfExternal(
    accessPath: AccessPath,
    effect: TokenEffect,
    seen: Map<string, number>,
    out: BashExternalPath[],
    location: PathLocation,
  ): void {
    const lexical = accessPath.value();
    if (!lexical) return;
    const canonical = accessPath.boundaryValue();
    const isExternal = canonical
      ? this.normalizer.isBoundaryOutsideWorkingDirectory(canonical)
      : true;
    if (!isExternal) return;
    recordExternal(
      accessPath,
      effect,
      canonical || lexical,
      seen,
      out,
      location,
    );
  }

  /**
   * Project the collected candidates into rule candidates with their cd-aware
   * policy lookup values.
   *
   * Filters candidates through the broad path classifier
   * (`classifyTokenAsRuleCandidate`), falling back to {@link probeBareToken}
   * for a bare token the broad classifier rejects for shape — admitted only
   * when it names an existing filesystem entry (#645). A token its role
   * admits skips both (#609).
   * On win32 the broad classifier is told to treat a backslash as a path
   * separator, so a backslash-relative token (`dir\file`) is recognized as a
   * rule candidate the same as its forward-slash equivalent (#520); on POSIX
   * `\` is a legal filename character, so the token stays bare there.
   * Pairs each qualifying token with its set of policy values (absolute +
   * project-relative + typed, with `..` resolved).
   * A token after a non-literal `cd` keeps only its literal value so no
   * spurious absolute rule can match (#393).
   */
  private projectRuleCandidates(candidates: readonly PathCandidate[]): {
    ruleCandidates: BashPathRuleCandidate[];
    argumentSpellings: ArgumentSpeller;
  } {
    const seen = new Map<string, number>();
    const result: BashPathRuleCandidate[] = [];
    const spellings = new Map<string, string>();

    for (const { token, base, effect, role, span } of candidates) {
      const shaped = admittedByRole(role)
        ? token
        : classifyTokenAsRuleCandidate(token, this.normalizer.flavor);
      const probed =
        shaped === null
          ? this.probeBareToken(token, base)
          : { token: shaped, path: this.buildRuleCandidatePath(shaped, base) };
      if (!probed) continue;

      const matchValues = probed.path.matchValues();
      if (matchValues.length === 0) continue;

      // Recorded per occurrence, ahead of the fold below, so `cp a/x a/x`
      // spells both words rather than the first.
      const spelling = span && this.absoluteSpellingOf(token, probed.path);
      if (spelling) spellings.set(spanKey(span), spelling);
      // Constraint: an inert operand is spelled for the `bash` surface, but
      // withdrawn from the path surface ahead of the fold, so it never merges
      // with a real attribution of the same path.
      if (withdrawnByRole(role)) continue;

      const key = matchValues.join("\0");
      const index = seen.get(key);
      if (index !== undefined) {
        // Constraint: the same resolved path, reached again with its own
        // attribution, folds rather than splits, so `cat ~/a > ~/a` stays one
        // entry in the prompt's evidence and two disagreeing proofs land on the
        // bare family.
        const existing = result[index];
        result[index] = {
          ...existing,
          effect: mergeTokenEffects(existing.effect, effect),
        };
        continue;
      }
      seen.set(key, result.length);
      result.push({ ...probed, effect });
    }

    return {
      ruleCandidates: result,
      argumentSpellings: {
        absoluteSpellingOf: (node) =>
          spellings.get(
            spanKey({ start: node.startIndex, end: node.endIndex }),
          ),
      },
    };
  }

  /**
   * The absolute spelling of a whole-argument token, or `undefined` when giving
   * one would invent rather than resolve.
   *
   * Constraint: absolute only. A token after a non-literal `cd` resolves to its
   * literal, which is not absolute, so the check that keeps the spelling
   * absolute is also what keeps that token unspelled (#393).
   *
   * Constraint: a glob is never spelled, quoted or not, since what it names is
   * decided by expanding it (#822).
   *
   * Constraint: a token already spelled as it resolves is given no second
   * spelling.
   */
  private absoluteSpellingOf(
    token: string,
    path: AccessPath,
  ): string | undefined {
    if (GLOB_CHARACTERS.test(token)) return undefined;
    const spelling = path.value();
    if (!spelling || spelling === token) return undefined;
    return this.normalizer.isAbsolute(spelling) ? spelling : undefined;
  }

  /**
   * Promote a bare token the shape gates rejected, when it names an existing
   * filesystem entry — the existence probe (ADR 0009, #645).
   *
   * Constraint: a bare token is admitted only when the filesystem confirms it
   * names something real under a known base, since most bash argument tokens
   * are not paths (`status`, `build`, `main`). Candidacy therefore comes from
   * the filesystem and never from the ruleset, which keeps the classifiers pure
   * and lets a symlink be matched by rules naming its *target* — the case
   * raw-token matching could not see.
   *
   * Returns `null` when the token's shape rules out a path, when the effective
   * base is unknown (no concrete directory to resolve against, so the token
   * stays unpromoted per #393 conservatism), or when nothing exists at the
   * resolved location.
   *
   * Shared by both projections so a promoted token is identical whether it is
   * being matched against `path` rules or tested against the cwd boundary.
   */
  private probeBareToken(
    token: string,
    base: EffectiveBase,
  ): ProbedToken | null {
    const bare = classifyBareTokenCandidate(token);
    if (bare === null) return null;
    if (base.kind !== "known") return null;

    const path = this.normalizer.forBashToken(bare, {
      resolveBase: this.normalizer.resolveBase(base.offset),
    });
    const lexical = path.value();
    if (!lexical || !this.normalizer.entryExists(lexical)) return null;
    return { token: bare, path };
  }

  private buildRuleCandidatePath(
    candidate: string,
    base: EffectiveBase,
  ): AccessPath {
    // An unknown base + relative candidate stays literal-only: a resolved
    // absolute or canonical alias would resolve against the wrong directory and
    // could spuriously match a rule (#393).
    if (base.kind === "unknown" && this.isRelativeCandidate(candidate)) {
      return this.normalizer.forLiteral(normalizePathPolicyLiteral(candidate));
    }

    const resolveBase =
      base.kind === "known"
        ? this.normalizer.resolveBase(base.offset)
        : undefined;
    return this.normalizer.forBashToken(candidate, { resolveBase });
  }

  /**
   * True when a path candidate is relative (resolved against the effective
   * directory) rather than absolute or home-relative (`~…`), which are
   * base-independent.
   *
   * Delegates the absoluteness decision to the platform-aware `PathNormalizer`
   * rather than a POSIX-only `startsWith("/")` check, so Windows drive-letter
   * paths (`C:/…`, `C:\…`) are correctly treated as absolute on win32 and as
   * relative on POSIX (where they denote an in-CWD path).
   */
  private isRelativeCandidate(candidate: string): boolean {
    return !this.normalizer.isAbsolute(candidate) && !candidate.startsWith("~");
  }
}

// ── Pure AST/string helpers ──────────────────────────────────────────────────

/** A character that makes the shell expand a word against the filesystem. */
const GLOB_CHARACTERS = /[*?[]/;

/** Why a path is not where the command reaches; see {@link BashExternalPath}. */
export type Unlocated = "unknown-base" | "not-verbatim";

/** The location fact {@link recordExternal} stamps on an entry it records. */
interface PathLocation {
  readonly unlocated?: Unlocated;
}

/**
 * Characters with which a token's spelling asks the shell to rewrite it at run
 * time: glob (`*`, `?`, `[`), brace (`{`), parameter or command substitution
 * (`$`, a backtick), and escape (`\`). Quoting can make one literal, and is
 * not modelled: the fact this feeds only ever withholds, so over-matching a
 * quoted character costs a prompt and nothing more.
 */
const SHELL_EXPANSION_CHARACTERS = /[*?[{$`\\]/;

/**
 * `not-verbatim` unless the token is spelled as the very path it names: an
 * absolute path with no shell expansion and no `.` or `..` segment. A
 * relative token depends on a working directory the projection only models (a
 * `cd` that fails leaves the shell where it was), and a dot segment is
 * collapsed lexically while the kernel resolves it through any symlinked
 * ancestor, so neither names a path a filesystem fact may be read from.
 *
 * Constraint: the token must also be a whole argument that stands alone in the
 * source, since the grammar can split one bash word into two arguments with no
 * error (the `/e` of ``/e`echo tc`/passwd``), and only the whitespace or
 * operator around a word says that bash reads it as written.
 */
function locationOfSpelling(
  token: string,
  span: SourceSpan | undefined,
  source: SourceText,
): PathLocation {
  return isVerbatimAbsolute(token) && source.standsAlone(span)
    ? {}
    : { unlocated: "not-verbatim" };
}

function isVerbatimAbsolute(token: string): boolean {
  if (!token.startsWith("/")) return false;
  if (SHELL_EXPANSION_CHARACTERS.test(token)) return false;
  return token
    .split("/")
    .every((segment) => segment !== "." && segment !== "..");
}

/**
 * The command source a tree was parsed from, read by span to tell whether a
 * token is a whole word as bash splits it.
 */
class SourceText {
  constructor(private readonly text: string) {}

  /**
   * Whether `span` covers a whole word: bounded on both sides by the start or
   * end of the source, whitespace, or an operator. No span (a token read from
   * part of an argument, or from a salvaged region) never stands alone.
   */
  standsAlone(span: SourceSpan | undefined): boolean {
    if (span === undefined) return false;
    return this.endsWordAt(span.start - 1) && this.endsWordAt(span.end);
  }

  /**
   * Whether the tree shows every argument of `command` up to `operand`, or all
   * of them when that is `null`: nothing but blanks and plain redirects lies
   * between the ones it shows, nor after the last of them.
   *
   * It says what may be there rather than what may not, because the grammar
   * drops text it cannot place (an escaped blank, the `-` of `cd - 2>f`)
   * without an error. A heredoc's node runs past the words after it on its
   * line, so what lies between them cannot be read, and is not vouched for.
   */
  showsEveryArgument(command: TSNode, operand: TSNode | null): boolean {
    let end = command.startIndex;
    for (let i = 0; i < command.childCount; i++) {
      const child = command.child(i);
      if (!child) continue;
      if (child.startIndex < end) return false;
      const gap = this.text.slice(end, child.startIndex);
      if (!BETWEEN_ARGUMENTS.test(gap)) return false;
      if (child.startIndex === operand?.startIndex) {
        return !this.isDescriptor(child);
      }
      end = child.endIndex;
    }
    return AFTER_ARGUMENTS.test(this.text.slice(end));
  }

  /** Whether bash reads `node` as the descriptor of the redirect it abuts. */
  private isDescriptor(node: TSNode): boolean {
    const next = this.text.charAt(node.endIndex);
    return /^\d+$/.test(node.text) && (next === "<" || next === ">");
  }

  /**
   * Whether the character at `index` ends a word, or the index is past the
   * source edge. A `<` or `>` that opens a process substitution (`<(`, `>(`)
   * continues the word, and so does a parenthesis, which ends one only around
   * a subshell or group; reading either as a boundary would let a split word
   * pass, so both are refused.
   */
  private endsWordAt(index: number): boolean {
    if (index < 0 || index >= this.text.length) return true;
    const character = this.text.charAt(index);
    // An escaped boundary is part of the word: bash keeps `a\<tab>/x` whole
    // where tree-sitter-bash splits it.
    if (this.text.charAt(index - 1) === "\\") return false;
    if (
      (character === "<" || character === ">") &&
      this.text.charAt(index + 1) === "("
    ) {
      return false;
    }
    return WORD_BOUNDARY.test(character);
  }
}

/**
 * Characters bash ends a word on: its blanks (space and tab), a newline, and
 * the control and redirection operators. Not JS `\s`: tree-sitter-bash also
 * splits on a carriage return, form feed, or vertical tab, where bash does not.
 */
const WORD_BOUNDARY = /[ \t\n;&|<>]/;

/**
 * Redirects to a plain word (`2>/dev/null`, `>&2`), which hold no argument.
 * The lookahead holds a word whole: digits it could give up would match as the
 * next redirect's descriptor, and trying each split is exponential.
 */
const PLAIN_REDIRECTS = String.raw`(?:[ \t]*\d*(?:>>|>\||[<>]&?)[ \t]*[\w./-]+(?![\w./-]))*[ \t]*`;

/** All that may lie between two arguments the tree shows side by side. */
const BETWEEN_ARGUMENTS = new RegExp(`^${PLAIN_REDIRECTS}$`);

/** All that may follow a command's last argument, up to where the command ends. */
const AFTER_ARGUMENTS = new RegExp(`^${PLAIN_REDIRECTS}(?:$|[\\n;|)]|&(?!>))`);

/** The key an argument spelling is filed under: its node's source span. */
function spanKey({ start, end }: SourceSpan): string {
  return `${start}:${end}`;
}

/** A salvaged candidate, which carries no span in the primary tree's coordinates. */
function withoutSpan({
  token,
  effect,
  role,
  base,
}: PathCandidate): PathCandidate {
  return { token, effect, role, base };
}

/**
 * True when the statement at `index` is immediately followed by the background
 * operator (`&`) — distinct from the `&&` / `||` / `;` current-shell
 * separators.
 */
function isBackgrounded(seqNode: TSNode, index: number): boolean {
  const next = seqNode.child(index + 1);
  if (!next || next.isNamed) return false;
  return next.type === "&";
}

function tagTokens(
  tokens: readonly PathToken[],
  base: EffectiveBase,
  walk: PathWalk,
): void {
  for (const token of tokens) {
    walk.candidates.push({ ...token, base });
  }
}

/**
 * Whether a candidate's role settles its candidacy.
 *
 * Constraint: a redirect's own target is admitted with neither shape gate nor
 * the existence probe consulted. Syntax proves it names a file, including one
 * the command is about to create.
 */
function admittedByRole(role: TokenRole): boolean {
  return role === "redirect-destination";
}

/**
 * Whether a candidate's role withdraws it from the path surfaces: an operand
 * of a command the user declared `effects: []`, which touches no file.
 */
function withdrawnByRole(role: TokenRole): boolean {
  return role === "inert-operand";
}

/**
 * Record an external access under `dedupKey`, merging into the entry already
 * there rather than adding a second one.
 *
 * Constraint: the effect stays out of the dedup key. `cat ~/a > ~/a` is one
 * path, and splitting it would show `~/a` twice in the ask prompt. Two
 * disagreeing proofs fold to unproven, which routes to the bare family —
 * precisely "consult both" — so the fold loses nothing the gates would have
 * used.
 */
function recordExternal(
  accessPath: AccessPath,
  effect: TokenEffect,
  dedupKey: string,
  seen: Map<string, number>,
  out: BashExternalPath[],
  location: PathLocation,
): void {
  const index = seen.get(dedupKey);
  if (index === undefined) {
    seen.set(dedupKey, out.length);
    out.push({ path: accessPath, effect, ...location });
    return;
  }
  // Constraint: a path any of its tokens left unlocated stays unlocated. The
  // merged entry must not read as located because another token was.
  const existing = out[index];
  const unlocated = existing.unlocated ?? location.unlocated;
  out[index] = {
    path: existing.path,
    effect: mergeTokenEffects(existing.effect, effect),
    ...(unlocated ? { unlocated } : {}),
  };
}

/** What a `cd` is told: where to go, or an option that hides it. */
type CdArgument =
  | { readonly kind: "operand"; readonly operand: TSNode | null }
  | { readonly kind: "unread-option" };

/** `-L`, `-P`, and `-e`, alone or clustered. */
const CD_OPTIONS = /^-[LPe]+$/;

/**
 * The argument a `cd` command moves to, past its options, with a `null`
 * operand when it is given none.
 */
function cdArgument(commandNode: TSNode): CdArgument {
  const words = cdArguments(commandNode);
  for (const [index, word] of words.entries()) {
    const text = literalTextOf(word);
    // The argument after the end of the options is the target, `-P` included.
    if (text === "--") {
      return { kind: "operand", operand: words.at(index + 1) ?? null };
    }
    if (!text?.startsWith("-")) return { kind: "operand", operand: word };
    if (!CD_OPTIONS.test(text)) return { kind: "unread-option" };
  }
  return { kind: "operand", operand: null };
}

/**
 * The arguments a `cd` command is given, in order.
 *
 * An unnamed node counts as an argument: the grammar reads a lone `$` as one,
 * and `cd $` is not a bare `cd`.
 */
function cdArguments(commandNode: TSNode): TSNode[] {
  const words: TSNode[] = [];
  for (let i = 0; i < commandNode.childCount; i++) {
    const child = commandNode.child(i);
    if (!child) continue;
    if (COMMAND_PREFIX_TYPES.has(child.type)) continue;
    // A redirect is not cd's argument, wherever it sits (`2>/dev/null cd a`).
    if (REDIRECT_NODE_TYPES.has(child.type)) continue;
    // `$"…"` is a string bash may translate; the grammar splits its `$` off.
    if (child.type === "$" && opensStringAt(commandNode.child(i + 1), child)) {
      continue;
    }
    words.push(child);
  }
  return words;
}

/** Whether `next` is a word that opens with a `"` right where `node` ends. */
function opensStringAt(next: TSNode | null, node: TSNode): boolean {
  if (next?.startIndex !== node.endIndex) return false;
  return next.text.startsWith('"');
}

/**
 * An argument node's text as written, without its quotes, or `null` when it
 * holds an expansion, a `~` leading a part, or a lone `-`. An escape, glob, or
 * brace the shell would rewrite passes through as text.
 */
function literalTextOf(node: TSNode): string | null {
  switch (node.type) {
    case "word": {
      const text = node.text;
      if (text === "-" || text.startsWith("~")) return null;
      return text;
    }
    case "raw_string": {
      const text = node.text;
      return text.length >= 2 && text.startsWith("'") && text.endsWith("'")
        ? text.slice(1, -1)
        : text;
    }
    case "concatenation": {
      let result = "";
      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        if (!child) continue;
        const part = literalTextOf(child);
        if (part === null) return null;
        result += part;
      }
      return result;
    }
    case "string": {
      let result = "";
      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        if (!child) continue;
        if (child.type === '"') continue;
        if (child.type !== "string_content") return null;
        result += child.text;
      }
      return result;
    }
    default:
      return null;
  }
}
