# Configuration

`@gotgenes/pi-subagents` has two configuration surfaces: **agent definition files** that describe an agent type, and a **`subagents.json`** settings file that tunes the runtime.
Neither is required — every field has a default.

For the tools, commands, events, and service API, see the [README](../README.md).

## Default Agent Types

| Type              | Tools                      | Model                         | Prompt Mode            | Description                                                                                      |
| ----------------- | -------------------------- | ----------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------ |
| `general-purpose` | all 7                      | inherit                       | `append` (parent twin) | Inherits the parent's prompt identity — same rules, CLAUDE.md, project conventions               |
| `Explore`         | read, bash, grep, find, ls | haiku (falls back to inherit) | `replace`              | Fast codebase exploration (read-only); inherits the parent prompt as a base                      |
| `Plan`            | read, bash, grep, find, ls | inherit                       | `replace`              | Software architect for implementation planning (read-only); inherits the parent prompt as a base |

When your session uses Pi's `powershell` tool and not `bash`, all three get `powershell` in place of `bash`.

The `general-purpose` agent is a **parent twin** — it receives the parent's inherited identity and nothing of its own, so it follows the same rules the parent does.
Explore and Plan use `replace` mode: the parent prompt is the cacheable base and their specialist read-only instructions are appended last, giving them the final say.

Default agents can be **overridden** by creating a `.md` file with the same name (e.g. `.pi/agents/general-purpose.md`), or **disabled** per-project with `enabled: false` frontmatter.

## What a child inherits from the parent's prompt

Pi assembles a system prompt in layers.
Its own preamble comes first, then its `<tools>` and `<rules>` sections, its documentation pointers, any `--append-system-prompt` addendum, your `AGENTS.md` or `CLAUDE.md` project context, the catalogue of available skills, a `<model>` section naming the model (from Pi 1.9.1), and a `<cwd>` section naming the working directory — and finally whatever sections extensions add each turn.

A child inherits only the **stable identity** layers: everything up to, but not including, the skills catalogue.
The layers after it are resolved against one session, so Pi and the child's own extensions rebuild them for the child rather than the child borrowing the parent's:

| Layer                        | Where a child's copy comes from                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Pi preamble                  | inherited from the parent, byte for byte                                                                     |
| `<project_context>`          | inherited byte for byte, unless the child runs in its own directory — then resolved from that directory      |
| `<tools>` / `<rules>`        | never inherited; stated by the child's own `@gotgenes/pi-permission-system` when installed, otherwise absent |
| Skills catalogue             | rebuilt by Pi for the child's own directory and tool set                                                     |
| `<model>`                    | rebuilt by Pi for the child's own model                                                                      |
| `<cwd>`                      | rebuilt by Pi for the child's own directory                                                                  |
| Extension-appended blocks    | rebuilt by the child's own extensions                                                                        |

This matters most for a child that runs somewhere other than the parent — one given an isolated workspace by a `WorkspaceProvider`.
Its skills resolve from its own workspace, and its working-directory claim names that workspace.
Inheriting the parent's copies instead would give such a child a catalogue of skills it may not have and a directory claim that walks it back out of its workspace.

