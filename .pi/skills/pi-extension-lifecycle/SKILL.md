---
name: pi-extension-lifecycle
description: |
  Load before deciding when an extension should flush, notify, or intercept, or reasoning about
  event order and what the agent sees between turns: the verified Pi turn/tool lifecycle.
---

# Pi Extension Lifecycle Reference

## Agent loop structure (from source)

Source: `packages/agent/src/agent-loop.ts` in `pi-mono`.

```text
agent_start
│
▼
OUTER LOOP ─────────────────────────────────────────────────
│ INNER LOOP (while hasMoreToolCalls || pendingMessages)
│ │
│ │  turn_start
│ │      │
│ │      ▼
│ │  Process pendingMessages
│ │  (steering messages from previous turn are injected
│ │   as user/custom messages BEFORE the LLM call)
│ │      │
│ │      ▼
│ │  context event (extensions can modify messages)
│ │  before_provider_request
│ │      │
│ │      ▼
│ │  ┄┄┄ LLM generates response ┄┄┄
│ │      │
│ │      ▼
│ │  after_provider_response
│ │  message_start → message_update(s) → message_end
│ │      │
│ │      ▼
│ │  Extract tool calls from assistant message
│ │      │
│ │      ▼
│ │  Execute the batch: parallel by default, sequential when
│ │  any call names an executionMode: "sequential" tool
│ │  ┌──────────────────────────────────────────────┐
│ │  │ Parallel: for each call, in order:           │
│ │  │   tool_execution_start                       │
│ │  │   tool_call (beforeToolCall)                 │
│ │  │     → can BLOCK (returns error to agent)     │
│ │  │     → can MODIFY input (mutate event.input)  │
│ │  │     → handler is AWAITED                     │
│ │  │ then the prepared calls execute concurrently:│
│ │  │   ┄┄┄ tool executes ┄┄┄                      │
│ │  │   tool_result (afterToolCall)                │
│ │  │     → can MODIFY result content/details      │
│ │  │     → handler is AWAITED                     │
│ │  │   tool_execution_end                         │
│ │  │ (each call finishes on its own schedule)     │
│ │  │                                              │
│ │  │ Sequential: each call runs tool_call →       │
│ │  │   execute → tool_result → tool_execution_end │
│ │  │   before the next call starts                │
│ │  └──────────────────────────────────────────────┘
│ │      │
│ │      ▼
│ │  turn_end  ← AWAITED before next turn_start
│ │      │
│ │      ▼
│ │  shouldStopAfterTurn? (not used by coding-agent)
│ │      │
│ │      ▼
│ │  pendingMessages = getSteeringMessages()
│ │      │
│ │  └── loop back if hasMoreToolCalls || pendingMessages
│ │
│ ▼
│ followUpMessages = getFollowUpMessages()
│ if followUp messages → pendingMessages = followUp, continue outer loop
│ else → break
│
└───────────────────────────────────────────────────────────
│
▼
agent_end
```

## Event handler capabilities

| Event                     | Awaited? | Can return result? | Result capabilities                    |
| ------------------------- | -------- | ------------------ | -------------------------------------- |
| `session_start`           | yes      | no                 | —                                      |
| `turn_start`              | yes      | no                 | —                                      |
| `context`                 | yes      | yes                | inject/modify messages before LLM call |
| `before_provider_request` | yes      | yes                | inspect or replace API payload         |
| `after_provider_response` | yes      | no                 | —                                      |
| `message_start`           | yes      | no                 | —                                      |
| `message_end`             | yes      | yes                | replace message content                |
| `tool_call`               | yes      | yes                | `{ block?: boolean, reason?: string }` |
| `tool_execution_start`    | yes      | no                 | notification only                      |
| `tool_execution_update`   | yes      | no                 | notification only                      |
| `tool_execution_end`      | yes      | no                 | notification only                      |
| `tool_result`             | yes      | yes                | `{ content?, details?, isError? }`     |
| `turn_end`                | yes      | no                 | —                                      |
| `agent_end`               | yes      | no                 | —                                      |
| `session_shutdown`        | yes      | no                 | —                                      |

