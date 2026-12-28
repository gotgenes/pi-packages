import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir, getPackageDir } from "@earendil-works/pi-coding-agent";
import { PURE_READER_CORE } from "#src/access-intent/bash/command-effects";
import { warmBashParser } from "#src/access-intent/bash/parser";
import { WRAPPER_COMMAND_NAMES } from "#src/access-intent/bash/wrapper-analysis";
import { AncestorNodes } from "#src/authority/ancestor-nodes";
import { AskDialogQueue } from "#src/authority/ask-dialog-queue";
import { AuthorizerChainAudit } from "#src/authority/authorizer-chain-audit";
import {
  AuthorizerRegistry,
  ObservedAuthorizerRegistrar,
} from "#src/authority/authorizer-registry";
import { AuthorizerSelection } from "#src/authority/authorizer-selection";
import { AutoApproval } from "#src/authority/auto-approval";
import { registerAutoApproveCommand } from "#src/authority/auto-approve-command";
import { ChildNodeAudit } from "#src/authority/child-node-audit";
import { ForwardedRequestServer } from "#src/authority/forwarded-request-server";
import {
  ForwardingLivenessJudge,
  ServingHeartbeatStore,
} from "#src/authority/forwarding-liveness";
import { ForwardingManager } from "#src/authority/forwarding-manager";
import {
  InheritingToolAccessExtractorLookup,
  InheritingToolInputFormatterLookup,
} from "#src/authority/inherited-registrations";
import { PERMISSION_FORWARDING_TIMEOUT_MS } from "#src/authority/permission-forwarding";
import {
  confirmRuleSave,
  requestPermissionDecision,
} from "#src/authority/permission-prompt-component";
import { PermissionPrompter } from "#src/authority/permission-prompter";
import type { PromptPresenter } from "#src/authority/prompt-presenter";
import {
  composeServingAnnouncers,
  getServingSessionRegistry,
} from "#src/authority/serving-registry";
import { SubagentDetection } from "#src/authority/subagent-detection";
import { subscribeSubagentLifecycle } from "#src/authority/subagent-lifecycle-events";
import { getSubagentSessionRegistry } from "#src/authority/subagent-registry";
import { registerUnrestrictedCommand } from "#src/authority/unrestricted-command";
import { UnrestrictedMode } from "#src/authority/unrestricted-mode";
import {
  getUnrestrictedSessionRegistry,
  type SpawnedCoverage,
} from "#src/authority/unrestricted-registry";
import { ConfigFileReader } from "#src/config/config-file-reader";
import { ConfigIssueReporter } from "#src/config/config-issue-reporter";
import { registerPermissionSystemCommand } from "#src/config/config-modal";
import {
  getGlobalConfigPath,
  getGlobalLocalConfigPath,
} from "#src/config/config-paths";
import { ConfigStore } from "#src/config/config-store";
import { resolveDialogKeys } from "#src/config/dialog-keys";
import { computeExtensionPaths } from "#src/config/extension-paths";
import { AUTO_APPROVE_FLAG, UNRESTRICTED_FLAG } from "#src/config/launch-flags";
import { PolicyIssueReporter } from "#src/config/policy-issue-reporter";
import { GateRunner } from "#src/handlers/gates/runner";
import { SkillInputGatePipeline } from "#src/handlers/gates/skill-input-gate-pipeline";
import { ToolCallGatePipeline } from "#src/handlers/gates/tool-call-gate-pipeline";
import { createFailClosedToolCall } from "#src/handlers/tool-call-boundary";
import { DecisionAudit } from "#src/logging/decision-audit";
import { GateDecisionReporter } from "#src/logging/decision-reporter";
import { PermissionSessionLogger } from "#src/logging/session-logger";
import { pathFlavorForPlatform } from "#src/path/path-flavor";
import { PermissionManager } from "#src/policy/permission-manager";
import { PermissionResolver } from "#src/policy/permission-resolver";
import { ResolverServingPolicy } from "#src/policy/serving-policy";
import { SuspensionAudit } from "#src/policy/suspension-audit";
import { resolveRenderBudget } from "#src/presentation/dialog-renderer";
import { LocalPermissionsService } from "#src/service/permissions-service";
import { PermissionServiceLifecycle } from "#src/service/service-lifecycle";
import { PermissionSession } from "#src/session/permission-session";
import { registerRulesCommand } from "#src/session/rules-command";
import { SessionRules } from "#src/session/session-rules";
import { SuspendedRules } from "#src/session/suspended-rules";
import { registerBuiltinToolInputFormatters } from "#src/tool-input/builtin-tool-input-formatters";
import { ToolAccessExtractorRegistry } from "#src/tool-input/tool-access-extractor-registry";
import { ToolInputFormatterRegistry } from "#src/tool-input/tool-input-formatter-registry";
import {
  AgentPrepHandler,
  PermissionGateHandler,
  SessionLifecycleHandler,
  SessionTurnPrep,
} from "./handlers";
import { getPermissionsService, type PermissionsService } from "./service";

