#!/usr/bin/env node
// A hand-run measurement instrument with no test suite: fallow's CRAP figure
// is a static estimate that assumes zero coverage, so it flags every branch.
// fallow-ignore-file complexity
/**
 * Census of the bash commands models really issue, read from Pi's session
 * files rather than from the review log.
 *
 * ADR 0013's rule is that a durable number ships with the instrument that
 * produced it. The traffic figures in `docs/architecture/complexity-review.md`
 * come from this script.
 *
 * The review log only records a command that asked or was denied, so it
 * cannot say how much of ordinary traffic a mechanism serves. A session file
 * records every `bash` tool call an assistant message made, with the model
 * that made it.
 *
 * Each distinct command is parsed once with the package's own tree-sitter-bash
 * grammar, and only node types are read: the census is independent of the
 * package's enumerator, so it does not inherit that code's blind spots.
 *
 * A command lands in exactly one grammar tier, the first that applies:
 *
 *   7  the parse has an error
 *   6  control flow, a substitution, a heredoc, or a variable assignment
 *   5  a wrapper word, an inline shell, `find`/`fd` exec, an interpreter `-e`
 *   4  a variable expansion or any other syntax
 *   3  plain words plus a redirect to a file
 *   2  plain words plus fd duplication or `/dev/null` redirects only
 *   1  plain-word commands joined by `&&`, `||`, `;`, or `|`
 *   0  one plain-word command
 *
 * "Plain" below means tiers 0 to 2.
 *
 * Usage:
 *   node scripts/measure-bash-corpus.mjs [--since YYYY-MM-DD] [--sessions DIR]
 *
 * `--since` bounds the tier, wrapper, and command-name sections; the by-model
 * and by-month tables always cover every call found. Model and month are
 * confounded (a newer model is used later, on different work), which is what
 * the month-and-model table is for.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

const WRAPPER_WORDS = new Set([
  "xargs",
  "sudo",
  "doas",
  "env",
  "time",
  "timeout",
  "nice",
  "nohup",
  "stdbuf",
  "setsid",
  "eval",
  "exec",
  "command",
  "watch",
  "parallel",
]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const INTERPRETERS = new Set([
  "node",
  "python",
  "python3",
  "perl",
  "ruby",
  "deno",
  "bun",
  "tsx",
]);
const CONTROL_NODES = new Set([
  "for_statement",
  "c_style_for_statement",
  "while_statement",
  "if_statement",
  "case_statement",
  "function_definition",
  "compound_statement",
  "subshell",
  "negated_command",
  "test_command",
  "declaration_command",
  "unset_command",
  "variable_assignment",
  "variable_assignments",
  "command_substitution",
  "process_substitution",
  "arithmetic_expansion",
  "heredoc_redirect",
  "herestring_redirect",
]);
const LOOP_NODES = new Set([
  "for_statement",
  "c_style_for_statement",
  "while_statement",
  "if_statement",
  "case_statement",
  "function_definition",
]);
const PLAIN_NODES = new Set([
  "program",
  "list",
  "pipeline",
  "command",
  "command_name",
  "word",
  "string",
  "string_content",
  "raw_string",
  "ansi_c_string",
  "number",
  "concatenation",
  "comment",
  "redirected_statement",
  "file_redirect",
  "file_descriptor",
  "heredoc_body",
  "heredoc_start",
  "heredoc_end",
  "heredoc_content",
  "variable_name",
  "special_variable_name",
]);
/** The fact a node type sets by its presence alone. */
const FACT_BY_NODE = new Map([
  ["ERROR", "error"],
  ["command_substitution", "substitution"],
  ["process_substitution", "substitution"],
  ["simple_expansion", "expansion"],
  ["expansion", "expansion"],
  ["variable_assignment", "assignment"],
  ["heredoc_redirect", "heredoc"],
  ["list", "chain"],
  ["pipeline", "chain"],
]);
/** Every named node type a tier accounts for; anything else is "other". */
const KNOWN_NODES = new Set([
  ...PLAIN_NODES,
  ...CONTROL_NODES,
  "simple_expansion",
  "expansion",
  "ERROR",
]);
const BENIGN_REDIRECT =
  /^\d*[<>]&\d+$|^\d*>&-$|^\d*>>?\s*\/dev\/null$|^&>>?\s*\/dev\/null$/;
const PACKAGES_ASSIGNMENT =
  /(^|[;&\n]\s*)[A-Za-z_]\w*="?(\$PWD\/|\.\/)?packages\//;
const TIER_NAMES = [
  "0 one plain-word command",
  "1 chain or pipeline of plain-word commands",
  "2 plain words, fd-dup or /dev/null redirects only",
  "3 plain words plus a file redirect",
  "4 variable expansion or other syntax",
  "5 wrapper, inline shell, find/fd exec, interpreter -e",
  "6 control flow, substitution, heredoc, assignment",
  "7 parse error",
];

