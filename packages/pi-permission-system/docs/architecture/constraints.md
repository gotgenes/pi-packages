# Constraints that span modules

A rule is here when it holds only while two or more modules agree.
A rule that one module's edit can break is a comment labelled `Constraint:` in that module's source instead.

Each entry states the rule, then two fields:

- **Without it** says what goes wrong when the modules stop agreeing.
- **Enforced by** names the test, lint rule, or type that fails when the rule is broken.
  A test is named only after breaking the rule on purpose turned that test red.
  "Nothing yet" means only a reader catches it.

Each participating module carries one `Constraint:` line that names its entry's heading, so renaming a heading means updating those lines.

## Configuration

### Every view of a parsed config is read-only

`ConfigFileReader` parses each config file once per stamp and shares the result by reference with the extension settings and the policy.
Every type that hands part of it out is read-only all the way down: `ReadonlyUnifiedConfig`, `ReadonlyExtensionConfig`, `DeclaredCommandEffect.entry`, and `ScopeConfig.permission`.
A value passed to a parameter typed mutable is outside this guard.

- **Without it:** a write through one view changes the settings or the policy every other reader of that file sees, until the file's stamp changes.
- **Enforced by:** the `@ts-expect-error` directives in `config-file-reader.test.ts` and `config-store.test.ts`, which `tsc` reports when such a write compiles; nothing yet for `ScopeConfig.permission`.

### Every launch flag comes from one list

`index.ts` registers the extension's launch flags by the names in `config/launch-flags.ts`, and `access-intent/bash/pi-launch.ts` recognizes an agent's relaxed `pi` launch from `RELAXING_LAUNCH_FLAGS` there.

- **Without it:** a relaxing flag registered but not listed lets an agent start a relaxed `pi` without a human approving it.
- **Enforced by:** `composition-root.test.ts` > "denies an agent's launch of pi with any flag this extension registers", which covers a flag added later.

### Both permission merges agree on catch-alls

`mergeFlatPermissions` builds the runtime-config view, which only `detectPermissiveBashFallback` reads, and `composeScopes` builds the policy that is enforced.
Both must give the same answer to which surfaces carry a catch-all.

- **Without it:** the warning about ungated bash fires on a gated policy, or stays silent on an ungated one.
- **Enforced by:** `permission-merge.test.ts` > "a string base survives a pattern-map override as its catch-all".

## Rules and grants

### No rule sits on a bare path family

`path` and `external_directory` are shorthand for their `_read` and `_write` members.
Everything that writes a rule expands the bare name into both members (`expandDirectionalSugar` for config, `SessionRules.approve` for a session grant).
A query on the bare name is folded over both members by `PermissionResolver`; `PermissionManager` does not fold.

- **Without it:** a rule left on the bare name is never read by a query that names a direction, and a bare query that skips the fold misses the directional rules, so a configured `deny` stops applying.
- **Enforced by:** `normalize.test.ts` > "expands a bare external_directory key the same way, leaving no entry on the bare surface", `session-rules.test.ts` > "records an approval on a bare family surface as one rule per member", and `permission-resolver.test.ts` > "folds a bare family over its directional members, each deny once".

### A suspended rule redefines nothing

A rule redefines an earlier one with the same surface and pattern, which is then dropped from the composed policy.
A suspended rule must not, so the rule it would have dropped decides again, as it would if the suspended line were deleted from its file.
`expandDirectionalSugar` therefore keeps a shorthand's entry beside the directional entry that redefines it, and `composeScopes` is the only place that drops a redefined rule, after it knows which rules are suspended.

- **Without it:** suspending a `path_write` deny in a file whose `path` entry asks about the same pattern leaves neither rule, and a broad `allow` answers instead of the ask.
- **Enforced by:** `scope-composition.test.ts` > "brings back the shorthand's entry a suspended directional one redefined", for both modules, and "brings back the earlier scope's rule a suspended one redefined", for a rule in another file.

### A value's producer spells the home directory

The matcher expands a leading `~`, `$HOME`, or `${HOME}` in a pattern and never in a value.
Whatever produces a value must supply the expanded spelling, because only it knows what the prefix means there: a bash program can rebind `HOME`, and Pi's file tools leave `$HOME` literal.
The producers are `normalizePathPolicyLiteral` for a path, `resolveNativeToolTarget` for a built-in file tool, `ShellVariables.spellHomeAtStart` for a bash command, and `probeValueOf` for a rule's own pattern.

