---
issue: 1185
issue_title: "pi-subagents: a child allowlist can resolve to edit/write with no read tool, letting a subagent overwrite a file it cannot read"
---

# Refuse a child that can write files but not read them, and give children the parent's shell

## Release Recommendation

**Release:** ship independently

The package has no open improvement phase (no `docs/architecture/roadmap.md`), so the issue belongs to no release batch.
Both behavior changes are breaking, so this cuts a major.

## Problem Statement

A user asked a `general-purpose` child what was in a file.
The child held `edit`, `write`, `ask_parent`, and `notify_parent`, and nothing that reads.
It called `write` to "read" the file, and overwrote it.

The user runs `pi-lean-ctx` in `replace` mode, which turns off `read`, `bash`, `ls`, `find`, and `grep` in favor of its own `ctx_*` tools.
The child's allowlist names Pi's tools only, so it lost the readers, never received the replacements, and kept the writers.
Nothing reported it.

Issue [#1189] is the same shape in another place.
On a host whose parent session uses Pi's `powershell` tool and not `bash`, the default agents are given `bash`, which the host does not want or cannot run, and have no `powershell`.

The [2026-12-26 triage](../../../../docs/triage/2026-12-26-backlog.md) puts the two in one change, and the maintainer confirmed each direction on its issue.

## Goals

- **Breaking:** a child that asked for a tool that can read files, holds none, and still holds `edit` or `write` is refused before its first turn.
  The parent gets an error naming the missing tools.
- **Breaking:** where the parent's active tools include `powershell` and not `bash`, every tool list this package supplies uses `powershell` in place of `bash`.
  That covers the three default agents and any custom agent whose file has no `tools:` line.
- A `tools:` line someone wrote is never changed.
- An agent given only `edit` or `write` on purpose still runs, and so does a read-only agent that lost everything.

## Non-Goals

- Adding `ctx_read` or any other replacement to a child's list.
  The README's scope section and the close of issue #768 settle that `tools:` is the complete allowlist.
- Judging what a tool outside Pi's own set does.
  Such a tool counts as able to read (operator decision at the planning gate), so a child left with `edit`, `write`, and an unrelated extension tool still runs.
- Checking again after the child's first turn starts.
  `@gotgenes/pi-permission-system` hides denied tools in `before_agent_start`, which is later than this check, and a tool it hides is one the operator denied on purpose.
- Warning about a child that lost tools but is not dangerous, such as an `Explore` left with none.
  The reporter found that case loud enough already.
- Gating `powershell` in `@gotgenes/pi-permission-system`, which is [#891].
- The stale tool list a child inherits without that package, which is [#901].

## Background

- `createSubagentSession` (`src/lifecycle/create-subagent-session.ts`) expands the agent's MCP patterns, creates the SDK session with the result as its allowlist, and awaits `session.bindExtensions({})`.
  A failed bind disposes the session and rethrows, and `Subagent.run` turns that into a failed run: `Agent failed: <message>`.
- `AgentTypeRegistry.getToolNamesForType` (`src/config/agent-types.ts`) is the only reader of `AgentConfig.toolNames` in `src/`, and `assembleSessionConfig` is its only caller.
- `parseAgentFile` (`src/config/custom-agents.ts`) copies `BUILTIN_TOOL_NAMES` into an agent with no `tools:` line, so nothing later can tell that list from one the author wrote.
- `SubagentSessionDeps.listParentToolNames` reads `pi.getAllTools()` at each child's creation, for the MCP patterns.

Scope check: the README's non-goals rule out tool-restriction policy and widening an allowlist.
The refusal removes no tool and grants none; it declines to run a child that did not get what its agent asked for.
The `powershell` switch changes only lists this package supplies, and trades one shell for another.
No scope text needs to change.

## Design Overview

### Evidence

The defect was reproduced by loading the published `pi-lean-ctx` 3.12.17 tarball, with `LEAN_CTX_PI_MODE=replace`, into sessions built with Pi's own `createAgentSession` and `DefaultResourceLoader`.
It ran on Pi 1.0.0 (this package's pin) and 1.12.0, outside this package's code and with no other extension loaded.
The result is deterministic and both versions agree, so each row is one run per version.
The `lean-ctx` binary was absent, so only the extension's own tools registered, not the ones its MCP bridge adds.

| Session                                             | Active after `bindExtensions`            | Registered (`getAllTools`) |
| --------------------------------------------------- | ---------------------------------------- | -------------------------- |
| child, seven built-ins, no extension (control)      | all seven                                | all seven                  |
| child, seven built-ins, lean-ctx                    | `edit`, `write`                          | all seven                  |
| child, `Explore`'s list, lean-ctx                   | none                                     | all five                   |
| child, built-ins plus `ctx_read, ctx_shell`         | `edit`, `write`, `ctx_read`, `ctx_shell` | all nine                   |
| parent, default tools                               | `read`, `bash`, `edit`, `write`          | includes `powershell`      |
| parent, `defaultTools` with `powershell`, no `bash` | `read`, `powershell`, `edit`, `write`    | includes `bash`            |

Two design facts follow:

- The extension turns tools off in `session_start`, so they stay registered.
  The check must read the child's **active** tools after `bindExtensions`; a check before creation, or one on `getAllTools`, would pass the reported child.
- Pi registers `powershell` in every ordinary session, on macOS too.
  "The parent has `powershell`" must also be read from the **active** tools.

Issue [#1189] was not reproduced on Windows.
The parent half of its trigger is the last row above.

### The refusal

A new pure function in `src/session/blind-write.ts` owns the rule and its sentence:

```typescript
/**
 * Why an agent must not run, when it asked for a tool that can read files, holds
 * none, and can still write them. Undefined when it may run.
 */
export function blindWriteRefusal(
  agent: string,
  asked: readonly string[],
  held: readonly string[],
): string | undefined;
```

It refuses when all three hold: some `asked` tool may read, no `held` tool may read, and `held` has `edit` or `write`.

A tool may read unless it is one of `edit`, `write`, `grep`, `find`, `ls`, `codemode`, and `tool_search`.
`codemode` and `tool_search` only reach other tools, and those are judged by their own names.
`grep` shows matching lines rather than a file, and the issue counts only `read` and `bash`.

The sentence, for the reported child:

```text
Agent "general-purpose" was not run: it can write files but cannot read them. It asked for read, bash, grep, find, ls, which its session does not provide. If an extension replaces those tools, name the replacements in the `tools:` list of the agent's file.
```

A prototype of the rule was run over these cases, with each mutation applied to it:

| Asked                                | Held                         | Result  | Killed by                                      |
| ------------------------------------ | ---------------------------- | ------- | ---------------------------------------------- |
| seven built-ins                      | `edit`, `write`              | refused |                                                |
| seven built-ins                      | all seven                    | runs    | dropping the "no held tool may read" condition |
| `read`, `bash`, `grep`, `find`, `ls` | none                         | runs    | dropping the "can write" condition             |
| `write`                              | `write`                      | runs    | dropping the "asked for a reader" condition    |
| `edit`, `grep`                       | `edit`                       | runs    | treating `grep` as a reader                    |
| seven built-ins                      | `edit`, `grep`, `find`, `ls` | refused | treating `grep` as a reader                    |
| `read`, `bash`, `write`              | `bash`, `write`              | runs    | dropping the "no held tool may read" condition |
| seven built-ins, `ctx_read`          | `edit`, `write`, `ctx_read`  | runs    | treating an unknown tool as unable to read     |
| `ctx_read`, `write`                  | `write`                      | refused | treating an unknown tool as unable to read     |
| `read`, `codemode`, `write`          | `codemode`, `write`          | refused | treating `codemode` as a reader                |

`createSubagentSession` supplies the two lists, inside the existing `try`, straight after `bindExtensions`:

```typescript
await session.bindExtensions({});
const refusal = blindWriteRefusal(
  type,
  [...toolNames, ...unmatchedPatterns].filter((name) => !CORE_TOOL_NAMES.has(name)),
  toolNames.filter((name) => !CORE_TOOL_NAMES.has(name) && (reachable.has(name) || name.startsWith("mcp__"))),
);
if (refusal !== undefined) throw new Error(refusal);
```

- `reachable` is `session.getActiveToolNames()` plus `session.getCallableToolNames()`.
  The second holds tools exposed through `codemode` or `tool_search`, which are never active.
  Both exist in Pi 1.0.0, the peer floor.
- `CORE_TOOL_NAMES` is `EXCLUDED_TOOL_NAMES` plus `ask_parent` and `notify_parent`.
  An agent that lists `subagent` never gets it, and would otherwise look like one that lost a reader.
  Use the two name constants, not the tools installed for this run: `notify_parent` is absent from a foreground child, and `tools: notify_parent, edit` must still run.
- An `mcp__` name counts as held, because Pi's MCP extension connects its servers after `session_start` returns.
  A pattern that matched nothing is asked for and not held: it was dropped from the allowlist, so no later connection can supply it.

Throwing there reuses the path a failed bind takes: the child's extensions shut down, `disposed` fires, `bound` does not, and a workspace is disposed.
The comments on the `catch` and on `bound` name only a failed bind today and change with it.

### The shell

```typescript
getToolNamesForType(type: string, parentActiveTools: readonly string[]): string[];
```

The registry decides, because it knows which lists the package supplied: `config.isDefault === true`, or `config.toolNames === undefined`.
For those it returns a new array with `bash` replaced by `powershell` when `parentActiveTools` has `powershell` and not `bash`.
Explore and Plan share one array today, so the replacement must not edit it in place.
Every other list is returned as written.

An unknown type resolves to `general-purpose`, so it follows the same rule.

To keep an omitted `tools:` visible, `parseAgentFile` leaves `toolNames` undefined, and the registry's existing `??` supplies the built-ins.

The parent's two tool lists reach the factory as one collaborator, which replaces `listParentToolNames` and keeps `SubagentSessionDeps` at six fields:

```typescript
/** The parent session's tools, read when a child is created. */
export interface ParentTools {
  /** Every registered tool, active or not. */
  registeredNames(): readonly string[];
  /** The tools the parent can use now. */
  activeNames(): readonly string[];
}
```

The factory passes `deps.parentTools.activeNames()` to the assembler as `AssemblerContext.parentActiveTools`, and the assembler passes it to the registry.

Explore's and Plan's prompts say "Use Bash ONLY for read-only operations", which would leave `powershell` unmentioned.
They will say "the shell" throughout, including the lowercase "NOT the bash find command", "NOT bash grep/rg command", and "NOT bash cat/head/tail".

### Edge cases

| Case                                                       | Behavior                                                   | Test       |
| ---------------------------------------------------------- | ---------------------------------------------------------- | ---------- |
| The parent has both shells active                          | `bash` stays                                               | Step 4     |
| The parent has neither                                     | `bash` stays                                               | Step 4     |
| A same-name file overrides `Explore` with `tools: bash`    | `bash` stays; the override is not a default agent          | Step 4     |
| `tools: none`                                              | no tools, and not refused                                  | Steps 4, 6 |
| An agent lists `subagent` or `notify_parent` beside `edit` | runs                                                       | Step 6     |
| An MCP server has not connected in the child yet           | a literal `mcp__` name or a matched pattern counts as held | Step 6     |
| An MCP pattern matched nothing in the parent               | refused when it was the only reader and `edit` remains     | Step 6     |

## Module-Level Changes

Paths are under `packages/pi-subagents/` unless they start with `.pi/`.

### Source

- `src/session/blind-write.ts` (new): `blindWriteRefusal` and its two name sets.
- `src/lifecycle/create-subagent-session.ts`: the `ParentTools` interface and `parentTools` in place of `listParentToolNames`; the active names passed to the assembler; the refusal after `bindExtensions`; the `catch` and `bound` comments; the factory's own doc comment.
- `src/session/session-config.ts`: `AssemblerContext.parentActiveTools`, required, passed to the registry.
- `src/config/agent-types.ts`: the new parameter on the interface and the class; the substitution; the absolute fallback leaves `toolNames` undefined; the `BUILTIN_TOOL_NAMES` comment, which says "all known" and is really the default list.
- `src/config/custom-agents.ts`: `listField` returns undefined for an absent value and loses its `defaults` parameter; the field-parser convention comment; the `BUILTIN_TOOL_NAMES` import goes.
- `src/config/default-agents.ts`: shell wording in both prompts; the `toolNames omitted` comment.
- `src/types.ts`: the comments on `toolNames`, and on `isDefault`, which says "informational" and will now decide the substitution.
- `src/index.ts`: `parentTools` from `pi.getAllTools()` and `pi.getActiveTools()`, each read per call.
- `src/ui/display.ts`: `powershell: "running command"` beside `bash`.

### Tests

- `test/session/blind-write.test.ts` (new).
- `test/lifecycle/create-subagent-session.test.ts`, `test/session/session-config.test.ts`, `test/config/agent-types.test.ts`, `test/config/custom-agents.test.ts`, `test/config/agent-file-sweep.test.ts`, `test/composition-root.test.ts`.
- `test/helpers/subagent-session-io.ts` and its test: `parentTools`, and `getCallableToolNames` on `createFactorySession`.

### Docs

- `docs/configuration.md`: the default-agent table; the `tools` row; the two "all seven built-ins" statements (the no-frontmatter note and Tool selection); `powershell` in the list of built-in names; a short section on the refusal and how to fix it; and the sentence the issue quotes, "an extension that replaces a built-in in your session replaces it in children too", which holds only for a tool of the same name.
- `docs/architecture/architecture.md`: § Child tool selection (the refusal, the shell rule, and `listParentToolNames`, which it names), and the module tree (`blind-write.ts`, `create-subagent-session.ts`).
- `.pi/skills/package-pi-subagents/SKILL.md`: the allowlist paragraph, the Session row's file list, and three Upstream assumptions rows: `getActiveToolNames`/`getCallableToolNames` report what a child can reach once `bindExtensions` resolves; MCP tools register after it; `powershell` is registered in sessions where it is not active.

### Predicted unchanged

- `src/session/mcp-tool-patterns.ts` and `src/session/builtin-extensions.ts`: neither names a shell, and an unmatched pattern is already reported separately.
- `src/lifecycle/subagent.ts`: it already fails a run when the factory throws.
- `test/print-mode.test.ts`: its `pi` stub has neither tool getter, and the wiring stays lazy.
- `README.md`: it names no default tool list, and its non-goals still hold.

## Test Impact Analysis

1. `blindWriteRefusal` is a value function, so every branch is tested without a session.
   The factory tests cover only which names reach it and what a refusal does to the session.
2. No existing test becomes redundant.
3. The bind-failure tests in `create-subagent-session.test.ts` stay as they are; the refusal shares their path but not their cause.

One existing test would go vacuous rather than red.
`agent-file-sweep.test.ts` finds an agent that lost its `tools:` line by comparing its list's length with the built-ins', and an undefined list never matches.
Step 1 changes the filter first.
Measured at planning time: the new filter passes on today's code.

## Invariants at risk

- **The recursion guard is not a post-bind filter (#725).**
  The refusal reads the active set after binding and must not write it.
  Pinned by `leaves the child's active tool set untouched after bind`.
- **`tools: none` gives no tools (#871).**
  Pinned by `returns an empty list for an agent that declared tools: none` in `agent-types.test.ts`, and by `tools: none`, `[none]`, and `[]` in `custom-agents.test.ts`.
  Step 2 edits the function behind it.
- **A broken agent file never runs with every built-in tool (#1191).**
  Pinned by the sweep, once Step 1 keeps it meaningful, and by the disabled-entry test in `custom-agents.test.ts`.
- **`bound` fires only for a child that can run.**
  Pinned for a failed bind today; Step 6 pins it for a refusal.
- **The prefix shared with the parent's prompt ([ADR 0008](../decisions/0008-inherited-region-is-shared-parts.md)).**
  The wording change is in the agent's own instructions, which follow the inherited region, so the shared part is untouched.
  Pinned by `shared prefix with the parent` in `test/session/prompts.test.ts`.

## TDD Order

1. **`test(pi-subagents): find an agent that lost its tools line by what it kept`**
   - In `agent-file-sweep.test.ts`, filter on `agent.toolNames?.length !== 1`, and drop the unused import.
     Every generated file says `tools: read`.
   - Prepares Step 2, which would otherwise make the test pass without checking anything.
   - Killing mutation: make `delimiterProblem` return undefined unconditionally.

2. **`refactor(pi-subagents): keep an omitted tools line distinct from a written one`**
   - `listField` returns undefined for an absent value; the absolute fallback drops `toolNames`; comments follow.
   - The two `custom-agents.test.ts` assertions on `BUILTIN_TOOL_NAMES` become `toBeUndefined()`.
   - What a child receives does not change; the `getToolNamesForType` tests stay green unedited.
   - Killing mutation: make `listField` return `[]` for an absent value.

3. **`refactor(pi-subagents): read the parent's tools through one collaborator`**
   - Replace `listParentToolNames` with `parentTools.registeredNames()`, in the source, the deps helper, the composition-root test, and the MCP-pattern tests.
     Rename the local `parentTools` parameter of `depsDeclaring` in the same edit.
   - Leave `activeNames` to Step 4, where something reads it.
   - Killing mutation: make `registeredNames` in `index.ts` return `[]`.

4. **`fix(pi-subagents)!: give children powershell where the parent uses it instead of bash`**
   - Red, outside in: `composition-root.test.ts` (`activeNames` reads `pi.getActiveTools()` on each call; `makePi` gains that getter), `create-subagent-session.test.ts` (the active names, not the registered ones, reach the registry), `session-config.test.ts` (they are passed through), then `agent-types.test.ts` for the rule.
   - `agent-types.test.ts` covers the three default agents, an agent with no `tools` key, an unknown type, a written `bash`, an override of `Explore`, both shells active, neither active, and that one call's result does not change the next one's.
   - Assert that neither `Explore`'s nor `Plan`'s prompt matches `/\bbash\b/i`.
   - The source change includes the prompts and `display.ts`, and the `docs/configuration.md` text about lists and shells.
   - Killing mutations, one per class: drop the `!parent.includes("bash")` condition (both shells active); drop the `isDefault` condition (`Explore`, `Plan`); drop the `toolNames === undefined` condition (no `tools` key); apply the rule to every list (a written `bash`, the override); wire `activeNames` to `pi.getAllTools()` (composition root).
   - Body: what the user sees, then the `BREAKING CHANGE:` footer.
     It says that children move from `bash` to `powershell` with the parent, that a `tools:` line naming `bash` keeps it, and that `permission:` rules for `bash` do not apply to `powershell`.
   - Trailers: `Refs #1189`, `Refs #1185`, then a final paragraph with `Co-authored-by: Laurent <44120190+laurentftech@users.noreply.github.com>`, who proposed the rule.

5. **`test(pi-subagents): let a factory session report its callable tools`**
   - Add `getCallableToolNames`, returning `["read"]` like `getActiveToolNames`, to `createFactorySession`, its comment, and its shape test.
   - Lift `depsDeclaring` to file scope and let it take a `lifecycle`.
   - Prepares Step 6, whose call would otherwise throw in most of the file's tests.

6. **`fix(pi-subagents)!: refuse a subagent that can write files but lost every tool that reads them`**
   - Red, outside in, in `create-subagent-session.test.ts`: a child that asked for the seven built-ins and has `edit` and `write` active is rejected with the whole sentence; its session is disposed, `disposed` fires once, and `bound` does not.
   - In the same file, which names reach the rule: a tool that is callable but not active counts as held; a literal `mcp__` name counts as held; an unmatched pattern is named as missing; `subagent` and `notify_parent` are ignored.
   - Then `blind-write.test.ts`: every row of the table in Design Overview, asserting the whole returned value.
   - The function and its call land together, so no commit holds an unused export.
   - Killing mutations: delete the `throw` (the refusal tests); make `reachable` hold every asked name, as `getAllTools()` would; drop `getCallableToolNames()`; drop the `mcp__` clause; drop `unmatchedPatterns` from `asked`; empty `CORE_TOOL_NAMES`; and, in the function, the mutations in the table, each of which was run against the prototype.
   - The commit includes the `docs/configuration.md` section on the refusal.
   - The `BREAKING CHANGE:` footer says what is refused and gives the fix: list the replacement tools in the agent's file, and override a default agent with a file of the same name.
   - Trailers: `Refs #1185`, then a final paragraph with `Co-authored-by: ntysdd <482338+ntysdd@users.noreply.github.com>`, who proposed a spawn-time refusal that names the missing tools.

7. **`docs(pi-subagents): describe the refusal and the shell rule in the architecture doc`**
   - The architecture doc and the package skill, as listed above.

8. **Try it for real**, with no commit.
   - Load only this package and the `pi-lean-ctx` 3.12.17 tarball into a fresh Pi session in a scratch directory, in `replace` mode, and ask it to spawn `general-purpose` to read a file.
     Expect the refusal in the tool result and the file unchanged.
   - Repeat with a `general-purpose.md` that lists `ctx_read, ctx_shell, edit, write`, and expect the child to run.
   - For the shell, set `defaultTools` to `["read", "powershell", "edit", "write"]` and read the child's tool list from its transcript or its prompt.
     That shows the list on macOS; running a command needs Windows.

Run `typecheck` after Steps 3 and 4, which change a shared interface, and the whole suite before each `fix!` commit.

## Risks and Mitigations

- **A working setup is refused.**
  An agent that lists `read` and `ctx_read` keeps running, because an unknown tool counts as a reader.
  One case is left: an agent whose only reader is an extension tool that registers after `session_start`.
  The sentence names the tool, and the configuration doc will say that tools must be there when the child starts.
- **Under `pi-lean-ctx` in `replace` mode, `general-purpose` stops working until the user overrides it.**
  That is the intent, and the message and the docs both say how.
- **`bash` permission rules do not cover `powershell`.**
  `@gotgenes/pi-permission-system` does not read `powershell` commands yet ([#891]), so on a switched host a child's commands are no longer checked against `bash` rules.
  The parent on that host already runs `powershell` under the same rules, so the child gains nothing its parent lacks.
  The breaking-change note says so.
- **Issue [#1189] is unproven on Windows.**
  The tests and the live check cover which list the child gets, and its reporter confirms that an agent listing `powershell` works there.
  Ask them to confirm after the release.
- **Pi changes what the active list means.**
  The new Upstream assumptions rows put it on the release watchlist.

## Open Questions

- Whether to also warn about a child that lost some tools and is not refused, such as one left with `edit`, `write`, and an unrelated extension tool.
  Wait for a report.

`/ship` should close both issues: [#1189] is finished by Step 4.

[#891]: https://github.com/gotgenes/pi-packages/issues/891
[#901]: https://github.com/gotgenes/pi-packages/issues/901
[#1189]: https://github.com/gotgenes/pi-packages/issues/1189
