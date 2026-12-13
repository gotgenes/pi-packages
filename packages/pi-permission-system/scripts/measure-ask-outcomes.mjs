#!/usr/bin/env node
// A hand-run measurement instrument with no test suite: fallow's CRAP figure
// is a static estimate that assumes zero coverage, so it flags every branch.
// fallow-ignore-file complexity
/**
 * What the review log says an ask is for, and who ends up answering it.
 *
 * ADR 0013's rule is that a durable number ships with the instrument that
 * produced it. The ask, denial, floor, and forwarding figures in
 * `docs/architecture/complexity-review.md` come from this script.
 *
 * Four questions, each answered from the review log alone:
 *
 *   1. How often does a human refuse an ask, and what do the refusals say?
 *   2. Which rules produce the policy denials?
 *   3. How many bash-surface asks are the analyzer's own floors (a wrapper,
 *      an unparsed region) rather than a rule the operator wrote, and which
 *      wrapper raised each?
 *   4. When a serving node answers a forwarded ask by rule, was the rule a
 *      session grant or a config rule?
 *
 * The log records only what asked or was denied, so it says nothing about
 * commands a rule allowed; `measure-bash-corpus.mjs` covers that traffic.
 * The denial reasons print verbatim, so the output is for local reading.
 *
 * Usage:
 *   node scripts/measure-ask-outcomes.mjs [--since YYYY-MM-DD] [--log PATH]
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DEFAULT_LOG = join(
  homedir(),
  ".pi",
  "agent",
  "extensions",
  "pi-permission-system",
  "logs",
  "pi-permission-system-permission-review.jsonl",
);
const FLOORS = new Set([
  "<indirection-bash-wrapper>",
  "<opaque-bash-wrapper>",
  "<unparsed-bash-subtree>",
  "<unparseable-bash-command>",
]);
const WRAPPER_WORD =
  /(?<![\w/.-])(xargs|find|fd|sudo|doas|env|timeout|time|nohup|nice|bash|sh|zsh|eval|exec|command|parallel|watch)(?![\w.-])/;

function parseArgs(argv) {
  const options = { since: "", log: DEFAULT_LOG };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--since") options.since = argv[++i] ?? "";
    else if (argv[i] === "--log") options.log = argv[++i] ?? options.log;
  }
  return options;
}

function readEntries(path, since) {
  const entries = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const entry = JSON.parse(line);
      if ((entry.timestamp ?? "") >= since) entries.push(entry);
    } catch {
      // A torn line is skipped, not fatal.
    }
  }
  return entries;
}

const asObject = (value) =>
  value !== null && typeof value === "object" ? value : {};

/** Who decided: `user`, `rule`, `auto_approve`, …, looking through a hop. */
function deciderKind(entry) {
  const decider = asObject(entry.decidedBy);
  if (decider.kind !== "forwarded") return decider.kind ?? "unknown";
  return `forwarded:${asObject(decider.decision).kind ?? "unknown"}`;
}

const isHuman = (kind) => kind === "user" || kind === "forwarded:user";

