# Troubleshooting

## Common Issues

| Problem                                                                                                 | Cause                                                                                                   | Solution                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Config not applied (everything asks)                                                                    | File not found or parse error                                                                           | Verify the global config at `~/.pi/agent/extensions/pi-permission-system/config.json` (respects `PI_CODING_AGENT_DIR`); check for trailing commas                                                                                                                           |
| Per-agent override not applied, or an agent asks for everything                                         | Frontmatter not valid YAML or never closed, or a malformed `permission:` block (the agent fails closed) | Read the policy notice: it names the agent file and each problem. Ensure `---` delimiters at file top; quote a key starting with `*`; write each key once per map                                                                                                           |
| Tool blocked as unregistered                                                                            | Unknown tool name                                                                                       | Use a registered `mcp` tool for server tools: `{ "tool": "server:tool" }`                                                                                                                                                                                                   |
| `/skill:<name>` blocked                                                                                 | Deny policy or confirmation unavailable                                                                 | Check merged `skill` policy (global/project/agent layers). `ask` still requires UI or forwarded confirmation.                                                                                                                                                               |
| External file path blocked                                                                              | `external_directory` is `ask` without UI or `deny`                                                      | Allow/ask the permission or keep file tools inside the active working directory.                                                                                                                                                                                            |
| Spurious external-path prompt for `cd <subdir> && grep … ../path`                                       | Relative path was resolved against cwd instead of the `cd` target                                       | Fixed in current version — paths after a leading `cd <subdir> &&` are resolved against the cd target, matching actual shell behavior.                                                                                                                                       |
| Permission prompt is too verbose                                                                        | Generic extension tool input is large                                                                   | Built-in file tools are summarized automatically; third-party tools are capped to a bounded one-line JSON preview.                                                                                                                                                          |
| Tool blocked with "Nobody answered the approval prompt … within Ns"                                     | `promptTimeoutMs` is set and the prompt was left unanswered for that long                               | Answer prompts within the window, press any key in the inline dialog to stop its clock, or raise or unset `promptTimeoutMs` (see [Unanswered prompts](configuration.md#unanswered-prompts)).                                                                                |
| Windows: `permission_forwarding.error — EPERM … rename` in the logs, and a subagent's tool call refused | An antivirus scanner or the search indexer held a transient handle on a forwarding file                 | The write is retried automatically for a short window. If it still fails, enable `debugLog` and look for `permission_forwarding.fs_retried` entries — their `attempts` and `code` say whether retrying is helping — then exclude the forwarding directory from the scanner. |

## Diagnostic Logging

Enable `"debugLog": true` in your config to write verbose diagnostics to `logs/pi-permission-system-debug.jsonl`.

On every session start, the extension emits a `config.resolved` entry to both logs listing each config scope's location and whether it exists.
This makes it easy to verify which files the extension actually loaded.

The `scopes` array is listed from lowest to highest precedence, so a later entry overrides an earlier one, and the last is the highest-precedence scope.
A decision whose `origin` is in the config layer (`"layer": "config"`) names one of these scopes as its `scope`, and the file it read as its `file`.
The two agent scopes report their agents directory, since which agent's file loads is decided per check.
A `path` of `null` means the scope has no location, such as the project scopes when no project is configured.

```jsonc
{
  "event": "config.resolved",
  "scopes": [
    { "name": "global", "path": "/…/.pi/agent/extensions/pi-permission-system/config.json", "exists": true },
    { "name": "global-local", "path": "/…/.pi/agent/extensions/pi-permission-system/config.local.json", "exists": true },
    { "name": "project", "path": "/…/my-project/.pi/extensions/pi-permission-system/config.json", "exists": false },
    { "name": "project-local", "path": "/…/my-project/.pi/extensions/pi-permission-system/config.local.json", "exists": false },
    { "name": "agent", "path": "/…/.pi/agent/agents", "exists": true },
    { "name": "project-agent", "path": "/…/my-project/.pi/agents", "exists": false }
  ],
  "legacyGlobalPolicyDetected": false,
  "legacyProjectPolicyDetected": false
}
```

## Threat Model

**Goal:** Enforce policy at the host level, not the model level.

**What this stops:**

- Agent calling tools it shouldn't use (e.g., `write`, dangerous `bash`)
- Tool switching attempts (calling non-existent tool names)
- Accidental escalation via skill loading
- A file tool reaching outside the active working directory when `external_directory` is `ask` or `deny`
- A `bash` command doing the same, when its path is written in one of the common ways (best-effort; see below)

**Limitations:**

- If a dangerous action is possible via an allowed tool, policy must explicitly restrict it
- A rule over bash text is not a boundary.
  The extension reads paths out of a command and checks them, which catches ordinary mistakes, but a shell can reach a file in ways its text does not show.
  Without a sandbox, these best-effort checks are all there is between an allowed `bash` call and your files.
  [Known limits](known-limits.md) lists what gets through, and [ADR 0017] says which gaps are fixed.
- This is a permission decision layer, not a sandbox — for true isolation see [Agent Sandboxes](https://engine.build/lab/agent-sandboxes).
  The two are complementary rather than alternatives: a sandbox enforces which paths are in scope and in which direction, while this package decides whether a particular action on an in-scope path may proceed.
  [ADR 0013] §8 records that division and the seam that exports this package's scope decisions to a sandbox launcher.
- The review log records bash command strings, masked only where a name binds the secret.
  Log files are created owner-only (`0600`), and a value bound to a sensitive name (`authorization`, `token`, `password`, a bare or suffixed `key`, …) is masked — whether the name is a log key, a shell variable, or a request header field.
  A secret with no name bound to it, such as one typed as a `grep` pattern, is not.
  Review-log values are shortened at `reviewLogFieldMaxWidth` (1000 characters by default), which bounds the file's growth but is a length cap, not redaction.
  See [Log file sensitivity](configuration.md#log-file-sensitivity) and [ADR 0010].

[ADR 0010]: https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/decisions/0010-permission-log-secret-exposure.md
[ADR 0013]: https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/decisions/0013-permission-policy-model.md
[ADR 0017]: https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/decisions/0017-bash-path-reading-is-best-effort.md
