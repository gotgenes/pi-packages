import type { ReviewLogger } from "#src/logging/session-logger";
import {
  type ConfigRule,
  type ConfigRulePreview,
  type ConfigWriteTarget,
  previewConfigRules,
  writeConfigRules,
} from "./config-file-writer";
import {
  getGlobalConfigDir,
  getGlobalConfigPath,
  getGlobalLocalConfigPath,
  getProjectConfigPath,
  getProjectLocalConfigPath,
} from "./config-paths";

/** Where a rule saved from the prompt goes: this project, or everywhere. */
export type SaveScope = "project" | "global";

/**
 * A human's choice at the prompt to save rules (ADR 0016 §4).
 *
 * Constraint: `rules` is its own shape rather than a session grant's, since
 * `config/` may not import `session/`.
 */
export interface RuleSave {
  readonly scope: SaveScope;
  readonly action: "allow" | "deny";
  readonly rules: readonly {
    readonly surface: string;
    readonly pattern: string;
  }[];
}

/** The file a save would write and each rule as it would land, or why not. */
export type RuleSavePreview =
  | {
      readonly kind: "ready";
      readonly file: string;
      readonly rules: readonly ConfigRulePreview[];
    }
  | {
      readonly kind: "refused";
      readonly file: string;
      readonly issues: readonly string[];
    };

/** What became of a save. */
export type RuleSaveOutcome =
  | {
      readonly kind: "written";
      readonly file: string;
      /** The scope's `config.json`, where a rule goes to be shared. */
      readonly sharedFile: string;
    }
  | {
      readonly kind: "refused" | "failed" | "restored";
      readonly file: string;
      readonly message: string;
    };

/** What a local prompt may save, and the saving itself (ADR 0016 §4). */
export interface RuleSaving {
  /**
   * Where a save may go now. Constraint: global always; project only in a
   * trusted project.
   */
  destinations(): readonly SaveScope[];
  /** The file a save would write, and each rule's action there today. */
  preview(save: RuleSave): RuleSavePreview;
  /**
   * Write the rules. Constraint: it writes one review-log record whatever the
   * outcome.
   */
  save(save: RuleSave, requestId: string): RuleSaveOutcome;
}

export interface RuleSaverDeps {
  agentDir: string;
  /** The session's working directory, whose `.pi` holds the project file. */
  cwd: string;
  /** Read at each call, so a trust change between prompt and save is seen. */
  isProjectTrusted: () => boolean;
  logger: ReviewLogger;
}

const UNTRUSTED = "This project is no longer trusted; nothing was saved.";

/**
 * Saves the rules a human chose at this node's own prompt. Constraint: they go
 * into a scope's machine-local `config.local.json`; a `config.json` is never
 * written (ADR 0016 §4). Constraint: a project save needs a trusted project,
 * read again at the save.
 */
export class RuleSaver implements RuleSaving {
  constructor(private readonly deps: RuleSaverDeps) {}

  destinations(): readonly SaveScope[] {
    return this.deps.isProjectTrusted() ? ["project", "global"] : ["global"];
  }

  preview(save: RuleSave): RuleSavePreview {
    const target = this.targetOf(save.scope);
    if (!this.mayWrite(save.scope)) {
      return { kind: "refused", file: target.path, issues: [UNTRUSTED] };
    }
    const preview = previewConfigRules(target, rulesOf(save));
    return preview.kind === "ready"
      ? { kind: "ready", file: target.path, rules: preview.rules }
      : { kind: "refused", file: target.path, issues: issuesOf(preview) };
  }

  save(save: RuleSave, requestId: string): RuleSaveOutcome {
    const outcome = this.write(save);
    const record = {
      requestId,
      scope: save.scope,
      file: outcome.file,
      rules: outcome.rules,
      outcome: outcome.result.kind,
    };
    const { result } = outcome;
    if (result.kind === "written") {
      this.deps.logger.review("permission_rule.saved", record);
      return result;
    }
    this.deps.logger.review("permission_rule.save_failed", {
      ...record,
      message: result.message,
    });
    return result;
  }

  /** The save written, with the rules as the log reports them. */
  private write(save: RuleSave): {
    file: string;
    rules: readonly ConfigRulePreview[];
    result: RuleSaveOutcome;
  } {
    const target = this.targetOf(save.scope);
    const file = target.path;
    const rules = rulesOf(save);
    if (!this.mayWrite(save.scope)) {
      return {
        file,
        rules,
        result: { kind: "refused", file, message: UNTRUSTED },
      };
    }
    const preview = previewConfigRules(target, rules);
    if (preview.kind !== "ready") {
      return {
        file,
        rules,
        result: {
          kind: "refused",
          file,
          message: issuesOf(preview).join("; "),
        },
      };
    }
    const written = writeConfigRules(target, rules);
    const result: RuleSaveOutcome =
      written.kind === "written"
        ? { kind: "written", file, sharedFile: this.sharedFileOf(save.scope) }
        : written.kind === "refused" || written.kind === "misplaced"
          ? { kind: "refused", file, message: issuesOf(written).join("; ") }
          : { kind: written.kind, file, message: written.message };
    return { file, rules: preview.rules, result };
  }

  private sharedFileOf(scope: SaveScope): string {
    return scope === "global"
      ? getGlobalConfigPath(this.deps.agentDir)
      : getProjectConfigPath(this.deps.cwd);
  }

  private mayWrite(scope: SaveScope): boolean {
    return scope === "global" || this.deps.isProjectTrusted();
  }

  /**
   * The file a scope's save writes, and the root it must resolve inside.
   *
   * Constraint: a project save's root is the working directory, so a `.pi` that
   * resolves outside the repository is refused. Constraint: a global save's
   * root is the global config directory itself, so an operator's linked agent
   * directory keeps working.
   */
  private targetOf(scope: SaveScope): ConfigWriteTarget {
    const { agentDir, cwd } = this.deps;
    return scope === "global"
      ? {
          path: getGlobalLocalConfigPath(agentDir),
          root: getGlobalConfigDir(agentDir),
        }
      : { path: getProjectLocalConfigPath(cwd), root: cwd };
  }
}

/**
 * Why the writer would not touch the file: a misplaced destination and an
 * invalid file are both a refusal at the prompt, whose banner names the file.
 */
function issuesOf(
  result:
    | { readonly kind: "misplaced"; readonly message: string }
    | { readonly kind: "refused"; readonly issues: readonly string[] },
): readonly string[] {
  return result.kind === "misplaced" ? [result.message] : result.issues;
}

function rulesOf(save: RuleSave): readonly ConfigRule[] {
  return save.rules.map(({ surface, pattern }) => ({
    surface,
    pattern,
    action: save.action,
  }));
}
