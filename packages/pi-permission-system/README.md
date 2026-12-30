<p align="center">
  <img src="docs/assets/logo.png" alt="pi-permission-system logo">
</p>

# @gotgenes/pi-permission-system

[![npm version](https://img.shields.io/npm/v/@gotgenes/pi-permission-system?style=flat&logo=npm&logoColor=white)](https://www.npmjs.com/package/@gotgenes/pi-permission-system) [![CI](https://img.shields.io/github/actions/workflow/status/gotgenes/pi-packages/ci.yml?style=flat&logo=github&label=CI)](https://github.com/gotgenes/pi-packages/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat)](https://opensource.org/licenses/MIT) [![TypeScript](https://img.shields.io/badge/TypeScript-6.x-3178C6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org/) [![pnpm](https://img.shields.io/badge/pnpm-%3E%3D11-F69220?style=flat&logo=pnpm&logoColor=white)](https://pnpm.io/) [![Pi Package](https://img.shields.io/badge/Pi-Package-6366F1?style=flat)](https://pi.mariozechner.at/)

Permission enforcement extension for the [Pi](https://pi.mariozechner.at/) coding agent that provides centralized, deterministic permission gates over tool, bash, MCP, skill, and special operations.

> **Fork notice:** This package is a full fork of [MasuRii/pi-permission-system](https://github.com/MasuRii/pi-permission-system), published to npm as `@gotgenes/pi-permission-system`.
> It has diverged substantially from upstream in config format, internal architecture, and permission model.

## What It Does

- **Hides disallowed tools** before the agent starts — no wasted turns probing for blocked tools
- **Enforces allow / ask / deny** at tool-call time with UI confirmation dialogs
- **Controls bash commands** with wildcard pattern matching (`git *: ask`, `rm -rf *: deny`)
- **Gates MCP and skill access** at server, tool, and skill-name granularity — Pi's built-in MCP tools and the `mcp` proxy alike
- **Protects sensitive file patterns** — cross-cutting `path` rules deny `.env`, `~/.ssh/*`, etc. for every file tool, matching both the path as referenced and its resolved form (symlinks followed, and on macOS the on-disk spelling) so a symlink alias or a case variant does not get a file tool past a deny; for bash commands the same rules apply to the paths the extension can read from the command, which is best-effort ([Known limits](docs/known-limits.md))
- **Guards external paths** — prompts before a file tool reaches outside `cwd`, and before a bash command does when the path can be read from the command
- **Fails closed** — an internal gate error blocks the tool (with a `gate_error` review-log entry and a matching `permissions:decision` broadcast), and a bash command the parser could not resolve, in whole or in part — or an indirection wrapper that hides the gated command (`bash -c`/`eval`, `sudo`, `env`, `xargs`, `find -exec`, …) — prompts (`ask`) rather than passing silently, unless the wrapped command is a pure reader whose direction is provable whatever it is fed (`xargs grep -l foo`), and a `deny` on the wrapped command denies the wrapper too (`sudo rm x` under `rm *: deny`); where a partial parse failure's own region re-parses cleanly on its own, the commands and paths it holds are recovered and gated rather than merely prompted for
- **Protects its own policy** — an agent's edit to this extension's config files, an agent definition, or the subagent forwarding directory, and its launch of `pi --auto-approve`, `--unrestricted`, or `--no-extensions`, asks a human whatever your rules say; no judge or auto-approve can answer it ([Self-protection](docs/configuration.md#self-protection))
- **Shows every rule in effect** — `/permission-system:rules` lists the default, each config scope, and this session's approvals in evaluation order, narrowed as you type, and there a session rule can be removed or changed to allow, ask, or deny, and a config rule suspended for this session, in memory and on the review log ([Managing session rules](docs/session-approvals.md#managing-session-rules))
- **Steps aside, on the record, when you ask it to** — `pi --unrestricted` or `/permission-system:unrestricted on` allows every tool call, denies included, for the session and its in-process subagents, while every overridden check is still logged and attributed; meant for use inside a container or VM ([Unrestricted](docs/configuration.md#unrestricted))
- **Forwards prompts from subagents** — `ask` policies work even in non-UI execution contexts, and a forwarded prompt queues behind whatever dialog is already open instead of replacing it
- **Broadcasts UI prompt events** — `permissions:ui_prompt` fires only when the permission system is about to invoke the active user-facing permission UI (for a queued ask, when its turn comes rather than when it was raised), and every prompt it announces — including one forwarded up from a subagent — is answered by a `permissions:decision` on the same bus
- **Native [`@gotgenes/pi-subagents`](https://github.com/gotgenes/pi-subagents) integration** — in-process child sessions register with the permission system automatically, enabling per-agent policy enforcement and `ask`-state forwarding to the parent UI without configuration

## Install

```bash
pi install npm:@gotgenes/pi-permission-system
```

## Quick Start

1. Create the global config file at `~/.pi/agent/extensions/pi-permission-system/config.json`:

    ```jsonc
    {
      "permission": {
        "*": "allow",
        "path": {
          "*": "allow",
          "*.env": "deny",
          "*.env.*": "deny",
          "*.env.example": "allow"
        },
        "bash": {
          "*": "ask",
          "rm -rf *": "deny",
          "sudo *": "ask"
        },
        "external_directory": "ask"
      }
    }
    ```

2. Start Pi — the extension automatically loads and enforces your policy.

All permissions use one of three states:

| State   | Behavior                                 |
| ------- | ---------------------------------------- |
| `allow` | Permits the action silently              |
| `deny`  | Blocks the action with an error message  |
| `ask`   | Prompts the user for confirmation via UI |

When the dialog prompts, you can approve once, approve a pattern for the rest of the session, or save it as a rule that outlives the session.
In an interactive TUI session the prompt is an inline keybind dialog — `y` approve, `s` approve for this session, `n` deny, `r` deny with a reason, `e` edit the proposed pattern, `p` save it as a rule — where each decision hotkey arms and a second press confirms (configurable via `doublePressToConfirm`).
A saved rule, allow or deny, goes to this project's or your global `config.local.json` after a summary of the exact rule and file, never to a `config.json`; only the human at the session's own prompt can save one ([details](docs/configuration.md#saving-a-rule-from-the-prompt)).
The hotkeys themselves are remappable through `permissionDialogKeys`, which matters if you type with an input method editor: composition mode swallows letter keys before they reach the terminal, and digits do not.
Set `promptNotifications` (for example `["bell"]`) and the dialog also rings the terminal as it opens, so a session waiting on you in another tab or pane gets flagged.
On Pi 1.5.0 or later the dialog also reports the session as blocked on a permission decision (OSC 7501 program status), so a terminal or multiplexer that shows program status flags it with nothing to configure.
For an unattended run, set `promptTimeoutMs` and a prompt nobody answers within that window is denied, with the agent told nobody answered; by default a prompt waits indefinitely, and pressing any key stops the clock ([details](docs/configuration.md#unanswered-prompts)).
A file-access ask that proves a single direction offers `b` as well, granting the session both directions instead of only the one the gate proved.
The prompt shows one fact per line — who is asking, the tool, the matched rule, the value being decided — within a row budget, so a large tool input cannot take over the transcript; `Ctrl+O` (`app.tools.expand`) expands it to the complete request.
See [docs/configuration.md](docs/configuration.md#inline-permission-dialog-tui) for the hotkeys and [docs/session-approvals.md](docs/session-approvals.md) for session-scoped rules and pattern suggestions.
Run `/permission-system:rules` to see every rule in effect, this session's approvals included, to remove a session rule or change its action, and to suspend a config rule for this session.

The `path` surface is a cross-cutting gate that applies to **all** file access — Pi tools, bash commands, MCP calls, and extension tools alike.
Extension and MCP tools that operate on paths (via `input.path`, MCP's `input.arguments.path`, or a registered access extractor) are gated by default, so a `path` deny cannot be overridden by a per-tool allow — making it the right place to protect sensitive files like `.env` or `~/.ssh/*` from every tool at once.
For bash it is best-effort: a rule over bash text catches ordinary mistakes and is not a boundary, and [docs/known-limits.md](docs/known-limits.md) lists what gets through.
A `path` pattern matches both the path as the agent references it and its canonical (symlink-resolved) form, so a deny still fires when a symlink aliases a sensitive target.
On macOS and Linux the canonical form is also the spelling the filesystem stores, so on a case-insensitive volume (APFS, the macOS default) a deny on `~/notes/Secret.md` also fires for `secret.md`; key a path rule on the spelling `ls` shows.
For Pi's built-in file tools, "the path as the agent references it" is the file the tool actually opens: Pi's resolver decodes a `file://` URL, turns Unicode spaces into spaces, and for `read` falls back to macOS's curly-quote and screenshot spellings, so a deny on the file on disk fires however the path was spelled.

For per-tool path patterns (`read`, `write`, `edit`, `find`, `grep`, `ls`), patterns are matched against the file path from `input.path`.
This lets you express rules like "allow reads but deny `.env` files" at the individual tool level.
Like the cross-cutting `path` surface, per-tool patterns match both the referenced path and its canonical (symlink-resolved, on-disk-spelled) form, so a per-tool deny resists symlink-alias and case-variant evasion.
When Pi's current working directory is known, relative path inputs also match their cwd-normalized absolute form, so `src/App.jsx` can match both `src/*` and `/workspace/project/*`.

The `external_directory` surface is the CWD-boundary gate: it decides whether reaching **outside** the working tree is allowed, and accepts a pattern map so you can allow specific outside-CWD directories without opening up all external access.
This is the right surface for silencing repeated prompts on a local cache like `~/.cargo/registry` — allow it here, not on `path`:

```jsonc
{
  "permission": {
    "external_directory": {
      "*": "ask",
      "~/.cargo/registry/*": "allow"
    }
  }
}
```

The trailing `*` is greedy and crosses subdirectory boundaries, so it allows every file beneath the directory; a bare `~/.cargo/registry` matches only the directory entry itself.

Four layers compose with most-restrictive-wins: `path` (cross-cutting) → `external_directory` (CWD boundary) → per-tool patterns → `bash` command patterns.
Because `ask` is more restrictive than `allow`, a `path` allow cannot loosen an `external_directory: ask` boundary — allow outside-CWD directories on `external_directory`.
And because `deny` is more restrictive than `ask`, a `deny` on any layer refuses the call without prompting, naming the rule that decided.
See [docs/configuration.md](docs/configuration.md) for the full recipe.

Both path surfaces also carry a **direction**, so you can permit reading somewhere without permitting writing there: `path_read`, `path_write`, `external_directory_read`, and `external_directory_write`.
A bare `path` or `external_directory` key is sugar that expands into both of its directional keys, so every existing config keeps its exact meaning and remains the right spelling whenever direction does not matter.

```jsonc
{
  "permission": {
    "external_directory": { "*": "ask" },
    "external_directory_read": { "~/dev/*": "allow" }
  }
}
```

Here a `read` under `~/dev` is silent while a `write` or `edit` to the same path still prompts.
The useful grants are `*_read: allow` and the bare key; `*_write` earns its keep as a restriction (`path_write: { "*": "deny" }` is a read-only-agent posture) — see [docs/configuration.md](docs/configuration.md#directional-path-surfaces).

A read grant reaches bash commands too, not just the file tools: a redirect operator proves its destination's direction (`> out.txt` writes, `< in.txt` reads), and a frozen set of read-only command words — `cat`, `grep`, `ls`, `find`, and 17 others — proves a read for the paths they name.
A token nothing proves still consults both directions, so an unrecognized command is never treated as the safer one.

## Configuration

Config lives in one JSON file per scope, each with an optional machine-local file beside it:

| Scope         | Path                                                            |
| ------------- | --------------------------------------------------------------- |
| Global        | `~/.pi/agent/extensions/pi-permission-system/config.json`       |
| Global local  | `~/.pi/agent/extensions/pi-permission-system/config.local.json` |
| Project       | `<cwd>/.pi/extensions/pi-permission-system/config.json`         |
| Project local | `<cwd>/.pi/extensions/pi-permission-system/config.local.json`   |

Each file overrides the ones above it, and per-agent YAML frontmatter overrides all four.
A `config.local.json` holds personal policy and settings that should not be shared: the `/permission-system:settings` modal saves there, never to a `config.json`, and you can write it by hand.
Add the project one to your `.gitignore`.
Project config (both project files, policy and runtime knobs) is loaded only once the project is trusted — in an untrusted directory only global config applies, so an untrusted repository cannot loosen your global policy (see [Upgrading](#2200--project-config-requires-project-trust)).

Within a surface map like `bash` or `mcp`, **last matching rule wins** — put broad catch-alls first and specific overrides after.

The optional `shellTools` field records which non-`bash` tools carry shell semantics (e.g. an `exec_command` tool that replaces native `bash`), so they are gated at full parity with native `bash` — see [docs/configuration.md](docs/configuration.md#shelltools--gating-aliased-shell-tools).

The optional `commandEffects` field declares what your own bash commands do to the paths they are given (`git log` reads; `officecli`'s arguments are not files at all), so a declared reader's paths consult only the `_read` surfaces — see [docs/configuration.md](docs/configuration.md#declaring-your-own-commands-commandeffects).

The optional `authorizerChain` field names registered case-by-case decision links (e.g. a light model judge) to consult when a request lands on `ask`, ahead of the interactive prompt.
A downstream extension registers a link via `getPermissionsService(sessionId).registerAuthorizer(name, authorize)`; it decides nothing until you name it here (opt-in), config order fixes the chain order, and the chain owner caps any link's `allow` on the `external_directory`/`path` surface families to keep it within your policy, except on a bash ask whose flagged paths name nothing on disk — see [docs/configuration.md](docs/configuration.md#authorizer-chain--case-by-case-decision-links).
A subagent's ask is reviewed by the chain of the session serving it, one hop up, rather than inside the subagent — see the same section.
[`@gotgenes/pi-permission-model-judge`](https://github.com/gotgenes/pi-packages/tree/main/packages/pi-permission-model-judge) is a first-party reference implementation of such a link — a deny-first reviewer that auto-denies mistyped out-of-directory paths.

For the full reference — all surfaces, runtime knobs, per-agent overrides, merge semantics, and common recipes — see [docs/configuration.md](docs/configuration.md).

## Downstream packages

These packages build on this extension's seams.
Each one that registers an authorizer link decides nothing until you name it in `authorizerChain`.

- [`@gotgenes/pi-permission-model-judge`](https://www.npmjs.com/package/@gotgenes/pi-permission-model-judge) (first-party): a deny-first model reviewer that auto-denies mistyped out-of-directory paths.
- [`pi-permission-classifier`](https://github.com/TacoTakumi/pi-permission-classifier) by [@TacoTakumi](https://github.com/TacoTakumi): an auto-approve mode in which a light model reviews each `ask` and returns allow, deny with a short reason, or defer to you; every failure path defers.

Third-party packages are maintained by their authors; review one before granting it a place in your chain.

## Upgrading

### The major after 55.x — the settings command is `/permission-system:settings`

Every command now lives in the `/permission-system:` namespace, and the settings command moves there with no alias: run `/permission-system:settings` (and `/permission-system:settings show`, `path`, `reset`, `help`) where you ran `/permission-system`.

Its `show` no longer lists the config rules.
Run `/permission-system:rules` instead: it lists every rule in effect in evaluation order, this session's approvals included, and edits a session rule in memory.

A session rule edited there reports `{ "layer": "session", "grantedBy": "command" }` as its origin, in the `permissions:decision` event, in `PermissionsService.checkPermission`'s result, and in the review log.
A requesting subagent on a version that predates this one reads such a rule decider as none; the answer is still honored.

### The major after 54.x — an agent's edit to the policy files asks a human

An agent's write to this extension's `config.json` or `config.local.json` (global or project), to `~/.pi/agent/agents/` or `<cwd>/.pi/agents/`, or to the permission-forwarding directory now asks, and so does its bash launch of `pi` with `--auto-approve`, `--unrestricted`, or Pi's own `--no-extensions`.
No `allow` rule or session approval suppresses the ask, and answering "for this session" approves only that one call, so each such write prompts.

Only a human may approve it:

- an `authorizerChain` link's `allow` becomes `defer`, and the review log records `authorizer_allow_refused`;
- auto-approve does not answer it, and records `auto_approve_refused`;
- a headless session with nobody to ask denies it;
- unrestricted mode still allows it.

A subagent's protected ask is forwarded with its protection, so the serving session's `allow` rules do not answer it either.
A serving session on a version that predates this one does not know the protection and answers the forwarded ask from its own rules.
In a repository whose agents edit `.pi/agents/` routinely, expect a prompt per edit.
See [Self-protection](docs/configuration.md#self-protection).

### The major after 53.x — an agent file whose frontmatter never closes fails closed

An agent definition file that opens with `---` and has no later line starting with `---` used to load with no rules and no notice, because Pi reads such a file as having no frontmatter.
It now makes that agent's scope invalid, which [fails closed](docs/configuration.md#merge-precedence): every `allow` it would inherit prompts, and the policy notice reads `'<agent file>': Failed to read config: the frontmatter opened with '---' has no closing '---'`.

The test for an opened block is Pi's own: the file's first characters are `---`.
So a definition with no frontmatter whose body opens with a Markdown thematic break (`---`, `----`) and has no later line starting with `---` fails closed too.
Add the closing `---` line after the frontmatter, or remove the opening line from a body that meant no frontmatter.

### The major after 52.x — an agent's `permission:` block is validated strictly

An agent definition's frontmatter is now read as YAML, with the parser pi-subagents reads the same file with, and its `permission:` block is validated as a config file's `permission` object is.
A problem with an agent file now makes that agent's scope invalid, which [fails closed](docs/configuration.md#merge-precedence): every `allow` it would inherit prompts until the file is fixed, and the policy notice names the file and each problem.

Three shapes that used to load now fail closed:

- A frontmatter that is not valid YAML, or a `permission:` block holding a YAML tag, anchor, or alias: an unquoted key starting with `*`, `!`, or `&` (`*: deny`; write `"*": deny`), a key written twice in one map, or an unquoted colon followed by a space inside a value.
- A malformed `permission:` block: an unknown action (`"git push *": denny`), a value that is not a map, or a `permission:` key with nothing beneath it; the bad entries used to be dropped silently.
- A pattern map under the universal `"*"` key, in an agent file or a config file; the fallback used to become `ask`.
  Give `"*"` a single action.
  A global config file holding one now contributes no rules, as any invalid global file does.

In the other direction, a comment after a value (`bash: allow # trusted`), a flow map, and a quoted pattern containing `:` (`"exa:*": allow`) are now read as written, where the old parser dropped or misread them, so such an entry now takes effect.
See [Frontmatter Format](docs/configuration.md#frontmatter-format).

### The major after 46.x — a decision's origin is a structured rule origin

The `origin` a decision reports is no longer a scope name but an object naming the rule's layer and, for a rule a config file wrote, its scope and that file: `{ "layer": "config", "scope": "project-local", "file": "…/config.local.json" }`.
It changes in the `permissions:decision` event, in `PermissionsService.checkPermission`'s result, in the review log, and in a rule decider's `decidedBy`.

Four things a consumer matching the old string sees:

- A config rule's scope is now `origin.scope`, and the file it came from is `origin.file`.
- The `builtin` origin is gone: the universal default reports `{ "layer": "default" }`, plus the scope and file that set `"*"` when one did.
- The `fail-closed` origin is gone: a rule the fail-closed floor rewrote keeps its own origin, and the floor is reported beside it as `ruleFloor: "fail-closed"`.
- A session rule reports `{ "layer": "session", "grantedBy": "prompt" | "forwarded" | "serving" }`.

The decision event also gains `setter`, which names what turned on the auto-approve that decided.
A subagent and its parent on either side of this version read each other's rule decider as none; the answer is still honored.
See [the decision event's rule origin](docs/cross-extension-api.md#rule-origin).

### The major after 45.x — the legacy config files are no longer read

`~/.pi/agent/pi-permissions.jsonc` and `<cwd>/.pi/agent/pi-permissions.jsonc` are no longer read, and a `config.json` in the extension's install directory is no longer looked for.
Each `pi-permissions.jsonc` file still present raises a notice at session start naming the `config.json` its settings belong in; a project's file is noticed only once the project is trusted.

Whatever such a file set stops applying: runtime knobs and `commandEffects` declarations included.
No permission rule was ever read from these files, but two settings can loosen a gate when lost: a `shellTools` entry stops routing its tool through your `bash` rules, and an `authorizerChain` link stops running.
Copy each setting into the new file; see [Legacy file locations](docs/migration/legacy-to-flat.md#legacy-file-locations).

### The major after 44.x — auto-approve replaces yolo

The `yoloMode` config key is no longer read, and a config that still sets it is warned.
Auto-approve replaces it, set for one session and never in a file: launch with `pi --auto-approve`, or run `/permission-system:auto-approve on`, or use the "Auto-approve (this session)" row of the `/permission-system:settings` modal.
Write the flag after your prompt or before another option (`pi --auto-approve -p "…"`): Pi reads the word right after a flag as its value.

Four things change:

- Your `authorizerChain` links now see asks under auto-approve, and their `deny` stands; yolo used to approve before any link ran.
- A subagent's asks are auto-approved by the session serving it, which can scope auto-approve to its own asks, forwarded asks, or one agent; a subagent no longer reads the setting from the shared config file.
- The `"yolo"` origin value is gone from the `permissions:decision` event: an auto-approved decision reports the origin of the rule that asked, with `resolution: "auto_approved"`, and the review log names what turned auto-approve on in `decidedBy`.
- `PermissionsService.checkPermission` answers `ask` where yolo made it answer `allow`.

See [Auto-approve](docs/configuration.md#auto-approve).

### The major after 43.x — a later scope's patterns follow an earlier scope's

Each config scope's rules are now placed after the earlier scopes' rules, so a later scope's catch-all overrides an earlier scope's specific patterns.
An agent whose frontmatter sets `bash: { "*": "deny" }` now denies `git status` under a global `bash: { "git *": "allow" }`, and the bash tool is withheld from it; before, the global allow won.

Three outcomes can change:

- A scope that restates a catch-all after its own exceptions now gets the catch-all: write `{ "*": "deny", "pi-*": "allow" }`, not `{ "pi-*": "allow", "*": "deny" }`.
- An earlier scope's string catch-all now survives a later scope's pattern map: global `bash: "allow"` with project `bash: { "rm *": "deny" }` now allows `ls`, where it used to fall to the universal `"*"`.
- A later scope's `mcp` rules now override an earlier scope's top-level `mcp__<server>__<tool>` key.

The universal `permission["*"]` is unchanged: it is the fallback for checks no rule matches, so it does not override another scope's surface rules.
See [Merge Precedence](docs/configuration.md#merge-precedence).

### The major after 36.x — requires Pi 1.0.0

The extension now requires `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui` 1.0.0 or later.
Upgrade Pi to 1.0.0 before upgrading this package; on an older Pi, stay on the 36.x line.
No configuration change is needed.

### 22.0.0 — project config requires project trust

Project-scoped configuration (the project `config.json` and project-agent frontmatter — both permission policy and runtime knobs such as `yoloMode`) is now loaded only when Pi reports the project as trusted.
In an untrusted directory, only global config applies; a skip is surfaced with a warning and a `project_trust.skipped` review-log entry.
Grant project trust (or set `defaultProjectTrust`) to load a project's config.
See [docs/migration/0644-project-trust-gating.md](docs/migration/0644-project-trust-gating.md).

### 16.0.0 — the bash gate now fails closed

The permission gate fails closed: an internal gate error blocks the tool (with a `gate_error` review-log entry) instead of running it ungated, and a non-empty bash command that cannot be parsed resolves to `ask` (sentinel `<unparseable-bash-command>`) rather than falling through to a permissive top-level `*`.
Commands that previously slipped through silently on the error or empty-parse path now block or prompt.

If you relied on the old permissive behavior for bash, set an explicit permissive bash policy — `"bash": { "*": "allow" }` — which also suppresses the new startup warning emitted when a top-level `"*": "allow"` leaves bash ungated.

## Scope and non-goals

**Purpose.**
An agent takes many actions, most of them benign, but some of which need a human to confirm they are safe or correct.
This package routes your attention to those, and turns each ruling into deterministic, reusable policy — enforced at the host level rather than by asking the model to police itself.

**In scope.**
Hardening the gates against bypass, fail-closed corrections (breaking ones included), named opt-in extension seams for downstream packages, and structural work backed by a written decision record.
Hardening stops at reading more forms of paths out of bash text: a gap there is fixed when a user reports it, or when an ordinary command with the path written in it can destroy something outside the working directory.
The rest are [known limits](docs/known-limits.md), until a sandbox can decide which files a command may reach.

**Non-goals.**

- _Implementing isolation._
  This is a decision layer — it decides and records; a sandbox contains.
  The two are complementary: a sandbox settles which paths are in scope and in which direction, and this package decides whether a particular action on an in-scope path may proceed.
  If a dangerous action is reachable through an allowed tool, policy has to restrict it explicitly.
  Without a sandbox, the checks here are all there is between an allowed bash command and your files, and they are best-effort.
- _Deciding project trust._
  A policy enforcer, not a trust oracle: whether a project is trusted is Pi's decision and yours, and this package observes it.
- _Permissive defaults, trust profiles, or workflow presets._
  Your risk profile is not knowable from here, so defaults are least-privilege and common policies ship as documented recipes rather than preset keywords.
- _Guessing what is sensitive._
  No built-in secret denylist, and log redaction is name-structural rather than predictive: a value is masked because of the name that binds it — a log key, a shell variable, a request header field — never because of what it looks like.
  A redactor that guesses invites treating the log as safe to share.
- _Model judgment in the core._
  This package makes no LLM call and holds no model config; model-assisted judging attaches as a chain link over the authorizer seam instead.
  A link decides nothing until you name it in `authorizerChain`, and its `allow` (or its partial allow of a bash chain) on an excluded surface is downgraded to `defer` unless the ask carries the nothing-on-disk license.
- _Supporting a non-Pi host._
  Built and validated against Pi's extension API and no other: a fork that loads Pi extensions — [Oh My Pi](https://github.com/can1357/oh-my-pi) among them — diverges in payload shape, tool vocabulary, and approval authority, on its own release schedule.
  Input that violates a contract this package already reads is hardened against anyway, because defensive normalization is correct whoever sent it.
  Modeling a foreign host's semantics is not, because a guarantee that cannot be executed against is worse than a declined one.
  This one is conditional rather than permanent — the architecture doc names the five conditions that would make a second host a goal.

The [architecture doc](https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/architecture/architecture.md#scope-and-non-goals) carries the full inventory, with the decision record behind each entry.

**How policy enters is decided.**
Which channels are admissible, at what precedence, and who may write policy back is settled in [ADR 0016](https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/decisions/0016-policy-channels.md).
It admits durable approvals into machine-local `config.local.json` files, makes auto-approve a step after any judge rather than a bypass of it, and declines Pi's `settings.json` and ancestor-directory configs as policy sources; each change ships in its own release.
The companion question — whether a capability model replaces the actor-keyed surface list — is settled: [ADR 0013](https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/decisions/0013-permission-policy-model.md) adds read/write as an axis beside the existing keys, so a policy can permit reading a path without also permitting writes to it.

**Where adjacent requests belong.**
True isolation of a permitted action → an agent sandbox, which this package's scope decisions are exported to rather than duplicated in.
Model-assisted judging of an `ask` → a chain link over the authorizer seam; [@gotgenes/pi-permission-model-judge](https://www.npmjs.com/package/@gotgenes/pi-permission-model-judge) is the first-party one, and judges mistyped paths.
A non-Pi host's own payload shapes and tool formats → that host's Pi-compatibility layer, where one fix reaches every Pi extension at once instead of one.
Approve-and-steer, edit diffs, and risk explanations → a downstream package over the `permissions:decision` event and the presentation seams.
A different trade-off altogether → [docs/alternatives.md](docs/alternatives.md), which lists other Pi permission, approval, and sandbox extensions.

## Documentation

| Document                                                                                                                       | Contents                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [docs/glossary.md](docs/glossary.md)                                                                                           | The package's terms (surface, gate, chain, link, envelope, node, …) and what each means here                                                   |
| [docs/domain-model.md](docs/domain-model.md)                                                                                   | How the terms compose, from a rule to a decision, with a worked example and a comparison to other authorization systems                        |
| [docs/configuration.md](docs/configuration.md)                                                                                 | Full policy reference, runtime knobs, per-agent overrides, recipes                                                                             |
| [docs/known-limits.md](docs/known-limits.md)                                                                                   | What the path rules do not catch in a bash command, with a rule to write where one helps                                                       |
| [docs/session-approvals.md](docs/session-approvals.md)                                                                         | Session-scoped rules, pattern suggestions, bash arity table                                                                                    |
| [docs/cross-extension-api.md](docs/cross-extension-api.md)                                                                     | Cross-extension service accessor, event bus integration, prompt and decision broadcasts                                                        |
| [docs/subagent-integration.md](docs/subagent-integration.md)                                                                   | The subagent adapter convention, permission forwarding, coexistence with subagent extensions                                                   |
| [docs/guides/permission-frontmatter-for-subagent-extensions.md](docs/guides/permission-frontmatter-for-subagent-extensions.md) | Convention guide for subagent extension authors                                                                                                |
| [docs/opencode-compatibility.md](docs/opencode-compatibility.md)                                                               | OpenCode compatibility — shared concepts, divergences, porting guide                                                                           |
| [docs/alternatives.md](docs/alternatives.md)                                                                                   | Other Pi permission, approval, and sandbox extensions, grouped by how they decide                                                              |
| [docs/troubleshooting.md](docs/troubleshooting.md)                                                                             | Common issues, diagnostic logging, threat model                                                                                                |
| [docs/migration/legacy-to-flat.md](docs/migration/legacy-to-flat.md)                                                           | Migration from pre-v2 config layout, and the legacy file locations no longer read                                                              |
| [docs/migration/strict-config-validation.md](docs/migration/strict-config-validation.md)                                       | Strict config validation (breaking) — rejected configs, and the cross-scope fail-closed clamp                                                  |
| [docs/migration/0644-project-trust-gating.md](docs/migration/0644-project-trust-gating.md)                                     | Project-trust gating (breaking) — project config loads only after project trust                                                                |
| [docs/migration/0745-prompt-payload-contracts.md](docs/migration/0745-prompt-payload-contracts.md)                             | Prompt payload contracts (breaking) — the forwarded wire, the `ui_prompt` broadcast, and the deprecated preview caps                           |
| [docs/migration/0746-review-log-fields.md](docs/migration/0746-review-log-fields.md)                                           | Review-log fields (breaking) — `message` replaced by request facts, and the `reviewLogFieldMaxWidth` bound                                     |
| [docs/migration/0794-keyed-service-locator.md](docs/migration/0794-keyed-service-locator.md)                                   | Keyed service locator (breaking) — `getPermissionsService(sessionId)`, and the repeating ready event                                           |
| [docs/migration/0796-remove-process-root-slot.md](docs/migration/0796-remove-process-root-slot.md)                             | Process-root slot removed (breaking) — `getRootPermissionsService()` and its publish/unpublish pair are gone                                   |
| [docs/migration/0810-per-pattern-approval-surfaces.md](docs/migration/0810-per-pattern-approval-surfaces.md)                   | Per-pattern approval surfaces (breaking) — `ForwardedSessionApproval.grants` replaces `surface` + `patterns`                                   |
| [docs/migration/0882-nothing-on-disk-delegation-license.md](docs/migration/0882-nothing-on-disk-delegation-license.md)         | Nothing-on-disk delegation license (breaking): a link's `allow` on a bash `external_directory` ask whose paths name nothing on disk is honored |
| [docs/migration/0955-pi-infrastructure-read-narrowed.md](docs/migration/0955-pi-infrastructure-read-narrowed.md)               | Pi infrastructure reads narrowed (breaking): only Pi's harness entries under `~/.pi/agent/`, never the logs, and a targeted deny now blocks    |

## Development

```bash
pnpm run check       # Type-check TypeScript (no emit)
pnpm run lint        # Biome + ESLint + lint:md
pnpm run lint:md     # rumdl on README and docs
pnpm run test        # Run tests from ./test
pnpm run test:watch  # Run tests in watch mode
```

### Pre-commit hooks

This project uses [prek](https://prek.j178.dev/) to run Biome, ESLint, and rumdl on staged files before each commit.
Run `pnpm install` to set up hooks automatically.

## Acknowledgments

This project began as a fork of [MasuRii/pi-permission-system](https://github.com/MasuRii/pi-permission-system).
Thank you to [MasuRii](https://github.com/MasuRii) for the original work that made this possible.

Thank you to the [OpenCode](https://opencode.ai) team for the permission model design that inspired the flat config format and evaluation semantics used in this extension.

## License

[MIT](LICENSE)