## Tool call sequencing within a turn

Source: `@earendil-works/pi-agent-core` `agent-loop.js` (`executeToolCalls`); `@earendil-works/pi-coding-agent` `nested-tool-calls.js`.

The tool calls of one assistant message run **in parallel** by default.
The whole batch runs **sequentially** when any call in it names a tool declaring `executionMode: "sequential"`, or when the agent config sets `toolExecution: "sequential"`; one sequential tool serializes all its siblings, and there is no per-tool exclusivity.
`pi-coding-agent` never sets `toolExecution`, and none of Pi's built-in tools declares `executionMode`.
Under codemode, a nested call to a sequential tool waits on a shared queue, while nested calls to parallel tools do not.

In a parallel batch, every call's `tool_call` handler runs, one call after another, before any call executes; execution and `tool_result` then interleave.
In a sequential batch, each call completes `tool_call` → execute → `tool_result` before the next call's `tool_call` fires.
Below Pi 1.6.0, an abort mid-batch leaves the calls not yet reached without a tool result; from 1.6.0 each gets "Operation aborted".

## Abort / interrupt signal lifecycle

Source: `@earendil-works/pi-agent-core` `agent.js`; `@earendil-works/pi-coding-agent` `interactive-mode.js`.

- The agent loop creates a **fresh `AbortController` per run**; `agent.signal` is `activeRun.abortController.signal`.
- Pressing ESC while streaming calls `agent.abort()`, firing that signal's `abort` event.
- On **normal** completion `finishRun()` discards the controller **without** aborting it — so the `abort` event fires only on a real interrupt, never at turn/run end.
- The same per-run signal is passed to every `tool.execute(toolCallId, params, signal, …)` and exposed to handlers via `ctx.signal` (undefined when idle).

Implication: to react to a user interrupt, latch `ctx.signal` (e.g. at `turn_start`) and listen for its `abort` event — it will not false-fire on normal completion.

## Message delivery via `pi.sendMessage()`

During the agent loop, `isStreaming` is `true` (set at start, cleared in `finishRun` after `agent_end`).
This affects `sendMessage` behavior:

| State                           | `sendMessage()` default | `deliverAs: "steer"` | `deliverAs: "followUp"` | `triggerTurn: true`                |
| ------------------------------- | ----------------------- | -------------------- | ----------------------- | ---------------------------------- |
| Streaming (during turns)        | `agent.steer()`         | `agent.steer()`      | `agent.followUp()`      | N/A (streaming)                    |
| Not streaming (between prompts) | append to session       | —                    | —                       | `agent.prompt()` — starts new turn |

### Steering messages

- Enqueued via `agent.steer()`.
- Consumed by `getSteeringMessages()` after `turn_end` and `shouldStopAfterTurn`.
- Injected as `pendingMessages` at the start of the next turn, **before the LLM call**.
- If the inner loop exits (no more tool calls, no pending messages), steering messages are NOT consumed — they remain for the next prompt.

### Follow-up messages

- Enqueued via `agent.followUp()`.
- Consumed after the inner loop exits (when the agent would normally stop).
- If follow-up messages exist, they become `pendingMessages` and the outer loop continues — the agent gets another turn.

### Key implication for `turn_end` handlers

If an extension calls `pi.sendMessage()` at `turn_end` (while streaming), the message is steered.
After `turn_end`, the loop checks `getSteeringMessages()` and picks up the message.
The agent sees it before its next LLM call.

If the agent's last turn had no tool calls (a text-only "Done!" turn), the inner loop exits because `hasMoreToolCalls` is false.
But if a steering message was injected at `turn_end`, `pendingMessages.length > 0` keeps the loop going for one more turn.

## `tool_call` event input structure

