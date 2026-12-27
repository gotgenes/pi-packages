---
issue: 1230
issue_title: "pi-permission-system: an external_directory allow rule covers a bash path that leaves the directory through `..`"
---

# An allow rule no longer covers a path that leaves its directory through `..`

## Release Recommendation

**Release:** ship independently

The Phase 16 roadmap does not name this issue, so it belongs to no batch.

## Problem Statement

With `"external_directory": { "*": "ask", "/tmp/*": "allow" }`, the agent runs `cat /tmp/../etc/passwd` through `bash` and no prompt appears.

A path is matched under several spellings, and one of them is the text as typed.
`/tmp/../etc/passwd` matches `/tmp/*`, so the allow wins although the file is `/etc/passwd`.
Issue [#997] removed that spelling for Pi's built-in file tools, but only when the path is absolute.

The reported case is one of several.
A relative path does the same on every tool: under `"path": { "*": "ask", "src/*": "allow" }`, both `cat src/../secrets/x` and a `read` of `src/../secrets/x` are allowed.

## Goals

- A path rule sees a typed path with its `..` segments resolved, for absolute and relative paths, in `bash`, the built-in file tools, and extension and MCP tools (operator decision).
- A rule written with a leading `..` (`../sibling/*`) keeps matching, and so does one written with `./`.
- Not breaking: `fix(pi-permission-system):`, as [#997] shipped (put to the operator with the cost below).
  Calls that an allow covered by mistake now ask.

## Non-Goals

- **Paths matched only as typed** ([#1233]).
  A POSIX absolute path on Windows (`/tmp/../x`) and a relative path after a `cd` that cannot be resolved have no resolved form.
  Changing them amends ADR 0003 and can newly allow `cd "$D" && cat $P/../src/x`.
- **A `..` after a symlink** ([#1232]).
  We resolve `..` in the text before following links, and the operating system does the reverse, so `cat ok/link/../secret` is checked as `ok/secret`.
  This change neither fixes nor worsens it.
- **The `bash` surface.**
  Its rules match the command's text, `..` included, and `docs/configuration.md` already says so.
- **A brace expansion that produces `..`** ([#968]).
- **The as-typed alias after a `cd` inside the project.**
  `cd sub && cat src/x` still matches a rule on `src/*`, because the typed text stays an alias.
  An existing test pins that, and removing it would let `cd sub && cat .env` past a deny on `.env`.

## Background

- `src/access-intent/path-normalization.ts`: `getPathPolicyValues` returns the absolute path, its cwd-relative form when inside the cwd, and the cleaned literal as typed.
  Its one production caller is `AccessPath.forPath`.
- `src/access-intent/access-path.ts`: `forPath` serves `bash` tokens and extension and MCP tools; `forNativeTarget` serves the built-in file tools and adds `NativeToolTarget.relativeSpelling` as typed.
- `src/path/path-flavor.ts`: `PathFlavor` owns each platform's path syntax, including which characters separate segments.
- `src/access-intent/bash/bash-path-resolver.ts`: `projectRuleCandidates` treats two tokens with equal match values as one path and merges their effects.
- `evaluateAnyValue` (`src/policy/rule.ts`) lets the last rule matching any of the values decide, so an extra value can widen an allow and a deny alike.
- Constraints that apply: platform decisions live on `PathFlavor`; a change to what matches names the inputs it must still refuse.

## Design Overview

`PathFlavor` gains one method, and the two places that add a typed spelling pass it through:

```typescript
/**
 * `value` with its `..` segments resolved in the text, as far as they go
 * without a base (`src/../x` is `x`, `../x` stays). A value with no `..`
 * segment is returned unchanged, so a `./` prefix survives.
 */
resolveParentSegments(value: string): string;

// getPathPolicyValues
[...getAbsolutePathPolicyValues(pathValue, options, flavor), flavor.resolveParentSegments(literal)];

// AccessPath.forNativeTarget
native.relativeSpelling ? [flavor.resolveParentSegments(native.relativeSpelling)] : [];
```

The method splits on the flavor's existing `separators` list and returns `impl.normalize(value)` only when a whole segment is `..`.

| Typed                               | Values today (cwd `/projects/my-app`)                         | Values after                              |
| ----------------------------------- | ------------------------------------------------------------- | ----------------------------------------- |
| `/tmp/../etc/passwd`                | `/etc/passwd`, `/tmp/../etc/passwd`                           | `/etc/passwd`                             |
| `src/../secrets/x`                  | `/projects/my-app/secrets/x`, `secrets/x`, `src/../secrets/x` | `/projects/my-app/secrets/x`, `secrets/x` |
| `../other/a/../b`                   | `/projects/other/b`, `../other/a/../b`                        | `/projects/other/b`, `../other/b`         |
| `../sibling/x`, `./x`, `HEAD..main` | the typed text is a value                                     | unchanged                                 |

### Why resolve the spelling instead of dropping it

Issue [#997] drops the typed spelling of an absolute path, and the report suggests the same here.
Dropping it for a relative path would weaken denies.
Under `"../other/*": "deny"`, `cat ../other/a/../b` is denied today only through its typed spelling, since a path outside the cwd has no cwd-relative form.
Resolving keeps that deny and gives the same result as dropping for an absolute path.

### What changes besides the bypass

- **A rule that names `..` after a directory stops matching.**
  `"path": { "*/../*": "deny" }` matches `src/../x` today and will not afterwards.
  The report says no deny is weakened; this is the exception, and the docs say to use a `bash` rule for it.
- **A longer spelling gets the answer the shorter one already gets,** which can also relax an ask.
  Under `"../*": "allow"`, `cd packages/x; node scripts/../../../scripts/y` is allowed as `../../scripts/y` already is.
- **Two spellings of one file in a command become one entry.**
  `cat lib/x > src/../lib/x` is judged as `cat lib/x > lib/x` is: one path, checked for reading and writing.
- **`./src/../x` becomes `x`,** which a rule on `./*` does not match.

### Evidence

The gates were run before and after a prototype of this design at `520ca85f8`.
The decision table calls the real gate functions with a real `PermissionManager`; its commands are written by hand, starting from the report's rows.

| Rules                        | Call                                                     | Before | After |
| ---------------------------- | -------------------------------------------------------- | ------ | ----- |
| ext `/tmp/*` allow           | `bash`: `cat /tmp/../etc/passwd`, `cp x /tmp/../etc/y`   | allow  | ask   |
| ext `/tmp/*` allow           | extension tool: `/tmp/../etc/passwd`                     | allow  | ask   |
| ext `/tmp/*` allow           | `read`, `write`: `/tmp/../etc/passwd`                    | ask    | ask   |
| ext `/tmp/*` allow           | `bash`: `cat /tmp/a/../x`, `cat /tmp//x`, `cat /tmp/./x` | allow  | allow |
| `path` `src/*` allow         | `bash`, `read`, extension tool: `src/../secrets/x`       | allow  | ask   |
| ext `../sibling/*` allow     | `bash`: `cat ../sibling/x`                               | allow  | allow |
| ext `../sibling/*` allow     | `bash`: `cat ../sibling/../other/x`                      | allow  | ask   |
| ext `C:/tmp/*` allow, win32  | `bash`: `cat C:/tmp/../etc/x`                            | allow  | ask   |
| `path` `../other/*` deny     | `bash`, `read`: `../other/a/../b`                        | deny   | deny  |
| `path` `../other/*` deny     | `bash`: `cat a/../../other/b`                            | allow  | deny  |
| session approval of `/tmp/*` | `/tmp/../etc/passwd` through `forPath`                   | allow  | ask   |
| `path` `*/../*` deny         | `bash`: `cat src/../secrets/x`                           | deny   | allow |

The prototype was also run over real commands: the 97,382 unique `bash` commands in the local session transcripts, of which 8,779 contain `..`.
All were resolved against the main checkout rather than each session's own directory.

- 74 of the 8,779 get different match values.
- Under the operator's global policy, 2 decisions change, both on `external_directory` from allow to ask.
- Under a made-up policy with several relative allows, 6 change: 5 from allow to ask, and 1 from ask to allow (the `../*` case above).

The whole package suite (7,886 tests) and `tsc` passed on the prototype with no existing test edited.
That shows nothing broke, not that the change is covered: no existing test asserts `forPath`'s values for a `..` after a directory.

## Module-Level Changes

- `src/path/path-flavor.ts`: add `resolveParentSegments` to `PathFlavor` and `PlatformPathFlavor`.
  Read `separators`, not a second pattern, and update that field's comment and the interface header's list of syntax methods.
- `src/access-intent/path-normalization.ts`: `getPathPolicyValues` resolves its last value; its doc comment says so instead of "raw relative forms".
- `src/access-intent/access-path.ts`: `forNativeTarget` resolves the relative spelling.
  Update the comments on `forPath`, `forNativeTarget`, and `matchValues` where they describe the typed form.
- `src/access-intent/bash/bash-path-resolver.ts`: comment only, "absolute + project-relative + raw" on `projectRuleCandidates`.
- `test/handlers/parent-segment-acceptance.test.ts`: new; `bash` and extension-tool calls through `ToolCallGatePipeline`.
- `test/handlers/native-tool-target-acceptance.test.ts`: the `..` test covers the relative spelling too.
- `test/path/path-flavor.test.ts`, `test/access-intent/path-normalization.test.ts`, `test/access-intent/access-path.test.ts`, `test/access-intent/bash/program.test.ts`: value tests.
- `docs/configuration.md`:
  - § Path Patterns for File Tools, "its original relative form";
  - § the `path` surface, "Extension and MCP tool paths keep their literal spelling";
  - § Symlinked paths, which owns how a typed path is matched: say `..` is resolved first, and that a rule naming `..` after a directory belongs on `bash`.
- `docs/architecture/architecture.md`: § Path-bearing tool normalization, the sentence on where aliases are derived.

Predicted unchanged:

- `normalizePathPolicyLiteral`, `AccessPath.forLiteral`, `PathNormalizer.forBashToken`, and `buildRuleCandidatePath`: they produce the typed-only paths left to [#1233].
- `src/path/native-tool-target.ts`: it mirrors Pi's resolver, and its parity test compares against Pi's own functions.
- `test/helpers/`: a search found no hand-built `PathFlavor`, so the new method breaks no fixture.
- `src/authority/`: a forwarded request carries `matchValues()` as fixed in the child, so it picks the change up with no edit.
- `docs/decisions/0003-git-bash-posix-path-semantics.md`: the Windows typed-only paths do not change.

## Test Impact Analysis

1. The new method gives `..` handling a unit test per platform, which was only reachable through a whole gate before.
2. No existing test becomes redundant.
3. These stay as they are:
   - `access-path.test.ts` "keeps a relative spelling that escapes cwd", the control for a leading `..`;
   - `bash-path-resolver.test.ts` "for a POSIX-absolute argument under the win32 flavor", the guard on [#1233]'s boundary.

## Invariants at risk

| Invariant                                                               | Pinned by                                                                                                 |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A rule on `/tmp/*` matches although `/tmp` is a symlink ([#418])        | `access-path.test.ts` "adds the symlink-resolved alias alongside the typed path"                          |
| A built-in tool's relative path matches as `forPath`'s does ([#997])    | `access-path.test.ts` "equals forPath's for an unrewritten relative spelling"                             |
| A relative path after an unknown `cd` is matched only as typed ([#393]) | `program.test.ts`, the test expecting `["../secret"]`                                                     |
| `cd sub && cat foo.txt` keeps `foo.txt` as an alias                     | `path-normalization.test.ts` "resolves against resolveBase while aliasing relative to cwd"                |
| A `./` spelling keeps matching a `./*` rule                             | nothing for a path with a known directory (always normalizing left the whole suite green); step 1 adds it |
| A deny on `../other/*` holds for `../other/a/../b`                      | nothing; steps 1 and 2 add it                                                                             |

## TDD Order

The mutations below were run against the prototype with these cases unless a step says otherwise.

1. **An allow no longer covers a `bash` or extension-tool path that leaves its directory.**

   Start with `parent-segment-acceptance.test.ts`: an `it.each` over `ToolCallGatePipeline.evaluate` with a fixed cwd and `createInMemoryGlobalManager`.
   Use `deny` as the baseline, because `makeGateRunner` approves every ask and an "asks" row would read as allowed.

   - `external_directory` `/tmp/*` allow: `cat /tmp/../etc/passwd` and an extension tool's `/tmp/../etc/passwd` block; `cat /tmp/a/../x` is allowed.
   - `path` `src/*` allow: `cat src/../secrets/x` and an extension tool's `src/../secrets/x` block; `cat src/a/../x` is allowed.
   - `path` `../other/*` deny: `cat ../other/a/../b` blocks.
   - A session approval of `/tmp/*` does not cover `cat /tmp/../etc/passwd`, while it still covers `cat /tmp/x`.

   Then the value tests:

   - `path-flavor.test.ts`, POSIX: `src/../secrets/x`, `/tmp/../etc/x`, `a/../../other/b`, and `src/..` resolve; `../sibling/x`, `./x`, `a//b`, `./HEAD..main`, and `dir\..\x` are unchanged.
   - `path-flavor.test.ts`, win32: `dir\..\x` is `x`, `C:/tmp/../x` is `C:\x`, `./x` is unchanged.
   - `path-normalization.test.ts`: the first three rows of the Design Overview table, and `./x` keeping its typed value.
   - `program.test.ts`: `cat lib/x > src/../lib/x` yields one candidate, as `cat lib/x > lib/x` does.

   Killing mutations:

   - `getPathPolicyValues` returns `literal` unresolved: kills the four blocking `/tmp/*` and `src/*` rows, the three `path-normalization` rows, and the one-candidate test.
   - Remove that value altogether: kills the `../other/*` deny row and the `../other/a/../b` and `./x` value rows.
   - `resolveParentSegments` always normalizes: kills `./x` and `a//b`.
   - It tests `value.includes("..")` instead of a segment: kills only `./HEAD..main`.
     The plainer `HEAD..main` survived this on the prototype because normalizing leaves it alone; `./HEAD..main` normalizes to `HEAD..main`, so it does not.
   - It splits on `/` alone: kills win32 `dir\..\x`.

   Commit: `fix(pi-permission-system): an allow rule no longer covers a bash or extension-tool path that leaves its directory through ..`

   Body: `Refs #1230`, and in the last paragraph `Co-authored-by: Julian Grinblat <5774716+perrin4869@users.noreply.github.com>`, for leaving the typed alias out of `forPath`.

2. **The same for a relative path in a built-in file tool.**

   - `native-tool-target-acceptance.test.ts`: turn "judges a `..` escape as the file it opens" into an `it.each` over the absolute and the relative spelling.
     The relative row must fail first; use a `*` deny with an allow on `public/*`, since a deny on the file itself passes today.
   - `access-path.test.ts`: `forNativeTarget` with `src/../secrets/x` gives `/projects/my-app/secrets/x` and `secrets/x`; `../other/a/../b` gives `/projects/other/b` and `../other/b`.

   Killing mutation: `forNativeTarget` adds `native.relativeSpelling` unresolved, which kills the relative acceptance row and the value rows.

   Commit: `fix(pi-permission-system): an allow rule no longer covers a file tool's relative path that leaves its directory through ..`

3. **Documentation.**

   The `docs/` edits listed above.
   Say what a rule sees in one place (§ Symlinked paths) and link to it from the other two.

   Commit: `docs(pi-permission-system): say that path rules see .. resolved`

Before shipping, try the report's reproduction in a fresh Pi session: its config, then `cat /tmp/../etc/passwd` through `bash`, expecting a prompt.

## Risks and Mitigations

- **An operator relies on a path rule that names `..`.**
  A search of the package's docs, `README.md`, and example config found none.
  The docs name the `bash` alternative, and the close comment should mention it.
- **More prompts.**
  Two of 8,779 real commands changed under the operator's policy, both correctly: each path resolves outside the directory its allow names.
- **A computed segment is resolved as if it were one directory** (`$P/../x`).
  The absolute form already does this today, so the typed form now agrees with it; nothing new is allowed where the directory is known.

## Open Questions

None.

[#393]: https://github.com/gotgenes/pi-packages/issues/393
[#418]: https://github.com/gotgenes/pi-packages/issues/418
[#968]: https://github.com/gotgenes/pi-packages/issues/968
[#997]: https://github.com/gotgenes/pi-packages/issues/997
[#1232]: https://github.com/gotgenes/pi-packages/issues/1232
[#1233]: https://github.com/gotgenes/pi-packages/issues/1233