function parseArgs(argv) {
  const options = {
    since: "",
    sessions: join(homedir(), ".pi", "agent", "sessions"),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--since") options.since = argv[++i] ?? "";
    else if (argv[i] === "--sessions")
      options.sessions = argv[++i] ?? options.sessions;
  }
  return options;
}

async function createParser() {
  const require = createRequire(import.meta.url);
  const { Parser, Language } = await import("web-tree-sitter");
  await Parser.init({
    locateFile: () => require.resolve("web-tree-sitter/web-tree-sitter.wasm"),
  });
  const parser = new Parser();
  parser.setLanguage(
    await Language.load(
      require.resolve("tree-sitter-bash/tree-sitter-bash.wasm"),
    ),
  );
  return parser;
}

function sessionFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sessionFiles(path));
    else if (entry.name.endsWith(".jsonl")) files.push(path);
  }
  return files;
}

/** Every `bash` tool call an assistant message made, with its model. */
function bashCallsIn(file) {
  const calls = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.includes('"toolCall"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const message = entry.message;
    if (message?.role !== "assistant" || !Array.isArray(message.content))
      continue;
    for (const part of message.content) {
      const command = part?.arguments?.command;
      if (
        part?.type === "toolCall" &&
        part.name === "bash" &&
        typeof command === "string"
      ) {
        calls.push({
          ts: entry.timestamp ?? "",
          model: message.model ?? "unknown",
          command,
        });
      }
    }
  }
  return calls;
}

function commandWords(node) {
  const words = [];
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (
      child.isNamed &&
      child.type !== "variable_assignment" &&
      child.type !== "file_redirect"
    )
      words.push(child.text);
  }
  return words;
}

/** The wrapper a command node is, if any: `xargs`, `bash -c`, `find -exec`. */
function wrapperOf(words) {
  const base = (words[0] ?? "").split("/").pop();
  const args = words.slice(1);
  if (WRAPPER_WORDS.has(base)) return base;
  if (SHELLS.has(base) && args.some((a) => /^-[a-z]*c$/.test(a)))
    return `${base} -c`;
  if (
    (base === "find" || base === "fd") &&
    args.some((a) => /^-(exec|execdir|ok|okdir|x|X)$|^--exec/.test(a))
  )
    return `${base} exec`;
  if (
    INTERPRETERS.has(base) &&
    args.some((a) => /^-(e|c|p|pe|ne|-eval|-print)$/.test(a))
  )
    return `${base} -e`;
  return null;
}

/** Record what one parse-tree node says about the command it sits in. */
function noteNode(facts, node) {
  const type = node.type;
  const fact = FACT_BY_NODE.get(type);
  if (fact) facts[fact] = true;
  if (CONTROL_NODES.has(type)) facts.control = true;
  if (LOOP_NODES.has(type)) facts.loop = true;
  if (node.isNamed && !KNOWN_NODES.has(type)) facts.other = true;
  if (type === "file_redirect") {
    const kind = BENIGN_REDIRECT.test(node.text)
      ? "benignRedirect"
      : "fileRedirect";
    facts[kind] = true;
  }
  if (type === "command") noteCommand(facts, node);
}

function noteCommand(facts, node) {
  const words = commandWords(node);
  facts.heads.push((words[0] ?? "").split("/").pop());
  const wrapper = wrapperOf(words);
  if (wrapper) facts.wrappers.push(wrapper);
}

function census(parser, command) {
  const tree = parser.parse(command);
  const facts = {
    error: tree.rootNode.hasError,
    control: false,
    loop: false,
    substitution: false,
    expansion: false,
    assignment: false,
    heredoc: false,
    fileRedirect: false,
    benignRedirect: false,
    chain: false,
    other: false,
    wrappers: [],
    heads: [],
    length: command.length,
  };
  const visit = (node) => {
    noteNode(facts, node);
    for (let i = 0; i < node.childCount; i++) visit(node.child(i));
  };
  visit(tree.rootNode);
  tree.delete();
  facts.tier = tierOf(facts);
  return facts;
}

function tierOf(facts) {
  if (facts.error) return 7;
  if (facts.control) return 6;
  if (facts.wrappers.length > 0) return 5;
  if (facts.expansion || facts.other) return 4;
  if (facts.fileRedirect) return 3;
  if (facts.benignRedirect) return 2;
  return facts.chain ? 1 : 0;
}

/** An interpreter's inline script is counted apart from a wrapper word. */
const isInlineScript = (wrapper) => wrapper.endsWith(" -e");
const hasWrapperWord = (row) =>
  row.facts.wrappers.some((wrapper) => !isInlineScript(wrapper));
const hasInlineScript = (row) => row.facts.wrappers.some(isInlineScript);

const percent = (part, whole) =>
  `${((100 * part) / Math.max(whole, 1)).toFixed(1).padStart(5)}%`;

