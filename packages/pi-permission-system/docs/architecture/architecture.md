# Architecture

This document describes the internal design of the permission system, informed by [OpenCode's permission model](https://opencode.ai/docs/permissions/).
The improvement phases that produced it are indexed in [history/README.md](history/README.md).

## Design principles

1. **Unified rule model** - one `Rule` type, one evaluation function, all surfaces.
2. **Pure evaluation** - permission decisions are pure functions of (surface, pattern, rules).
   IO stays at the edges.
3. **Session approvals are just more rules** - no separate matching engine; they rank below every config `deny` (ADR 0016 §7).
4. **MCP stays special** - multi-name target derivation is pre-processing, not a special evaluation path.
5. **Defaults are rules** - the universal default (`permission["*"]`) is synthesized as a low-priority rule in the array.
   No side-channel fallbacks.
6. **Flat config format** - the flat `permission: { ... }` object where each key is a surface.
   The config IS the ruleset in human-friendly form.
   Capability is a suffix on the surface name, not a nested facet (`path_read`, `external_directory_write`), and a bare `path` / `external_directory` key is load-time sugar expanding into both directions — so every channel keeps speaking one flat `(surface, pattern)` vocabulary ([ADR-0013](../decisions/0013-permission-policy-model.md) §3, §4).
7. **Preserve the two-phase model** - tool filtering (before_agent_start) and invocation gating (tool_call) remain separate.
8. **Ask = cache miss** - "ask" is the absence of a matching rule.
   The human is the oracle.
   Their decision is a rule.
   Persistence determines lifetime (once / session / config).
9. **Single-agent core, multi-agent by extension** - Pi is single-agent by deliberate design; the notion of multiple named agents is introduced entirely by external extensions (pi-subagents, pi-agent-router, some MasuRii packages), not by Pi itself.
   Per-agent `permission:` frontmatter is therefore an extension bridge layered on this single-agent core, not a core responsibility.
   The package learns the active agent from a generic `<active_agent>` signal (a system-prompt tag or an `active_agent` session entry), never from a hard dependency on any one multi-agent extension, so the bridge works with any tool that emits the signal.

## Scope and non-goals

The README carries a short charter for the boundaries that come up most often.
This is the full inventory, with the decision record or design principle each rests on.

| Non-goal                                                                                                       | Rests on                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Implementing isolation — this decides and records; a sandbox contains                                          | [ADR-0013](../decisions/0013-permission-policy-model.md) §8                                                                                                          |
| Deciding project trust — a policy enforcer, not a trust oracle                                                 | [ADR-0001](../decisions/0001-project-trust-adoption.md)                                                                                                              |
| Sanitizing the config merge so a project scope can only tighten                                                | [ADR-0001](../decisions/0001-project-trust-adoption.md)                                                                                                              |
| Shipping permissive defaults, trust profiles, or workflow-mode presets                                         | Operator position; `docs/opencode-compatibility.md` divergence table                                                                                                 |
| Built-in secret or sensitive-path denylists                                                                    | [ADR-0010](../decisions/0010-permission-log-secret-exposure.md)                                                                                                      |
| Value-shape or entropy secret detection in the logs                                                            | [ADR-0010](../decisions/0010-permission-log-secret-exposure.md)                                                                                                      |
| Redacting the permission prompt or the forwarded request                                                       | [ADR-0010](../decisions/0010-permission-log-secret-exposure.md)                                                                                                      |
| Disabling the review log by default, or gating `command` behind a flag                                         | [ADR-0010](../decisions/0010-permission-log-secret-exposure.md)                                                                                                      |
| A downstream log-redactor registry                                                                             | [ADR-0010](../decisions/0010-permission-log-secret-exposure.md)                                                                                                      |
| Reading ambient host state (`cygpath`, MSYS detection) to interpret paths                                      | [ADR-0003](../decisions/0003-git-bash-posix-path-semantics.md)                                                                                                       |
| Completeness in reading paths from bash text                                                                   | [ADR-0017](../decisions/0017-bash-path-reading-is-best-effort.md) §1–§2                                                                                              |
| Per-command argument tables in the deterministic bash layer                                                    | [ADR-0017](../decisions/0017-bash-path-reading-is-best-effort.md) §4                                                                                                 |
| Flooring every unprovable bash token to `ask`                                                                  | [ADR-0017](../decisions/0017-bash-path-reading-is-best-effort.md) §4                                                                                                 |
| Making the permission manager path-aware                                                                       | [ADR-0002](../decisions/0002-path-values-string-boundary.md), lint-guarded                                                                                           |
| Making an LLM call, or holding model provider/prompt/threshold config                                          | [ADR-0007](../decisions/0007-model-judge-authorizer-chain-adr.md) §5                                                                                                 |
| Letting an authorizer link `allow` on `external_directory` or a secret-shaped `path`                           | [ADR-0007](../decisions/0007-model-judge-authorizer-chain-adr.md) §5; the operator may lift the cap per link ([ADR-0016](../decisions/0016-policy-channels.md) §5)   |
| Opt-out authorizer activation                                                                                  | [ADR-0007](../decisions/0007-model-judge-authorizer-chain-adr.md) §4                                                                                                 |
| Running authorizer links on a relaying node, or a process-global registry                                      | [ADR-0007](../decisions/0007-model-judge-authorizer-chain-adr.md) §7                                                                                                 |
| Re-deriving a forwarded request's facts at the parent                                                          | [ADR-0008](../decisions/0008-cross-session-access-intent.md)                                                                                                         |
| A permanently tolerant dual-path wire, or a hard deny on a skewed request                                      | [ADR-0008](../decisions/0008-cross-session-access-intent.md) §4                                                                                                      |
| Truncating or width-capping the assembled prompt message                                                       | [ADR-0011](../decisions/0011-prompt-presentation-contract.md) §2                                                                                                     |
| Broadcasting evidence or annotations on `permissions:ui_prompt`                                                | [ADR-0011](../decisions/0011-prompt-presentation-contract.md) §6                                                                                                     |
| Returning model-generated annotations to the agent                                                             | [ADR-0011](../decisions/0011-prompt-presentation-contract.md) §7                                                                                                     |
| Echoing the agent's own tool input back in denial text                                                         | [ADR-0011](../decisions/0011-prompt-presentation-contract.md) §7                                                                                                     |
| An in-package display for every operator's ideal (diffs, explanations)                                         | [ADR-0011](../decisions/0011-prompt-presentation-contract.md) §8                                                                                                     |
| General agent steering from the permission dialog                                                              | Operator position (issue #328)                                                                                                                                       |
| Outbound bridges into another named extension's event contract                                                 | §"Beyond the target: a pluggable escalation seam", by analogy                                                                                                        |
| An auto-approve that overrides explicit denies                                                                 | §"Auto-approve is a terminal"; the separately named unrestricted mode is §"Unrestricted overrides at the gate" ([ADR-0016](../decisions/0016-policy-channels.md) §6) |
| A hard dependency on any one multi-agent extension                                                             | Design principle 9                                                                                                                                                   |
| A special evaluation path for MCP, or side-channel fallbacks                                                   | Design principles 4 and 5                                                                                                                                            |
| OpenCode's top-level `"permission": "allow"` string shorthand                                                  | `docs/opencode-compatibility.md` divergence table                                                                                                                    |
| A model that classifies access intent before `evaluate()`                                                      | §"Beyond the target"; [ADR-0007](../decisions/0007-model-judge-authorizer-chain-adr.md)                                                                              |
| Supporting a non-Pi host that loads Pi extensions                                                              | Operator position (#922)                                                                                                                                             |
| Reading this package's policy from Pi's `settings.json`                                                        | [ADR-0016](../decisions/0016-policy-channels.md) §3                                                                                                                  |
| Loading `.pi` configs from ancestor directories                                                                | [ADR-0016](../decisions/0016-policy-channels.md) §3                                                                                                                  |
| Computed policy: arbitrary environment variables in patterns, a `config.js` file, a rule-adding service method | [ADR-0016](../decisions/0016-policy-channels.md) §1, §3                                                                                                              |
| A relaxation switched on by an environment variable or a config key                                            | [ADR-0016](../decisions/0016-policy-channels.md) §5                                                                                                                  |
| Persisting a judge's verdict, an auto-approval, or a forwarded answer                                          | [ADR-0016](../decisions/0016-policy-channels.md) §4                                                                                                                  |
| Machine-writing a `config.json`                                                                                | [ADR-0016](../decisions/0016-policy-channels.md) §4                                                                                                                  |
| `commandEffects` in agent frontmatter, until requested                                                         | [ADR-0016](../decisions/0016-policy-channels.md) §10                                                                                                                 |

Three entries rest on an operator position rather than a decision record, and are marked as such above.
The host boundary is a line between two kinds of change, not a refusal to accept fixes: a payload that violates a contract this package already reads is normalized defensively, while a foreign host's bespoke tool formats, host-only tools, and separate approval authority are each declined.

The following are **not** boundaries, and must not be written as such.
Durable persistence of a ruling is design principle 8's third lifetime and §"Authority lives in three places"'s ruling that outlives the session; the prompt saves it into a `config.local.json` (ADR 0016 §4).
Whether a capability model replaces the actor-keyed surface list is settled: [ADR-0013](../decisions/0013-permission-policy-model.md) adds read/write capability as an axis beside the existing keys, so direction becomes expressible on `path` and on the boundary.
Which channels policy may enter through, at what precedence, and who may write policy back is decided in [ADR-0016](../decisions/0016-policy-channels.md), which admits durable approvals into `config.local.json` files.
Multi-hop escalation, three-way grant scope, terminal-replacement registration, and non-TUI presentation are admitted-not-shipped or externally blocked, not declined.

### What would make a second host a goal

The host boundary is conditional, and the conditions are about verifiability rather than effort.
All five would have to hold; the first and the last are not this package's to satisfy.

1. **The host publishes a versioned extension-API contract.**
   Today a host adapts by rewriting imports at load time and nothing declares which extension-API version it implements, so every divergence is learned from a user's bug report.
   A stated contract is what makes a compatibility claim a claim about something.
2. **The suite executes against that host in CI.**
   A permission system's value is that its guarantees hold, so an unexecuted compatibility claim is worse than a declined one.
   This means a second lane on the host's runtime, not a mock of it.
3. **Host-only tools have a policy vocabulary.**
   A host that ships a persistent interpreter, browser control, or an editor-protocol client introduces permission surfaces with no rules, no defaults, and no documented recipes.
   They resolve to `ask` today through the universal fallback, which is safe but not expressible — a user cannot write policy about them.
4. **The dual-authority question is settled.**
   A host with its own approval layer makes this package a second authority over the same tool call, and the composition of the two — which prompts, which wins, whether an auto-approve mode bypasses these gates — has to be decided before either can be trusted.
   Getting it wrong is a silent bypass, which is this package's worst failure mode.
5. **A maintainer who uses that host owns the lane.**
   Nobody here runs it, so without an owner the lane rots into a green check that proves nothing.

Condition 1 is the one that currently fails hardest, and it is measurable.
Measured 2026-09-19 against Oh My Pi: 633 published versions, and 15 releases in the 11 days from 2026-09-08 to 2026-09-18 — roughly daily, against a pinned and slower-moving Pi.
Recheck that cadence before rereading this section as settled.

## Core data model

### Rule

```typescript
/** The name of a config scope; listed here in precedence order (lowest first). */
type ScopeName =
  | "global"
  | "global-local"
  | "project"
  | "project-local"
  | "agent"
  | "project-agent";

/** Where a policy file sits: the scope it fills and its path. */
interface ScopedPolicyFile {
  scope: ScopeName;
  file: string;
}

/** How a session rule was granted, or `command` once edited in the rules view. */
type SessionGrantedBy = "prompt" | "forwarded" | "serving" | "command";

/**
 * The policy source a rule came from: its layer and, for a config rule, the
 * scope and policy file that wrote it, or, for a session rule, how it was
 * granted. The default rule names the file that set the universal "*", when
 * one did.
 */
type RuleOrigin =
  | { layer: "default" }
  | ({ layer: "default" } & ScopedPolicyFile)
  | { layer: "baseline" }
  | ({ layer: "config" } & ScopedPolicyFile)
  | { layer: "session"; grantedBy: SessionGrantedBy };

/** Why a rule's action was rewritten: the fail-closed floor. */
type RuleFloor = "fail-closed";

interface Rule {
  /** The permission surface: "bash", "edit", "mcp", "skill", "external_directory", "path", etc. */
  surface: string;
  /** The match pattern: a command glob, tool name, file path, skill name, or "*". */
  pattern: string;
  /** The decision. */
  action: PermissionState;
  /** Custom denial reason for deny rules (optional). */
  reason?: string;
  /**
   * The policy source that contributed this rule. Not read by evaluate();
   * its layer decides how a check result reports the rule.
   */
  origin: RuleOrigin;
  /** Set when a floor rewrote this rule's action; the origin is kept. */
  floor?: RuleFloor;
}
```

Every config entry, default policy, session approval, and agent override normalizes into `Rule[]`.

### Ruleset

```typescript
type Ruleset = Rule[];
```

Merge precedence is array ordering.
The synthesized universal default goes first (lowest priority), then MCP baseline auto-allow rules, then config rules (global → global-local → project → project-local → agent → project-agent), and finally session rules (highest priority).
Last-match-wins: `evaluate()` scans from the end.
The one exception is a config `deny`: `evaluateWithSessionLayer` resolves the composed rules first, and a `deny` there is final, so session rules take part only when the composed rules do not deny.

### Evaluate

```typescript
function evaluate(
  surface: string,
  value: string,
  rules: Ruleset,
  platform: NodeJS.Platform,
): Rule {
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    // On win32 a path-surface match folds case + separators; `platform` is
    // injected from `PermissionManager` (read once at the composition root,
    // #510), never `process.platform` ambiently.
    if (ruleMatches(rule, surface, value, platform)) {
      return rule;
    }
  }
  // Unreachable when defaults are synthesized - the catch-all always matches.
  return { surface, pattern: value, action: "ask" };
}
```

The entire decision engine.
When defaults are synthesized into the array, the catch-all `{ surface: "*", pattern: "*", action: "ask" }` always matches - the fallback return is defensive only.

## Composed ruleset

All rule sources are concatenated into a single flat array.
Index position determines priority (higher index wins):

```text
  ┌─────────────────────────────────────────────────────────────────┐
  │                     Composed Ruleset (Rule[])                   │
  │                                                                 │
  │  Index 0: Synthesized universal default (layer: "default")      │
  │    { surface: "*", pattern: "*", action: permission["*"] }      │
  │                                                                 │
  │  Index 1..B: MCP baseline auto-allow (layer: "baseline")        │
  │    (only when any config rule has surface:"mcp" action:"allow") │
  │    { surface: "mcp", pattern: "mcp_status",   action: "allow" } │
  │    { surface: "mcp", pattern: "mcp_list",     action: "allow" } │
  │    { surface: "mcp", pattern: "mcp_search",   action: "allow" } │
  │    { surface: "mcp", pattern: "mcp_describe", action: "allow" } │
  │    { surface: "mcp", pattern: "mcp_connect",  action: "allow" } │
  │                                                                 │
  │  Index B+1..C: Config rules (global → global-local → project    │
  │                   → project-local → agent → project-agent,      │
  │                   layer: "config", with scope and file)         │
  │    { surface: "bash",  pattern: "*",     action: "allow",       │
  │      origin: { layer: "config", scope: "global", file } }       │
  │    { surface: "bash",  pattern: "git *", action: "allow",       │
  │      origin: { layer: "config", scope: "global", file } }       │
  │    { surface: "read",  pattern: "*",     action: "allow",       │
  │      origin: { layer: "config", scope: "global", file } }       │
  │    { surface: "bash",  pattern: "rm *",  action: "deny",        │
  │      origin: { layer: "config", scope: "project", file } }      │
  │    { surface: "mcp",   pattern: "exa:*", action: "allow",       │
  │      origin: { layer: "config", scope: "agent", file } }        │
  │                                                                 │
  │  Index C+1..end: Session rules (layer: "session", ranks below   │
  │    every composed deny)                                         │
  │    { surface: "external_directory", pattern: "/other/*",        │
  │      action: "allow", origin: { layer: "session",               │
  │      grantedBy: "prompt" } }                                    │
  │                                                                 │
  │  ◄── composed deny is final; else last match wins ──►           │
  └─────────────────────────────────────────────────────────────────┘
```

`synthesizeDefaults()` produces a single universal catch-all from `permission["*"]`.
Per-surface catch-alls (e.g. `bash: { "*": "allow" }`) are expressed as regular config rules via `normalizeFlatConfig()` - no separate override layer is needed.

`synthesizeBaseline()` conditionally emits MCP metadata auto-allow rules.

`composeRuleset()` concatenates: defaults + baseline + config rules.

`composeScopes()` (`src/policy/scope-composition.ts`) builds the config band scope by scope: each scope's permission is expanded and normalized on its own, its rules are stamped with a rule origin naming that scope and its policy file, and they are placed after every earlier scope's rules (ADR 0016 §2).
A `(surface, pattern)` a later rule redefines, in the same file or a later scope, is dropped from its earlier position rather than kept twice, since an identical later rule matches whenever the earlier one does; so the rules view (`/permission-system:rules`) lists it once, and the MCP baseline does not count a shadowed `mcp` allow.
The universal `"*"` is not part of the band: the last scope that sets it decides the synthesized default, whose rule origin names that scope and file.

A config rule the human suspended (`SuspendedRules`, `src/session/suspended-rules.ts`) is left out here, during composition, and redefines nothing, so the result is the policy its file would give without that line (ADR 0016 §8).
`composeScopes` still returns it in its place, marked, for the rules view to list.
`PermissionManager` also composes the rules with nothing suspended, which is how `SuspensionAudit` names the suspended rules that would have decided a request.

Session rules are concatenated after config rules so `evaluate()` handles them via last-match-wins, with one pre-check: `evaluateWithSessionLayer` (`rule.ts`) evaluates the composed rules alone first, and a `deny` they resolve to is final against every session rule (ADR 0016 §7).
Every `PermissionManager.check` intent kind goes through it.

### Default synthesis

```typescript
// Single universal catch-all from permission["*"].
function synthesizeDefaults(
  universalDefault: PermissionState,
  origin: DefaultRuleOrigin = { layer: "default" },
): Ruleset {
  return [{ surface: "*", pattern: "*", action: universalDefault, origin }];
}

// MCP metadata auto-allow - only synthesized when any config rule has
// surface: "mcp" && action: "allow".
function synthesizeBaseline(configRules: Ruleset): Ruleset { ... }

// Concat in priority order: defaults, baseline, config.
function composeRuleset(defaults, baseline, config): Ruleset {
  return [...defaults, ...baseline, ...config];
}
```

## Architecture overview

```mermaid
flowchart TD
    subgraph Load["Config loading (IO boundary - PolicyLoader)"]
        GF["Global config file"]
        PF["Project config file"]
        AF["Agent frontmatter"]
        GF --> PL["PolicyLoader"]
        PF --> PL
        AF --> PL
        PL --> Norm["normalizeFlatConfig()"]
    end

    subgraph Defaults["Default synthesis"]
        DP["permission[*]"] --> Synth["synthesizeDefaults()"]
        Synth --> DR["Default Rule (lowest priority)"]
        Norm --> BL["synthesizeBaseline()"]
        BL --> BR["Baseline Rules (conditional)"]
    end

    Norm --> CR["Config Rules (layer: config)"]
    SU["Suspended Rules<br/>(session, runtime)"] -.->|left out| CR
    SA["Session Rules<br/>(layer: session, runtime)"]

    subgraph Compose["Rule composition"]
        DR --> Concat["composeRuleset(...)"]
        BR --> Concat
        CR --> Concat
    end

    subgraph Eval["Pure evaluation (no IO)"]
        Concat --> E["evaluateWithSessionLayer(surface, values, composedRules, sessionRules)<br/>composed deny is final, else composed + session, last match wins"]
        SA --> E
        E --> Decision["Rule { surface, pattern, action }"]
    end

    subgraph PreProcess["Surface-specific input normalization"]
        MCP["MCP target derivation<br/>→ candidate values[]"]
        Bash["Bash command decomposition<br/>→ top-level commands[]<br/>→ most restrictive wins"]
        Skill["Skill name extraction<br/>→ skill name"]
        PathGate["Cross-cutting path gate<br/>(all file access: tools + bash)<br/>→ most restrictive wins"]
        ExtDir["External directory detection<br/>(tree-sitter-bash AST for bash; the file Pi opens for built-in tools)<br/>→ normalized path<br/>(Pi infrastructure reads auto-allowed<br/>unless a targeted deny matches)"]
    end

    PathGate --> E
    PreProcess --> E
```

The `Agent frontmatter` input (`AF`) is the per-agent override layer.
It only carries data when an external multi-agent extension is active (see design principle 9): the package resolves the active agent's name from a generic `<active_agent>` signal, then reads the `permission:` sub-document of that agent's definition file at `<cwd>/.pi/agents/<name>.md` (project) or `<agentDir>/agents/<name>.md` (global).
The package does not discover or enumerate agents — it reads one sub-document by name, on demand — and the `<cwd>/.pi/agents` location is a Pi platform convention this package encodes independently (no dependency on pi-subagents, ADR 0002).

## Config format

```jsonc
{
  "permission": {
    "*": "ask",
    "read": "allow",
    "bash": { "*": "allow", "git *": "allow", "npm *": "allow", "rm *": "deny" },
    "mcp": { "*": "ask", "exa:*": "allow" },
    "skill": { "*": "ask", "librarian": "allow" },
    "path": { "*": "allow", "*.env": "deny" },
    "external_directory": "ask"
  }
}
```

Each top-level key in `permission` is a surface name.
A string value is shorthand for `{ "*": action }` (surface-level catch-all).
An object value maps patterns to actions.
`permission["*"]` is the universal fallback.

### Normalization to Rule[]

`normalizeFlatConfig` (`src/policy/normalize.ts`) flattens each `permission` entry into `Rule`s: a string value expands to a single surface catch-all (`{ surface, pattern: "*", action }`), and an object value expands each `pattern → action` pair to one `Rule`.

Ahead of it, `expandDirectionalSugar` runs once per scope inside `composeScopes`, rewriting a bare `path` / `external_directory` key into its two directional members so origins stay attributed to the authoring scope.
After expansion no rule lives on a bare family surface; `PermissionResolver.resolve` answers a bare-family query by folding the members most-restrictive.

After normalization, `relocateMcpToolKeyRules` copies the catch-all rule of every top-level key that can name a Pi MCP tool (the name itself or an `mcp__`-prefixed wildcard) onto the `mcp` surface, with the key as the pattern, and appends the copy after every other rule of the same scope, since that key was once the only rule reaching the tool; a later scope's `mcp` rules still follow it.
The original rule stays, so `mcp__*` still covers non-Pi tools resolving on their own name.
The MCP baseline is synthesized from a separate composition of the rules as written, before relocation, so a relocated copy never opens the discovery targets and never hides a written `mcp` allow from them; the relocated keys drive a port notice in `getPolicyIssues`.

## MCP pre-processing

MCP is the one surface that requires pre-processing **before** evaluation, and the one surface whose candidate list holds more than a single value.
Two tool kinds reach it: the `mcp` proxy, whose input names the call (`createMcpPermissionTargets`), and a Pi MCP tool named `mcp__<server>__<tool>`, whose name is the call (`createPiMcpToolTargets`, emitting the server in its `mcp.json` and sanitized spellings).
The multi-name target derivation stays, but it feeds candidate values into the shared `evaluateAnyValue()` rather than a separate code path:

```mermaid
flowchart LR
    Input["mcp proxy input"] --> Derive["createMcpPermissionTargets(input)"]
    PiName["Pi MCP tool name"] --> DerivePi["createPiMcpToolTargets(name)"]
    Derive --> Candidates["[exa_search, exa:search, exa, search, mcp_call]"]
    DerivePi --> Candidates
    Candidates --> Eval["evaluateAnyValue('mcp', candidates, rules)"]
    Eval --> Scan["Last rule matching any candidate"]
    Scan --> Found{"Matched?"}
    Found -->|Yes| Return["Return rule + the first candidate it matches"]
    Found -->|No| Fallback["evaluate('mcp', candidates[0], rules)<br/>(hits synthesized default)"]
```

Rule position decides which rule wins — last-match-wins, as on every other surface.
The candidate ordering decides only which name the decision is reported under, so the most specific matching name reaches the prompt and the review log.
MCP target derivation helpers live in `src/access-intent/mcp-targets.ts`; server names come from Pi's `mcp.json` files (`~/.pi/agent/mcp.json`, and `<cwd>/.pi/mcp.json` when the project is trusted).
A forwarded or service `mcp` query carrying a target evaluates that target as-is (a `path-values` intent), never re-deriving candidates from empty input.
Input normalization for all surfaces lives in `src/access-intent/input-normalizer.ts`.

### Path-bearing tool normalization

Per-tool path patterns — e.g. `"read": { "*": "allow", "*.env": "deny" }` — are evaluated via the `access-path` intent the per-tool gate emits ([#502]).
When the pipeline calls `resolvePerToolCheck`, a present `input.path` triggers `normalizer.forToolPath(toolName, path)` and an `access-path` intent on the tool-name surface; the resolver unwraps it to `path-values` carrying the lexical ∪ canonical alias set before the manager evaluates the rule.
When `input.path` is missing or empty, the pipeline falls back to a `tool` intent, which `normalizeInput` collapses to `["*"]` (surface catch-all).
Path alias derivation (home-expansion, `..` resolution, cwd-relative aliases) lives in `getPathPolicyValues` / `AccessPath` — not in `normalizeInput`, which no longer touches path surfaces (#504).
`getToolPermission()` is unaffected — it still evaluates with `"*"`, reporting the surface's own catch-all.
Tool injection no longer asks it: it asks `isToolFullyDenied()`, which probes every pattern configured on the surface (see [Phase 1](#phase-1-tool-filtering-before_agent_start)).

The cross-cutting `path` and `external_directory` gates extract paths for **extension and MCP tools too** (#352): `describePathGate` and `describeExternalDirectoryGate` call `getToolInputPath`, which reads `input.path` for built-ins, `input.arguments.path` for MCP, and a registered `ToolAccessExtractor` (or the default `input.path` convention) for any other tool.
The extractor registry (`src/tool-input/tool-access-extractor-registry.ts`) is created once in `index.ts` and shared: its lookup side is threaded into `ToolCallGatePipeline` (wrapped in the inheriting lookup below), and its registrar side is exposed cross-extension via `PermissionsService.registerToolAccessExtractor`.
Per-tool path maps for extension tools (a custom extractor key per tool) are a deferred follow-up.

A lookup that misses falls back to this node's **ancestors** in the same process (`src/authority/inherited-registrations.ts`), so a subagent child whose own registry has no extractor for a tool still sees the path that tool touches.
This is ADR 0012 decision 1's fact-shaping clause: an extractor produces a fact and decides nothing, so its *lookup* may cross an in-process node boundary while its *registration* stays node-local.
`getToolInputPath` reports which of the three sources answered, and a decision resolved from an ancestor carries `extractorSource: "inherited"` in its review-log context.
The authorizer registry has no such fallback, and `PermissionsService` deliberately exposes no reader for it — a link returns a verdict, so live authority stays converged at the adjudicating node (ADR 0007 §7).

On the bash side, reading paths out of a command is best-effort ([ADR 0017](../decisions/0017-bash-path-reading-is-best-effort.md)): it reads the common forms, `docs/known-limits.md` lists what it misses, and it is not extended except under that record's two conditions.
Candidacy comes from the filesystem (a bare token is a path candidate iff it names an existing entry), and the decision comes from explicit rules or the external boundary; [ADR 0009](../decisions/0009-bash-path-projection-completeness-contract.md), though superseded, still describes how the forms are read.
A plain `$HOME` / `${HOME}` / `$PWD` / `${PWD}` reference is resolved at token collection, upstream of classification, so an expanded token is gated exactly as its literal spelling; the resolvable set is closed at those two names by ADR 0017 §4.

## Session approvals: the cache-miss model

Session rules are stored as `Ruleset` and are generalized to all surfaces.

`evaluate()` is a **lookup** against cached decisions.
When no rule matches (or the matching rule says "ask"), the system has a cache miss - it needs the human oracle to produce a decision.

The human's response is simultaneously:

1. **The answer** for this request (allow or deny).
2. **A rule** that can be cached for future lookups.

The dialog determines **persistence** - where the rule lives:

```text
  evaluate(surface, value, composedRules)
       │
       ├── match.action = "allow" → proceed (cache hit)
       ├── match.action = "deny"  → block (cache hit)
       │
       └── match.action = "ask"   → cache miss, query oracle
                │
                ▼
           Dialog: "[surface] wants to [value]"
                │
                ├── "Yes"              → allow this request (no persistence)
                ├── "Yes, for session" → allow + store in session layer
                │                        (future lookups hit without asking)
                ├── "No"               → deny this request (no persistence)
                └── "Save as a rule…"  → allow once or deny + store an allow or deny
                                         rule in a config.local.json (disk)
```

### Pattern suggestions

When prompting, each surface suggests a **pattern** for the "for session" option.
The pattern determines what class of future requests auto-approve:

| Surface                | Input value                 | Suggested session pattern   | Mechanism                |
| ---------------------- | --------------------------- | --------------------------- | ------------------------ |
| bash                   | `git checkout main`         | `git checkout *`            | Arity table              |
| bash                   | `npm run dev`               | `npm run dev`               | Arity table              |
| bash (chain)           | `cd sub && npm test`        | `cd sub*`, `npm test*`      | One per asking unit      |
| tool (read/write/etc.) | tool surface itself         | `*` (all uses of that tool) | Tool-level               |
| mcp                    | `exa:search`                | `exa:*`                     | Server-level wildcard    |
| skill                  | `librarian`                 | `librarian`                 | Exact name               |
| external_directory     | `/other/project/src/foo.ts` | `/other/project/*`          | Directory prefix as glob |

The suggestion is shown in the dialog text so the user sees what they're approving:

```text
  ● Allow once
  ● Allow "git checkout *" for this session
  ● Deny
```

### Implementation

```mermaid
sequenceDiagram
    participant User
    participant Gate as Elicitor (ask-path)
    participant Eval as evaluate()
    participant Session as Session Rules (Ruleset)

    Gate->>Eval: evaluate("bash", "git status", composedRules)
    Eval-->>Gate: { action: "ask" } (cache miss)
    Gate->>User: "Allow 'git status'? [Once / Session: 'git status*' / Deny]"
    User-->>Gate: "Session"
    Gate->>Session: append { surface: "bash", pattern: "git status*", action: "allow" }

    Note over Gate,Session: Next similar call - cache hit
    Gate->>Eval: evaluateWithSessionLayer("bash", "git status --short", composedRules, session)
    Eval-->>Gate: { action: "allow" } (composed rules did not deny, matched session rule)
    Note over Gate: No prompt needed
```

## Prompt presentation

What a prompt must show, what a renderer may elide, and what bounds its size are settled by [ADR 0011](../decisions/0011-prompt-presentation-contract.md).
The contract in one line: **the payload is complete, and elision is a property of a render, never of the payload**.

A gate emits structured facts rather than a sentence.
The payload's `request` group — requester and forwarded-ness, tool name and invoked tool name, gate surface and matched rule, the decision-relevant value (for a bash chain, every unit still asking), and for bash the unit that will actually run — is never elided by any renderer.
`evidence` is complete on the payload and elided to fit each renderer's budget, with the elision marked but uncounted; an operator must still be able to reach the complete information while the decision is pending.
The dialog is bounded by a row budget plus a per-field width cap, the review log by its own configured limits, and the `permissions:ui_prompt` broadcast receives the `request` facts only — the narrowest renderer, because the bus is the one channel an extension observes without the operator having named it.
Denial text is a fifth render of the same facts under one extra rule: it identifies the call rather than reproducing it, since the agent already holds its own tool input.

The payload exists, and the human-facing renderers are bounded.
Every gate emits a `PromptPayload` (`src/presentation/`), and `PromptPermissionDetails` requires one, so the six former assembly sites are gone.
`renderPromptDialog` renders it for the inline dialog and the `select`/`input` fallback under `promptMaxRows` plus `promptFieldMaxWidth`, and `Ctrl+O` expands the dialog to the complete request.
The cap applies to the `request` facts too: never elided means never *omitted* — a long one is shortened, marked, and reachable in full rather than dropped.
Without that reading a bounded render is unreachable, since the decision-relevant value is itself the pathological field in the reported case ([#710]).
A fact an adjacent line already states is not repeated — a bash ask's gate surface is its tool name, and a path ask's is the word its value line is labelled with — so the render spends a line only where it adds something.
That is a redundancy rule, not an elision: the fact is still on screen, which is what §3 requires.

The two cross-boundary contracts now carry facts rather than prose.
The forwarded-request wire carries the child's `PromptPayload`, so the serving node renders the child's own facts under the *parent's* budget — a forwarded bash ask reads `command : …` exactly as a local one does, and `kind: "forwarded"` narrows to meaning one thing: this ask arrived without a payload.
`permissions:ui_prompt` carries `request`, the payload's invariant core, and no evidence at all, which makes the bus the narrowest renderer (ADR 0011 §6): any loaded extension observes it without the operator having named that extension.
`toolInputPreviewMaxLength` and `toolTextSummaryMaxLength` are deprecated and ignored, superseded by the renderer budgets.

The last two consumers are renderers too, so the flat `message` string is gone.
The agent-facing text identifies a refused call rather than reproducing it (§7): it names the surface, the tool, the rule with its nested context, the flagged path or target or skill, and the operator's or human's reason — never the bash command, which is the payload that took over the viewport in [#710] and the agent's context window on every denial.
The flagged element is agent input, so it is capped rather than structurally bounded; naming it is what makes a denial correctable, since which of a call's operands a rule fired on is below tool-call granularity and the agent cannot recover it from its own arguments.
The review log persists the payload's request facts rather than the prompt sentence — stamped by `GateRunner` beside the request id, so no gate can forget them — and every string it writes is narrowed to `reviewLogFieldMaxWidth`.
That bound lives in `writeLine` beside the key-name mask, which makes the log's growth a decision the operator makes rather than a consequence of how long a command happened to be.
ADR 0011 records what each dependent item becomes under the contract.

### One dialog at a time

The host holds a single inline dialog slot, and mounting into it does not settle whatever was there: the displaced component's promise never resolves and it is never disposed.
This node raises asks from two independent tasks — the gate's local ask and the forwarded ask a poll tick drains — so whichever arrived second silently stranded the first, and a stranded forwarded ask held the forwarding inbox closed behind it ([#965]).

Every human-facing ask therefore runs through one `AskDialogQueue` per factory invocation (`authority/ask-dialog-queue.ts`), admitted by `LocalUserAuthorizer` and released by the lifecycle handler at `session_shutdown`.
The queue is unbounded and untimed: `promptTimeoutMs` times a prompt from when it is shown (`authority/answer-window.ts`), so an unattended head ask is dismissed and denied when its window expires and the next ask then gets its own full window, while an ask waiting its turn is never denied unseen.

Its evidence is this node's own admissions rather than the state of the slot, which no extension can read.
So a dialog another extension mounts is outside what the queue can see, and upstream declined to arbitrate globally ([earendil-works/pi#7007](https://github.com/earendil-works/pi/issues/7007)) — the remaining exposure is that such a clobber leaves the queue's head unanswerable and the asks behind it waiting.

## Two-phase checking

### Phase 1: Tool filtering (`before_agent_start`)

`shouldExposeTool` (`src/handlers/before-agent-start.ts`) asks `isToolFullyDenied(toolName)` and exposes the tool unless every value under its surface resolves to `deny` — "could *anything* this tool does get through?"

The answer comes from `isSurfaceFullyDenied` (`src/policy/rule.ts`), which probes each pattern configured on the surface (plus the catch-all) as a representative value through the same `evaluate()`.
Ordering is therefore honored: `bash: {"*": "deny", "git *": "ask"}` keeps the tool visible, while `bash: {"git *": "ask", "*": "deny"}` does not — the later catch-all shadows the exception, so nothing is reachable.
Asking the catch-all alone (`evaluate(toolName, "*", rules)`) withheld the tool in the first case too, which is the [#815] defect.
The probe is an approximation of "does any string resolve non-deny", and being wrong in either direction only changes visibility: Phase 2 re-evaluates the real value against the same ruleset.

The set that question is asked of is the session's **tool-surface baseline** (`src/exposure/tool-surface-baseline.ts`), not the previous turn's answer.
Filtering writes its result back through `setActive`, so reading the active set again next turn returns the filtered set; narrowing that again each turn made the surface monotonically shrink and stranded a tool once its rule was relaxed ([#873]).
The baseline is rebuilt every turn from the tools still active plus the ones this extension's own filtering withheld, and the exposed set is `baseline ∩ policy`.
It only ever grows from tools observed **active**, so [#385]'s restrict-only contract holds: a tool pi left inactive never enters it.
A restored tool is callable, and listed, on the turn it returns: from pi 1.0 `systemPromptOptions.toolSnippets` carries every registered tool's one-line description, and pi renders `<tools>` from the active set as this pass leaves it.

### Phase 2: Invocation gating (`tool_call`)

The gate pipeline (`src/handlers/gates/`) normalizes the input to `(surface, value)`, evaluates it against the composed ruleset, and acts on the result: `allow` proceeds, `deny` blocks, and `ask` elicits from the session's `Authorizer` — a persisted "session" decision appends a `Rule` to `sessionRules` so the next similar call is a cache hit.

A skill passes through both phases.
Phase 1 removes a denied skill from the catalogue Pi renders, and separately stores every skill's name and file, denied ones included, with no policy attached.
Phase 2 asks `SkillFiles` (`src/path/skill-files.ts`) which of those skills a `read` path belongs to and resolves their rules at the call, so what the agent was shown never decides what it may read.

Same `evaluate()`, same ruleset.
The only surface-specific logic is input normalization (what `surface` and `value` to look up) and pattern suggestion (what glob to offer for "session" approval).

`checkPermission()` uses a single evaluate path: `normalizeInput()` → `evaluateAnyValue()` → `deriveSource()` → single result object.
A gate's bash command unit enters the same path through `normalizeBashCommand()`, its typed text and its spellings as the candidate values.

## Subagent detection and permission forwarding

When `ask`-state permissions arise in a headless subagent child process, the extension forwards the dialog to the parent session rather than silently denying.
This requires two detections:

1. **Is the current process a subagent?**
   - `isSubagentExecutionContext()` in `src/authority/subagent-context.ts`.
2. **What is the parent session ID?**
   - `resolvePermissionForwardingTarget()` in `src/authority/permission-forwarding.ts`.

Neither decides whether *this* node serves an inbox of its own, which is `hasUI`, or auto-approve covering forwarded asks on a headless node (#907).
Together with a third question — is that parent draining its inbox right now?
— they decide whether a node with a UI of its own relays instead of prompting ([#909]).

### Known extension env var inventory

| Extension                                                                           | Child-process env vars                                                                    | Parent-session env var              |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------- |
| The adapter convention (new implementations)                                        | none required                                                                             | `PI_SUBAGENT_PARENT_SESSION`        |
| pi-agent-router (original)                                                          | `PI_IS_SUBAGENT`, `PI_SUBAGENT_SESSION_ID`, `PI_AGENT_ROUTER_SUBAGENT`                    | `PI_AGENT_ROUTER_PARENT_SESSION_ID` |
| [nicobailon/pi-subagents](https://github.com/nicobailon/pi-subagents)               | `PI_SUBAGENT_CHILD`, `PI_SUBAGENT_RUN_ID`, `PI_SUBAGENT_CHILD_AGENT`, `PI_SUBAGENT_DEPTH` | `PI_SUBAGENT_PARENT_SESSION`        |
| [tintinweb/pi-subagents](https://github.com/tintinweb/pi-subagents)                 | none - runs fully in-process via `createAgentSession()`                                   | n/a - deferred to #29               |
| [HazAT/pi-interactive-subagents](https://github.com/HazAT/pi-interactive-subagents) | `PI_SUBAGENT_NAME`, `PI_SUBAGENT_ID`, `PI_SUBAGENT_SESSION`, `PI_SUBAGENT_ACTIVITY_FILE`  | none set (see #98)                  |

### Detection (`isSubagentExecutionContext`)

`isSubagentExecutionContext()` checks three sources in priority order:

1. **Explicit registry** - the in-process half of the subagent adapter convention ([Subagent Integration](../subagent-integration.md#the-subagent-adapter-convention) is its canonical spec); the permission system's subscriber writes the entry into `SubagentSessionRegistry` synchronously.
   The registry (keyed by **child session id**) is checked first.
   Each concurrent sibling child of the same parent receives a unique session id from `sessionManager.newSession()`, so siblings occupy distinct keys - one sibling's `disposed` event cannot evict another's entry (fixes #298).
   The registry is a process-global singleton (via `getSubagentSessionRegistry()`, backed by `globalThis` + `Symbol.for()`) because each session's `ResourceLoader` creates its own `pi.events` bus: the parent's instance registers the child over the parent bus, while the child's separate jiti instance reads the same global store to detect itself and resolve its forwarding target.
2. **Env vars** (`SUBAGENT_ENV_HINT_KEYS`) - returns `true` when any key is set to a non-empty, non-whitespace value.
   Used by process-based subagent extensions.
   The list is composed from the per-extension markers plus `SUBAGENT_PARENT_SESSION_ENV_CANDIDATES`, since a process that names a parent session is a child by definition - which is what makes the convention's single out-of-process obligation sufficient on its own (#789).
   A UI host can therefore answer `true` here too, because an implementation may export the marker from its own root process so the children it spawns inherit it.
   The predicate answers "is this process a child", not "should this node relay rather than decide": `selectAuthorizer` relays a node with a UI only when a target resolves *and* that target is serving ([#909]), and serving eligibility does not consult the predicate at all (#907).
3. **Filesystem path** - session-directory path-based fallback (child session dir is nested under `subagentSessionsDir`).

### Parent-session resolution (`resolvePermissionForwardingTarget`)

`resolvePermissionForwardingTarget()` checks two sources in priority order:

1. **Explicit registry** - if the caller provides a `sessionId` and `registry`, the registry entry's `parentSessionId` is returned when present.
   Used by in-process subagent extensions.
2. **Env vars** (`SUBAGENT_PARENT_SESSION_ENV_CANDIDATES`) - iterates candidates and returns the first non-empty, non-`"unknown"` value.
   Used by process-based subagent extensions.

Either source skips a candidate naming the requesting session itself: a request filed into one's own inbox is drained by no watcher and answered by nobody (#907).
When no candidate survives, forwarding fails with an explicit log message naming the variables checked.

The function answers only "which *other* session", so it is also what `selectAuthorizer` asks before relaying a node that has a UI: no target means the human here decides ([#909]).
That node additionally requires `ForwardingLivenessJudge` to report the target as serving, and records `forwarded_permission.relay_started` / `relay_stopped` when the answer changes — the requester-side counterpart of the serving node's own `serving_started` / `serving_stopped`.

HazAT sets no parent-session env var today, so forwarding still fails for it with that message pointing to #98.
Adding a new env var candidate when an extension adopts the convention is a one-line change to the array.

### In-process case (resolved)

In-process subagent extensions (e.g. `@gotgenes/pi-subagents`) call `createAgentSession()` directly - no child process is spawned and no env vars are ever set.
The announcement they owe, and the pre-bind ordering that makes it usable, are specified by the adapter convention in [Subagent Integration](../subagent-integration.md#the-subagent-adapter-convention); `src/authority/subagent-lifecycle-events.ts` subscribes and writes/removes the entry in `SubagentSessionRegistry` synchronously.
The registry is process-global (see `getSubagentSessionRegistry()` in `src/authority/subagent-registry.ts`) so the child's separate jiti instance reads the same store as the parent.

### External convention guide

A [permission frontmatter convention guide](../guides/permission-frontmatter-for-subagent-extensions.md) documents how upstream subagent extensions can adopt the `permission:` frontmatter key as a shared convention.
This is a documentation-only proposal - no code dependency is required.
The guide covers the two-layer model, flat format reference, composition examples, and the optional event bus runtime integration.

## Cross-extension service accessor

The primary cross-extension API is a `Symbol.for()`-backed service object on `globalThis`.
The cross-node contract governing this surface is settled in [ADR 0012](../decisions/0012-cross-node-extension-contract.md); its decisions 2, 3, and 4 are implemented here.

Pi's extension loader creates a fresh jiti instance per extension with `moduleCache: false`, isolating module-scoped state.
`Symbol.for()` and `globalThis` are process-global by spec, so they survive this isolation.

One process can host several **nodes** — one Pi session runtime each, with its own `ExtensionContext`, event bus, gates, registries, and `PermissionSession`.
A root session and each of its in-process subagent children are separate nodes, and each loads its own instance of this extension.
Registrations never cross a node boundary: a child fixes an ask's facts and runs its own gates, so the extractors and formatters it needs are the ones registered in *its* registries, and chain links are consulted only by the node that adjudicates (ADR 0007 §7).

So each node publishes its `PermissionsService` at `session_start` into a process-global map keyed by its own session id, and a consumer resolves it with `getPermissionsService(sessionId)`.
The session id travels as data on the `permissions:ready` payload, alongside `adjudicatesLocally` — a registrant needs no branch on the latter, since a link registered where no chain runs is accepted and recorded rather than refused (decision 4, `authorizer_link_vacant` in the review log).
That payload is broadcast twice per session generation: at `session_start` after the node publishes, and again at the node's first `before_agent_start`, which runs after every extension's `session_start` and before any ask (decision 3, the ready latch).
So the channel fires at least once per session and may repeat, and the ready handler alone is a sufficient registration site — a consumer needs no second attempt from its own `session_start`, only an idempotence guard.
The keyed map is the only slot.
A legacy single slot, written by every node that was not an in-process subagent child (the #302 guard) and read by a deprecated `getRootPermissionsService()`, was removed once its last downstream migrated — it answered "the process root's service", which is the wrong node in every node but the root, and keyed publication dissolves the clobbering hazard the guard existed for.
The locator's `sessionId` is required rather than optional, so a `PermissionsReadyEvent.sessionId` of `null` cannot fall through to some other node; a caller the types cannot reach (JavaScript, or a consumer compiled against an earlier major) gets `undefined` plus a once-guarded `PI_PERMISSION_SYSTEM_WARN0001` warning rather than another node's service.
The `package.json` `exports` field's `default` condition points to `src/service.ts`, which contains the interface, the accessor functions, and the `Symbol.for()` key - no extension machinery.
The `types` condition instead resolves to a bundled `dist/public.d.ts` (built by `rollup-plugin-dts` from `rollup.dts.config.mjs`, published via `prepack`) so a downstream consumer's `tsc` never follows the raw `#src/*` module graph - only the `default` condition (the jiti runtime) reads `src/` directly (#592).

Both accessors come from `import("@gotgenes/pi-permission-system")`.
The `PermissionsService` interface exposes six methods:

- `checkPermission(surface, value?, agentName?)` - full policy query.
- `getToolPermission(toolName, agentName?)` - the surface's catch-all permission state (`allow`/`deny`/`ask`).
- `isToolFullyDenied(toolName, agentName?)` - whether every value under the surface resolves to `deny`; the question tool pre-filtering asks, since a partially permissive surface reports `deny` from the catch-all.
- `registerToolInputFormatter(toolName, formatter)` - register a custom ask-prompt preview for a tool name; returns a disposer (#283).
- `registerToolAccessExtractor(toolName, extractor)` - declare the filesystem path a non-conventional tool accesses, so the cross-cutting `path`/`external_directory` gates see it; returns a disposer (#352).
- `registerAuthorizer(name, authorize)` - register a named live-authority chain link (`allow | deny | defer | allow_units`, ADR 0007 §4 and §9); decides nothing until the operator names it in `authorizerChain` config, and every verdict is capped by the bounded-delegation checkpoint; returns a disposer.

`permissions:decision` and `permissions:ui_prompt` broadcasts remain on the event bus - fire-and-forget observation is the right abstraction for those channels ([#531] removed the event-bus RPC channel; the service accessor is now the sole cross-extension policy/prompt surface).

## The authority model

This section records the organizing concept the package is built around — the spine the elicitation, forwarding, and auto-approve machinery collapse into — plus the still-open directions that extend it.
It is current state, not a target: the `Authorizer` interface, its three implementations, once-per-activation selection, `canConfirm()`'s dissolution, serving-as-resolution, human-selectable grant-scope, and the `authority/` directory migration all shipped in Phase 9 (see [history/phase-9-authorizer-spine.md](history/phase-9-authorizer-spine.md) for why the spine is the correct model of the `@gotgenes/pi-subagents` integration — the anonymous cross-session-authority recursion behind the [#296]/[#298]/[#302] bug history — and not merely an internal tidy).
Of the ["beyond the target"](#beyond-the-target-a-non-deterministic-access-intent-classifier) extension points below, the model-triage `Authorizer` chain is now implemented (Phase 12; [ADR 0007](../decisions/0007-model-judge-authorizer-chain-adr.md)), and its named-link registration subsumes the pluggable escalation seam; the deny-first slice is dogfooded by `packages/pi-permission-model-judge`, and the allow-capable opaque-bash adjudicator ([#620]) remains the sole open Track B slice.
A non-deterministic access-intent classifier remains aspirational.

### The spine

Every action resolves against an **authority** — an entity empowered to permit or forbid it.
The only questions are *which* authority and how we reach it.

This sharpens principle 8.
That principle calls the human "the oracle," borrowing the computer-science term for a black box consulted for an answer the system cannot compute.
But a permission decision is not epistemic (who *knows* the answer); it is deontic (who has the *right* to decide).
If a bystander happened to know what the user wanted, their saying "allow" would authorize nothing.
What makes a decision binding is authority, not knowledge — so the organizing concept is authority, and the entity that holds it is an **`Authorizer`**.
The human is merely the `Authorizer` at the interactive root; another agent can hold the role equally well.

### Authority lives in three places

1. **Recorded authority** — the ruleset.
   Config (durable, on disk), session rules (this session), and synthesized defaults/baseline are all prior rulings.
   `evaluate()` *is* "consult recorded authority": an `allow` or `deny` means recorded authority is sufficient, and the decision is final.
2. **Live authority** — reached only on `ask`, when recorded authority is silent.
   An entity empowered to rule *now*, reached through one of three channels (below).
3. **Absent authority** — nothing recorded, nothing reachable.
   Least privilege applies: no authority means the action is unauthorized, so it is denied.

The three are one thing at different lifetimes.
A live ruling, once persisted, *becomes* recorded authority — principle 8's "their decision is a rule."
The "for this session" dialog option writes a session rule; "Save as a rule…" writes an allow or deny rule into a scope's `config.local.json`, the only file the package writes (`rule-saver.ts`).

### Recorded authority is composed from channels

Recorded authority is not one source.
It is composed from [channels](../glossary.md#channel), each a path by which rules reach the package, and a channel delivers its rules one [scope](../glossary.md#scope) at a time, before any cross-scope merge ([ADR 0016](../decisions/0016-policy-channels.md) K2).

The config channels reach the manager as one ordered list.
`PolicyLoader.loadScopes(agentName)` returns a `PolicyScope` per scope, lowest precedence first, each carrying its name (a `ScopeName`), its content (`ScopeConfig`), and whether an invalid file there floors the composed policy (`floorsWhenInvalid`).
A scope's name becomes part of a [rule origin](../glossary.md#rule-origin), with the scope's file, only when the manager stamps it onto the rules it merges from that scope; the `config.resolved` log entry reports each scope by the same `name`.
`resolvePermissions` iterates that list to merge and to decide the [fail-closed floor](#fail-closed-on-an-invalid-non-global-scope), and names no scope; the cache stamp and the `config.resolved` log entry are built from the same list.
So a per-channel decision (a slot, a strictness, a floor) is a property of one list entry, not an edit at every site that enumerates the scopes.

The resolved direction is ADR 0016's slot table:

| Slot | Channel                     | Status                         |
| ---- | --------------------------- | ------------------------------ |
| 1    | Global `config.json`        | shipped                        |
| 1.5  | Global `config.local.json`  | shipped                        |
| 2    | Project `config.json`       | shipped                        |
| 2.5  | Project `config.local.json` | shipped                        |
| 3    | Global agent frontmatter    | shipped                        |
| 4    | Project agent frontmatter   | shipped                        |
| —    | Session layer               | shipped, appended after config |

The list delivers every config slot: each `config.local.json` is a config-file source beside its scope's `config.json`, named `global-local` or `project-local`, and floors when invalid like every scope above the global `config.json`.
The extension settings (`ConfigStore`) read the same four config files in the same order.
The session layer is a channel too, appended after the config band at check time rather than delivered by the loader.

### The `Authorizer` role

On `ask`, the gate escalates to **one `Authorizer`, selected once per session from context**, and is told the decision.

1. **`LocalUserAuthorizer`** — the session has UI and names no parent that is draining its inbox; prompt the human here.
2. **`ParentAuthorizer`** — the session is a subagent without UI, or one whose declared parent is serving ([#909]); escalate up the tree to the parent's authority.
3. **`DenyingAuthorizer`** — no authority is reachable; deny (least privilege).

A fourth terminal, **`AutoApprovingAuthorizer`**, is chosen per ask rather than per session: on a node that adjudicates its own asks, it replaces the selected terminal for an ask this session's auto-approve covers (§ [Auto-approve is a terminal](#auto-approve-is-a-terminal)).

There is no "can anyone answer" pre-check.
`canConfirm()` — today a boolean smeared across the gateway, prompter, and forwarder — dissolves: every `Authorizer` answers, the `DenyingAuthorizer` by denying.
The two context predicates (`hasUI`, `isSubagent`) are evaluated once, at selection, instead of repeatedly down the prompt path; whether auto-approve covers an ask is read per ask, since it depends on who asked (§ Auto-approve is a terminal).

```text
evaluate(action, recorded authority)
  ├─ allow -------------------------> decided (recorded authority sufficient)
  ├─ deny | ask, unrestricted covers this node -> allow (decided by unrestricted, before escalation)
  ├─ deny --------------------------> decided (recorded authority sufficient)
  └─ ask (recorded authority silent)
        └─ escalate to the session's Authorizer
              ├─ AutoApprovingAuthorizer -> allow (auto-approve covers this ask)
              ├─ LocalUserAuthorizer     -> prompt the human here
              ├─ ParentAuthorizer        -> forward up the tree, await the parent's ruling
              └─ DenyingAuthorizer       -> deny (no authority reachable)
                    |
              (a persisted ruling becomes recorded authority)
```

### The recursion

Authority is delegated **down** the session tree: the human drives the root, which spawns subagents that hold no inherent authority to approve a novel action.
So an `ask` a subagent cannot answer **escalates up** to where authority resides.
Permission-system instances form a tree mirroring the session tree, and `ParentAuthorizer` is the edge that routes a child's escalation toward the human at the root.
This is the same recursion pi-subagents describes (a subagent is a child Pi), viewed from the permission system's side: the package is itself one of the hooks on that child, and it recurses by forwarding.

### Reconstruction fidelity at the serving node

The courier hop carries facts, not judgment — but what the serving node reconstructs from a forwarded request differs by audience, and the two directions are the same rule applied to different trust boundaries.

An **in-process seam** — the `Authorizer` chain, reached through `PromptPermissionDetails` — receives the full child-fixed fact set.
A chain link is operator-opted-in via `authorizerChain` and must decide from evidence, not from parsed display text or a parent-side re-derivation of the child's path ([ADR 0008](../decisions/0008-cross-session-access-intent.md) forbids the latter outright).
The bounded-delegation checkpoint reads the same facts, so a forwarded ask is capped on the gate surface exactly as a local one is ([ADR 0007](../decisions/0007-model-judge-authorizer-chain-adr.md) §5).

A **cross-extension broadcast** — `permissions:ui_prompt` / `permissions:decision` on `pi.events` — receives the minimum needed to stay correlatable, because any loaded extension can observe it.

Maximum fidelity to the decider; minimum disclosure to the observer.
Requester identity (`requesterCwd`, `principal`) crosses to neither: it is the serving node's own resolution input (ADR 0008 §3) and stays on the wire object, with the ask details carrying only the `forwarding` provenance.

### Auto-approve is a terminal

Auto-approve is live authority, not recorded authority: it is a terminal reached after the [authorizer chain](#discriminating-delegation-a-model-authorizer), the mirror of `DenyingAuthorizer` ([ADR 0016](../decisions/0016-policy-channels.md) §5).
An ask every configured link defers is allowed by `AutoApprovingAuthorizer` instead of prompted, when this session's auto-approve covers it.
A `deny` never escalates, so it is never auto-approved, and a link's `deny` stands because the link runs first.

```text
ask -> [ link ] --defer--> … --defer--> terminal
                                          ├─ auto-approve covers the ask -> AutoApprovingAuthorizer: allow
                                          └─ otherwise                  -> the selected terminal (human | Parent | Denying)
```

The state is `AutoApproval`, held in memory per session and never read from or written to a file.
Its scopes are `own` (an ask raised by this node's gates), `forwarded` (any ask a child forwarded here), and `agent <name>` (a forwarded ask from one requesting agent), each remembering its setter: the `--auto-approve` launch flag, which turns on `own` and `forwarded` at `session_start`, or the `/permission-system:auto-approve` command (or the `/permission-system:settings` modal's toggle, which sets the same state).
`AuthorizerSelection.escalate` asks it per ask which grant covers the ask, and records the grant on the decision as `decidedBy: { kind: "auto_approve", setter, scope }` with resolution `auto_approved`.
No rule wins an auto-approved ask, so no origin names it: the decision event reports the origin of the rule that asked, as it does for a human approval, and its `setter` names what turned auto-approve on.

A relaying node never consults its own auto-approve: its ask is adjudicated by the serving node, which is where auto-approve is set and scoped by requester (one chain per node, ADR 0007 §7).
It records `auto_approve_delegated` when its own auto-approve would have covered the ask, and the command warns when it is set there.
A headless node serves forwarded asks while auto-approve covers them, so a headless root launched with `--auto-approve` answers its subagents.

Asks synthesized after resolution (the bash wrapper floor, the `<unparseable-bash-command>` and `<unparsed-bash-subtree>` sentinels, a forwarded unit's floor) need no special case: they escalate like any ask and reach the same terminal.
This replaced yolo, which rewrote every `ask` to `allow` in the composed ruleset and again at the gate and the serving node, so no chain link ever saw an ask under it.
A deny-overriding mode is a different, separately named operation, unrestricted (§ [Unrestricted overrides at the gate](#unrestricted-overrides-at-the-gate)).

### Unrestricted overrides at the gate

Unrestricted mode allows every check that resolves to `deny` or `ask`, while the package keeps checking, logging, and attributing each one ([ADR 0016](../decisions/0016-policy-channels.md) §6).
It is neither a policy layer nor a rewrite of the composed ruleset: it is an override in `GateRunner.runDescriptor`, the one site every gate's check passes through, after the check and before escalation.
The check still runs, so the record shows the rule the mode overrode.

```text
gate -> check (pre-resolved or resolved)
          ├─ allow (rule / session grant) ----------------> decided by that rule or grant (unchanged)
          └─ deny | ask (rule, floor, sentinel, executed-command deny)
                ├─ unrestricted covers this node -> allow, decidedBy unrestricted
                ├─ deny ------------------------> block
                └─ ask -------------------------> escalate (links, then the terminal)
```

A check that already allows keeps its own decider, so `decidedBy.kind == "unrestricted"` names exactly what ran only because of the mode.
The review log writes `permission_request.unrestricted` with `resolution: "unrestricted"`, `resolvedAction` (what the check resolved to), the asking rule's `origin`, and `decidedBy: { kind: "unrestricted", setter, scope }`; the decision event reports `result: "allow"`, resolution `unrestricted`, and the `setter`.
No session grant is recorded, so turning the mode off asks again, and no prompt is shown and no authorizer link runs.
Every ask synthesized after resolution (the wrapper floor, the unparseable sentinels, an executed-command deny, a path or external-directory deny) arrives in the check's state, so none needs a special case.
What is not a policy decision still blocks: a gate that throws (`gate_error`) and a missing or unregistered tool.

The state is `UnrestrictedMode`, held in memory per node and never read from or written to a file.
Its scopes are `own` (this node's tool calls) and `spawned` (every in-process descendant's), each remembering its setter: the `--unrestricted` launch flag, which turns on both at `session_start`, or the `/permission-system:unrestricted` command.
Each node publishes its live mode object in a process-global registry keyed by session id, and a child walks its parent links (`AncestorNodes`) to the first ancestor whose `spawned` scope is on, so a toggle in the parent applies to a running child's next call.
An out-of-process child shares no `globalThis` and stays restricted.
While the mode covers a node, `AgentPrepHandler` withholds no tool and removes no skill for being denied.
`PermissionsService` queries keep reporting the composed policy, and a forwarded ask is answered by the serving node exactly as before: unrestricted is not policy.

### Fail-closed on an invalid non-global scope

When a config scope is present but fails to load or validate, the loader marks it invalid (`ScopeConfig.invalid`) instead of silently substituting an empty scope.
When that scope is one marked `floorsWhenInvalid` (every scope but the global `config.json`), the manager floors every `allow` in the composed ruleset to `ask` at composition, marked `floor: "fail-closed"` and keeping its origin (a check reports it as `ruleFloor`), so a permissive rule inherited from a lower-precedence scope cannot remain effective behind a higher scope that was meant to tighten it (#646).

```typescript
const failClosedScopes = scopes
  .filter((scope) => scope.floorsWhenInvalid && scope.config.invalid === true)
  .map((scope) => scope.name);
const effective =
  failClosedScopes.length > 0
    ? composed.map((r) => (r.action === "allow" ? { ...r, action: "ask", floor: "fail-closed" } : r))
    : composed;
```

It is deny-preserving (only `allow` is touched) and applied at composition, so the display surfaces (`rulesInEffect`, `getToolPermission`) reflect the clamp too.
Global is excluded (its `floorsWhenInvalid` is `false`): it is the lowest precedence, so nothing more permissive is inherited when it fails.
A floored `ask` escalates like any other, so auto-approve, when it covers the ask, still answers it.

### Discriminating delegation: a model `Authorizer`

Nothing constrains an `Authorizer` to be deterministic.
`LocalUserAuthorizer` is already a non-deterministic oracle — the human — and the determinism principle governs *recorded* authority (`evaluate()`), never the live-authority layer.
A model (e.g. Claude Haiku) can hold an `Authorizer` role on the same terms: it is live authority, so it never touches `evaluate()` or the deterministic core.

The design is settled in [ADR 0007](../decisions/0007-model-judge-authorizer-chain-adr.md); the essentials follow.

**The live-authority layer is a Chain of Responsibility.**
Each link returns `allow | deny | defer | allow_units`; on `defer` the next link decides.
On a bash chain, `allow_units` settles the asking units it names and passes the next link the ask narrowed to the rest (ADR 0007 §9), so the prompt and its session grant name only what is still undecided.
The chain ends at a **terminal that cannot defer** — today the human (`LocalUserAuthorizer`), the headless `DenyingAuthorizer`, or `ParentAuthorizer` (terminal for its node, forwarding up to the parent node's chain — the [recursion](#the-recursion) above).
The invariant is type-level: a terminal returns only `allow | deny`, so a deferring link cannot occupy the terminal slot.
`selectAuthorizer` becomes the terminal-selection step of `composeAuthorizerChain` — registered non-terminal links, then the context-selected terminal.

**One chain per node.**
An ask is adjudicated by exactly one node's chain: the node whose terminal decides it (ADR 0007 §7).
A subagent node's terminal relays the ask to a serving node, which escalates it through *its* chain over the same child-fixed facts — so a relaying node resolves no links, and records `authorizer_chain_delegated` rather than reporting each configured name as a fail-safe skip.
An adjudicating node records `authorizer_chain_resolved` with the names it consulted, since a deferring link decides nothing and otherwise leaves no evidence it ran.

```text
ask -> [ model-judge link ] --defer--> … --defer--> [ terminal: human | Parent | Denying ]
              ├─ deny (with teaching reason)   -> denied
              ├─ allow (slice 2, if not excluded) -> permitted
              ├─ allow_units (some of a chain)  -> next link, with the rest
              └─ defer                          -> next link
```

**The model judge is a non-terminal link**, not a decorator or a fourth channel.
It reviews an `ask`, decides the ones it is confident about, and defers the rest to its successor — a middle rung between prompt-everything and allow-everything.
Denies are decided by recorded authority and structurally never reach an `Authorizer`, so a model link cannot grant a hard deny; the safeguard for a sensitive resource stays an explicit `deny` rule, which survives the model just as it survives auto-approve.

The verdict range is `allow | deny | defer` — a superset of the earlier allow-or-escalate framing — because the first use case is **deny-first**.
A fourth verdict, `allow_units`, is a partial allow of a bash chain, which the envelope caps exactly as `allow`.
A light model reviews `external_directory` asks, denies an errant "typo" path with a teaching `reason` (wrong path; correct location) so the invoking model self-corrects, and defers everything else.
A second use case adjudicates **opaque bash**: the model decomposes a `bash -c "…"` / `eval` command and queries the deterministic engine per sub-command through an injected, narrow `PermissionQuery` (never a reach-through to `PermissionsService`), allowing only what the engine already grants for the pieces it identifies.
The two are one link on a **capability gradient**: the deny/defer reviewer is strictly more restrictive and ships first; the allow-capable adjudicator loosens privilege and is gated behind the full envelope (hard exclusions, audit `origin: "authorizer:model"`, non-persistence, off by default), because its safety property holds only if the model's decomposition is faithful.

Registration mirrors `registerToolAccessExtractor`: a downstream extension offers a **named** capability (`registerAuthorizer("model-judge", …)`) on `permissions:ready`, and this package makes no LLM call itself.
Three invariants govern the seam: config order (not registration order) fixes the security-relevant chain order; a missing configured link is skipped fail-safe (more prompting, never less); and **registration alone grants no authority** — a link decides nothing until the operator names it in the `authorizerChain` config (opt-in).
Bounded delegation is operator config this package enforces at a checkpoint that downgrades an excluded-surface `allow` to `defer`, with the whole `path` and `external_directory` families excluded; the one exception is a bash `external_directory` ask whose every flagged path names nothing on disk below the filesystem root (ADR 0007 §8), which a link may allow and the review log records.
The model's provider/prompt/threshold live in the downstream extension's own config.

This is the principled successor to the per-command argument-position work deferred from [#509].
The bash path projection surfaces a bare token that names a real file ([#645]) and deliberately accepts a fail-safe false positive (`grep id_rsa secrets.txt` prompts when an `id_rsa` file happens to exist); that false positive lives on the *ask-producing* side of `evaluate()`, and the model link dismisses it on the *ask-consuming* side without hard-coding per-command file-argument tables.
This split is the layering principle ADR 0009 set and [ADR 0017](../decisions/0017-bash-path-reading-is-best-effort.md) §4 keeps: the deterministic layer biases toward surfacing because over-suppression is unrecoverable, and the judge absorbs the surplus.
The two compose cleanly because a promoted token emits the same structured descriptor a prefixed path does, so a link needs no promotion-specific knowledge.

**Dogfooded:** a first-party monorepo package (`packages/pi-permission-model-judge`) implements the deny-first typo-path reviewer against the real seam, so `registerAuthorizer` is born consumed (the [#267] vacant-surface guard).

### Resolved direction

These were the open decisions; they are now settled and shipped (full rationale in [history/phase-9-authorizer-spine.md](history/phase-9-authorizer-spine.md)).

1. **Serving is resolution.**
   A serving node runs `evaluate()` against its recorded authority then escalates to its own `Authorizer` on `ask`, carrying the forwarded ask's provenance as data so the `permissions:ui_prompt` broadcast stays non-degraded.
2. **Multi-level escalation: admitted, not shipped.**
   A middle node's chain terminates in a `ParentAuthorizer`, so re-escalation needs no special-casing; the tree is depth-2 today (pi-subagents' recursion guard), and a one-hop canary flags any future break.
3. **Full delegation of authority down the tree.**
   A subagent inherits its ancestors' `allow`/`deny` rules, and its asks reach the serving node, whose auto-approve may cover them; because auto-approve never overrides a `deny`, the safeguard for a cheaper delegate is an explicit `deny` in its per-agent frontmatter, not an `ask`.
4. **Grant scope is human-selectable.**
   Approving a forwarded request "for this session" offers root / parent / requesting-subagent scope (requesting subagent pre-selected); "parent" and "root" coincide until trees deepen.

### Remaining design work

**Access-intent extraction** is the one genuinely open piece, and the foundation for the path surface of the decisions above.
The package's center of mass is not the decision engine (tiny, pure) but turning `(toolName, input)` into "what is being accessed" — bash decomposition, MCP target derivation, path extraction, external-directory detection.
This is a distinct domain (access intent) that gates should *emit* and a single `resolve(intent)` should answer, so adding a gate cannot widen the resolver surface.
The [#393] false-green (a stubbed-but-unrouted resolver method silently passing `allow`) was the probe pointing at it: the resolver surface was `resolve` + `resolvePathPolicy`, widening per gate, until Phase 6 Step 6 ([#478]) collapsed it to one `resolve(intent)`.
[#418] is a second probe, from the access-path side: both external-directory gates matched config patterns against the symlink-resolved path because a single `string` carries a path that is simultaneously a containment value (canonical, for the outside-CWD boundary) and a match value (lexical, as the user typed it), with no type distinction — so the canonical form leaked into matching and defeated a configured `/tmp/*` allow.
The same conflation lived in `BashProgram.externalPaths(): string[]`, which returned only the canonical form and so lost the typed value the matcher needed.
The fix's `getExternalDirectoryPolicyValues` helper (the union of lexical aliases and the canonical path) was the embryo of the access-path: `AccessPath` ([#476]) now holds both forms behind distinct `matchValues()` and boundary accessors, making the misuse a compile error; `BashProgram.externalPaths()` now returns `AccessPath[]` and one external-directory policy check can replace the two parallel gates that independently acquired this bug.
The tractable first slice was the access-path value object seeded by [#418]: it removed the path-representation conflation and the duplicate external-directory gate without waiting on principal identity or cross-session portability.
Principal identity and path portability across cwds — a subagent in a `pi-subagents-worktrees` worktree resolves paths against a different root than the parent — are now settled: [ADR 0008](../decisions/0008-cross-session-access-intent.md) (Phase 12) fixes a path-shaped ask's portable meaning at the child (the child's lexical ∪ canonical `matchValues()` plus canonical `boundaryValue()`), carries it onto the forwarded wire as `ForwardedAccessIntent`, and makes serving agent-scoped (`requesterAgentName` decision-participating).
A forwarded ask now resolves against the child-fixed alias set rather than a re-derivation through the parent's `PathNormalizer`/cwd.
With principal identity and path portability delivered, this domain has no further genuinely open piece; a non-path serving refinement (a per-surface `Authorizer` chain exclusion beyond `external_directory`/secret-shaped `path`) remains a candidate but is not scheduled.

### Beyond the target: a non-deterministic access-intent classifier

This is a **more distant** direction than the target above — noted as a candidate extension point, not planned work.

Access-intent extraction is deterministic by design: `(toolName, input)` becomes "what is being accessed" through bash decomposition, MCP target derivation, and path rules.
A second, independent place non-determinism could one day enter is a model that *classifies* access intent **before** `evaluate()` — deciding, for instance, that `id_rsa` in `git grep id_rsa` is a search pattern rather than a file, so no path candidate is emitted at all.

The classifier differs from the [`ModelTriageAuthorizer`](#discriminating-delegation-a-model-authorizer) in *where the model sits*.
The classifier feeds **recorded** authority — it shapes the intent `evaluate()` rules on — whereas the Authorizer holds **live** authority and answers the `ask`.
A wrong classifier call is a misread of what is being accessed; a wrong Authorizer call is a mis-granted decision.
Because the classifier changes the *input* to the deterministic core, it weakens the "same `(toolName, input)` yields the same ruling" property more subtly than the Authorizer does — the model output becomes part of the intent — so it warrants its own decision record and is deliberately out of scope for the current target.
The access-intent domain the gates emit into is the natural seam for such a pluggable classifier: deterministic today, model-assisted only if and when that trade is made by name.

### Beyond the target: a pluggable escalation seam

The **registration seam** this section anticipated is now designed: [ADR 0007](../decisions/0007-model-judge-authorizer-chain-adr.md) settles the `Authorizer` chain and its named-link registration (`registerAuthorizer`), with the model judge as its first consumer.
What remains a **more distant** direction — a candidate extension point, not planned work — is applying that same seam to *replace the terminal* (a delegation framework other than pi-subagents, a chat-approval bot, or a remote review surface *as* the authority) and refactoring the built-in subagent integration to register through it.

The [#261]/[#267] inversion made pi-subagents pure — it publishes its child lifecycle and knows nothing about consumers ([ADR-0002]) — but the purity is one-sided: this package is the integration owner.
It knows pi-subagents' event channel names (`subagent-lifecycle-events.ts`), hardcodes an env-hint inventory of known third-party subagent extensions (`SUBAGENT_ENV_HINT_KEYS`), and bakes in a session-directory heuristic.
Supporting a new delegation framework — or something that is not a subagent extension at all, such as a chat-approval bot or a remote review surface — means editing this package.

The subagent machinery decomposes into three roles a seam would name and separate:

- **Detection** — is this session a delegated context?
  This is an Authorizer-selection predicate; [#529]'s `SubagentDetection` gives it one owner.
- **Target resolution** — where does authority live for this session; which node serves the escalation (`resolvePermissionForwardingTarget` today).
- **Transport** — how an `ask` travels to that authority and the ruling returns (the file-based request/response polling today; [#530]'s escalation-up role, `ParentAuthorizer` since [#555]).

A registered provider is exactly a selection predicate plus a `ParentAuthorizer`-shaped transport: "when my predicate matches this session and recorded authority is silent, escalate through me."
The `Authorizer` spine is therefore the seam — this direction is the spine's registration story, not a mechanism beside it.

Two shapes, the second generalizing the first:

1. **A bridge extension** — a third package subscribes to pi-subagents' lifecycle and registers with this package's public seam, leaving both cores pure.
   A dedicated glue extension knowing both ends is the sanctioned complement of the rule against outbound bridges *from a core*.
2. **A dogfooded provider seam** — this package defines the registration API and implements its own built-in pi-subagents integration through it, the way `registerToolAccessExtractor` / `registerToolInputFormatter` already let extensions plug the gates; third parties register on equal terms and the zero-config default survives.

A history guard: this re-introduces an inbound registration surface of the kind [#267] retired.
It differs in kind — consumer-agnostic, documented for third parties, and consumed by the built-in provider itself, so it cannot go vacant the way the two-method `registerSubagentSession` RPC did.

Any design must honor the standing constraints: registration lands synchronously before `bindExtensions()`; cross-session visibility rides `globalThis` + `Symbol.for()` (the [#296] bus-split lesson); a provider is live authority only and never touches `evaluate()`; and a session no provider claims selects `DenyingAuthorizer` — least privilege, unchanged.
It sequences after the Phase 9 spine and warrants its own decision record.

### Naming

The concept and the code role take two grammatical forms of one root, each for what it correctly denotes:

- **`authority`** (mass noun) — the right to decide; used for the concept ("recorded authority," "where authority lives").
- **`Authorizer`** (count noun) — the entity that holds it; used for the interface and its implementations.

`Authorizer` is domain-idiomatic: AWS Lambda "authorizers" and OAuth's authorization server return allow/deny, so the term already denotes an entity that can refuse.

## Module structure

```text
src/
├── index.ts                  Extension factory: builds every collaborator and registers the event handlers, commands, and flags
├── service.ts                The published cross-extension API: `PermissionsService` and its session-keyed accessors
├── types.ts                  Core type definitions shared across the domains, with their type guards
├── value-guards.ts           Runtime guards for reading untyped values
├── permission-request-id.ts  Mints a permission request's id and checks that one can name a file
│
├── config/               Configuration domain: reads, validates, holds, and reflects configuration for `policy/` and the rest of the extension
│   ├── agent-frontmatter.ts `parseAgentFrontmatter`: an agent definition's `permission:` block, validated as a config file's is
│   ├── command-effects-config.ts  `DeclaredCommandEffects`: the user's `commandEffects` declarations, scope stamped, and the detectors for ignored ones
│   ├── config-file-reader.ts `ConfigFileReader`: parses each config file once per mtime stamp and caches the result
│   ├── config-file-writer.ts `writeConfigValues` and `writeConfigRules`: edit a config file in place, verify it, and restore it on failure
│   ├── config-loader.ts     `loadAndMergeConfigs`: reads, validates, and merges the config files in precedence order, collecting issues
│   ├── config-schema.ts     Zod schemas for the config file; source of the config types and the published JSON Schema
│   ├── config-store.ts      `ConfigStore`: the current extension config, its declarations and issues, and the settings save
│   ├── config-issue-reporter.ts `ConfigIssueReporter`: tells the operator each config issue once
│   ├── dialog-keys.ts       `resolveDialogKeys`: the inline dialog's hotkeys, reconciled from config and defaults
│   ├── config-paths.ts      Where each scope's config, agent definitions, logs, and legacy files live
│   ├── rule-saver.ts        `RuleSaver`: saves the rules a human chose at the prompt into a scope's `config.local.json`
│   ├── config-reporter.ts   Builds the `config.resolved` log entry
│   ├── config-modal.ts      The `/permission-system:settings` command and its settings modal
│   ├── extension-config.ts  The runtime knobs: their type, defaults, and normalization from the merged config
│   ├── extension-paths.ts   `ExtensionPaths`: the forwarding, log, infrastructure-read, and self-protected paths, computed at startup
│   ├── launch-flags.ts      The names of the launch flags that relax policy
│   ├── policy-loader.ts     `FilePolicyLoader`: each scope's permission rules, and the MCP server names, read from disk
│   └── policy-issue-reporter.ts `PolicyIssueReporter`: tells the operator each problem found composing an agent's policy once
├── policy/               Policy domain: the rule model and the composition that turns configuration into a decision
│   ├── rule.ts                 `evaluate`, the last-match-wins rule engine, with the `Rule` and `RuleOrigin` types and the session layer's precedence
│   ├── normalize.ts            Turns one scope's flat permission config into rules, expanding directional sugar and relocating `mcp__` keys
│   ├── synthesize.ts           Synthesizes the universal default and the MCP baseline, and joins the rule layers into one ruleset
│   ├── wildcard-matcher.ts     Compiles a wildcard pattern once and matches values against it
│   ├── scope-composition.ts    `composeScopes`: the config layer composed scope by scope, each rule stamped with the file that wrote it
│   ├── rule-suspension.ts      `RuleSuspension`: which config rules are suspended, and the identity that names one
│   ├── suspension-audit.ts     `SuspensionAudit`: records, once per request, the suspended rules that would have decided its checks
│   ├── permission-merge.ts     `mergeFlatPermissions`, the runtime-config view's merge behind the permissive-bash warning
│   ├── restrictiveness.ts      Picks the most restrictive of several check results
│   ├── permission-manager.ts   Composes an agent's ruleset from its scopes and answers `check(intent)` against it
│   ├── permission-resolver.ts  `PermissionResolver`: answers an access intent with the session rules applied; what the gates and the service ask
│   ├── rules-in-effect.ts      Lists every rule in evaluation order for the rules view, marking the suspended ones and the session rules a config deny shadows
│   ├── executed-command-deny.ts `firstExecutedCommandDeny`: the first deny on a command that a wrapper unit runs
│   ├── serving-policy.ts       `ResolverServingPolicy`: this node's recorded answer to a request a child session forwarded
│   ├── self-protection.ts      `floorToHumanOnlyAsk`: turns a check on a self-protected target into an ask only a human may approve
│   └── permission-gate.ts      `applyPermissionGate`: turns a resolved state into allow or block, escalating an ask
├── session/              Session domain: the state scoped to one session's lifetime — its lifecycle owner, its approvals, its identity, and its agent name
│   ├── permission-session.ts         `PermissionSession`: owns the session's context, config access, skill entries, and path normalizer
│   ├── session-rules.ts              `SessionRules`: the in-memory store of rules granted or edited this session
│   ├── suspended-rules.ts            `SuspendedRules`: the in-memory store of config rules suspended this session
│   ├── rules-view.ts                 Text, search, and ordering of the rules view's rows, with no TUI
│   ├── rules-command.ts              `/permission-system:rules`: the interactive view of the rules in effect, its session-rule edits, and its suspensions
│   ├── labeled-rule.ts               `labeledRule`: a full-width horizontal rule with labels embedded, for the rules view's chrome
│   ├── session-approval.ts           `SessionApproval`: the grants one approval records, at the width the human chose
│   ├── approval-grant.ts             `ApprovalGrant`: one pattern approved on one surface, with the grant-width vocabulary over it
│   ├── session-approval-recorder.ts  `SessionApprovalRecorder`: the interface for recording a session approval
│   ├── session-identity.ts           `readSessionId`: this node's own session id, or `null` when the host exposes none
│   └── active-agent.ts               Reads the active agent's name from the session entries or the system prompt
├── access-intent/        Access-intent domain: turns `(toolName, input)` into what is being accessed
│   ├── path-normalization.ts  Derives a path's lexical, canonical, and rule-matching forms, behind `AccessPath`
│   ├── access-intent.ts       `AccessIntent`: what a gate asks about, and the resolved form the manager consumes
│   ├── access-path.ts         `AccessPath`: one accessed path, with separate forms for matching, containment, and display
│   ├── tool-kind.ts           `classifyToolKind`: what kind of access a tool name means, and which tools run a shell command
│   ├── input-normalizer.ts    Turns a tool's input into the surface and candidate values that rules match
│   ├── mcp-targets.ts         Derives the names an MCP call can be matched under, for the proxy tool and Pi's own MCP tools
│   ├── tool-input-path.ts     `getToolInputPath`: the filesystem path in a tool's input, and what supplied it
│   ├── path-surfaces.ts       The path tools and surfaces, and which read or write surface an access lands on
│   ├── effect.ts              The read, write, or unproven effect of an access, and what established it
│   └── bash/
│       ├── parser.ts                    Lazy tree-sitter-bash parser whose trees carry the grammar corrections; `getParser`
│       ├── parse-health.ts              Whether the grammar resolved the syntax at or within a node; `parseUnresolvedAt`
│       ├── node-text.ts                 Reads argument nodes as the shell would pass them to one program; `WordReader`
│       ├── nested-execution.ts          What counts as a nested execution, for both bash surfaces; `forEachExecutionIn`
│       ├── shell-variable-expansion.ts  Resolves `HOME` and `PWD` references as one program sees them; `ShellVariables`
│       ├── command-effects.ts           What a command word or redirect operator proves it reads or writes; `PURE_READER_CORE`
│       ├── option-guards.ts             Matches the option spellings that withdraw a read claim; `optionGuard`
│       ├── declared-command-effects.ts  Applies a user's `commandEffects` declaration to one command; `proveDeclaredEffect`
│       ├── sed-invocation.ts            Proves whether a `sed` command line only reads; `sedWithdrawsReadClaim`
│       ├── awk-invocation.ts            Proves whether an `awk` command line only reads; `awkWithdrawsReadClaim`
│       ├── token-collection.ts          Collects path-candidate tokens with their effect and role; `collectPathCandidateTokens`
│       ├── unresolved-salvage.ts        Re-parses regions the grammar could not resolve so they are gated; `withSalvagedRoots`
│       ├── heredoc-free-lines.ts        Spells an unparsed heredoc's line without its heredoc; `heredocFreeLinesWithin`
│       ├── command-enumeration.ts       Lists the command units of a parsed program for the bash rules; `collectCommands`
│       ├── pi-launch.ts                 Detects a command that launches Pi with a policy-relaxing flag; `launchesRelaxedPi`
│       ├── wrapper-analysis.ts          What a wrapper command runs, and whether its floor still holds; `floorExemptionOf`
│       ├── bash-path-resolver.ts        Resolves a program's path tokens against its working directory; `BashPathResolver`
│       ├── redirect-analysis.ts         Reads what a redirect node proves about its destination; `redirectMayWriteFile`
│       ├── redirect-arguments.ts        Hands words the grammar hung on a redirect back to the command; `reattachRedirectArguments`
│       ├── parse-view.ts                Shared walk and node views for the grammar corrections; `rewriteStatements`
│       ├── heredoc-tails.ts             Moves the rest of a heredoc's line out of the heredoc node; `hoistHeredocTails`
│       ├── msys-bash-tokens.ts          Classifies a win32 bash token by its MSYS mount shape; `classifyWin32BashToken`
│       ├── token-classification.ts      Decides by shape whether a token could name a path; `classifyTokenAsRuleCandidate`
│       ├── program.ts                   A bash command parsed once, with its units and paths resolved; `BashProgram`
│       ├── bash-arity.ts                Command arity table for session-approval pattern suggestions; `ARITY`
│       └── async-cache.ts               Memoizes an async factory and retries after a failure; `memoizeAsyncWithRetry`
├── path/                 Path-language domain: Windows and POSIX path rules, and the operations built on them
│   ├── path-flavor.ts             `PathFlavor`: one platform's path syntax, case folding, and containment
│   ├── native-tool-target.ts      `resolveNativeToolTarget`: the file a built-in Pi file tool opens for its `path` argument
│   ├── canonicalize-path.ts       `canonicalizePath`: resolves symlinks and stored spelling as far as the path exists
│   ├── path-containment.ts        Tests whether a canonical path lies outside the working directory
│   ├── approval-pattern.ts        `deriveApprovalPatterns`: the patterns a session approval of a path records
│   ├── pi-infrastructure-read.ts  `isPiInfrastructureRead`: whether a read inside Pi's own directories is allowed automatically
│   ├── path-normalizer.ts         `PathNormalizer`: interprets raw paths for one session, with its platform and working directory built in
│   ├── protected-paths.ts         `ProtectedPaths`: which protected root, if any, contains a path
│   ├── skill-files.ts             `SkillFiles`: which skills a path belongs to
│   ├── expand-home.ts             `expandHomePath`: expands a leading `~`, `$HOME`, or `${HOME}`
│   ├── safe-system-paths.ts       The OS device files that need no external-directory check
│   └── node-modules-discovery.ts  Finds the global `node_modules` directory
├── handlers/             Handler classes for Pi's extension events, with narrow constructor injection
│   ├── index.ts                    Barrel re-exports
│   ├── lifecycle.ts                `SessionLifecycleHandler`: session start, reload, and shutdown
│   ├── before-agent-start.ts       `AgentPrepHandler`: filters the active tools and skills for the turn and states a subagent's tool surface
│   ├── session-turn-prep.ts        `SessionTurnPrep`: brings the node up to date before each turn
│   ├── permission-gate-handler.ts  `PermissionGateHandler`: validates tool calls and skill input and hands them to the gate pipelines
│   ├── tool-call-boundary.ts       `createFailClosedToolCall`: the `tool_call` handler Pi sees, which turns a gate outcome or a throw into a result
│   └── gates/            Pure descriptor factories + runner
│       ├── types.ts                      `GateOutcome` and `ToolCallContext`
│       ├── descriptor.ts                 `GateDescriptor`, what a gate produces for the runner, and the deny-first ordering over gates
│       ├── runner.ts                     `GateRunner`: resolves one gate, escalates an ask, logs and broadcasts the decision, records a grant
│       ├── tool-call-gate-pipeline.ts    `ToolCallGatePipeline`: assembles the seven gates for a tool call and runs them
│       ├── skill-input-gate-pipeline.ts  `SkillInputGatePipeline`: checks a `/skill:` input and shows the deny notice
│       ├── helpers.ts                    Shared builders for log context, prompt details, access facts, and decision events
│       ├── skill-read.ts                 `describeSkillReadGate`: the gate for reading a skill's files
│       ├── skill-input.ts                `describeSkillInputGate`: the gate for invoking a skill by name
│       ├── external-directory.ts         `describeExternalDirectoryGate`: the gate for a tool's path outside the working directory
│       ├── external-directory-policy.ts  The `external_directory` policy check both external-directory gates share
│       ├── bash-external-directory.ts    `describeBashExternalDirectoryGate`: the gate for a command's paths outside the working directory
│       ├── bash-path.ts                  `describeBashPathGate`: the `path` rules applied to a command's path tokens
│       ├── bash-command.ts               `resolveBashCommandCheck`: one verdict for a command from the `bash` rules on each of its units
│       ├── path.ts                       `describePathGate`: the `path` rules applied to a tool's path
│       ├── path-session-suggester.ts     `PathSessionSuggester`: the session grant a path ask offers
│       ├── self-protection.ts            `describeSelfProtectionGate`: the human-only ask for writes to policy files and relaxed `pi` launches
│       └── tool.ts                       `describeToolGate`: the per-tool gate, with its session option
├── authority/            Subagent detection, the Authorizer spine, and forwarded-permission escalation
│   ├── authorizer.ts                   The link and terminal authorizer contracts, and `selectAuthorizer`, which picks who decides this node's asks
│   ├── authorizer-chain.ts             `composeAuthorizerChain`: runs the configured links in order ahead of the terminal
│   ├── decider.ts                      `Decider`: the record of what decided a request, and the guard that reads one off disk
│   ├── decision-resolution.ts          `resolutionFor`: names how a decision was reached, from its decider
│   ├── authorizer-registry.ts          `AuthorizerRegistry`: the links sibling extensions register, by name
│   ├── ask-narrowing.ts                `narrowAsk`: the ask left once a link allowed some of a bash chain's units
│   ├── delegation-envelope.ts          `encloseInDelegationEnvelope`: caps what a link may allow, whatever its verdict
│   ├── ask-dialog-queue.ts             `AskDialogQueue`: shows this session's prompts one at a time
│   ├── answer-window.ts                `AnswerWindow`: the clock a shown prompt waits on before it denies
│   ├── local-user-authorizer.ts        `LocalUserAuthorizer`: asks the human at this session, and carries out a rule save
│   ├── permission-dialog.ts            The prompt's decision types and options, and the `select`/`input` fallback dialog
│   ├── permission-prompt-decision.ts   `reducePrompt`: the inline dialog's keystroke-to-decision model, with no UI
│   ├── permission-prompt-component.ts  `requestPermissionDecision`: picks the prompt surface, and draws the inline dialog
│   ├── bracketed-paste.ts              `collapsePastedNewlines`: keeps a multi-line paste readable in a one-line field
│   ├── denying-authorizer.ts           `DenyingAuthorizer`: the terminal for a session nobody can answer
│   ├── auto-approval.ts                `AutoApproval`: this session's auto-approve scopes, and the terminal that approves under them
│   ├── auto-approve-command.ts         The `/permission-system:auto-approve` command
│   ├── unrestricted-mode.ts            `UnrestrictedMode`: this node's unrestricted scopes, and those its ancestors extend to it
│   ├── unrestricted-registry.ts        `UnrestrictedSessionRegistry`: each in-process node's published unrestricted mode
│   ├── unrestricted-command.ts         The `/permission-system:unrestricted` command
│   ├── authorizer-selection.ts         `AuthorizerSelection`: holds the session's authority and escalates each ask to it
│   ├── authorizer-chain-audit.ts       `AuthorizerChainAudit`: reports a configured link that is not registered here
│   ├── permission-prompter.ts          `PermissionPrompter`: brackets each escalated ask with its review-log entries
│   ├── subagent-detection.ts           `SubagentDetection`: answers whether this session is a subagent
│   ├── subagent-context.ts             The registry, environment, and directory checks behind subagent detection
│   ├── subagent-registry.ts            `SubagentSessionRegistry`: the in-process child sessions and their parents
│   ├── serving-registry.ts             `ServingSessionRegistry`: which in-process sessions are draining a forwarding inbox
│   ├── forwarding-liveness.ts          `ServingHeartbeatStore`: which sessions in other processes are draining one, from heartbeat files
│   ├── subagent-lifecycle-events.ts    `subscribeSubagentLifecycle`: hands pi-subagents' child events to their owners
│   ├── child-node-audit.ts             `ChildNodeAudit`: reports an in-process child that runs with no permission node
│   ├── ancestor-nodes.ts               `AncestorNodes`: walks this node's in-process ancestors, nearest first
│   ├── inherited-registrations.ts      Extractor and formatter lookups that fall back to an ancestor's registrations
│   ├── forwarder-context.ts            `ForwarderContext`: the slice of the session context forwarding reads
│   ├── permission-forwarding.ts        The forwarded request and response types, their paths, and the forwarding target
│   ├── approval-escalator.ts           `ParentAuthorizer`: forwards an ask to the parent session and waits for its answer
│   ├── forwarded-request-schema.ts     `forwardedPermissionRequestSchema`: parses a forwarded request file
│   ├── forwarded-request-server.ts     `ForwardedRequestServer`: answers the asks other sessions forwarded here
│   ├── forwarding-io.ts                Reads, writes, and cleans up the forwarding files and directories
│   ├── transient-fs-retry.ts           `retryOnTransientFsError`: retries a file operation a passing lock rejected
│   └── forwarding-manager.ts           `ForwardingManager`: polls this session's forwarding inbox and announces it is served
├── exposure/             Tool-exposure pass (`before_agent_start`): what the agent is shown before it starts
│   ├── tool-registry.ts            Reads Pi's tool registry and checks that a requested tool is registered
│   ├── tool-surface-baseline.ts    `ToolSurfaceBaseline`: the session's tool surface before policy filters it
│   ├── tool-surface-prompt.ts      Renders a subagent child's tools and rules as prompt section contents
│   └── skill-prompt-sanitizer.ts   Lists the skills a prompt names and removes the ones policy denies
├── tool-input/           Tool-input domain: reading a tool's input and shaping it into a fact
│   ├── tool-input-preview.ts              Text utilities and the prompt and log serializers for tool input
│   ├── tool-input-prompt-formatters.ts    Prompt previews for the edit, write, and read tools
│   ├── tool-preview-formatter.ts          `ToolPreviewFormatter`: a tool input's preview for the prompt and the log
│   ├── tool-input-formatter-registry.ts   Registry of extension-supplied input preview formatters
│   ├── tool-access-extractor-registry.ts  Registry of extension-supplied extractors for the path a tool touches
│   └── builtin-tool-input-formatters.ts   The formatters registered at startup, for MCP calls
├── presentation/         Prompt presentation: the payload a gate emits, and the renders over it (ADR 0011)
│   ├── prompt-payload.ts         `PromptPayload`: the structured description of an ask, and its guard for the wire
│   ├── tool-ask-payload.ts       Builds the payload for a bash, MCP, or generic-tool ask, and narrows a bash one
│   ├── path-ask-payload.ts       Builds the payloads for path and external-directory asks
│   ├── skill-ask-payload.ts      Builds the payloads for loading a skill and for reading one of its files
│   ├── forwarded-ask-payload.ts  Builds the payload for an ask forwarded from a subagent
│   ├── dialog-renderer.ts        `renderPromptDialog`: the bounded render a human decides from, and its budgets
│   ├── line-fitting.ts           Fits rendered lines to a terminal width
│   ├── prompt-notification.ts    What a prompt's terminal notification says, and the bytes that send it
│   ├── fact-vocabulary.ts        Names what an ask flags and why a path ask landed on its direction
│   ├── agent-renderer.ts         `renderRefusal`: the text the agent reads when a call is refused
│   ├── review-log-renderer.ts    The payload facts the review log records
│   ├── pattern-suggest.ts        Suggests session-approval patterns and labels the options that grant them
│   ├── rule-save-summary.ts      What the human reads around a rule saved from the prompt (ADR 0016 §4)
│   └── permission-prompts.ts     Block reasons for a missing or unknown tool name
├── logging/              Logging domain: the JSONL writer and everything bounding what it may write
│   ├── logging.ts               Review and debug log writer: masks, bounds, and redacts every line it appends
│   ├── log-field-cap.ts         The review log's width bound: narrows every string by length alone
│   ├── log-redaction.ts         The sensitive-name predicate, applied to log keys
│   ├── command-redaction.ts     Masks secrets bound to sensitive names inside a bash command
│   ├── log-file-permissions.ts  Owner-only file modes, shared with the forwarding files
│   ├── json-safe-stringify.ts   JSON serialization that tolerates errors, bigints, and cycles
│   ├── session-logger.ts        `SessionLogger`: the review, debug, and warning surface handlers depend on
│   ├── decision-reporter.ts     Reports a gate's outcome to the review log and the decision channel
│   └── decision-audit.ts        Per-session decision counters and the shutdown summary
└── service/              Cross-extension service surface: the in-process service, its lifecycle, and the event channels
    ├── permissions-service.ts   `LocalPermissionsService`: this node's `PermissionsService` implementation
    ├── service-lifecycle.ts     Publishes and withdraws this node's service, and announces it on the ready channel
    ├── permission-events.ts     Event channel names, payload types, and emit helpers
    ├── permission-ui-prompt.ts  Builds the `permissions:ui_prompt` event payload
    └── bash-advisory-check.ts   Answers a bash policy query through the gate's own decomposition
```

### Directory vocabulary

The tree above is a **rule**, not a description.
A new module goes to the directory named here when it is written — not when a later phase happens to rewrite it.

| Directory             | Holds                                                                       | Does not hold                                     |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------------- |
| `config/`             | Reading, validating, holding, and reflecting configuration                  | Deciding anything from it                         |
| `policy/`             | The rule model and the composition that turns configuration into a decision | File I/O, or any gate                             |
| `session/`            | State scoped to one session's lifetime                                      | Anything a second session could share             |
| `access-intent/`      | Turning `(toolName, input)` into what is being accessed                     | Any verdict; it is policy-free (ADR 0017)         |
| `access-intent/bash/` | The bash decomposition and its lookup tables                                | Anything importing `handlers/`                    |
| `path/`               | The platform's path language and the derivations over it                    | A `process.platform` read (lint-guarded)          |
| `handlers/`           | The Pi event handlers and their narrow injection                            | Domain logic                                      |
| `handlers/gates/`     | The gate descriptors and the runner                                         | Anything a non-gate consumer needs                |
| `authority/`          | Subagent detection, the `Authorizer` spine, cross-session forwarding        | The deterministic layer's own decisions           |
| `exposure/`           | The `before_agent_start` pass deciding what the agent is shown              | Authorization — the `tool_call` gate re-decides   |
| `tool-input/`         | Reading a tool's input and shaping it into a fact                           | Deciding on that fact                             |
| `presentation/`       | The payload a gate emits and the renders over it (ADR 0011)                 | A decision, or a bound that inspects a value      |
| `logging/`            | The JSONL writer and every bound on what it may write                       | A second write path (`writeLine` is the only one) |
| `service/`            | This node's outward face: the service, its lifecycle, its channels          | A live capability on a bus payload                |

Five files stay at the root, and the list grows only by an explicit edit to this subsection:

- `index.ts` — the `pi.extensions` entry point.
- `service.ts` — the public API entry point, named by `package.json`'s sole `exports` entry and by the rollup declaration bundle.
- `types.ts`, `value-guards.ts`, `permission-request-id.ts` — package-wide leaves belonging to no domain, each read from directories that share nothing else.

The table is also encoded as fallow boundary **zones** (`boundaries` in the repo-root `.fallowrc.json`), one zone per directory plus a `pi-permission-system/core` zone for the five root files.
Each zone's `allow` list is the set of zones it imported when the zones were encoded, so the baseline reports zero violations and a **new** cross-zone edge is a finding (`boundary-violation`, severity `warn`, reported by `fallow dead-code` and `fallow audit` without failing either) and a `fallow decision-surface` `coupling-boundary` question in review.
Run `pnpm --silent fallow guard <file>` before adding a cross-directory import to see what the file's zone may import; when the new edge is intended, extend that zone's `allow` list in the same commit and say why in the commit body.
The zones are directory-scoped and coarse; the file-scoped ESLint `no-restricted-imports` rule on `permission-manager.ts` (the ADR 0002 string boundary) is finer and stays.

`policy/`'s "depends on `config/` for loading and on nothing above it" is encoded as `allowTypeOnly` for `authority`, `exposure`, and `session`: its five edges into them are all `import type` (`permission-gate.ts`, `permission-resolver.ts`), so a value import from any of the three is a violation while the type edges are not.
That check reads the `import type` **syntax**, not whether the imported symbol is a type: a plain `import { SomeType }` on one of those edges is reported.
`authority/` likewise has a type-only edge into `policy/`: a `rule` decider records the matched rule's `RuleOrigin`, which `decider.ts` imports as a type (through `types.ts`) to narrow it off the forwarding wire; the narrowing keeps its own scope and grant tables, so no runtime value crosses.

Three allowed edges run against the table's own direction: `config/` imports `mergeFlatPermissions` from `policy/` (`config-loader.ts`), `path/` imports `wildcardMatch` from `policy/` (`pi-infrastructure-read.ts`), and `service/` imports `resolveBashCommandCheck` from `handlers/` (`bash-advisory-check.ts`).
The ratchet admits them because they predate it; each is a lead for a later discovery round, not a violation today.

This supersedes the earlier convention that a domain directory grows only in the phase that rewrites its files, and never by a bulk move.
That rule was recorded as a Phase 8 non-goal and re-applied through Phase 14, and it is the reason the layout lapsed: issue-by-issue work only ever moves the files issues happen to touch, so cold modules accumulate at the root indefinitely.
Writing the target layout down is what replaces it — a module's home is now answerable without re-deriving it, and the same-directory import convention is lint-enforced for this package so the two cannot drift silently ([#837]).

[ADR-0002]: https://github.com/gotgenes/pi-packages/blob/main/packages/pi-subagents/docs/decisions/0002-extensions-on-a-minimal-core.md
[#261]: https://github.com/gotgenes/pi-packages/issues/261
[#267]: https://github.com/gotgenes/pi-packages/issues/267
[#296]: https://github.com/gotgenes/pi-packages/issues/296
[#298]: https://github.com/gotgenes/pi-packages/issues/298
[#302]: https://github.com/gotgenes/pi-packages/issues/302
[#385]: https://github.com/gotgenes/pi-packages/issues/385
[#393]: https://github.com/gotgenes/pi-packages/pull/393
[#418]: https://github.com/gotgenes/pi-packages/issues/418
[#476]: https://github.com/gotgenes/pi-packages/issues/476
[#478]: https://github.com/gotgenes/pi-packages/issues/478
[#502]: https://github.com/gotgenes/pi-packages/issues/502
[#509]: https://github.com/gotgenes/pi-packages/issues/509
[#529]: https://github.com/gotgenes/pi-packages/issues/529
[#530]: https://github.com/gotgenes/pi-packages/issues/530
[#531]: https://github.com/gotgenes/pi-packages/issues/531
[#555]: https://github.com/gotgenes/pi-packages/issues/555
[#620]: https://github.com/gotgenes/pi-packages/issues/620
[#645]: https://github.com/gotgenes/pi-packages/issues/645
[#710]: https://github.com/gotgenes/pi-packages/issues/710
[#815]: https://github.com/gotgenes/pi-packages/issues/815
[#837]: https://github.com/gotgenes/pi-packages/issues/837
[#873]: https://github.com/gotgenes/pi-packages/issues/873
[#909]: https://github.com/gotgenes/pi-packages/issues/909
[#965]: https://github.com/gotgenes/pi-packages/issues/965