Project context is the same kind of claim, which is why such a child resolves it too: `<project_context>` names each context file by absolute path, and the parent's paths point into the parent's checkout ([#918]).
A relocated child's block is built from its own directory — the same discovery Pi runs for a session, so an `AGENTS.md` in the workspace, in any ancestor of it, or in `~/.pi/agent/` is found.
If **none** of those carries one, the child receives no project instructions at all rather than the parent's; run with `PI_SUBAGENTS_DEBUG=1` to see that reported.
A `WorkspaceProvider` whose workspace is not a checkout — a bare sandbox directory — should place the instructions it wants its children to follow inside that workspace.

Inheriting the identity rather than the whole prompt also gives the child a leading prefix it shares with the parent, which local inference engines reuse instead of reprocessing.
How much that is worth depends on the host: a provider whose cache prefix covers the tool definitions ahead of the system prompt — Anthropic's does — reuses nothing for a child, because a child's tool set always differs from its parent's.

Pi renders the `<tools>` and `<rules>` sections from one session's tool set, and writes neither for a child, so a child drops its parent's copies rather than presenting the parent's tools as its own.
With `@gotgenes/pi-permission-system` installed, the child states its own after its working directory.
Without it, a child carries no tool list or guidelines in its prompt; its tool definitions still name exactly the tools it holds ([#901]).

If you write extensions that add to the system prompt, see [Extensions that append to the system prompt](../README.md#extensions-that-append-to-the-system-prompt).
The reasoning behind the boundary is recorded in [ADR 0006](decisions/0006-inherited-prompt-is-identity-only.md), what the inherited region guarantees in [ADR 0008](decisions/0008-inherited-region-is-shared-parts.md), and why the tool sections are dropped in [ADR 0011](decisions/0011-tool-surface-sections-are-session-resolved.md).

### Portable inheritance (opt-in)

The inherited identity includes Pi's own preamble.
That is correct when the child talks to the same API as its parent, and wrong when the child's provider **re-homes** the prompt into another harness — `pi-claude-bridge`, for example, projects it onto Claude Code's preset as an append.
There, Pi's preamble reaches an API that already has a base prompt of its own, and Anthropic's subscription gate scores the documentation-routing line inside it as a third-party app ([#883]).

Opt such a provider into `portable`, which replaces the inherited identity with the parent's operator-authored parts only:

```json
{
  "promptInheritance": { "claude-bridge": "portable" }
}
```

| Strategy         | The child's identity                                           | Shares a prefix with the parent |
| ---------------- | -------------------------------------------------------------- | ------------------------------- |
| `full` (default) | the parent's identity layers, byte for byte                    | yes                             |
| `portable`       | the parent's custom prompt, append prompt, and project context | no                              |

The map keys on the **provider id of the child's resolved model**, so only children whose requests actually travel through that provider change strategy.
That is also why the key is the provider rather than the agent: a `subagent` call may override an agent's model, which moves the child to a different transport, and the strategy follows it.

Skills stay un-inherited either way — the child builds its own catalogue — and the parent's tool guidelines are never inherited under `portable`, because Pi derives them from the tools a session actually holds.
Project context files ride along, and must: the child's loader is built with context files suppressed, so this is the only way a portable child sees your `AGENTS.md` at all.

**Use `portable` only for a provider that re-homes the prompt into a harness supplying its own base.**
It is not enforced, because Pi exposes no way to identify such a provider — but pointing it at an ordinary provider is worse than leaving the default.
`@gotgenes/pi-anthropic-auth`, for instance, finds Pi's role line in order to shape the OAuth system prompt; a portable child has no such line, so shaping returns it unchanged and the child never receives the neutral role prompt that shaping would have substituted.

If the parent has no context files, custom prompt, or append prompt, a portable child falls back to a short generic base rather than to the full parent prompt — opting in never silently re-embeds the preamble it exists to avoid.

The reasoning is recorded in [ADR 0009](decisions/0009-portable-inheritance-is-provider-scoped.md).

[#883]: https://github.com/gotgenes/pi-packages/issues/883
[#901]: https://github.com/gotgenes/pi-packages/issues/901
[#918]: https://github.com/gotgenes/pi-packages/issues/918
[#1249]: https://github.com/gotgenes/pi-packages/issues/1249

## Custom Agents

Define custom agent types by creating `.md` files.
The filename becomes the agent type name.
Any name is allowed — using a default agent's name overrides it.
Names ignore case, so `explore.md` overrides `Explore`, and the agent is then listed as `explore`.

Agents are discovered from two locations (higher priority wins):

| Priority    | Location                                                                         | Scope                         |
| ----------- | -------------------------------------------------------------------------------- | ----------------------------- |
| 1 (highest) | `.pi/agents/<name>.md`                                                           | Project — per-repo agents     |
| 2           | `$PI_CODING_AGENT_DIR/agents/<name>.md` (default `~/.pi/agent/agents/<name>.md`) | Global — available everywhere |

Project-level agents override global ones with the same name, ignoring case, so you can customize a global agent for a specific project.
Give both files the same spelling if you use `@gotgenes/pi-permission-system` on a case-sensitive file system, as on most Linux systems.
It reads an agent's `permission:` rules only from files spelled exactly like the winning one, so a global `Explore.md` loses its rules to a project `explore.md` ([#1249]).
The global location follows the upstream `PI_CODING_AGENT_DIR` env var — set it to relocate all pi-coding-agent state (agents, skills, settings) to a custom directory.

### Example: `.pi/agents/auditor.md`

```markdown
---
description: Security Code Reviewer
tools: read, grep, find, bash
model: anthropic/claude-opus-4-6
thinking: high
max_turns: 30
---

You are a security auditor.
Review code for vulnerabilities including:

- Injection flaws (SQL, command, XSS)
- Authentication and authorization issues
- Sensitive data exposure
- Insecure configurations

Report findings with file paths, line numbers, severity, and remediation advice.
```

Then spawn it like any built-in type:

```text
subagent({ subagent_type: "auditor", prompt: "Review the auth module", description: "Security audit" })
```

### Frontmatter Fields

All fields are optional — sensible defaults for everything.

| Field               | Default        | Description                                                                                                                                                                                                                                   |
| ------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `description`       | filename       | Agent description shown in tool listings                                                                                                                                                                                                      |
| `display_name`      | —              | Display name for UI (e.g. widget, agent list)                                                                                                                                                                                                 |
| `tools`             | 7 built-ins    | The agent's complete tool allowlist — built-in or extension-registered names. `none` for no tools. See [Tool selection](#tool-selection)                                                                                                      |
| `model`             | inherit parent | Model — `provider/modelId` or fuzzy name (`"haiku"`, `"sonnet"`)                                                                                                                                                                              |
| `thinking`          | inherit        | off, minimal, low, medium, high, xhigh, max. An unrecognized value is dropped, and the agent inherits the parent's level                                                                                                                      |
| `max_turns`         | unlimited      | Turn ceiling: the harness stops the agent after this many turns (minimum 2). `0` or omit for unlimited                                                                                                                                        |
| `prompt_mode`       | `append`       | `replace`: parent prompt is the cacheable base; body is appended last with full control and no `<agent_instructions>` wrapper. `append`: parent prompt is the base; body is wrapped in `<agent_instructions>` (agent acts as a "parent twin") |
| `inherit_context`   | `false`        | Fork parent conversation into agent                                                                                                                                                                                                           |
| `run_in_background` | `false`        | Run in background by default                                                                                                                                                                                                                  |
| `enabled`           | `true`         | Set to `false` to disable an agent (useful for hiding a default agent per-project)                                                                                                                                                            |
| `locked`            | —              | Fields a `subagent` tool caller may not override. `true` or a list of field names. See [Locking fields against callers](#locking-fields-against-callers)                                                                                      |

The caller decides, and the agent file fills the gaps.
A `subagent` tool parameter wins over the agent file's value for `model`, `thinking`, `max_turns`, `inherit_context`, and `run_in_background`; the agent file supplies whichever of those the caller left unset.

### Files that cannot be loaded

An agent whose file cannot be loaded is refused until you fix the file, and every other agent loads as usual.
A file cannot be loaded when Pi cannot read it, or when its frontmatter has one of these problems:

| Problem                                | Example                                                        | Fix                                                                                        |
| -------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| The frontmatter is not valid YAML      | `description: Review: code`                                    | Quote a value that contains a colon and a space, or a key that starts with `*`             |
| The frontmatter is not a mapping       | `tools:read`                                                   | Put a space after each key's colon                                                         |
| The frontmatter never closes           | a first line of `---` and no later `---` line                  | Close the block                                                                            |
| The opening `---` is misplaced         | a blank line or a space before it, `---tools: read`, or `----` | Make `---` the first line of the file, with nothing before it and nothing else on it       |
| The closing `---` has more on its line | a divider such as `--- # tools` inside the block               | Leave only `---` on the line that closes the block; remove any other, or start it with `#` |

If the file is only a prompt, and the `---` is a rule at its top, remove the rule: Pi reads it as the start of frontmatter.

Two mistakes cannot be told from a file that is meant that way, so the agent loads:

- A file with any other text before its first `---` has no frontmatter.
  The whole file is the agent's prompt, and the agent gets every default, including the seven built-in tools an agent with no `tools` line gets.
- The first line that is only `---` closes the block.
  Fields below it are prompt text, so a `tools:` line there restricts nothing.

A call to the agent returns the file and the reason:

```text
Agent type "reviewer" is unavailable: /repo/.pi/agents/reviewer.md could not be loaded: the frontmatter must be a YAML mapping
```

Pi shows you the same message as a warning when the session starts, and again when a later `subagent` call finds a file that has broken since.
A session with no UI, such as `pi -p`, writes it to stderr.
Line numbers in a YAML message count from the line after the opening `---`.

The name stays taken while the file is broken.
It does not fall back to `general-purpose`, to the default agent it overrides, or to the global agent it overrides, because any of those could hold tools your file withholds.
A broken global file has no effect in a project whose own file overrides it, so nothing is reported there.

The next `subagent` call rereads the files, so a fixed agent works without a restart.

### Locking fields against callers

An agent whose model, thinking level, or turn limit is a correctness requirement rather than a default can withhold it from callers with `locked`.

```yaml
---
model: anthropic/claude-haiku-4-5
max_turns: 10
locked: true
---
```

`locked: true` withholds every field this file sets — here `model` and `max_turns`, while `thinking`, `inherit_context`, and `run_in_background` stay open because the file names no value for them.
This is the behavior every agent file had before locking became opt-in, so it is the one-line way to keep an existing file working unchanged.

A list withholds exactly the fields it names, in either YAML spelling:

```yaml
locked: model, thinking            # comma-separated
locked: [model, max_turns]         # flow sequence
```

The list form also withholds a field this file leaves unset — `locked: [model]` with no `model:` denies the caller a model override and lets the child inherit the parent's.
An entry naming anything other than `model`, `thinking`, `max_turns`, `inherit_context`, or `run_in_background` is ignored.

A lock is never silent: when a caller passes a value for a locked field, the tool result says which agent locked which parameters.

A lock binds the `subagent` tool only.
[`SubagentsService.spawn`](../README.md#for-extension-authors) is a programmatic caller rather than a model guessing at harness settings, so its options win regardless.

### Tool selection

`tools` is the agent's **complete allowlist** of capability tools, not a filter over the built-ins.
No tool that touches the filesystem, the shell, or the network reaches a child unless the agent names it — whoever registered it.

Entries may name built-in tools (`read`, `bash`, `powershell`, `edit`, `write`, `grep`, `find`, `ls`) or tools registered by any extension:

```yaml
---
description: Browser-driving researcher
tools: read, grep, find, agent_browser
---
```

Naming an extension's tool is the supported way to give a child access to it.
This matters because a child loads the parent's extensions and runs their setup functions, so an extension **does** call `registerTool` inside the child — and Pi then drops that tool, because the allowlist is applied before the child's tool registry is built.
The registration reports no error; the tool simply is not there.
List the tool by name and it is admitted the moment its extension registers it.

Three names are always removed from a child, even when an agent lists them: `subagent`, `get_subagent_result`, and `steer_subagent`.
This is the recursion guard — without it, an agent could spawn agents of its own without bound.

Two names are always **added**, whatever an agent lists: `ask_parent` and `notify_parent`.
These are the child's channel back to the agent that delegated to it — protocol the core installs in every child, like the `<active_agent>` tag and the parent-context prefix.
Neither reaches the filesystem, the shell, or the network, so a read-only agent stays read-only.
`ask_parent` records a question and tells the child to end its turn, so the delegating agent can answer by resuming it; `notify_parent` sends a one-way update and returns at once.
A question outlives the window in which it can be answered — the session is released after its retention window, and a workspace is torn down at run end unless the child completed — so once a resume would be refused, the result reports the question and the reason rather than the `resume` call.
Both go to every agent, `notify_parent` only while [`midRunUpdates`](#persistent-settings) is on.
Where an update lands depends on whether an announcement can still reach you in time to act on it.
It arrives as its own message when you are idle and the agent is still running — the one case where steering it is still possible.
Otherwise it rides that agent's outcome, under "Updates this agent sent while it worked": the foreground call, the resume, the `get_subagent_result` report, or the completion notice, whichever delivers that run.
Either way you see it once — unless you resume the agent before collecting that run, which supersedes the run's completion notice and the updates riding it.

Accepted forms, all equivalent:

```yaml
tools: read, grep, find      # comma-separated
tools: [read, grep, find]    # YAML flow sequence
tools:                       # YAML block sequence
  - read
  - grep
  - find
tools: none                  # no tools at all
```

Omitting `tools` entirely gives the agent seven built-ins and no extension tools: `read`, `bash`, `edit`, `write`, `grep`, `find`, and `ls`.
When your session uses `powershell` and not `bash`, the agent gets `powershell` in place of `bash`, as the [default agents](#default-agent-types) do.
A `tools` line is never changed, so an agent that names `bash` is given `bash` on every host.
With `@gotgenes/pi-permission-system` installed, a `permission:` rule for `bash` does not apply to `powershell`; allow, ask, or deny that tool by its own name.

Two other settings interact with this list:

- [`excludedExtensionPackages`](#excluding-package-extensions-from-children) stops an extension from loading in children at all, so naming one of its tools has no effect there.
- When [`@gotgenes/pi-permission-system`](https://github.com/gotgenes/pi-packages/tree/main/packages/pi-permission-system) is installed, its `permission:` frontmatter narrows the set further, per turn.
  Use it to deny a tool; use `tools` to decide what the agent has in the first place.

#### Agents that can write files but not read them

An extension can turn off Pi's own file and shell tools and register replacements under other names.
An agent whose list names only Pi's tools then loses `read` and `bash`, does not get the replacements, and keeps `edit` and `write`.
Such an agent can overwrite a file while trying to look at it, so it is refused before its first turn:

```text
Agent "general-purpose" was not run: it can write files but cannot read them. It asked for read, bash, grep, find, ls, which its session does not provide. If an extension replaces those tools, name the replacements in the `tools:` list of the agent's file.
```

To fix it, name the replacement tools in the agent's file.
For a default agent, add a file with the same name.
This `.pi/agents/general-purpose.md` suits an extension that replaces `read` and `bash` with `ctx_read` and `ctx_shell`:

```markdown
---
description: General-purpose agent for complex, multi-step tasks
tools: ctx_read, ctx_shell, edit, write
---
```

The check runs once, when the child starts, after its extensions have handled `session_start`:

- It applies only to an agent that asked for a tool that can read files.
  One that lists only `edit` or `write` runs.
- `grep`, `find`, and `ls` do not count as reading a file, and neither do `codemode` and `tool_search`, which only reach other tools.
  Any other tool counts, including every extension tool, because there is no way to tell what it does.
- A tool counts only if the agent can use it at that moment, either directly or through a `codemode` or `tool_search` it also has.
  One that an extension registers later counts as missing.
- [MCP tools](#codemode-tool_search-and-mcp-tools) are exempt from that rule, because their servers connect after the check.
  One the agent lists by its full name, or by a pattern that matched one of your session's tools, always counts as present.
- A tool that `@gotgenes/pi-permission-system` denies is hidden after this check, so denying `read` does not refuse the agent.

#### Codemode, `tool_search`, and MCP tools

Pi supplies `codemode`, `tool_search`, and MCP tools through built-in extensions.
A child loads one only when its `tools` list names a tool that extension supplies:

| Name in `tools`                                                                                          | Built-in the child loads |
| -------------------------------------------------------------------------------------------------------- | ------------------------ |
| `codemode`                                                                                               | codemode                 |
| `tool_search`                                                                                            | tool-search              |
| any `mcp__<server>__<tool>`, `list_mcp_resources`, `list_mcp_resource_templates`, or `read_mcp_resource` | MCP                      |

A child that names none of them loads none of them.
That matters for MCP, which starts every enabled server in your `mcp.json` when it loads, whether or not the child can reach that server's tools.
A built-in extension you disabled in your Pi settings (for example `"extensions": ["-builtin:mcp"]`) stays disabled in children, and an extension that replaces one of these three in your session replaces it in children too.
An extension that replaces a tool such as `read` does so in children only if it keeps the tool's name; otherwise the agent must [list the replacement](#agents-that-can-write-files-but-not-read-them).

Pi names each MCP tool `mcp__<server>__<tool>`, where `<server>` is the server's key in `mcp.json`.
Characters other than letters, digits, and `_` become `_`, and a name longer than 64 characters, or one that collides with another tool's, gets a hash suffix; a pattern saves you writing those by hand.
An MCP server's tools are exposed `codemode` by default: the model calls them from a `codemode` script, so the agent must name `codemode` as well.
A server configured with `deferred` exposure needs `tool_search` instead; a `direct` one needs neither.
The child does not add these for you.

You can name each MCP tool:

```yaml
---
description: Triage GitHub issues
tools: read, codemode, mcp__github__get_issue, mcp__github__list_issues, mcp__github__search_issues
---
```

Or name a whole server, or a prefix of its tools, with `*`:

```yaml
tools: read, codemode, mcp__github__*                            # every github tool
tools: read, codemode, mcp__github__get_*, mcp__github__list_*   # a read-shaped subset
tools: read, codemode, mcp__*                                    # every MCP tool
```

A pattern is any entry that starts with `mcp__` and contains `*`, which matches any run of characters.
`*` in any other entry is not special.
The pattern expands when the agent spawns, to the matching tools **your session** has registered at that moment:

- A server that has not connected yet (still starting, signed out, or disabled) contributes no tools, so the pattern matches nothing and is dropped.
  Set `PI_SUBAGENTS_DEBUG=1` to see which patterns matched nothing.
- A child running in another directory (a worktree) expands against your session's servers, even when that directory's `.pi/mcp.json` configures different ones.
- Tools a server adds after the child started do not reach that child.

## Persistent Settings

Runtime tuning values set via `/subagents:settings` (max concurrency, default max turns, wrap-up turns, the two session-retention windows, the abort-on-interrupt policy, and the mid-run update channel) persist across pi restarts.
A completed subagent's record is kept for the whole parent session (so `get_subagent_result` never misses); only its heavy in-memory session is released — after `consumedSessionRetentionMinutes` once the result has been collected, or after the `unconsumedSessionRetentionMinutes` safety cap if it never was.
An agent that asked a question and has not been answered holds the safety cap rather than the consumed window, because reading a question is not finishing with the agent — the answer is delivered by resuming the very session the short window would release.

Set `midRunUpdates` to `false` to withhold `notify_parent` from every agent, leaving them no way to tell you anything before they finish.
`ask_parent` is unaffected: a blocked agent can still end its turn with a question.
Two files, merged on load:

- **Global:** `~/.pi/agent/subagents.json` — your machine-wide defaults.
  Edit by hand; the `/subagents:settings` command never writes here.
- **Project:** `<cwd>/.pi/subagents.json` — per-project overrides.
  Written by `/subagents:settings`.

**Precedence:** project overrides global on any field present in both.
Missing fields fall back to the hardcoded defaults (max concurrency `4`, default max turns unlimited, wrap-up turns `2`, consumed-session retention `10` minutes, unconsumed-session retention `720` minutes, abort-all-on-interrupt `true`, mid-run updates `true`).

**Example — global defaults for a beefy machine:**

```bash
mkdir -p ~/.pi/agent
cat > ~/.pi/agent/subagents.json <<'EOF'
{
  "maxConcurrent": 16,
  "wrapUpTurns": 3,
  "unconsumedSessionRetentionMinutes": 1440,
  "abortAllOnInterrupt": false,
  "midRunUpdates": true
}
EOF
```

Every project now starts with concurrency 16, a three-turn wrap-up warning, and ESC left to the parent, without ever touching the command.
Individual projects can still override via `/subagents:settings`.

`wrapUpTurns` is how many turns an agent has left when it is warned about its budget; see [Turn Budget](../README.md#turn-budget).
It replaced `graceTurns`, which allowed extra turns past `max_turns`: a file that still sets `graceTurns` logs a `[pi-subagents] graceTurns was removed…` warning and the key is ignored, so replace it with `wrapUpTurns`.
A `defaultMaxTurns` of `1` runs with `2`, the minimum, and logs a warning.

**Failure behavior:** missing file is silent; malformed JSON logs a `[pi-subagents] Ignoring malformed settings at …` warning to stderr; invalid/out-of-range field values are dropped per-field; write failures downgrade the `/subagents:settings` toast to a warning with `(session only; failed to persist)`.

### Excluding package extensions from children

Some package extensions are parent-scoped or expensive to initialize per session.
Because children run in the parent's process, such an extension initializing once per child multiplies its cost in a single heap — enough, in the case that motivated this feature, to exhaust the V8 heap with four concurrent children.

List the offending packages under `excludedExtensionPackages` to keep their extensions out of child sessions:

```json
{
  "excludedExtensionPackages": ["npm:@cortexkit/pi-magic-context"]
}
```

Entries must match Pi's configured package source string exactly, as it appears in your Pi `settings.json` `packages` array — there is no glob or prefix matching.

What this does and does not do:

- Only the matched packages' **extensions** are disabled, and only in children.
  Their skills, prompts, and themes stay available to children.
- The parent session is unaffected, as is the child's own settings — only the child's resource loading is filtered.
- The exclusion happens during package resolution, so the extension's module is never imported and its factory never runs in the child.
- Excluding a package keeps the **tools** that extension registers out of child sessions too: its factory never runs there, so an agent that names one of those tools in [`tools`](#tool-selection) gets nothing.
  If you need the tools but want the extension's resources released when the child is disposed, exclusion is the wrong lever — see [Child session lifecycle](../README.md#child-session-lifecycle).

This key is hand-edited in the global or project `subagents.json`; `/subagents:settings` does not expose it, but it is preserved when you change other settings there.
An absent or empty list reproduces the default behavior, in which children inherit every parent extension.

The same is true of [`promptInheritance`](#portable-inheritance-opt-in): hand-edited only, preserved across other settings changes, and absent means every child inherits the full parent identity.

#### Excluding a permission extension

When [`@gotgenes/pi-permission-system`](https://github.com/gotgenes/pi-packages/tree/main/packages/pi-permission-system) is installed, it rides into children harmlessly by construction, so exclusion is an optimization and never a correctness requirement.
Excluding an extension that only registers an authorizer chain link costs nothing but saves its load time: the node that adjudicates an ask still judges every descendant's request.

One case used to weaken a child, and recent versions of that extension close it.
An extension can declare the filesystem path *another* package's tool accesses, so that the permission system's `path` and `external_directory` gates can see it.
Excluding such a declaring package left the tool present in the child with its path undeclared, and the child's own gates stopped seeing it — silently, because the parent's gating is unaffected and still looks correct.

The condition needed both halves, so most exclusions could never hit it:

- Package **A** registers a tool whose path lives under a non-standard input key.
- Package **B** registers the path extractor for A's tool.
- You exclude **B** but not **A**.

If one package supplies both the tool and its extractor, excluding it removes both together and no gap opens.

Since the version of `@gotgenes/pi-permission-system` that closed this, a child session that has no extractor of its own for a tool borrows one from the session that spawned it, so the split above no longer leaves a path ungated.
Preview formatters resolve the same way, so an approval prompt for such a tool still shows its registered preview rather than raw JSON.
The borrowed declaration is recorded: the child's review-log entry carries `extractorSource: "inherited"`.
Nothing is borrowed across a process boundary — children here run in the parent's process, which is what makes it possible.

One thing exclusion still does **not** weaken, by design: an authorizer chain link is never borrowed from another session, because a link decides rather than describes.

Excluding `@gotgenes/pi-permission-system` itself is a different matter: a child then loads no permission node at all, so nothing gates its tool calls, no `permission:` frontmatter applies, and no `ask` is forwarded.
See [Subagent Integration](https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/subagent-integration.md#loading-asymmetry) for the full rule.

This one does not pass silently.
This extension announces each child once its extensions have bound, and a recent `@gotgenes/pi-permission-system` uses that announcement to notice a child with no node of its own: it records the child in its permission review log and warns once per session that the child's tool calls are ungated.
The warning names this setting as the likeliest cause, because a failure to load that extension in the child leaves the same absence and the parent cannot tell the two apart.
Remove the entry to restore gating in child sessions; keep it, knowing the children it spawns are unguarded.

### Abort on interrupt

By default, pressing ESC to interrupt the parent agent also aborts every subagent.
Set `abortAllOnInterrupt` to `false` (or flip it from `/subagents:settings`) to keep background and queued subagents running when you interrupt the parent — useful when you spawn long background work and then want to steer the parent without losing it.

A foreground agent aborts on ESC regardless of this setting.
It holds the parent's own run signal for the duration of its blocking tool call, so the interrupt reaches it directly; the policy governs background and queued agents.

The policy is read at the moment ESC fires, so flipping it mid-session applies to the very next interrupt.

## Model providers in child sessions

A subagent inherits every model provider the parent can reach, including providers an extension registered at runtime with `pi.registerProvider` rather than through `models.json` or `auth.json`.
This is what lets a child run under a dynamically registered provider such as `pi-claude-bridge`.

The child does not share the parent's provider pool — it gets its own, with the parent's registrations copied onto it.
An extension loaded in a child can therefore register or unregister providers without disturbing the parent or any sibling agent.

Inheritance is a **snapshot taken when the agent spawns**.
A provider registered in the parent after a child has started does not appear in that running child; agents spawned afterwards pick it up.
This matches the rest of the parent state a child captures at spawn — working directory, model, and system prompt are all frozen the same way.

Provider inheritance needs no configuration, and every Pi release this package supports (1.0.0 or newer) exposes the runtime registrations it replays.

One thing the child does still share with the parent: when a provider's API key is a shell command (`"apiKey": "!my-command"`), Pi caches the command's resolved output process-wide, so parent and children reuse one result rather than re-running it per agent.
That cache is Pi's, not this extension's, and it predates provider inheritance.

## Project trust in child sessions

A subagent inherits the parent session's project-trust decision; it never asks for or resolves its own.
When you decline Pi's trust prompt, launch with `--no-approve`, or run headless in a project with no saved decision, the parent ignores the project's `.pi/settings.json`, `.pi/extensions/`, and project skills (`.pi/skills/` and project or ancestor `.agents/skills/`), and so does every child it spawns.
A child of an untrusted parent also reports `ctx.isProjectTrusted() === false` to the extensions running inside it, so an extension that gates project-scoped config on trust (such as `@gotgenes/pi-permission-system`) keeps its project config out of the child too.
A child of a trusted parent loads the project's settings, extensions, and skills exactly as the parent does.

The decision is captured when the agent spawns, like the rest of the parent state a child inherits.
A queued agent keeps the decision from its spawn request, and a resumed agent keeps the session it was created with.
An agent a workspace provider relocated to another directory, such as a git worktree, inherits the parent's decision rather than resolving one for that directory.

To give children a project's resources, trust the project in the parent: accept Pi's trust prompt, or launch with `--approve`.

Two files this extension reads itself are not gated on trust yet: custom agent definitions in `.pi/agents/` and the project `subagents.json`.
Whether they should be is tracked in [#1184](https://github.com/gotgenes/pi-packages/issues/1184).
