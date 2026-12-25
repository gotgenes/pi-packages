# Session-Scoped Approvals

When any permission resolves to `ask`, the permission dialog offers at least these four options:

```text
Yes | Yes, allow "<pattern>" for this session | No | No, provide reason
```

Selecting **Yes, allow "\<pattern\>" for this session** approves the current request and records the suggested wildcard pattern as a session rule.
Subsequent requests that match the pattern skip the prompt for the remainder of the session.

A file-access ask adds a fifth option — see [Grant direction](#grant-direction).

Session approvals are ephemeral — they are never persisted to disk and are cleared on `session_shutdown`.
To keep a ruling past the session, save it as a rule from the same prompt instead ([Saving a rule from the prompt](configuration.md#saving-a-rule-from-the-prompt)).

The suggested pattern is editable before you choose: `e` (or **Edit pattern** outside the TUI) opens each of the ask's patterns in turn, and the session option then grants the patterns as you left them, under a label naming them ([Editing the pattern](configuration.md#editing-the-pattern)).
Widening one is safe against your config: a config `deny` still outranks it.

A session approval never overrides a config `deny`.
When the config denies a value, that `deny` is final, whatever session rule also matches it ([ADR 0016](decisions/0016-policy-channels.md) §7).
To set a config `deny` aside for this session, [suspend it](#suspending-a-config-rule).

## Grant Direction

The `path` and `external_directory` surfaces carry a read/write axis, and the two directions are independent permissions rather than tiers: a write grant does not imply a read.
When the gate can prove which direction a request needs — a `>` redirect proves a write, `cat` proves a read, the `read` tool proves a read — the session grant is recorded on that direction alone, which is what the prompt named.

That is least privilege, and it costs a second prompt in the read-after-write flow: approving `echo hello > /tmp/out.txt` grants a write, so a following `cat /tmp/out.txt` asks again.
So an ask whose paths all prove the **same** direction offers both widths:

```text
  (y) Yes
▶ (s) Yes, allow writes to "/tmp/*" for this session
  (b) Yes, allow reads and writes to "/tmp/*" for this session
  (n) No
  (r) No, provide reason
```

- **`s`** records the proven direction only (`external_directory_write` here).
  This is the default; a later read of the same path asks again.
- **`b`** records the bare family key (`external_directory`), which expands onto both directions — exactly the width a config key like `"external_directory": {"/tmp/*": "allow"}` has.
  A later read of the same path is covered.

The choice is opt-in per ask and never persisted.
Ignoring `b` grants no more than the prompt named.

`b` is offered only when one direction phrase describes the whole ask.
A command that proves a read of one path and a write of another (`cat /outside/a.ts > /elsewhere/b.ts`) records each path on its own direction and offers no width choice, because no single label would be true of both.
Surfaces with no capability axis — `bash`, `mcp`, `skill`, and the per-tool surfaces — never offer it.

Two paths in the **same** directory derive the same glob, so approving them at either width grants that directory what the prompt showed.

The review log records the width every session grant was taken at, as `sessionGrantWidth: "proven"` or `"family"`.

## Suggested Patterns

The suggested pattern is surface-specific:

| Surface                         | Example request              | Suggested session pattern |
| ------------------------------- | ---------------------------- | ------------------------- |
| bash                            | `git status --short`         | `git status *`            |
| mcp (qualified)                 | `exa:search`                 | `exa:*`                   |
| mcp (munged)                    | `exa_search`                 | `exa_*`                   |
| skill                           | `librarian`                  | `librarian`               |
| path                            | `src/.env`                   | `src/*`                   |
| tool with path (read, write, …) | `read` for `src/foo.ts`      | `src/*`                   |
| tool catch-all                  | `read` (no extractable path) | `*`                       |
| external_directory              | `/other/project/src/foo.ts`  | `/other/project/src/*`    |
| external_directory (directory)  | `ls /other/project`          | `/other/project/*`        |

A path that names an existing directory (`ls`, `find`, `grep`, or an extension tool's directory argument) is scoped to that directory, not its parent.
The approval records two rules — the directory itself and `<dir>/*` — so a repeated `ls` of the directory and every file beneath it are covered, while a sibling directory such as `/other/project-b` still asks.
The dialog names the pair by its contents glob, `"/other/project/*"`.
A path that does not exist yet, or a bash token whose base directory is unknown, keeps the parent-directory scope.

When a path ask proves no read/write direction (an extension tool, or `edit`), the session option names its scope as `Yes, allow access to "<pattern>" for this session`.

### Chained commands

Each command of a chain (`&&`, `||`, `;`, `|`, a substitution) is checked on its own, and a deny on any one blocks the call before anything is asked.
When several commands still ask, one prompt names them all: the first as `command`, and each other as an `also asks` line.
Its session option records one pattern per asking command, so the same chain runs without a prompt next time:

```text
command      : cd sub
also asks    : npm test
full command : cd sub && npm test
(s) Yes, allow bash "cd sub*", "npm test*" for this session
```

Commands that suggest the same pattern record it once, and a command the policy or an earlier grant already allows is not asked about or granted again.
A forwarded chain's whole-session scope names the same patterns.

An [authorizer link](configuration.md#authorizer-chain--case-by-case-decision-links) can settle some commands of a chain itself (`allow_units`).
The prompt then names only the commands still undecided, and its session option grants only their patterns.
Each keeps the pattern the original prompt offered for it, including the exact command where [its pattern would cover a deny](#when-a-suggestion-would-cover-a-deny).
The requesting session sends the denies with each command, so this holds when the link runs on a serving node that does not hold the requesting session's rules.
The narrowed prompt only ever grants patterns the original offered.
A command that arrives without the denies its original grant reflected, as from a requesting session on an older version, falls back to its arity pattern; when the original never offered that pattern, the narrowed prompt offers no session option, and approving once still works.
When another command of the chain was offered that same pattern, the narrowed prompt can still grant it; the deny holds either way.

### When a suggestion would cover a deny

Before a bash session option is offered, its arity pattern is checked against the config `deny` rules on the `bash` surface.
When the pattern would cover one, the option grants the exact command instead, and its label names the deny:

```text
// config: "bash": { "*": "ask", "systemctl restart trader": "deny" }
(s) Yes, allow bash "systemctl restart nginx" for this session (config denies "systemctl restart trader")
```

In a chain, only the command whose pattern would cover a deny falls back to its exact text.
The deny holds either way; the check only keeps the option from claiming a reach it does not have.

A path ask (`path`, `external_directory`, and a path-bearing tool's own surface) is checked the same way, against the config `deny` rules on the surface its grant is recorded on.
When the directory scope would cover one, the option grants the exact path instead, and its label names the deny:

```text
// config: "path_write": { "*": "ask", "src/secrets/*": "deny" }
(s) Yes, allow writes to "/proj/src/a.ts" for this session (config denies "src/secrets/*")
(b) Yes, allow reads and writes to "/proj/src/a.ts" for this session (config denies "src/secrets/*")
```

The scope is checked under its absolute spelling and, inside the working directory, its relative one, so a relative deny such as `src/secrets/*` is seen.
A directory ask (`ls src`) that would cover a deny falls back to the directory itself, without its contents.
In a command that names several outside paths, only the path whose scope would cover a deny falls back.

The both-directions row names the denies its own grant reaches, which can include a deny on the other direction.
It grants the same paths as the default row, only on both directions:

```text
// config: "path_read": { "*": "ask" }, "path_write": { "*": "ask", "src/secrets/*": "deny" }; a read under src/
(s) Yes, allow reads to "/proj/src/*" for this session
(b) Yes, allow reads and writes to "/proj/src/*" for this session (config denies "src/secrets/*")
```

The check takes each deny's pattern as a value, so a deny that starts with a wildcard (`* --force *`, `*.env`) is not seen, except under a grant on the working directory itself.
For a forwarded ask, it reads the requesting session's denies, not the serving session's, and the serving session's dialog does not name them.
A deny that a later rule shadows only under the path's other spelling (a relative `"src/*": "ask"` rule written after an absolute `"/proj/src/secrets/*": "deny"`) is still named, and the option still falls back to the exact path, though the deny never applies there.
The exact command or path is still a pattern: a `*` or `?` in it matches as a wildcard.
`mcp` and skill suggestions are not checked yet.

## Bash Arity Table

Bash pattern suggestions use a curated arity dictionary (`src/access-intent/bash/bash-arity.ts`) to determine how many tokens define the "human-understandable subcommand."
Longest matching prefix wins, so `npm run` (arity 3) takes precedence over `npm` (arity 2).
Unknown commands default to arity 1 (first word only).

| Example command       | Arity entry matched  | Suggested pattern     |
| --------------------- | -------------------- | --------------------- |
| `git checkout main`   | `git` → 2            | `git checkout *`      |
| `npm run dev`         | `npm run` → 3        | `npm run dev*`        |
| `npm install lodash`  | `npm` → 2            | `npm install *`       |
| `docker compose up`   | `docker compose` → 3 | `docker compose up *` |
| `rm -rf node_modules` | `rm` → 1             | `rm *`                |
| `cd sub`              | `cd` → 2             | `cd sub*`             |
| `mytool --verbose`    | (unknown) → 1        | `mytool *`            |

The arity table covers common CLI tools including git, npm/pnpm/yarn/bun, docker, cargo, go, kubectl, gh, and others.
To add an entry, open `src/access-intent/bash/bash-arity.ts` and add a key/arity pair to the `ARITY` object.
Put the most specific multi-word prefix first (e.g. `"npm run": 3`) before the shorter fallback (`"npm": 2`).

### Wrapped commands

A command behind an indirection wrapper (`sudo`, `env`, `xargs`, `nohup`, `timeout`, `nice`, and the rest of the wrapper vocabulary) is approved by its inner command, not by the wrapper.
A session approval skips the wrapper's floor, so the suggestion keeps every wrapper word literally (options, operands, nested wrappers) and lets only the inner command's arguments vary.

| Example command                      | Suggested pattern             |
| ------------------------------------ | ----------------------------- |
| `nohup mytool argument`              | `nohup mytool *`              |
| `sudo aws s3 rm s3://bucket`         | `sudo aws s3 rm *`            |
| `env FOO=bar mytool argument`        | `env FOO=bar mytool *`        |
| `timeout 5 mytool argument`          | `timeout 5 mytool *`          |
| `sudo -u root nohup mytool argument` | `sudo -u root nohup mytool *` |

A wrapped pattern always puts a space before its wildcard, so approving `nohup mytool` covers `nohup mytool` and `nohup mytool <args>` but not `nohup mytool-other`.

When the inner command cannot be established from the words alone, the suggestion is the whole command with no wildcard:

- Shell syntax in any word: quoting, `$` expansion, a glob, `~`, grouping, or an operator (`sudo mytool $HOME`).
- An inline shell payload, bare or wrapped (`bash -c …`, `eval …`, `sudo bash -c …`), or a wrapper that hands its command line to a shell or template (`watch`, `parallel`, `rush`, `rust-parallel`).
- A wrapper mode in which the peeled command is not what runs (`sudo -s`, `env -C`), an option the wrapper's table does not admit (`timeout --sig KILL 5 …`, `flock -w 5 …`), or a `find`/`fd` exec clause.
- An `xargs` replacement option (`-I`, `-i`, `--replace`), since standard input then rewrites the inner command's arguments (`xargs -I X nohup X first`).
- Wrappers nested deeper than the gate peels.

This changes only the suggested pattern; the wrapper floors and their exemptions are unchanged.

## Managing Session Rules

`/permission-system:rules` lists every rule in effect for this session in the order evaluation reads them: the default, the MCP baseline, each config scope, then the session rules.
Each row shows the rule's position, action, surface, pattern, and where it came from (`default`, `baseline`, the config scope such as `global` or `project-local`, or `session (prompt)`).
Typing narrows the list: each word of the search must match one column of a row (its position, action, surface, pattern, origin, or a marker), by substring or by fuzzy match within that column, as Pi's `/resume` search matches each field of a session on its own.
Unlike `/resume`, the search has no `"quoted phrase"` or `re:` regular-expression form; a quote is matched as a character, and a space always separates words.
The rows stay in evaluation order; `Ctrl+S` (Pi's `app.session.toggleSort` binding, the key `/resume` sorts with) switches to best match, which puts substring hits first, and back.
Arguments to the command prefill the search, and a session without a UI gets the matching rows, in evaluation order, as a notification.

A session `allow` or `ask` that a config `deny` outranks on a value it names is marked `shadowed by deny "<pattern>"`, since the deny stays final and editing the session rule changes nothing there.
A rule the fail-closed floor rewrote is marked `fail-closed`, and a [suspended](#suspending-a-config-rule) config rule is marked `suspended`.

Choosing a row shows its file path, its reason, and its floor in a dialog that stays until you dismiss it.
The default and the MCP baseline cannot be changed here, so their dialog offers **Back** alone.

Choosing a session rule offers **Remove** and the two actions it does not hold, so a session rule can become an `ask` or a `deny` as well as an `allow`.
The edit applies to this session only, in memory, and the edited rule moves to the end of the session rules so it decides over any earlier one.
Its origin becomes `{ "layer": "session", "grantedBy": "command" }`.

A session `deny` is not final the way a config `deny` is: among session rules the latest decision wins.
So approving a broader pattern for the session later (`/repo/secret/*` after denying `/repo/secret/key.pem`) overrides the earlier session `deny`, and neither the prompt nor the rules view warns about it.
To keep a value denied whatever the session approves, deny it in a config file.

A session rule is identified by its surface and pattern: approving the same pattern again replaces the rule rather than adding a second, and moves it last.
A grant on a bare `path` or `external_directory` key is stored once per direction, so it lists as two rows, and editing one leaves the other.

### Suspending a config rule

Choosing a config rule of any action offers **Suspend for this session**, and choosing a suspended one offers **Restore**.
A suspended rule acts as if its line were deleted from its policy file: the remaining rules decide, and a rule it had redefined applies again.
The file is not changed, and the suspension is held in memory until you restore the rule or the session ends.

Suspending a rule does not mean you will be asked.
Under `"bash": { "*": "allow", "rm *": "deny" }`, suspending the `rm *` deny leaves the broad `allow` to decide, so `rm` runs without a prompt.

A suspension names one rule by its file, surface, pattern, and action:

- The same rule deleted from its file and put back unchanged is still suspended, and so is a deny whose `reason` you edit.
- A rule given another action is a new rule, so a suspended `allow` edited to a `deny` denies.
- The same pattern in another file is another rule and still applies.
- A bare `path` or `external_directory` entry lists as two rows, one per direction, each suspended on its own.
- Two entries of one file that state the same rule are suspended together, as are a top-level `mcp__<server>__<tool>` key and its row on the `mcp` surface.

A suspension covers every check this session's policy answers, the asks its subagents forward to it included.
It has three limits:

- A subagent's own policy is its own: a `deny` the subagent reads from the same file still blocks there, since a denied call is never forwarded.
- The view restores only a rule it lists.
  One no longer listed (deleted from its file, redefined by a later rule, or written for another agent) stays suspended if it returns.
  The review log still shows it.
- A suspended key keeps its place in its file.
  In `{ "path_write": "allow", "path_*": "allow", "path": "deny" }`, the write rule from `path` sits where `path_write` was written, so suspending `path_write` still leaves a write to the `path_*` allow, while deleting its line would leave it to the `path` deny.
  This takes a shorthand key, its directional key, and a wildcard surface such as `path_*` between them in one file.

## Review Log Entries

The review log records session approval decisions:

- `resolution: "approved_for_session"` — when the user approves with the session pattern
- `sessionGrantWidth: "proven" | "family"` — beside it, the direction width the grant was recorded at (see [Grant direction](#grant-direction))
- `resolution: "session_approved"` — when a later request is matched by an existing session rule

It records each edit made in the rules view, with the rule's surface and pattern:

- `session_rule.changed` — a session rule given another action, with `before` and `after`, each its `action` and `origin`
- `session_rule.removed` — a session rule removed, with `before`
- `config_rule.suspended` and `config_rule.restored` — a config rule [suspended or restored](#suspending-a-config-rule), with its `action`, its `origin`, and `before` and `after`, each `{ "suspended": true }` or `{ "suspended": false }`

While any rule is suspended, each tool call and each forwarded ask this session checks against its rules also writes one `config_rule.suspensions_checked` entry, before its gates' own:

```json
{
  "event": "config_rule.suspensions_checked",
  "source": "tool_call",
  "toolCallId": "toolu_01",
  "toolName": "bash",
  "agentName": null,
  "suspendedRules": [
    {
      "surface": "bash",
      "pattern": "rm *",
      "action": "deny",
      "origin": { "layer": "config", "scope": "global", "file": "/home/me/.pi/agent/extensions/pi-permission-system/config.json" }
    }
  ]
}
```

- `suspendedRules` lists each suspended rule that would have decided one of the call's checks had nothing been suspended.
  It is not every suspension the call needed: with an `ask` on `rm *` and a `deny` on `rm x` both suspended, `rm x` lists only the `deny`.
- An empty list means no suspended rule would have decided a check, not that the suspension changed nothing.
  Suspending an `mcp` rule can add or withdraw the MCP discovery allows, which apply only while the config allows something on `mcp`, so an `mcp` status call can start to run or start to ask.
  Suspending an `allow` or an `ask` can leave a config `deny` that outranks a session approval.
- A forwarded ask has `"source": "forwarded_request"`, with `requestId`, `requesterAgentName`, and `requesterSessionId` in place of the tool call's fields.
  One from an older subagent version that does not say what it would access is not checked against these rules, and writes no entry; it goes to whatever answers this session's asks.
- A `/skill:name` you type, the tools and skills hidden from the agent, and another extension's policy query follow the suspension too, but write no entry.

## Permission Prompt Summaries

When a tool permission resolves to `ask`, the prompt is designed to be readable enough for an informed approval decision:

- `bash` prompts show the command and matched bash pattern when available.
- `mcp` prompts show the derived MCP target and matched rule when available.
- Built-in file tools show concise summaries, such as the target path and edit/write line counts, instead of raw multiline JSON.
- Unknown or third-party extension tools show a bounded single-line JSON preview of the input so users are not asked to approve a blind tool name.

Example edit approval prompt:

```text
Current agent requested tool 'edit' for '.gitignore' (1 replacement: edit #1 replaces 5 lines with 2 lines). Allow this call?
```
