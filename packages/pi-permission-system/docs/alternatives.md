# Alternatives

Pi ships no permission system of its own, and many extensions fill that gap in different ways.
This page lists the ones we know of, grouped by how they decide, so you can pick the trade-off that fits you.

> **Point-in-time reference.**
> Last reviewed 2026-12-13.
> These packages change quickly, so check a package's own README before relying on a row here.

## How to read this page

The "In its own words" column quotes or abridges the description each package publishes.
The "What we read" column is filled only where we read the package's source, at the version shown.
An empty cell means we have not read that package, not that there is nothing to say about it.

Inclusion is not an endorsement, and omission is not a judgment.
The list came from npm registry and GitHub searches and will have gaps.
Corrections and additions are welcome as an [issue](https://github.com/gotgenes/pi-packages/issues).

## Where this package sits

This package decides with deterministic rules.
It parses each bash command, applies your rules to every command in it, and checks the paths it can read from the command against your `path` and `external_directory` rules, which is best-effort ([Known limits](known-limits.md)).
It forwards a subagent's asks to the session that can answer them.
It makes no model call, and it is a decision layer rather than a sandbox.
The README's [Scope and non-goals](../README.md#scope-and-non-goals) section says what it leaves to other tools.

## Pi itself

Pi's README says it "does not include a built-in permission system" and recommends containerizing or sandboxing Pi when you need a stronger boundary.
Its [containerization guide](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/containerization.md) covers the options it supports.
Its [example extensions](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/examples/extensions) include two small gates, `permission-gate.ts` and `protected-paths.ts`, that make a good starting point for writing your own.

## Companions that build on this package

These declare this package as a peer dependency and add a model reviewer behind its `ask`.
The README's [Downstream packages](../README.md#downstream-packages) section describes the ones we have reviewed.

| Package                                                                                                                  | In its own words                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| [`@gotgenes/pi-permission-model-judge`](https://www.npmjs.com/package/@gotgenes/pi-permission-model-judge) (first-party) | Deny-first typo-path model judge                                                                                                 |
| [`pi-permission-classifier`](https://www.npmjs.com/package/pi-permission-classifier)                                     | Auto-classifier Authorizer chain link for pi-permission-system: a light model reviews each ask and returns allow, deny, or defer |
| [`@erichll/pi-auto-review`](https://www.npmjs.com/package/@erichll/pi-auto-review)                                       | Fail-closed, model-backed approval broker for Pi                                                                                 |
| [`@mzwing/pi-permission-auto-review`](https://www.npmjs.com/package/@mzwing/pi-permission-auto-review)                   | Codex- and Claude Code-style automatic approval reviews for @gotgenes/pi-permission-system                                       |

## Rules matched against the command text

These match a rule against the command as one string and do not parse the shell.
They are small and easy to reason about, and a rule sees a compound command as a single piece of text.

| Package                                                                                        | In its own words                                                                     | What we read                                                                                                                   |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| [`pi-permission-system`](https://www.npmjs.com/package/pi-permission-system) by MasuRii        | Permission enforcement extension for the Pi coding agent.                            | 0.8.0: wildcard patterns against the whole command string, last match wins. This package began as a fork of it.                |
| [`pi-minimal-permission-system`](https://github.com/milanglacier/pi-minimal-permission-system) | Minimal permission enforcement extension for the Pi coding agent.                    | GitHub source: a regular expression against the whole command, last match wins, default `ask`.                                 |
| [`pi-amplike`](https://github.com/pasky/pi-amplike) (GitHub only)                              | Pi skills to replicate AmpCode experience - handoffs, modes, permissions, web access | GitHub source: its permissions extension matches glob or regular-expression rules against the whole command, first match wins. |

## Rules over a parsed command

These parse or tokenize the command and apply rules to the commands inside it.

| Package                                                                                                            | In its own words                                                                                                                        | What we read                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`pi-guard`](https://www.npmjs.com/package/pi-guard)                                                               | General-purpose permission system for pi tools, handling permissions for bash and file tools with extensible matchers for custom tools. | 1.6.0: parses with `unbash`, checks every command in a compound line, and looks inside a fixed table of wrappers. Redirect targets are checked against write rules; other arguments are not treated as paths. |
| [`@aliou/pi-guardrails`](https://www.npmjs.com/package/@aliou/pi-guardrails)                                       | No description published.                                                                                                               | 0.24.1: parses with its own shell parser and prompts on dangerous command shapes; everything else runs. Infers paths from command arguments.                                                                  |
| [`@thurstonsand/pi-permissions`](https://www.npmjs.com/package/@thurstonsand/pi-permissions)                       | Pi extension package for user, project, and package-level tool permission hooks                                                         | 0.13.0: rules are TypeScript hook modules, with tree-sitter helpers for matching a command's program and subcommands.                                                                                         |
| [`pi-hooks`](https://github.com/prateekmedia/pi-hooks) (GitHub only)                                               | For checkpoints/rewind, permission level & lsp in pi                                                                                    | GitHub source: gives each command segment a risk level and compares it with the session's level. Any command substitution is rated high.                                                                      |
| [`@cad0p/pi-steering`](https://www.npmjs.com/package/@cad0p/pi-steering)                                           | AST-backed steering hooks for pi                                                                                                        |                                                                                                                                                                                                               |
| [`@jalaxy33/pi-permission`](https://www.npmjs.com/package/@jalaxy33/pi-permission)                                 | Permission gate for pi: command, path and workspace rules                                                                               |                                                                                                                                                                                                               |
| [`@restranger/repi-permission-system-core`](https://www.npmjs.com/package/@restranger/repi-permission-system-core) | Security-hardened permission gateway, bash analysis, and path access control for pi-coding-agent                                        |                                                                                                                                                                                                               |

## Rules plus a model reviewer

These settle what they can with rules and hand the rest to a model.

| Package                                                                                | In its own words                                                                                                             | What we read                                                                                                                                                               |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@czottmann/pi-automode`](https://www.npmjs.com/package/@czottmann/pi-automode)       | Claude Code-style auto mode guardrail for pi.                                                                                | 1.18.0: parses with `unbash`. Deny, ask, and allow rules decide first, and a model classifier reviews what they leave. An allow rule must cover every command in the line. |
| [`pi-verdict`](https://www.npmjs.com/package/pi-verdict)                               | A minimal permission gate for Pi, inspired by Claude Code's auto mode                                                        | 0.17.0: a regular-expression deny floor and user rules decide first, then a model classifier. No shell parsing.                                                            |
| [`@zhushanwen/pi-permission`](https://www.npmjs.com/package/@zhushanwen/pi-permission) | Four permission modes (yolo/auto/approve/strict) with three-layer pipeline (AST + rules + AI classifier).                    | 1.7.0: a tree-sitter pass accepts only plain-word commands for automatic decisions.                                                                                        |
| [`@yuru7/pi-ai-approval`](https://www.npmjs.com/package/@yuru7/pi-ai-approval)         | A fail-closed approval gate for Pi that classifies every covered tool call into six risk levels with an isolated AI reviewer |                                                                                                                                                                            |
| [`@anorebel/pi-ano-automode`](https://www.npmjs.com/package/@anorebel/pi-ano-automode) | Permission gate for Pi Coding Agent: rules, protected paths, classifier, approval dialog and audit                           |                                                                                                                                                                            |

## OS sandboxes

These confine what a command can reach at the operating-system level, so they do not depend on reading the command text.

| Package                                                                                          | In its own words                                                                                                                      | What we read                                                                                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [`pi-sandbox`](https://www.npmjs.com/package/pi-sandbox)                                         | OS-level sandboxing for pi with interactive permission prompts                                                                        | 0.9.0: replaces how `bash` executes with an OS sandbox. File tools are checked against path policy. |
| [`pi-permission-modes`](https://www.npmjs.com/package/pi-permission-modes)                       | Switchable, user-definable permission modes for the pi coding agent.                                                                  | 2.7.2: runs bash inside an OS sandbox. A tree-sitter pass decides whether to prompt first.          |
| [`@yuru7/pi-sandbox`](https://www.npmjs.com/package/@yuru7/pi-sandbox)                           | Process-level, path-transparent sandbox for Pi coding agent with fail-closed workspace protection                                     |                                                                                                     |
| [`@yandy0725/pi-sandbox`](https://www.npmjs.com/package/@yandy0725/pi-sandbox)                   | pi coding-agent extension: process-level sandbox (bwrap / landlock / seatbelt / windows-acl)                                          |                                                                                                     |
| [`@erichll/pi-sandbox`](https://www.npmjs.com/package/@erichll/pi-sandbox)                       | Linux (bubblewrap) and macOS (Seatbelt) process sandbox for Pi backed by Anthropic's @anthropic-ai/sandbox-runtime.                   |                                                                                                     |
| [`pi-landstrip`](https://www.npmjs.com/package/pi-landstrip)                                     | Sandboxed Bash and process-backed agents for Pi                                                                                       |                                                                                                     |
| [`pi-better-sandbox`](https://www.npmjs.com/package/pi-better-sandbox)                           | Pi extension with independent Main and Subagents permission profiles, file guards, and OS sandbox enforcement.                        |                                                                                                     |
| [`pi-toolset-permissions`](https://www.npmjs.com/package/pi-toolset-permissions)                 | Toolsets, path scope, and bash sandboxes for pi, with patterns that you can edit during a session                                     |                                                                                                     |
| [`auto-permission-system`](https://www.npmjs.com/package/auto-permission-system)                 | Security for the Pi coding agent: zero-trust permission system, OS sandbox, tool guard, secret scanning and a Claude-style tool view. |                                                                                                     |
| [`@petereichinger/pi-sentinel`](https://www.npmjs.com/package/@petereichinger/pi-sentinel)       | Pi extension for command sandboxing and permission assessment                                                                         |                                                                                                     |
| [`@trim21/personal-pi-extensions`](https://www.npmjs.com/package/@trim21/personal-pi-extensions) | Custom pi coding-agent extensions: bwrap sandbox, workspace guard, opencode edit, and more                                            |                                                                                                     |

## Review after the fact

| Package                                                    | In its own words                                                                             | What we read                                                                                                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`pi-deltabox`](https://www.npmjs.com/package/pi-deltabox) | Pi extension: agent-native sandbox sessions with diff/commit/abort, powered by deltabox-lite | 0.1.7 (compiled output): runs the built-in tools on a copy-on-write filesystem and shows the diff to commit or abort. Does not analyze commands. |

## Other gates and guardrails

We have not read these, so they are listed by their own descriptions only.

| Package                                                                                      | In its own words                                                                                                                                                     |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@xynogen/pix-gate`](https://www.npmjs.com/package/@xynogen/pix-gate)                       | Permission gate for dangerous bash commands (confirm/block with TUI dialog)                                                                                          |
| [`pi-supersafety`](https://www.npmjs.com/package/pi-supersafety)                             | Approval flow for shell commands, file operations and every other tool (codemode, web_fetch, MCP, extension tools), plus Windows sandbox capability (with Sandboxie) |
| [`@senad-d/guardme`](https://www.npmjs.com/package/@senad-d/guardme)                         | Deny-first Pi guardrails that keep LLM shell and file access safe, transparent, and user-approved.                                                                   |
| [`pi-warden`](https://www.npmjs.com/package/pi-warden)                                       | Zero-key runtime guardrails for Pi, Claude Code, and Codex                                                                                                           |
| [`@oisin-ee/pi-guardrails`](https://www.npmjs.com/package/@oisin-ee/pi-guardrails)           | Agent guardrails for pi, Claude Code, and Codex: Git safety, no waiting, no typing into other agents, GitOps-only clusters.                                          |
| [`@amaster.ai/pi-security`](https://www.npmjs.com/package/@amaster.ai/pi-security)           | Pi extension for resource-aware security policy engine and tool authorization                                                                                        |
| [`@srobroek/pi-safety`](https://www.npmjs.com/package/@srobroek/pi-safety)                   | Hard gates and permission checks for destructive, indirect, remote-exec and attributed shell commands                                                                |
| [`@brglng/pi-permission-groups`](https://www.npmjs.com/package/@brglng/pi-permission-groups) | Tool-call permission rules and approvals for Pi, with Pi2.nvim diff review                                                                                           |
| [`@celljs/ta-permission-gate`](https://www.npmjs.com/package/@celljs/ta-permission-gate)     | A pi package: allow, ask or deny tool calls by rules.                                                                                                                |
| [`@adeildo/pi-ask-permission`](https://www.npmjs.com/package/@adeildo/pi-ask-permission)     | A permission dialog for the Pi coding agent.                                                                                                                         |
| [`@agentapprove/pi`](https://www.npmjs.com/package/@agentapprove/pi)                         | Agent Approve extension for Pi - approve or deny AI agent tool calls from your iPhone and Apple Watch                                                                |