function tally(items, keyOf) {
  const counts = new Map();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function printTally(title, pairs) {
  console.log(`\n${title}`);
  for (const [key, count] of pairs)
    console.log(`${String(count).padStart(6)}  ${key}`);
}

const oneLine = (text, width) =>
  String(text ?? "")
    .replaceAll("\n", " ")
    .slice(0, width);

function reportHumanDecisions(entries) {
  const asks = entries.filter((e) => e.event === "permission_request.waiting");
  const approved = entries.filter(
    (e) => e.event === "permission_request.approved",
  );
  const denied = entries.filter((e) => e.event === "permission_request.denied");
  const humanApproved = approved.filter((e) => isHuman(deciderKind(e)));
  const humanDenied = denied.filter((e) => isHuman(deciderKind(e)));
  const decided = humanApproved.length + humanDenied.length;

  console.log(`asks (permission_request.waiting): ${asks.length}`);
  console.log(
    `answered by a human: ${decided} (${humanApproved.length} approved, ${humanDenied.length} denied, ${((100 * humanDenied.length) / Math.max(decided, 1)).toFixed(1)}% denied)`,
  );
  printTally(
    "Approvals by decider",
    tally(approved, (e) => `${deciderKind(e)} / ${e.resolution}`),
  );
  printTally(
    "Denials by decider",
    tally(denied, (e) => `${deciderKind(e)} / ${e.resolution}`),
  );
  printTally(
    "Asks by surface",
    tally(asks, (e) => `${e.surface} (${e.toolName ?? "no tool name"})`),
  );

  console.log("\nHuman denials (date | surface | reason | what was asked)");
  for (const entry of humanDenied) {
    console.log(
      `  ${entry.timestamp.slice(0, 10)} | ${entry.surface} | ${oneLine(entry.denialReason, 70)} | ${oneLine(entry.command ?? entry.path, 90)}`,
    );
  }
}

function reportPolicyDenials(entries) {
  const blocked = entries.filter(
    (e) => e.event === "permission_request.blocked",
  );
  printTally(
    `Policy denials (permission_request.blocked): ${blocked.length}`,
    tally(blocked, (e) => `${e.surface}: ${e.matchedPattern}`),
  );
}

function reportBashFloors(entries) {
  const bashAsks = entries.filter(
    (e) => e.event === "permission_request.waiting" && e.surface === "bash",
  );
  const floored = bashAsks.filter((e) => FLOORS.has(e.matchedPattern));
  console.log(
    `\nBash-surface asks: ${bashAsks.length}, of which the analyzer's own floors: ${floored.length} (${((100 * floored.length) / Math.max(bashAsks.length, 1)).toFixed(1)}%)`,
  );
  printTally(
    "Bash-surface asks by matched pattern",
    tally(bashAsks, (e) => e.matchedPattern),
  );
  printTally(
    "Floor asks by the first wrapper word in the asked unit",
    tally(
      floored,
      (e) => WRAPPER_WORD.exec(e.command ?? "")?.[1] ?? "(none found)",
    ),
  );
}

/** A serving rule with a session origin is a grant; anything else is config. */
function servingRuleSource(entry) {
  const decider = asObject(entry.decidedBy);
  const origin = decider.origin;
  const layer = typeof origin === "string" ? origin : asObject(origin).layer;
  const kind = layer === "session" ? "session grant" : "config rule";
  return `${kind}: ${decider.surface} ${decider.pattern}`;
}

function reportForwarding(entries) {
  const created = entries.filter(
    (e) => e.event === "forwarded_permission.request_created",
  );
  const answered = entries.filter(
    (e) => e.event === "forwarded_permission.approved",
  );
  const byRule = answered.filter((e) => asObject(e.decidedBy).kind === "rule");
  console.log(
    `\nForwarded asks created: ${created.length}; approved at the serving node: ${answered.length}`,
  );
  printTally(
    "Serving-node approvals by decider",
    tally(answered, (e) => asObject(e.decidedBy).kind ?? "unknown"),
  );
  printTally(
    `Rule-decided serving approvals (${byRule.length}) by source`,
    tally(byRule, (e) => servingRuleSource(e).split(":")[0]),
  );
  printTally(
    "Rule-decided serving approvals by month and source",
    tally(
      byRule,
      (e) => `${e.timestamp.slice(0, 7)} ${servingRuleSource(e)}`,
    ).sort((a, b) => a[0].localeCompare(b[0])),
  );
}

const options = parseArgs(process.argv.slice(2));
const entries = readEntries(options.log, options.since);
console.log(
  `review log: ${options.log}\nentries since ${options.since || "the start"}: ${entries.length}\n`,
);
reportHumanDecisions(entries);
reportPolicyDenials(entries);
reportBashFloors(entries);
reportForwarding(entries);