function printGroups(title, rows, keyOf, minCalls) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  console.log(`\n${title}`);
  console.log(
    `${"".padEnd(28)}${"calls".padStart(7)} ${"plain".padStart(6)} ${"loop".padStart(6)} ${"subst".padStart(6)} ${"$var".padStart(6)} ${"assign".padStart(6)} ${"heredoc".padStart(7)} ${"wrapper".padStart(7)} ${"interp -e".padStart(9)} ${"cmds/call".padStart(9)} ${"median len".padStart(10)}`,
  );
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key);
    if (group.length < minCalls) continue;
    const share = (test) => percent(group.filter(test).length, group.length);
    const lengths = group.map((r) => r.facts.length).sort((a, b) => a - b);
    const commands = group.reduce((n, r) => n + r.facts.heads.length, 0);
    console.log(
      `${String(key).padEnd(28)}${String(group.length).padStart(7)} ${share((r) => r.facts.tier <= 2)} ${share((r) => r.facts.loop)} ${share((r) => r.facts.substitution)} ${share((r) => r.facts.expansion)} ${share((r) => r.facts.assignment)} ${share((r) => r.facts.heredoc).padStart(7)} ${share(hasWrapperWord).padStart(7)} ${share(hasInlineScript).padStart(9)} ${(commands / group.length).toFixed(2).padStart(9)} ${String(lengths[lengths.length >> 1]).padStart(10)}`,
    );
  }
}

function printCounts(title, counts, limit) {
  console.log(`\n${title}`);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  for (const [key, count] of sorted.slice(0, limit))
    console.log(`${String(count).padStart(7)}  ${key}`);
}

function printWindow(rows, since) {
  console.log(
    `\n== Window since ${since || "the first call"}: ${rows.length} calls ==`,
  );
  console.log("\nGrammar tier (exclusive)");
  let cumulative = 0;
  for (let tier = 0; tier < TIER_NAMES.length; tier++) {
    const count = rows.filter((r) => r.facts.tier === tier).length;
    cumulative += count;
    console.log(
      `${TIER_NAMES[tier].padEnd(52)} ${String(count).padStart(6)} ${percent(count, rows.length)}  cumulative ${percent(cumulative, rows.length)}`,
    );
  }

  const wrapperCalls = new Map();
  const heads = new Map();
  for (const row of rows) {
    for (const wrapper of new Set(row.facts.wrappers))
      wrapperCalls.set(wrapper, (wrapperCalls.get(wrapper) ?? 0) + 1);
    for (const head of row.facts.heads)
      heads.set(head, (heads.get(head) ?? 0) + 1);
  }
  console.log(
    `\nCalls with a wrapper word or an inline shell: ${rows.filter(hasWrapperWord).length} (${percent(rows.filter(hasWrapperWord).length, rows.length).trim()})`,
  );
  printCounts("Calls containing each wrapper", wrapperCalls, 20);

  const total = [...heads.values()].reduce((a, b) => a + b, 0);
  const ranked = [...heads.values()].sort((a, b) => b - a);
  const top = (n) => ranked.slice(0, n).reduce((a, b) => a + b, 0);
  console.log(
    `\nCommand positions: ${total} across ${heads.size} distinct command names`,
  );
  console.log(`  top 10 names cover ${percent(top(10), total)}`);
  console.log(`  top 40 names cover ${percent(top(40), total)}`);
}

function printPackagesAssignment(rows) {
  console.log(
    "\nCalls that assign a packages/ path to a shell variable, by month",
  );
  const months = new Map();
  for (const row of rows) {
    const month = row.ts.slice(0, 7);
    const tally = months.get(month) ?? { calls: 0, hits: 0 };
    tally.calls++;
    if (PACKAGES_ASSIGNMENT.test(row.command)) tally.hits++;
    months.set(month, tally);
  }
  for (const month of [...months.keys()].sort()) {
    const { calls, hits } = months.get(month);
    console.log(
      `${month}  ${String(calls).padStart(6)} calls  ${percent(hits, calls)}`,
    );
  }
}

const options = parseArgs(process.argv.slice(2));
const parser = await createParser();
const cache = new Map();
const rows = [];
for (const file of sessionFiles(options.sessions)) {
  for (const call of bashCallsIn(file)) {
    let facts = cache.get(call.command);
    if (!facts) {
      facts = census(parser, call.command);
      cache.set(call.command, facts);
    }
    rows.push({ ...call, facts });
  }
}

console.log(
  `bash tool calls: ${rows.length} (${cache.size} distinct) from ${options.sessions}`,
);
printGroups("By model (500 calls or more)", rows, (r) => r.model, 500);
printGroups("By month", rows, (r) => r.ts.slice(0, 7), 1);
printGroups(
  "By month and model (1000 calls or more), to separate the two",
  rows,
  (r) => `${r.ts.slice(0, 7)} ${r.model}`,
  1000,
);
printPackagesAssignment(rows);
printWindow(
  rows.filter((r) => r.ts >= options.since),
  options.since,
);
