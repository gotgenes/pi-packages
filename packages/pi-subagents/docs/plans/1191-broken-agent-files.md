---
issue: 1191
issue_title: "pi-subagents: one agent file with invalid YAML frontmatter stops every custom agent from loading"
---

# Refuse an agent whose file cannot be loaded, and load the rest

## Release Recommendation

**Release:** ship independently

No improvement phase is open for this package, so no roadmap step names this issue.
The change is breaking, so it cuts a major release.
It also resolves [#1196], which `/ship` closes with this issue.

## Problem Statement

One agent file that Pi's YAML parser rejects throws out of the extension's setup function.
Pi treats that as a failed extension load and exits 1, in both `pi -p` and interactive mode, with a message that does not name the agent file.

Three related defects have the opposite effect: the file loads, or its name still works, with more access than the operator wrote.

- A file that opens its frontmatter with `---` and never closes it runs with all seven built-in tools and the raw YAML in its prompt ([#1196]).
- A file whose frontmatter is valid YAML but not a mapping (`tools:read`, with no space) runs with all seven tools and says nothing.
- `explore.md` does not replace the built-in `Explore`, so `enabled: false` in it leaves `Explore` on offer.

Skipping a broken file is not enough.
A name no agent answers to runs as `general-purpose` with every built-in tool, so a skipped `reviewer.md` that said `tools: read` would turn each call to `reviewer` into an agent that can write.

## Goals

- One broken agent file never stops Pi, or any other agent, from loading.
- **Breaking:** a name whose file cannot be loaded is refused until the file is fixed, naming the file and the reason.
  It never runs as `general-purpose`, as the built-in it replaced, or as the global agent it replaced.
- "Cannot be loaded" covers invalid YAML, frontmatter that never closes, frontmatter that is not a mapping, and a file that cannot be read.
- The operator is told about each broken file at session start, and when a later `subagent` call finds a new one.
- **Breaking:** agent names that differ only in case are one agent, and the higher-priority file wins.
- **Breaking:** an unknown type is refused when `general-purpose`, its fallback, is disabled or broken.

## Non-Goals

- Accepting YAML that Pi rejects.
  Pi parses frontmatter as strict YAML on purpose (pi#4725).
- Validating individual fields.
  A dropped `thinking` level or `locked` entry keeps its current handling.
- Reporting an agents directory that cannot be listed.
  It stays a debug log, because no agent name is known.
- Reading project agents from the session's directory, or honoring project trust: [#1224].
- Sharing the unclosed-frontmatter check with `pi-permission-system`.
  It is a few lines, and sharing it would couple two packages.
- Removing `AgentTypeRegistry.DEFAULT_AGENT_NAMES`, which has no `src/` consumer but is not touched here.

## Background

- `loadCustomAgents` (`src/config/custom-agents.ts`) reads the global directory, then the project one, into a `Map` keyed by file name.
- `AgentTypeRegistry` (`src/config/agent-types.ts`) overlays that map on the three defaults.
  It is built in the extension's setup function and reloaded by every `subagent` call.
- `SubagentManager.resolveSpawn` is the one place every spawn passes through, and it already refuses a disabled type.
  It does not check the `general-purpose` fallback it chooses for an unknown type.
- `resolveSpawnConfig` already turns an unknown type into `general-purpose` before the manager sees it, so the `subagent` tool refuses a disabled fallback today and only `SubagentsService.spawn` does not.
- A queued agent's config is resolved again when its run starts (`assembleSessionConfig`), possibly after another call reloaded the registry.
- `pi-permission-system` reads the same files and fails closed on invalid YAML and on unclosed frontmatter ([#1194]).
- Zone rules: `handlers/` may import only `core` and itself, so it takes a structural type rather than the registry.
  `session/` and `lifecycle/` may import `config/`.

Pull requests [#1226], [#1227], and [#1228] fixed parts of this and were withdrawn by their author.
This plan keeps their mapping check, unclosed check, deduplicated notification, and case-insensitive override, and credits Evgeny Grigorenko, who wrote the commits.
It replaces their "skip the file" outcome.

## Design Overview

### Evidence

- **The crash.**
  Pi 1.12.0 ran with only this package loaded, in a temporary project holding one valid file and one invalid one.
  `pi -p` and interactive `pi` both printed the parser's message and exited 1.
- **The other shapes.**
  A disposable test called the real `loadCustomAgents`, `AgentTypeRegistry`, and `resolveSpawnConfig` on hand-written files.
  The inputs are synthetic; the shapes come from the two issues and from YAML's own rules.
- **False positives.**
  The candidate check accepted all 1,555 markdown files it was run on: this repository's tracked markdown and the live agent files.
  The list came from `git ls-files` and the agent directories, not from the loader.

Results of the candidate check, to be repeated as tests:

| Frontmatter                                                       | Result      |
| ----------------------------------------------------------------- | ----------- |
| unquoted colon in a value, duplicate key, unquoted `*` key        | YAML error  |
| `tools:read`, or a list                                           | not mapping |
| no closing line, with LF, with CRLF, or after a byte order mark   | unclosed    |
| a prompt that opens with a `---` rule and has no later `---` line | unclosed    |
| an indented closing line                                          | unclosed    |
| comments only, empty, or none                                     | loads       |
| closed, with CRLF, CR, or a byte order mark                       | loads       |

### A broken file is a disabled agent that says why

```typescript
/** Why an agent's file could not be loaded. */
export interface AgentLoadProblem {
  readonly path: string;
  readonly reason: string;
}

export interface AgentConfig extends AgentIdentity, AgentPromptConfig {
  // …
  /** Present when the file could not be loaded. Such an agent is disabled, and has no tools and no prompt. */
  loadProblem?: AgentLoadProblem;
}
```

The loader returns an ordinary map entry for a broken file:

```typescript
{ name, description: name, toolNames: [], systemPrompt: "", promptMode: "append", enabled: false, source, loadProblem }
```

Because it is an ordinary entry, the existing precedence applies to it: a broken project file hides a valid global one, and a valid project file hides a broken global one.
In the second case nothing is reported in that project, because the broken file has no effect there.
It is also already missing from the type list and guidelines, which skip a disabled agent.

One `try`/`catch` per file covers the read and the parse:

```typescript
function loadAgentFile(path: string, name: string, source: AgentSource): AgentConfig {
  try {
    return parseAgentFile(name, readFileSync(path, "utf-8"), source);
  } catch (err) {
    return brokenAgent(name, source, { path, reason: errorMessage(err) });
  }
}
```

`parseAgentFile` throws for unclosed frontmatter (`the frontmatter opened with '---' has no closing '---'`, the words `pi-permission-system` uses) and for a root that is not a mapping (`the frontmatter must be a YAML mapping`).
The unclosed check needs its own code: `parseFrontmatter` returns the same empty object for a closed, empty block.
It normalizes as Pi does: strip a leading byte order mark, turn CRLF and CR into LF, then look for `\n---` from offset 3.

The parser's whole message is kept, trimmed.
Its line numbers count from the line after the opening `---`, so the code frame it includes is what points at the right line.

### Names

`agentKey(name)` lowercases a name, and both maps are keyed by it.
Both must be: the registry receives `Explore` from the defaults and from test fixtures, and in the loader a project `foo.md` could otherwise sit behind a global `Foo.md`.

Callers receive `config.name`, never the key.
The winning file's spelling is therefore the one shown and the one in the `<active_agent>` tag, which `pi-permission-system` uses to find the agent's file.

### Refusals

```typescript
/** The sentence for an agent whose file could not be loaded, or undefined for any other. */
export function loadFailure(config: AgentConfig): string | undefined;

class AgentTypeRegistry {
  /** Why a type `resolveType` found may not be spawned. Undefined when it may, and for a name it does not know. */
  spawnRefusal(type: string): string | undefined;
  /** One sentence per agent in effect whose file could not be loaded. */
  loadFailures(): string[];
}
```

The sentence is `Agent type "reviewer" is unavailable: <path> could not be loaded: <reason>`.
A disabled agent keeps `Agent type "Plan" is disabled`, unchanged.

`SpawnTypeResolver` swaps `isValidType` for `spawnRefusal`, and the manager resolves the fallback before asking:

```typescript
const resolvedType = this.registry.resolveType(type) ?? "general-purpose";
const refusal = this.registry.spawnRefusal(resolvedType);
if (refusal !== undefined) throw new Error(refusal);
```

`isValidType` then has no `src/` caller and is removed.

`assembleSessionConfig` throws `loadFailure(agentConfig)` when there is one.
This covers an agent that was queued before its file broke: it fails with the reason instead of running with no prompt and no tools.
`Subagent` already turns a throw there into a failed run.

### Warnings

`AgentFileWarnings` in `src/handlers/agent-file-warnings.ts` tells the operator:

```typescript
export class AgentFileWarnings {
  private reported: ReadonlySet<string> = new Set();
  constructor(
    private readonly registry: { loadFailures(): readonly string[] },
    private readonly warnOnStderr: (message: string) => void,
  ) {}

  report(ctx: AgentFileWarningContext): void {
    const failures = this.registry.loadFailures();
    for (const failure of failures) {
      if (!this.reported.has(failure)) this.send(failure, ctx);
    }
    this.reported = new Set(failures);
  }
}
```

`reported` is replaced on every report, so a file that is fixed and breaks again is reported again.

| Session                            | Where the warning goes              |
| ---------------------------------- | ----------------------------------- |
| has a UI (interactive, RPC)        | `ctx.ui.notify(message, "warning")` |
| no UI, not a child (`pi -p`, JSON) | stderr, prefixed `[pi-subagents]`   |
| a subagent's own session           | nowhere                             |

A child loads this extension too, and its stderr would draw over the parent's screen.
A child is a session whose header has a `parentSession` that is not an absolute path: this package stores the parent's session ID there, while Pi stores a file path for a fork.
A session ID cannot be a path, because Pi's ID pattern allows no separator.

The call sites:

```typescript
// index.ts
const agentFileWarnings = new AgentFileWarnings(registry, (message) => console.warn(message));
pi.on("session_start", (_event, ctx) => agentFileWarnings.report(ctx));

// AgentTool.execute
this.registry.reload();
this.agentFileWarnings.report(ctx);
```

`AgentTool` declares the narrow `{ report(ctx): void }` it needs.

### Edge cases

| Case                                                 | Behavior                                                              | Test   |
| ---------------------------------------------------- | --------------------------------------------------------------------- | ------ |
| `resume` in a call that names a broken type          | resumes; the agent already has its session                            | step 7 |
| broken `general-purpose.md` and an unknown type      | refused, naming `general-purpose.md`                                  | step 7 |
| `General-Purpose.md`                                 | is the fallback for unknown types                                     | step 5 |
| a bad `model` argument in a call to a broken type    | the model error is reported first, as for a disabled type             | none   |
| `SubagentsService.spawn` after the file is fixed     | refused until the next `subagent` call or `/reload` rereads the files | none   |
| two files in one directory that differ only in case  | the last one listed wins                                              | none   |

The last three are existing behavior or a stated limit, not something this change adds.

## Module-Level Changes

Source:

- `src/types.ts`: add `AgentLoadProblem` and `AgentConfig.loadProblem`.
- `src/config/custom-agents.ts`: extract `parseAgentFile`; add `loadAgentFile`, the broken entry, and the two checks; key the map by `agentKey`; update the doc comment on overriding.
- `src/config/agent-types.ts`: add `agentKey`, `loadFailure`, `spawnRefusal`, and `loadFailures`; add a private `find`; remove `resolveKey`, `getAllTypes`, and `isValidType`; update the header comment.
- `src/lifecycle/subagent-manager.ts`: change `SpawnTypeResolver` and `resolveSpawn`, and the comments on `spawn`, `spawnAndWait`, and `resolveSpawn` that say only a disabled type is refused.
- `src/session/session-config.ts`: throw for a broken config.
- `src/handlers/agent-file-warnings.ts`: new; exported from `src/handlers/index.ts`.
- `src/tools/agent-tool.ts`: sixth constructor parameter, and the `report` call.
- `src/tools/spawn-config.ts`: comment only, where it says who rejects a disabled type.
- `src/index.ts`: construct and wire `AgentFileWarnings`.

Tests:

- `test/config/custom-agents.test.ts`, `test/config/agent-types.test.ts`, `test/lifecycle/subagent-manager.test.ts`, `test/session/session-config.test.ts`, `test/tools/agent-tool.test.ts`, `test/composition-root.test.ts`, `test/print-mode.test.ts`.
- `test/handlers/agent-file-warnings.test.ts`: new.
- `test/helpers/make-deps.ts`: a sixth fixture field, and the comment that says "five `AgentTool` constructor params".

Docs:

- `docs/configuration.md`: overriding ignores case; a new section on files that cannot be loaded.
- `README.md`: the case-insensitivity bullet, and the `spawn` contract ("throws in four cases", and the sentence on unrecognized types).
- `docs/architecture/architecture.md`: the `AgentTypeRegistry` class diagram, and a module-tree line for `agent-file-warnings.ts`.
- `.pi/skills/package-pi-subagents/SKILL.md`: two rows in "Upstream assumptions", for the text `parseFrontmatter` treats as frontmatter and for what a session header's `parentSession` holds.

Predicted unchanged:

- `src/tools/helpers.ts`: the type list and guidelines already skip an agent with `enabled: false`.
- `src/tools/foreground-runner.ts` and `src/tools/background-spawner.ts`: both already return a thrown spawn error as the tool result.
- `src/service/service-adapter.ts`: it lets the manager's error through.

## Invariants at risk

| Invariant                                                                                | Pinned by                                                                   |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| A disabled type is refused as `Agent type "Plan" is disabled`, in its canonical spelling | `subagent-manager.test.ts`, `spawn` and `spawnAndWait` "type resolution"    |
| A refused spawn creates no record                                                        | `subagent-manager.test.ts`, "does not create a record for a rejected spawn" |
| An unknown type runs as `general-purpose` while that agent is enabled                    | `subagent-manager.test.ts`, "falls back to general-purpose…"                |
| Built-in guidelines keep their order, and a disabled built-in is not listed              | `agent-tool.test.ts`, "lists the built-in agent guidelines…" and "omits…"   |
| Empty frontmatter, or none, loads with the defaults                                      | `custom-agents.test.ts`, the two "sensible defaults" tests                  |

These tests use the real registry and loader.
None pins the unknown-type fallback while `general-purpose` is disabled, so step 6 adds that.

## TDD Order

Steps 5, 7, and 8 adopt mechanisms from the withdrawn pull requests, so each of those commits ends with this trailer, below `Refs`:

```text
Co-authored-by: Evgeny Grigorenko <evgeny.grigorenko@jetbrains.com>
```

1. **Extract `parseAgentFile`.**
   Move `parseFrontmatter` and the config literal out of `loadFromDir` into `parseAgentFile(name, content, source)`, placed below it.
   This prepares step 7, which then wraps one call.
   No behavior change; the existing loader tests cover it.
   Commit: `refactor(pi-subagents): parse an agent file in its own function`

2. **Answer names from the config.**
   Add a private `find(type)` to the registry holding today's exact-then-case-insensitive lookup, return `config.name` instead of map keys, and delete `getAllTypes` with its tests.
   This prepares steps 5 to 7, which would otherwise edit five methods.
   The assessor read every fixture map and found no key that differs from its config's name.
   Commit: `refactor(pi-subagents): look an agent up in one place`

3. **Stop using `isValidType` as a presence check in tests.**
   In `agent-types.test.ts`, ask `resolveType` wherever a test outside the `isValidType` block only wants to know whether a name is registered.
   This prepares step 6, which removes the method.
   Commit: `test(pi-subagents): check that an agent is registered through resolveType`

4. **Give the entry-point tests the context Pi passes.**
   In `composition-root.test.ts` and `print-mode.test.ts`, add `ui.notify` and `sessionManager.getHeader` to the context stubs, and pass a context to the four `execute` calls that have none.
   Point `PI_CODING_AGENT_DIR` at an empty directory, so a broken file on the host cannot change a result.
   This prepares step 8.
   Commit: `test(pi-subagents): pass the entry-point tests a full session context`

5. **Names that differ only in case.**
   Red, in `agent-types.test.ts`: a user `explore` replaces `Explore` (one entry, its own config, spelled `explore`); `explore` with `enabled: false` leaves `Explore` out of `getAvailableTypes`; `General-Purpose` is what an unknown type resolves to.
   Red, in `custom-agents.test.ts`: a project `auditor.md` replaces a global `Auditor.md`.
   Green: add `agentKey`, key both maps by it, and drop the scan from `find`.
   Update the `.has("Explore")` and `.get("Explore")` assertions in "allows agents with names matching defaults" in this commit.
   Killing mutations: key the registry's overlay by `config.name` (kills the registry tests); key the loader's map by `name` (kills the loader test).
   Commit: `fix(pi-subagents)!: treat agent names that differ only in case as one agent`

6. **Unknown types when the fallback is disabled.**
   Red, in `subagent-manager.test.ts`: with `general-purpose` disabled, `spawn` of an unknown type throws `Agent type "general-purpose" is disabled` and creates no record.
   Green: add `spawnRefusal`, swap it into `SpawnTypeResolver`, resolve the fallback first, and remove `isValidType`.
   Turn the `isValidType` block in `agent-types.test.ts` into `spawnRefusal` tests: enabled, disabled, and unknown (undefined).
   Killing mutation: ask `spawnRefusal(type)` instead of `spawnRefusal(resolvedType)`.
   Commit: `fix(pi-subagents)!: refuse an unknown agent type when general-purpose is disabled`

7. **Broken files.**
   Red, in `custom-agents.test.ts`: every row of the results table above, each beside a valid file that still loads; a directory named `broken.md` stands in for an unreadable file.
   Assert the whole broken entry once, and the path and reason for each kind.
   There too: a broken project file hides a valid global one, and a valid project file hides a broken global one.
   Red, in `agent-types.test.ts`: `spawnRefusal` and `loadFailures` give the sentence, for a custom agent and for one that replaces a built-in; `getToolNamesForType` is empty.
   Red, in `subagent-manager.test.ts`: `spawn` and `spawnAndWait` refuse a broken type, and an unknown type when `general-purpose` is broken.
   Red, in `session-config.test.ts`: assembling a broken config throws its sentence.
   In `agent-tool.test.ts`, pin that a `resume` call naming a broken type still resumes; it passes before the change too, so check it by mutation.
   Killing mutations, one per class:
   - remove the `catch` in `loadAgentFile`: kills the YAML and unreadable cases;
   - make the unclosed check return `false`: kills the unclosed cases;
   - keep the byte order mark in it: kills the unclosed case that starts with one;
   - keep bare CR line endings in it: kills the closed CR case (CRLF passes either way, since it contains `\n---`);
   - remove the mapping check: kills `tools:read` and the list;
   - return `undefined` from `loadFailure`: kills the sentence tests in the registry, manager, and session config;
   - refuse a broken type at the top of `AgentTool.execute`: kills the resume pin.

   Commit: `fix(pi-subagents)!: refuse an agent whose file cannot be loaded instead of failing to start`

8. **Warnings.**
   Red, in `agent-file-warnings.test.ts`: with a UI it notifies once; an unchanged failure is not repeated; a new reason is; one that clears and returns is; a session without a UI writes to stderr; a child writes nothing; a fork, whose `parentSession` is an absolute path, writes to stderr.
   Red, in `agent-tool.test.ts`: `execute` calls `report` with its context, after `reload`.
   Red, in `composition-root.test.ts`: with a broken project file, setup does not throw, `session_start` notifies with the file's path, and a file broken afterwards is reported by the next `subagent` call.
   Killing mutations: never assign `reported` (kills "not repeated"); add to `reported` instead of replacing it (kills "clears and returns"); treat any `parentSession` as a child (kills the fork test); treat none as a child (kills the child test); delete the `session_start` registration, then the `report` call in `execute` (each kills its composition-root assertion).
   Commit: `fix(pi-subagents): warn about each agent file that could not be loaded`

9. **Docs.**
   Make the documentation changes listed above.
   Commit: `docs(pi-subagents): document agent files that cannot be loaded`

Each `!` commit carries a `BREAKING CHANGE:` footer saying what stops working and what to do: fix the frontmatter named in the message; quote a value that contains a colon and a space, or a key that starts with `*`; rename a file whose name matches another agent's in all but case.

After step 8, try it in real sessions, since a green suite does not show that Pi starts.
In a temporary project with one valid and one broken file, load only this package and check that:

- `pi -p` starts, warns on stderr, and refuses the broken name with the file and reason;
- interactive `pi` shows the warning once, and shows nothing extra when a child runs.

## Risks and Mitigations

- **A file that opens with a `---` rule and is only a prompt is now refused.**
  Pi and `pi-permission-system` read such a file as unclosed frontmatter too.
  The refusal names the file, and none of the 1,555 files checked has this shape.
- **One typo takes away a built-in.**
  That is the chosen trade: refusing is visible, while running with other tools is not.
- **Two files in one directory that differ only in case.**
  On a case-sensitive file system both used to be reachable by exact name; now the last one listed wins, silently.
  The breaking-change note covers it.
- **The child test depends on what this package writes into a session header.**
  The new "Upstream assumptions" row records it.
  If it breaks, the result is a stray or missing warning, never a wrong tool set.

## Open Questions

- Should two files in one directory that differ only in case both be refused as ambiguous?
  Leave it until someone reports it.

[#1194]: https://github.com/gotgenes/pi-packages/issues/1194
[#1196]: https://github.com/gotgenes/pi-packages/issues/1196
[#1224]: https://github.com/gotgenes/pi-packages/issues/1224
[#1226]: https://github.com/gotgenes/pi-packages/pull/1226
[#1227]: https://github.com/gotgenes/pi-packages/pull/1227
[#1228]: https://github.com/gotgenes/pi-packages/pull/1228
