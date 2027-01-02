import type { AcpArgs, AcpResults } from "./acp";
import type { ArtifactArgs, ArtifactResults } from "./artifacts";
import type { DataArgs, DataResults } from "./backups";
import type { CaptainArgs, CaptainResults } from "./captain";
import type { ChannelArgs, ChannelResults } from "./channels";
import type { DiagnosticsArgs, DiagnosticsResults } from "./diagnostics";
import type { InboxArgs, InboxResults } from "./inbox";
import type { LlmArgs, LlmResults } from "./llm";
import type { McpArgs, McpResults } from "./mcp";
import type { MemoryArgs, MemoryResults } from "./memory";
import type {
  BillingArgs,
  BillingResults,
  ProviderArgs,
  ProviderResults,
  SessionArgs,
  SessionResults,
} from "./operations";
import type { PlacesArgs, PlacesResults } from "./places";
import type { PluginArgs, PluginResults } from "./plugins";
import type {
  AgentArgs,
  AgentResults,
  ConversationArgs,
  ConversationResults,
  MachineArgs,
  MachineResults,
  ProjectArgs,
  ProjectResults,
  UpgradeArgs,
  UpgradeResults,
} from "./product";
import type { RoutineArgs, RoutineResults } from "./routines";
import type { SkillArgs, SkillResults } from "./skill-files";
import type { TaskArgs, TaskResults } from "./tasks";
import type { UsageArgs, UsageResults } from "./usage";

export interface RpcMethod<TArgs, TResult> {
  args: TArgs;
  result: TResult;
}

type RpcTargetMethods<
  TArgsMap extends Record<keyof TResultsMap, unknown>,
  TResultsMap extends Record<keyof TArgsMap, unknown>,
> = {
  [K in keyof TArgsMap & keyof TResultsMap]: RpcMethod<
    TArgsMap[K],
    TResultsMap[K]
  >;
};

/** Client RPC schema mapping every target and action to its argument and result types. */
export interface EtaRpcSchema {
  acp: RpcTargetMethods<AcpArgs, AcpResults>;
  agents: RpcTargetMethods<AgentArgs, AgentResults>;
  artifacts: RpcTargetMethods<ArtifactArgs, ArtifactResults>;
  billing: RpcTargetMethods<BillingArgs, BillingResults>;
  captain: RpcTargetMethods<CaptainArgs, CaptainResults>;
  channels: RpcTargetMethods<ChannelArgs, ChannelResults>;
  conversations: RpcTargetMethods<ConversationArgs, ConversationResults>;
  data: RpcTargetMethods<DataArgs, DataResults>;
  diagnostics: RpcTargetMethods<DiagnosticsArgs, DiagnosticsResults>;
  inbox: RpcTargetMethods<InboxArgs, InboxResults>;
  llm: RpcTargetMethods<LlmArgs, LlmResults>;
  machines: RpcTargetMethods<MachineArgs, MachineResults>;
  mcp: RpcTargetMethods<McpArgs, McpResults>;
  memory: RpcTargetMethods<MemoryArgs, MemoryResults>;
  places: RpcTargetMethods<PlacesArgs, PlacesResults>;
  plugins: RpcTargetMethods<PluginArgs, PluginResults>;
  projects: RpcTargetMethods<ProjectArgs, ProjectResults>;
  providers: RpcTargetMethods<ProviderArgs, ProviderResults>;
  routines: RpcTargetMethods<RoutineArgs, RoutineResults>;
  sessions: RpcTargetMethods<SessionArgs, SessionResults>;
  skills: RpcTargetMethods<SkillArgs, SkillResults>;
  tasks: RpcTargetMethods<TaskArgs, TaskResults>;
  upgrade: RpcTargetMethods<UpgradeArgs, UpgradeResults>;
  usage: RpcTargetMethods<UsageArgs, UsageResults>;
}

export type RpcTarget = keyof EtaRpcSchema;

export type RpcAction<T extends RpcTarget> = keyof EtaRpcSchema[T] & string;

export type RpcArgs<T extends RpcTarget, A extends RpcAction<T>> =
  EtaRpcSchema[T][A] extends RpcMethod<infer Args, unknown> ? Args : never;

export type RpcResult<T extends RpcTarget, A extends RpcAction<T>> =
  EtaRpcSchema[T][A] extends RpcMethod<unknown, infer Result> ? Result : never;

export type RpcMethodKind = "query" | "mutation";

export type RpcMethodKindsCatalog = {
  readonly [T in RpcTarget]: {
    readonly [A in RpcAction<T>]: RpcMethodKind;
  };
};