- **Without it:** a rule written with `~` does not match a value typed with `~`, so a home-anchored `deny` is missed.
- **Enforced by:** `path-normalization.test.ts` > "expands ~ to the home directory", for the path producer.

### Only an allowing session rule is a grant

A session rule may hold `ask` or `deny` once a human edits it in the rules view.
Every site that lets a session grant skip a floor or a prompt therefore asks `isSessionGrant`, which requires a session source and an `allow`, and never tests `source` alone.

- **Without it:** a site that tests `source` alone treats a session rule edited to `deny` as a grant, and lets the call past a prompt or a floor.
- **Enforced by:** `types.test.ts` > "is false for a session-sourced deny", for the predicate; nothing yet for a new site that does not ask it.

### An absent grant list means the gate's suggestion

`narrowedGrants` is absent when nothing was narrowed or edited, and empty when the answer grants nothing.
Every writer and reader keeps the two apart (ADR 0007 §9).

- **Without it:** an answer that granted nothing records the wider suggestion.
- **Enforced by:** `authorizer-chain.test.ts` > "names an empty list when no unit left suggests a pattern".

### An absent grant width means the proven direction

Every reader of `sessionGrantWidth` takes absence as `"proven"`.

- **Without it:** a grant for one direction is recorded for both.
- **Enforced by:** `permission-prompter.test.ts` > "names the proven width when a session grant chose no width", for the review log.

## Bash

### Both bash surfaces find the same nested executions

The command enumerator (`collectHostedCommands`) and the path token collector (`collectHostedExecutionTokens`) both find command and process substitutions through `forEachExecutionIn`, over the one `NESTED_EXECUTION_CONTEXTS` map.

- **Without it:** a command nested in a redirect, a heredoc body, or an argument is gated on one surface and escapes the other.
- **Enforced by:** `token-collection.test.ts` > "collects the operand of a process substitution read as input", for the path surface.

### Both bash surfaces recognize a timed subshell

The command enumerator (`collectCommandsInto`) and the path resolver (`walkForCandidates`) both read `time ( … )` through `timedSubshellOf`, because the grammar parses it as a command named `time`.

- **Without it:** one surface treats the subshell as an ordinary argument, so its commands go unlisted or its paths resolve against the wrong directory.
- **Enforced by:** `program.test.ts` > "resolves a token after the subshell's cd as the bare subshell does", for the path surface.

### No declaration describes a wrapper command

A user's `commandEffects` entry keyed by a name in `WRAPPER_COMMAND_NAMES` is ignored when `collectCommandTokens` attributes operands, and the config-load warning reports it from the same list.

- **Without it:** a declared `xargs` or `sudo` attributes, or withdraws, the operands of the command it runs, or the entry is ignored with no warning.
- **Enforced by:** `program-declared-effects.test.ts` > "ignores a declaration keyed by the wrapper xargs (read)", for the attribution half.

## Forwarding

### The requesting node fixes the facts

The match values, floor, asking units, covered denies, license, and protection are computed where the call was made.
The serving node uses them as sent and never recomputes them through its own working directory, parser, or rules (ADR 0008).

- **Without it:** the serving node judges a different path or command from the one that will run.
- **Enforced by:** `ask-narrowing.test.ts` > "keeps the gate's exact command on a forwarded ask, which gains no label", for the covered denies.

### Forwarded fields are listed by name

A wire field exists only where each stage names it: the type (`permission-forwarding.ts`), the requester's writer (`ParentAuthorizer.buildForwardedRequest`), the request schema, the projection onto the ask (`toAccessFacts`), the response writer, and the response reader (`readForwardedPermissionResponse`).

- **Without it:** a field added to the type but not to a reader is dropped without an error, so the serving node judges less than the requester stated, or the requester records a wider grant than its human chose.
- **Enforced by:** the types, for a required field, and `forwarding-io.test.ts` > "round-trips the width the responder's human chose", for that optional one; nothing yet for a new optional field.

### Both nodes judge a bash unit alike

The local gate (`resolveCommandUnit`) and a serving node (`ResolverServingPolicy`) judge a bash unit in one order: its own `deny`, then `firstExecutedCommandDeny` over the commands it runs, then the unit's floor.
Both read the executed commands through that one function.
One known difference remains: an exempt wrapper's `allow` is decided locally by the inner command's rule, which a forwarded request does not carry.

