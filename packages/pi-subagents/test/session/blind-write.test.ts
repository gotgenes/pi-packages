import { describe, expect, it } from "vitest";
import { blindWriteRefusal } from "#src/session/blind-write";

const BUILTINS = ["read", "bash", "edit", "write", "grep", "find", "ls"];

describe("blindWriteRefusal", () => {
  it.for([
    {
      name: "every built-in, and holds only the two that write",
      asked: BUILTINS,
      held: ["edit", "write"],
      missing: "read, bash, grep, find, ls",
    },
    {
      name: "every built-in, and holds only search tools besides a writer",
      asked: BUILTINS,
      held: ["edit", "grep", "find", "ls"],
      missing: "read, bash, write",
    },
    {
      name: "an extension's tool, and lost it",
      asked: ["ctx_read", "write"],
      held: ["write"],
      missing: "ctx_read",
    },
    {
      name: "read and codemode, and holds no tool codemode could read with",
      asked: ["read", "codemode", "write"],
      held: ["codemode", "write"],
      missing: "read",
    },
    {
      name: "read and tool_search, and holds no tool tool_search could find",
      asked: ["read", "tool_search", "edit"],
      held: ["tool_search", "edit"],
      missing: "read",
    },
  ])("refuses an agent that asked for $name", ({ asked, held, missing }) => {
    expect(blindWriteRefusal("worker", asked, held)).toBe(
      'Agent "worker" was not run: it can write files but cannot read them. ' +
        `It asked for ${missing}, which its session does not provide. ` +
        "If an extension replaces those tools, name the replacements in the `tools:` list of the agent's file.",
    );
  });

  it.for([
    { name: "holds everything it asked for", asked: BUILTINS, held: BUILTINS },
    { name: "lost every tool, and so cannot write", asked: ["read", "bash", "grep", "find", "ls"], held: [] },
    { name: "asked only to write", asked: ["write"], held: ["write"] },
    { name: "asked only to search and edit, and lost the search tool", asked: ["edit", "grep"], held: ["edit"] },
    { name: "lost read but kept bash", asked: ["read", "bash", "write"], held: ["bash", "write"] },
    { name: "lost bash but kept read", asked: ["read", "bash", "write"], held: ["read", "write"] },
    { name: "lost read but kept powershell", asked: ["read", "powershell", "edit"], held: ["powershell", "edit"] },
    {
      name: "holds an extension's tool that may read",
      asked: [...BUILTINS, "ctx_read"],
      held: ["edit", "write", "ctx_read"],
    },
  ])("lets an agent run that $name", ({ asked, held }) => {
    expect(blindWriteRefusal("worker", asked, held)).toBeUndefined();
  });
});