export type {
  PromptControls,
  PromptDisplay,
  PromptFrame,
  PromptPresenter,
} from "#src/authority/prompt-presenter";

/** Explicit composition: never discover a presenter from a project or the bus. */
export function withPromptPresenter(
  presenter: PromptPresenter,
): (pi: ExtensionAPI) => void {
  return (pi) => {
    activate(pi, presenter);
  };
}

export default function piPermissionSystemExtension(pi: ExtensionAPI): void {
  activate(pi);
}

function activate(pi: ExtensionAPI, presenter?: PromptPresenter): void {
  const agentDir = getAgentDir();
  // getPackageDir() is Pi's own install dir; auto-allow it for read-only tools
  // so the agent can read Pi's bundled docs/examples regardless of layout.
  // PI_CODING_AGENT_SESSION_DIR relocates Pi's session store; the forwarding
  // tree follows it (see ExtensionPathOptions.sessionDir for why only the
  // inherited variable).
  const paths = computeExtensionPaths(agentDir, {
    piPackageDir: getPackageDir(),
    sessionDir: process.env.PI_CODING_AGENT_SESSION_DIR,
  });
  // The single process.platform read for the whole extension, resolved once
  // into the path-language flavor that every consumer shares (the session's
  // PathNormalizer, rule evaluation, and subagent detection). Constraint:
  // interior modules must not read process.platform (enforced by the eslint
  // guard scoped to src/) and never re-derive the win32 flavor — they receive
  // this product.
  const hostFlavor = pathFlavorForPlatform(process.platform);
  const sessionRules = new SessionRules();
  // The config rules the human suspended, in memory only: built here so a
  // session switch, which re-runs the factory, starts with none.
  const suspendedRules = new SuspendedRules();
  const subagentRegistry = getSubagentSessionRegistry();
  // Process-global, like subagentRegistry: an in-process child reads it from a
  // separate jiti instance to learn whether its parent is draining its inbox.
  const servingRegistry = getServingSessionRegistry();
  // Single owner of subagent detection, shared across every consumer instead of
  // threading the (subagentSessionsDir, platform, registry) triple into each.
  const subagentDetection = new SubagentDetection({
    subagentSessionsDir: paths.subagentSessionsDir,
    flavor: hostFlavor,
    registry: subagentRegistry,
  });
  const formatterRegistry = new ToolInputFormatterRegistry();
  registerBuiltinToolInputFormatters(formatterRegistry);
  const accessExtractorRegistry = new ToolAccessExtractorRegistry();
  // One registry instance backs both the registerAuthorizer service surface and
  // AuthorizerSelection's chain resolution, so a registration is visible to
  // composition.
  const authorizerRegistry = new AuthorizerRegistry();

  // Both `configStore` and `session` are forward-declared so the logger's
  // lazy thunks can close over them without a cast or null-init holder.
  // TypeScript exempts closure captures from definite-assignment analysis;
  // all synchronous reads occur after the assignments below.
  // eslint-disable-next-line prefer-const -- forward-declared let; `const` requires an initializer
  let configStore: ConfigStore;
  // eslint-disable-next-line prefer-const -- forward-declared let; `const` requires an initializer
  let session: PermissionSession;

  // Constraint: one reader for the extension settings and the policy, so both
  // derive from one parse of each config file. Built here, per factory run, so a session
  // switch starts with an empty cache.
  const configFiles = new ConfigFileReader();

  const permissionManager = new PermissionManager({
    agentDir,
    flavor: hostFlavor,
    configFiles,
    suspension: suspendedRules,
  });

  const logger = new PermissionSessionLogger({
    globalLogsDir: paths.globalLogsDir,
    getConfig: () => configStore.current(),
    notify: (message) => session.notify(message),
  });

  configStore = new ConfigStore({
    agentDir,
    configFiles,
    policyPaths: permissionManager,
    logger,
    coreCommandWords: PURE_READER_CORE,
    // Constraint: see constraints.md, "No declaration describes a wrapper
    // command".
    wrapperCommandWords: WRAPPER_COMMAND_NAMES,
  });

  const prompter = new PermissionPrompter({ logger });

  // One queue per factory invocation, so it is rebuilt with the session rather
  // than outliving it: the host holds a single inline dialog slot, and a second
  // presentation there strands the first ask's promise (#965).
  const askDialogQueue = new AskDialogQueue();

  // `--auto-approve` sets auto-approve for this process only; a child process
  // does not inherit it (ADR 0016 §5). Pi fills a flag's value after this
  // factory returns, so the session start reads it, not this body.
  // Constraint: see constraints.md, "Every launch flag comes from one list".
  pi.registerFlag(AUTO_APPROVE_FLAG, {
    type: "boolean",
    description:
      "Auto-approve every ask the authorizer chain defers, in this session and for its subagents; a deny still denies",
  });

  // This session's auto-approve scopes, in memory only: built here so a
  // session switch, which re-runs the factory, starts with none but the flag's.
  const autoApproval = new AutoApproval(
    () => pi.getFlag(AUTO_APPROVE_FLAG) === true,
  );

  // `--unrestricted` allows every check that resolves to deny or ask, for this
  // node and its in-process subagents (ADR 0016 §6). Read at session start, for
  // the same reason as `--auto-approve`.
  pi.registerFlag(UNRESTRICTED_FLAG, {
    type: "boolean",
    description:
      "Allow every tool call, denies included, in this session and its in-process subagents; every call is still logged",
  });

  // The filesystem half of the serving announcement. `servingRegistry` reaches
  // an in-process child through `globalThis`; a child in its own process shares
  // nothing but this directory, so the served session publishes a heartbeat
  // there too (#721).
  const servingHeartbeats = new ServingHeartbeatStore({
    forwardingDir: paths.forwardingDir,
    logger,
  });
  // The read side of both channels, routed by how the target was resolved.
  const servingLiveness = new ForwardingLivenessJudge({
    registry: servingRegistry,
    heartbeats: servingHeartbeats,
  });

  const authorizerSelection = new AuthorizerSelection({
    detection: subagentDetection,
    events: pi.events,
    dialogs: askDialogQueue,
    getPromptPreferences: () => ({
      doublePressToConfirm: configStore.current().doublePressToConfirm,
      projectSaveSummary: configStore.current().projectSaveSummary,
      budget: resolveRenderBudget(configStore.current()),
      dialogKeys: resolveDialogKeys(configStore.current()).keys,
      promptNotifications: configStore.current().promptNotifications ?? [],
      promptTimeoutMs: configStore.current().promptTimeoutMs,
    }),
    requestPermissionDecision: (view, title, payload, options) =>
      requestPermissionDecision(
        { ...view, presenter },
        title,
        payload,
        options,
      ),
    confirmRuleSave,
    forwardingDir: paths.forwardingDir,
    agentDir,
    registry: subagentRegistry,
    serving: servingLiveness,
    getForwardingTimeoutMs: () =>
      configStore.current().forwardingTimeoutMs ??
      PERMISSION_FORWARDING_TIMEOUT_MS,
    logger,
    prompter,
    // The published service is the narrow, session-scoped PermissionQuery a
    // chain link is handed (it routes bash/path at gate parity against the live
    // session cwd). A thunk because `permissionsService` is constructed below;
    // it resolves at session_start (activate), well after assignment.
    getPermissionQuery: () => permissionsService,
    // Same registry instance the registerAuthorizer service surface writes to,
    // resolved in config order at activation.
    authorizerRegistry,
    getAuthorizerChain: () => configStore.current().authorizerChain ?? [],
    // Records each configured name this node could not resolve, and tells the
    // operator once per name — the ask is decided without the judge they
    // asked for, and the review log alone never said so (#861).
    chainAudit: new AuthorizerChainAudit(logger),
    autoApproval,
  });

  // Resolver composes the manager + session ruleset and owns the
  // access-path → path-values unwrap. Constructed here (before `session`) so
  // the forwarded-request server's ServingPolicy can resolve against it; the
  // service and gates below share this one instance.
  const resolver = new PermissionResolver(permissionManager, sessionRules);

  // Records which suspended rules would have decided a tool call or a served
  // request, once for each.
  const suspensionAudit = new SuspensionAudit(suspendedRules, resolver, logger);

  // Serving a forwarded request is resolution: resolve the child-fixed
  // ForwardedAccessIntent (ADR 0008) directly against the serving node's
  // composed ruleset, agent-scoped to the requester (§3) — the match values
  // are used as fixed by the child, never re-derived through this session's
  // PathNormalizer/cwd (#597).
  const servingPolicy = new ResolverServingPolicy(resolver, suspensionAudit);

  // Constructed here rather than beside the gate runner below: the serving
  // side broadcasts its own decisions, so both readers share one reporter over
  // this session's event bus.
  const reporter = new GateDecisionReporter(logger, pi.events);

  const requestServer = new ForwardedRequestServer({
    forwardingDir: paths.forwardingDir,
    logger,
    policy: servingPolicy,
    escalator: authorizerSelection,
    // The forwarded ask's own gate lives in the requesting session, so the
    // serving side announces the terminal decision on this session's bus.
    broadcaster: reporter,
    // Records a whole-session grant into the same SessionRules the resolver and
    // gate runner read, so a serving-scope grant governs the parent and future
    // forwarded resolutions.
    recorder: sessionRules,
    registry: subagentRegistry,
  });

  session = new PermissionSession(
    paths,
    new ForwardingManager({
      forwarder: requestServer,
      serving: composeServingAnnouncers(servingRegistry, servingHeartbeats),
      logger,
      // A headless node serves its subagents while auto-approve answers their
      // forwarded asks, so `pi -p --auto-approve` keeps working with subagents.
      servesWithoutUI: () => autoApproval.answersForwardedAsks(),
    }),
    permissionManager,
    [sessionRules, suspendedRules],
    configStore,
    authorizerSelection,
    hostFlavor,
  );

  // refresh() must run after `session` is assigned: a debug-write IO failure
  // triggers the logger's notify sink — `session.notify(m)` — which no-ops
  // on the null context but requires `session` to be bound.
  // No cwd or trust decision exists at factory init, so there is no project
  // scope to withhold from (fail closed); session_start reloads with the real
  // cwd and trust decision. This load reports nothing to the operator: it
  // cannot, and it used to consume the warning by pretending it had (#933).
  configStore.refresh(undefined, false);

  registerPermissionSystemCommand(pi, {
    config: configStore,
    configPath: getGlobalConfigPath(agentDir),
    localConfigPath: getGlobalLocalConfigPath(agentDir),
    autoApprove: autoApproval,
  });
  registerAutoApproveCommand(pi, {
    approval: autoApproval,
    role: authorizerSelection,
  });
  registerRulesCommand(pi, {
    listRules: () =>
      resolver.rulesInEffect(session.lastKnownActiveAgentName ?? undefined),
    sessionLayer: sessionRules,
    suspendedRules,
    log: logger,
  });

  // Explicitly annotated to break a type-inference cycle: the selection's
  // `getPermissionQuery` thunk closes over this service, and the service's
  // registrar closes back over the selection. Both are resolved at call time
  // at runtime; `tsc` needs one of the two typed by hand to unwind them.
  const permissionsService: PermissionsService = new LocalPermissionsService(
    resolver,
    session,
    formatterRegistry,
    accessExtractorRegistry,
    // Sibling extensions register through the observing decorator, so a link
    // offered to a node whose chain never runs is accepted and recorded rather
    // than vanishing (ADR 0012 decision 4). Chain resolution keeps reading the
    // undecorated registry above.
    new ObservedAuthorizerRegistrar(
      authorizerRegistry,
      authorizerSelection,
      logger,
    ),
  );

  // Subscribe to @gotgenes/pi-subagents' child lifecycle events so child
  // sessions register/unregister without the core calling us (ADR 0002), and
  // so a child that bound its extensions without loading one of ours is
  // reported rather than silently ungated (#792). The lookup is a thunk over
  // the locator, never a cached reference, per the guidance in service.ts.
  const childNodeAudit = new ChildNodeAudit(
    (sessionId) => getPermissionsService(sessionId) !== undefined,
    logger,
  );
  const unsubSubagentLifecycle = subscribeSubagentLifecycle(
    pi.events,
    subagentRegistry,
    childNodeAudit,
  );

  // PermissionServiceLifecycle owns the process-global service publication:
  // activate() publishes this node's service under its own session id, then
  // announces the node's session id and chain role on the ready channel;
  // teardown() unsubscribes all session listeners and unpublishes.
  // Deferred to session_start because both facts come from ctx, unavailable at
  // factory-init time.
  const serviceLifecycle = new PermissionServiceLifecycle(
    permissionsService,
    authorizerSelection,
    pi.events,
    [unsubSubagentLifecycle],
  );

  // This node's unrestricted scopes, in memory only, like auto-approve's. It
  // publishes itself in the process-global registry for its in-process
  // descendants, and reads its own ancestors' entries for a `spawned` scope
  // that covers it; the entry is the one mode fact that crosses a node
  // boundary (ADR 0016 §6).
  const unrestrictedRegistry = getUnrestrictedSessionRegistry();
  const unrestrictedMode = new UnrestrictedMode(
    () => pi.getFlag(UNRESTRICTED_FLAG) === true,
    unrestrictedRegistry,
    new AncestorNodes<SpawnedCoverage>(
      serviceLifecycle,
      subagentRegistry,
      (sessionId) => unrestrictedRegistry.get(sessionId),
    ),
  );
  registerUnrestrictedCommand(pi, { mode: unrestrictedMode });

  const toolRegistry = {
    getAll: () => pi.getAllTools(),
    getActive: () => pi.getActiveTools(),
    setActive: (names: string[]) => pi.setActiveTools(names),
  };

  const audit = new DecisionAudit();
  // Reads the store's issue list and tells the operator what is new, through
  // the logger's warn sink rather than a ctx parameter — which is what the
  // factory-time priming refresh lacked, so every config issue already on disk
  // was recorded as delivered and never shown (#933). Driven at session_start
  // and on every turn; the latch keeps an unchanged issue quiet.
  const configIssueReporter = new ConfigIssueReporter(configStore, logger);
  // What composing policy revealed (a fail-closed clamp, a port notice) is
  // agent-scoped, so each driver hands over the agent name it resolved (#953).
  const policyIssueReporter = new PolicyIssueReporter(resolver, logger);
  const lifecycle = new SessionLifecycleHandler(
    session,
    policyIssueReporter,
    serviceLifecycle,
    logger,
    audit,
    configIssueReporter,
    askDialogQueue,
    autoApproval,
    unrestrictedMode,
  );
  const turnPrep = new SessionTurnPrep(
    session,
    () => {
      void warmBashParser();
    },
    serviceLifecycle,
    configIssueReporter,
  );
  const agentPrep = new AgentPrepHandler(
    turnPrep,
    session,
    resolver,
    toolRegistry,
    logger,
    subagentDetection,
    policyIssueReporter,
    unrestrictedMode,
  );

  const gateRunner = new GateRunner(
    resolver,
    sessionRules,
    authorizerSelection,
    reporter,
    unrestrictedMode,
  );
  // This node's ancestors in the current process. The gates read their
  // fact-shaping registrations through the inheriting lookups below, so a
  // child whose own registry is missing an extractor still sees the path its
  // tool touches (ADR 0012 decision 1, the fact-shaping clause; #793).
  // Registration itself is untouched: the service's registrars still write to
  // the undecorated registries, so an entry lands in this node alone.
  const ancestorNodes = new AncestorNodes<PermissionsService>(
    serviceLifecycle,
    subagentRegistry,
    getPermissionsService,
  );
  const toolCallGatePipeline = new ToolCallGatePipeline(resolver, session, {
    formatters: new InheritingToolInputFormatterLookup(
      formatterRegistry,
      ancestorNodes,
    ),
    extractors: new InheritingToolAccessExtractorLookup(
      accessExtractorRegistry,
      ancestorNodes,
    ),
    denyCoverage: resolver,
    suspensions: suspensionAudit,
  });
  const skillInputGatePipeline = new SkillInputGatePipeline(resolver);
  const gates = new PermissionGateHandler(
    session,
    toolRegistry,
    toolCallGatePipeline,
    skillInputGatePipeline,
    gateRunner,
  );

  pi.on("session_start", (event, ctx) =>
    lifecycle.handleSessionStart(event, ctx),
  );
  pi.on("resources_discover", (event, ctx) =>
    lifecycle.handleResourcesDiscover(event, ctx),
  );
  pi.on("session_shutdown", () => lifecycle.handleSessionShutdown());
  pi.on("before_agent_start", (event, ctx) => agentPrep.handle(event, ctx));
  pi.on("input", (event, ctx) => gates.handleInput(event, ctx));
  pi.on(
    "tool_call",
    createFailClosedToolCall(
      (event, ctx) => gates.handleToolCall(event, ctx),
      reporter,
      audit,
      logger,
    ),
  );
}