- **Without it:** a serving node approves a wrapped command that its own gate would deny.
- **Enforced by:** `serving-policy.test.ts` > "denies before the floor the child raised is honored" and "denies past the serving session's grant on the unit".

### Executed-command depth is one bound

The request schema accepts executed commands nested exactly as deep as the enumerator produces them, both reading `MAX_UNWRAP_DEPTH`.

- **Without it:** a deeply wrapped command's whole access intent is dropped, so the serving node's rules, denies included, are never applied to it.
- **Enforced by:** `forwarding-io.test.ts` > "round-trips the commands a wrapper unit runs, nested as deep as the child enumerates them", for the schema; nothing yet for the enumerator.

### A forwarding target names the channel that judges it

`resolvePermissionForwardingTarget` records whether it found the target in the registry or the environment, and `ForwardingLivenessJudge` picks the liveness channel from that alone.

- **Without it:** an out-of-process target read from the in-process registry always looks unserved, so its children give up at once.
- **Enforced by:** `forwarding-liveness.test.ts` > "answers an in-process target from the registry".

### A response is named after its request file

The requester names its request file after the id it polls for, and the serving node names the response after that file.

- **Without it:** the requester polls for a file that never appears, waits out the timeout, and denies an ask that was answered.
- **Enforced by:** `forwarded-request-server.test.ts` > "answers a request in the file it arrived in, not the one its id names".

### Session-keyed paths share one encoding

The `sessions/<id>/` tree and the serving heartbeats both encode the session id with `encodeSessionIdForPath`.

- **Without it:** the two layouts disagree about which file belongs to a session, and an all-dot id can escape its directory in one of them.
- **Enforced by:** `forwarding-liveness.test.ts` > "shares the sessions tree's escape for a dot-only session id".

## Self-protection

### Both nodes share one self-protection floor

The requesting node's gate (`describeSelfProtectionGate`) and the serving node's policy (`ResolverServingPolicy.resolve`) both turn a check on a self-protected target into a human-only ask through `floorToHumanOnlyAsk`.

- **Without it:** a serving `allow` or session grant approves an agent's write to a policy file with no human asked.
- **Enforced by:** `handlers/gates/self-protection.test.ts` > "asks on a launch of pi with a relaxing flag" and `serving-policy.test.ts` > "floors a serving session grant that covers the write".

### A self-protected ask stays marked

The gate sets `selfProtection`, the request schema reads it, the server projects it onto the escalated ask, and the serving policy, the delegation envelope, and the auto-approve terminal each refuse on it.
Its absence is the permissive reading.

- **Without it:** an agent's change to policy becomes an ordinary ask at the hop that lost the mark, and auto-approve answers it with no human.
- **Enforced by:** `forwarded-request-server.test.ts` > "carries what the child's gate protected onto the escalated ask details" and "refuses auto-approve when a forwarded request carries an unrecognized selfProtection"; compile-time exhaustiveness on `SELF_PROTECTIONS` in `forwarded-request-schema.ts`.

## Records

### A decider becomes a resolution in one place

`resolutionFor` maps a decider to a resolution for the gate runner and the serving node alike.

- **Without it:** the two records of one request can name different resolutions.
- **Enforced by:** `forwarded-request-server.test.ts` > "broadcasts a chain link's denial as authorizer_denied".

### Every ask entry states its facts one way

The gate runner's review-log entries for a resolved gate and the prompter's `waiting`, `approved`, and `denied` entries both take the ask's facts from `renderReviewLogFacts`.

- **Without it:** two entries for one request disagree about the rule, the deciding path, or what established its direction, or one of them persists evidence the other leaves out.
- **Enforced by:** `permission-prompter.test.ts` > "names a bash external-directory ask's deciding path and its provenance on every entry", for the prompter.

### Both log stages descend into the same values

The review log's width cap (`capLogFieldWidths`) and both logs' command mask (`maskCommandFields`) each walk the whole detail record, and both ask `isPlainRecord` whether to descend into a value.
The mask runs first and rebuilds each record it descends into, so the cap sees only plain objects.

- **Without it:** one stage reaches a nested record the other skips, so a command there is written unmasked or unbounded.
- **Enforced by:** `logging.test.ts` > "masks a command in a nested record that has no prototype", for the mask.