```typescript
interface BashToolCallEvent {
  type: "tool_call";
  toolCallId: string;
  toolName: "bash";
  input: { command: string; timeout?: number };
}

interface EditToolCallEvent {
  type: "tool_call";
  toolCallId: string;
  toolName: "edit";
  input: { path: string; edits: Array<{ oldText: string; newText: string }> };
}

interface WriteToolCallEvent {
  type: "tool_call";
  toolCallId: string;
  toolName: "write";
  input: { path: string; content: string };
}

interface ReadToolCallEvent {
  type: "tool_call";
  toolCallId: string;
  toolName: "read";
  input: { path: string; offset?: number; limit?: number };
}
```

## `tool_result` event structure

```typescript
interface ToolResultEvent {
  type: "tool_result";
  toolCallId: string;
  toolName: string;
  input: Record<string, unknown>;
  content: (TextContent | ImageContent)[];
  details?: unknown;
  isError: boolean;
}
```

## `turn_end` event structure

```typescript
interface TurnEndEvent {
  type: "turn_end";
  turnIndex: number;
  message: AgentMessage;       // the assistant message from this turn
  toolResults: ToolResultMessage[];  // all tool results from this turn
}
```

## Blocking a tool call

Returning `{ block: true, reason: "..." }` from a `tool_call` handler:

1. The tool is **not executed**.
2. A tool error result is created: `"Tool execution was blocked: <reason>"`.
3. The agent sees this as a failed tool call and can decide what to do.
4. The `tool_result` event still fires (with `isError: true`).

## Empirical session data patterns

Measured 2026-12-15 over every top-level session file in the local store (`~/.pi/agent/sessions`: 1,342 files across 169 project directories, 2026-04-22 to 2026-12-15).
A turn is one assistant message, and its tool calls are one batch.
Calls nested inside `codemode` (246 turns) are invisible to these counts, and subagent transcripts under `tasks/` are not included.

| Pattern                                                         | Count   | % of tool-using turns |
| --------------------------------------------------------------- | ------- | --------------------- |
| Tool-using turns                                                | 133,827 | —                     |
| Single-tool turns                                               | 117,976 | 88.2%                 |
| Multi-tool turns                                                | 15,851  | 11.8%                 |
| Two `write`/`edit` calls on one path                            | 4       | 0.00%                 |
| A `read`/`grep`/`find`/`ls` call on a path the same turn writes | 50      | 0.04%                 |
| A `write`/`edit` and a `bash` call in one turn                  | 1,829   | 1.37%                 |
| A `write`/`edit` and a `git commit` in one turn                 | 326     | 0.24%                 |

The write-and-commit turn is recent: 2 of them before 2026-09 and 324 since, reaching 121 of the 10,867 tool-using turns in 2026-11 and 2026-12 (1.1%).

### What multi-tool turns look like

The most common batches are `bash + bash` (3,749), `read + read` (2,303), `bash + read` (1,924), `bash + edit` (1,329), and `edit + edit` (532, nearly all on different paths).
Two edits to one file in one batch, or a read of a file the same batch writes, stay rare.

### What commit patterns look like

The common commit flow still spans turns:

```text
Turn N:   edit src/foo.ts              (single tool)
Turn N+1: edit src/bar.ts              (single tool)
Turn N+2: bash("vitest run")           (single tool)
Turn N+3: bash("git add ... \n git commit -m '...'")  (single tool)
```

It is no longer the only flow: a `git commit` now shares a batch with the `write`/`edit` it commits in about one tool-using turn in a hundred.

### Design implications

1. **Formatting at `turn_end` never lands between the calls of one batch.**
   Every call in a batch finishes before `turn_end`, so a formatter there cannot change a file under a pending call in the same batch; the cost moves to the next turn, whose `oldText` may have been composed from the pre-format text.
2. **A commit in the same batch as its write escapes the `turn_end` flush.**
   A parallel batch executes its calls concurrently, so the `git commit` runs before `turn_end`, and can run before the write itself lands.
   Nothing intercepts that commit today; closing the gap would take a `tool_call` handler on the commit, or a repository pre-commit hook that formats.
3. **Steering messages at `turn_end`** are the natural notification channel — the agent sees them before its next LLM call.
4. **`agent_end` is too late for intra-loop formatting** but serves as a safety net for files added outside the turn loop (e.g. via EventBus).