/** Input accepted by the dynamic fallback `_raw.dispatch` procedure for third-party plugin ops. */
export interface EtaRawCallArgs {
  target: string;
  action: string;
  args?: unknown;
}

export type EtaRawCallResult = unknown;

/**
 * Exhaustive catalog classifying every built-in `target.action` in `EtaRpcSchema` as either a
 * side-effect-free `query` or a state-changing / sensitive `mutation`.
 */
export const RPC_METHOD_KINDS = {
  acp: {
    refresh: "mutation",
    save: "mutation",
    deletePreview: "query",
    delete: "mutation",
    test: "mutation",
  },
  agents: {
    create: "mutation",
    update: "mutation",
    delete: "mutation",
    runtimes: "query",
    runtimeAccount: "query",
    probeModel: "mutation",
  },
  artifacts: {
    share: "mutation",
    unshare: "mutation",
    delete: "mutation",
    preview: "mutation",
  },
  billing: {
    readSourceSummaries: "query",
    startSourceSummaries: "mutation",
  },
  captain: {
    ensure: "mutation",
    direct: "mutation",
    setModel: "mutation",
    setAvatar: "mutation",
    assign: "mutation",
    decideOperation: "mutation",
    setMemoryPaused: "mutation",
    promptHistory: "query",
    setPrompt: "mutation",
    rollbackPrompt: "mutation",
    setSetting: "mutation",
    settingHistory: "query",
    rollbackSetting: "mutation",
    markNotificationRead: "mutation",
  },
  channels: {
    add: "mutation",
    update: "mutation",
    remove: "mutation",
    setEnabled: "mutation",
    weixinLoginStart: "mutation",
    weixinLoginStatus: "mutation",
    weixinLoginCancel: "mutation",
    senderAvatar: "query",
  },
  conversations: {
    create: "mutation",
    recall: "mutation",
    cancelWatch: "mutation",
    update: "mutation",
    invite: "mutation",
    remove: "mutation",
    setSteward: "mutation",
    send: "mutation",
    moveToTask: "mutation",
    stop: "mutation",
    read: "mutation",
    history: "query",
    skills: "query",
    attach: "mutation",
    unattach: "mutation",
    attachment: "query",
    resetContext: "mutation",
    releaseSession: "mutation",
    search: "query",
  },
  data: {
    maintain: "mutation",
    backupNow: "mutation",
    delete: "mutation",
    setSettings: "mutation",
    space: "query",
    measureWorktrees: "mutation",
    stopWorktrees: "mutation",
    reveal: "mutation",
    check: "mutation",
  },
  diagnostics: {
    logs: "query",
    sources: "query",
    problems: "query",
    runs: "query",
    trace: "query",
    report: "query",
    bundle: "query",
    bundleSize: "query",
    bundleSessions: "query",
    clear: "mutation",
    setExport: "mutation",
    setHeader: "mutation",
    testExport: "mutation",
  },
  inbox: {
    answer: "mutation",
    setApprovals: "mutation",
  },
  llm: {
    refresh: "mutation",
    loginStart: "mutation",
    loginPoll: "mutation",
    loginSubmit: "mutation",
    loginCancel: "mutation",
    setEnabled: "mutation",
    remove: "mutation",
  },
  machines: {
    rename: "mutation",
    enroll: "mutation",
    approve: "mutation",
    removePreview: "query",
    remove: "mutation",
    setMaxActiveRuns: "mutation",
    upgrade: "mutation",
    discover: "query",
    sshHosts: "query",
    install: "mutation",
    addresses: "query",
    phoneLink: "mutation",
    setTailscaleServe: "mutation",
    rotateAccessToken: "mutation",
    setLanAccess: "mutation",
  },
  mcp: {
    connect: "mutation",
    reconnect: "mutation",
    login: "mutation",
    completeLogin: "mutation",
    logout: "mutation",
    servers: "query",
    saveServer: "mutation",
    deleteServer: "mutation",
  },
  memory: {
    setSettings: "mutation",
    inspect: "query",
    consolidate: "mutation",
    archive: "mutation",
    restore: "mutation",
  },
  places: {
    capabilities: "query",
    resolve: "query",
    list: "query",
    search: "query",
    mkdir: "mutation",
    repos: "query",
    clone: "mutation",
    cancelClone: "mutation",
    remember: "mutation",
    importRecent: "mutation",
  },
  plugins: {
    configure: "mutation",
    setLevel: "mutation",
    setEnabled: "mutation",
    setHeaders: "mutation",
    setTokenHeader: "mutation",
    testServer: "mutation",
    loginServer: "mutation",
    logoutServer: "mutation",
    cursorLoginStart: "mutation",
    cursorLoginStatus: "mutation",
    cursorLoginCancel: "mutation",
    setEnv: "mutation",
    add: "mutation",
    update: "mutation",
    remove: "mutation",
    recheck: "mutation",
    logo: "query",
    logosCached: "query",
    marketSettings: "query",
    marketAddSource: "mutation",
    marketRemoveSource: "mutation",
    marketSetSourceEnabled: "mutation",
    marketSetProxy: "mutation",
    marketCatalog: "query",
    marketClearCache: "mutation",
    marketPreview: "query",
    marketInstall: "mutation",
    previewGit: "query",
    composioSetKey: "mutation",
    composioClearKey: "mutation",
    composioStatus: "query",
    composioConnected: "query",
    composioToolkits: "query",
    composioLink: "mutation",
    composioDisconnect: "mutation",
    composioAdd: "mutation",
    composioRemove: "mutation",
    composioAdded: "query",
    composioPlugins: "query",
  },
  projects: {
    create: "mutation",
    createManaged: "mutation",
    update: "mutation",
    files: "query",
    directory: "query",
    readFile: "query",
    readPath: "query",
    prMetadata: "query",
    terminalOpen: "mutation",
    terminalList: "query",
    terminalAttach: "query",
    terminalInput: "mutation",
    terminalResize: "mutation",
    terminalClose: "mutation",
  },
  providers: {
    save: "mutation",
    delete: "mutation",
    setNetwork: "mutation",
    setPrivateNetwork: "mutation",
    setWebSearch: "mutation",
    reload: "mutation",
    refresh: "mutation",
    discover: "mutation",
    check: "mutation",
    logos: "query",
    readBalance: "query",
  },
  routines: {
    create: "mutation",
    update: "mutation",
    delete: "mutation",
    run: "mutation",
    cancelRun: "mutation",
    seen: "mutation",
    feedback: "mutation",
    restoreBrief: "mutation",
    confirmDraft: "mutation",
    discardDraft: "mutation",
    triggers: "query",
    webhookInfo: "query",
    webhookRotate: "mutation",
    webhookSetSecret: "mutation",
    verifyScript: "query",
  },
  sessions: {
    create: "mutation",
    delete: "mutation",
    focus: "mutation",
    resync: "mutation",
    prompt: "mutation",
    abort: "mutation",
    rename: "mutation",
    pin: "mutation",
    archive: "mutation",
    fork: "mutation",
    compact: "mutation",
    history: "query",
    image: "query",
    search: "query",
    taskCreate: "mutation",
    taskUpdate: "mutation",
    taskSet: "mutation",
    taskRemove: "mutation",
    stateDelete: "mutation",
    answer: "mutation",
    askAbort: "mutation",
    modelSet: "mutation",
    thinkingLevel: "mutation",
    queueRemove: "mutation",
    stopTask: "mutation",
  },
  skills: {
    list: "query",
    open: "mutation",
    directory: "query",
    read: "query",
    close: "mutation",
    create: "mutation",
    save: "mutation",
    planDelete: "query",
    delete: "mutation",
  },
  tasks: {
    create: "mutation",
    update: "mutation",
    moveAnswer: "mutation",
    comment: "mutation",
    commentRoute: "query",
    delete: "mutation",
    link: "mutation",
    confirmDraft: "mutation",
    discardDraft: "mutation",
    interrupt: "mutation",
    rerun: "mutation",
    addDependency: "mutation",
    removeDependency: "mutation",
    setParent: "mutation",
    list: "query",
    archive: "mutation",
    unarchive: "mutation",
    setSettings: "mutation",
    workspaceFor: "query",
    changes: "query",
    source: "query",
    usage: "query",
    attach: "mutation",
    unattach: "mutation",
    attachment: "query",
    cancelWatch: "mutation",
  },
  upgrade: {
    check: "query",
    start: "mutation",
    cancel: "mutation",
    setUpstream: "mutation",
    setToken: "mutation",
    setPrerelease: "mutation",
    runInBackground: "mutation",
  },
  usage: {
    query: "query",
    subscriptions: "query",
    modelPrices: "query",
  },
} as const satisfies RpcMethodKindsCatalog;

export type RpcKind<
  T extends RpcTarget,
  A extends RpcAction<T>,
> = A extends keyof (typeof RPC_METHOD_KINDS)[T]
  ? (typeof RPC_METHOD_KINDS)[T][A]
  : never;
