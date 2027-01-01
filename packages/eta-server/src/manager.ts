import type { RuntimeCompaction, RuntimeRelease } from "@eta/client-contracts";
import type {
  CompactionSummarizer,
  KernelModels,
  KernelTool,
  PersonaCard,
  RunDelegate,
  RuntimeBackgroundTask,
  RuntimeTaskStop,
  ToolMiddleware,
} from "@eta/core";
import type { AnswerPayload } from "@eta/core/session";
import type {
  AskObserver,
  McpSink,
  MemoryExtractionOutcome,
  MemorySessionKind,
  OpenSession,
  PlatformPromptInfo,
  SessionMemoryOptions,
} from "@eta/harness";
import type { RuntimeIdlePolicy } from "./runtime-idle";
import type {
  PluginMachineScope,
  RuntimeExtras,
  SessionRuntime,
  SessionRuntimes,
} from "./runtimes";
import type { Settings } from "./settings";
import type { SessionListing, SessionMeta, SessionStore } from "./store";
import { join } from "node:path";
/**
 * SessionManager — several sessions in one process (REFACTOR.md §5b).
 *
 * What it owns, and why each part is here rather than in the harness:
 *
 * - **Identity and metadata.** A session exists because the store has a row for
 *   it; the manager picks the id and keeps the row's metadata with the open
 *   session, so a list can be rendered without opening anything.
 * - **Which sessions are open right now.** Opening is a decision with a cost (a
 *   journal replay, a kernel, its services), so it happens once per session and
 *   the handle is reused until the session is closed.
 * - **Sessions do not share anything.** Each one is a separate `openSession` and
 *   its own cordis root: its own kernel, bus, journal, usage and task ledger. Two
 *   sessions in the same directory are still two sessions, and one cannot hear the
 *   other's events (cordis dispatches a tree's events tree-wide, so sharing a root
 *   is exactly how two sessions would start writing into each other's journal).
 *
 * The harness does the assembly; this layer decides *when* to assemble, and what
 * to do with the result. The model layer is injected as a factory because
 * resolving a provider is the application's business — the manager only needs to
 * hand `openSession` something that can generate.
 */
import process from "node:process";
import { DEFAULT_COMPACTION_SETTINGS, kernelEmit, kernelOn } from "@eta/core";
import { forkChain } from "@eta/core/session";
import { setValue } from "@eta/core/storage";
import {
  AskRegistry,
  MEMORY_SNAPSHOT_STATE,
  nodeMemoryFs,
  openSession,
  renderRuntimePlatformBlock,
  SessionMemoryController,
  toKernelTool,
  warnOfMissingTools,
} from "@eta/harness";
import { forkWrites } from "./fork";
import { parseModelId } from "./model-id";
import { resolvePersona } from "./personas";
import { runtimeIdlePolicyFromEnv } from "./runtime-idle";
import {
  ETA_HARNESS_CAPABILITIES,
  resolvePluginDeliveryTier,
} from "./runtimes";
import { attachSessionCompaction } from "./session-compaction";
import { attachSessionContext } from "./session-context";

/**
 * Put tools on an open session, and make sure the model is offered them.
 *
 * The harness pins `activeToolNames` to the tools it installed, and a pinned set is what the runner
 * offers the model, so a tool registered afterwards exists in the service and reaches nobody. Only
 * the names that are missing are added: a session's config is restored from its journal, so a
 * second open already names them, and appending again would be a duplicate.
 */
export function registerSessionTools(
  session: OpenSession,
  tools: readonly KernelTool[],
): void {
  for (const tool of tools) session.kernel.tools.register(tool);
  const active = session.kernel.config.read("activeToolNames");
  const added = tools
    .map((tool) => tool.name)
    .filter((name) => !active.includes(name));
  if (added.length > 0 && active.length > 0) {
    session.kernel.config.update({ activeToolNames: [...active, ...added] });
  }
}

/** A session the manager has open. */
export interface ManagedSession {
  meta: SessionMeta;
  session: OpenSession;
  /**
   * How many tasks the session's runtime still runs in the background for the agent; absent on a
   * session whose runtime cannot say (eta's own loop among them). `SessionRuntime.background`.
   */
  background?: () => number;
  /**
   * What the session is pending on: the background work its runtime runs for the agent, each task
   * with its id, name, start and latest state. Absent where `background` is. Every change is told
   * on the session's bus as `runtime:background`, for a host to push to its clients.
   */
  pending?: () => SessionPending;
  /** Stop one of those tasks (`RuntimeTaskStop`). Absent where `pending` is. */
  stopTask?: (taskId: string) => Promise<RuntimeTaskStop>;
}

/** A session that has no turn running but is not done: what it waits on. */
export interface SessionPending {
  /** How many of the runtime's tasks run in the background for the agent, unfinished. */
  background: number;
  tasks: RuntimeBackgroundTask[];
}

/** What a session's row keeps of a background task, to tell it was lost if the host goes. */
function keptTask(task: RuntimeBackgroundTask): RuntimeBackgroundTask {
  return {
    id: task.id,
    name: task.name,
    startedAt: task.startedAt,
    status: task.status,
  };
}

/** The tasks a row says, read defensively: a hand-edited or older row says nothing usable. */
function tasksOf(value: unknown): RuntimeBackgroundTask[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const task = item as Partial<RuntimeBackgroundTask>;
    if (typeof task.id !== "string" || typeof task.name !== "string") return [];
    return [
      {
        id: task.id,
        name: task.name,
        startedAt: typeof task.startedAt === "number" ? task.startedAt : 0,
        status:
          task.status === "pending" || task.status === "paused"
            ? task.status
            : "running",
      },
    ];
  });
}

export interface SessionManagerOptions {
  store: SessionStore;
  /**
   * The model layer for this session. Called once per open, with the metadata —
   * so which provider and model a session uses is the application's decision,
   * not the manager's.
   */
  modelsFor: (meta: SessionMeta) => KernelModels | Promise<KernelModels>;
  /** The summarizer a session compacts with; without one, a session runs unbound. */
  compaction?: CompactionSummarizer | undefined;
  /** The base system prompt for local sessions. Absent uses the harness default. */
  baseSystemPromptFor?:
    | (() => string | undefined | Promise<string | undefined>)
    | undefined;
  /** What a new session's metadata starts as, beyond the id and the time. */
  defaults?:
    | Partial<Pick<SessionMeta, "persona" | "model" | "title">>
    | undefined;
  /**
   * What a new session starts as, read at the moment one is created.
   *
   * A function, not a value: the point of settings is that the *next* session gets what the
   * user just chose, and a snapshot taken when the manager was built would freeze the first
   * answer forever. Read here rather than in the plugin so every path that creates a session
   * inherits them.
   */
  settings?: (() => Promise<Settings>) | undefined;
  /**
   * The app's own facts for the platform briefing — paths only, per the harness's split. Absent
   * means the session is told nothing about the app around it, which is what a bare embedding
   * gets.
   */
  platformFor?:
    | ((
        meta: SessionMeta,
      ) =>
        | PlatformPromptInfo
        | undefined
        | Promise<PlatformPromptInfo | undefined>)
    | undefined;
  /**
   * The persona cards that apply to a session's working directory. The manager loads them into
   * the session (so the card's text is what the model reads) and re-resolves the session's own
   * card when a reload finds it gone. Absent means personas are the caller's business entirely.
   */
  personasFor?: ((meta: SessionMeta) => Promise<PersonaCard[]>) | undefined;
  /**
   * The rendered `<skills>` block for a session's working directory — discovery is the app's
   * (it knows the cwd, the home and the git roots); the block is the harness's. Read when the
   * session opens, and stable for its life, which is where the prompt layer wants it.
   */
  skillsFor?: ((meta: SessionMeta) => Promise<string>) | undefined;
  /**
   * What a session on an external runtime is given beyond the host's tools. Such a session has no
   * `skillsFor`: the runtime finds its own skills, and what is here is what it cannot find.
   * MCP on this machine for one session: what `import "mcp:<server>"` and `eta.mcp` reach in
   * its realm. Read once when the session opens; `dispose` runs when it closes. Absent, or
   * undefined for a session, means the realm says MCP is not connected here.
   */
  mcpFor?: ((meta: SessionMeta) => SessionMcpWiring | undefined) | undefined;
  runtimeExtrasFor?:
    | ((meta: SessionMeta) => Promise<RuntimeExtras>)
    | undefined;
  /** Where the app's files live, for the memory a session reads and writes. */
  memoryFor?:
    | ((meta: SessionMeta) => SessionMemoryWiring | undefined)
    | undefined;
  /** Whether a session may read, recall or write project and long-term memory. */
  memoryEnabledFor?: ((meta: SessionMeta) => boolean) | undefined;
  /**
   * Who the agent in a session is: its name, its place, its standing instructions. The harness's
   * base prompt is left alone; this lands in the platform section, after the persona and skills,
   * so it is where an app says what is true of *this* agent without owning the rest.
   */
  agentPromptFor?: ((meta: SessionMeta) => string | undefined) | undefined;
  /**
   * Middleware on a session's tool calls, read once when it opens.
   *
   * What a host wants on this seam is policy ("this tool asks before it runs"), and a session's
   * tools come into being here, so the policy arrives with them. Installed on the session's own
   * kernel, so it is disposed with the session.
   */
  toolMiddleware?:
    | ((input: { meta: SessionMeta; session: OpenSession }) => ToolMiddleware[])
    | undefined;
  /**
   * Tools a session gets beyond the harness's own, read once when it opens.
   *
   * The other half of the same seam: the host knows what this app has that the harness does not
   * (a task board, a way to reach other agents) and registers those as tools the model can call.
   * A session's toolset is fixed for its life rather than changing under a run.
   */
  sessionTools?:
    | ((input: { meta: SessionMeta; session: OpenSession }) => KernelTool[])
    | undefined;
  /**
   * What a host does with a session once it is assembled, before anything can run: the part of a
   * feature that needs the runner or the bus rather than the toolset (a plugin that watches the
   * generation, for one). Awaited, so a session never runs before its features are in place.
   */
  sessionAttach?:
    | ((input: { meta: SessionMeta; session: OpenSession }) => Promise<void>)
    | undefined;
  /**
   * How a session's questions are surfaced: told when one is asked, answered, canceled or
   * expired. Per session, because the answer is the session's own (who asked, in which
   * conversation). Absent means nobody is told.
   */
  askObserve?: ((meta: SessionMeta) => AskObserver | undefined) | undefined;
  /**
   * The external agent runtimes this host can run (`runtimes.ts`). A session whose metadata
   * names one has its runs taken by it; without this, such a session cannot be opened here.
   */
  runtimes?: SessionRuntimes | undefined;
  /** Default execution scope for sessions managed by this instance (`"remote"` on `DaemonNode`). */
  machineScope?: PluginMachineScope | undefined;
  /** Called when a session cannot be opened; the list keeps its row either way. */
  warn?: ((message: string) => void) | undefined;
  /**
   * When an idle runtime's process is let go (`runtime-idle.ts`). Absent reads the environment;
   * `null` never lets one go.
   */
  runtimeIdle?: RuntimeIdlePolicy | null | undefined;
}

/** A session's MCP: the realm's sink, and what to release when the session closes. */
export interface SessionMcpWiring {
  sink: McpSink;
  dispose?: (() => void) | undefined;
}

/** Where a session's memory is, and how an extraction reaches a model. */
export interface SessionMemoryWiring {
  home?: string | undefined;
  /** Optional path to the agent-private `MEMORY.md` file. */
  agentMemoryPath?: string | undefined;
  agentHotCap?: (() => number) | undefined;
  /** Author label attached to notes written by this session. */
  author?: string | undefined;
  /** Session kind used to enforce write-time provenance gates. */
  sessionKind?: MemorySessionKind | undefined;
  /** Auto-consolidate hot memory when over soft cap (default true). */
  autoConsolidate?: boolean | (() => boolean) | undefined;
  /** Retention window for pruning `memory/_archive/` (days, default 30). */
  trashDays?: number | (() => number) | undefined;
  call?:
    | ((systemPrompt: string, prompt: string) => Promise<string>)
    | undefined;
  onExtraction?: ((outcome: MemoryExtractionOutcome) => void) | undefined;
}

/** What a caller supplies to branch a session off another one. */
export interface ForkSessionOptions {
  /** The entry to fork from; defaults to the source's tip. */
  entryId?: string | undefined;
  /** Whether the selected entry is part of the fork (default) or excluded. */
  position?: "before" | "at" | undefined;
  /** The destination's title; defaults to the source's, marked as a fork. */
  title?: string | undefined;
}

/** What a caller supplies to start a session. */
export interface CreateSessionOptions {
  /** The project the session works in. Defaults to the process's directory. */
  cwd?: string | undefined;
  /** The agent whose session this is, and the conversation it is held in (see `SessionMeta`). */
  agentId?: string | undefined;
  conversationId?: string | undefined;
  title?: string | undefined;
  persona?: string | undefined;
  model?: string | undefined;
  /**
   * The external runtime that answers in this session (see `SessionMeta.runtime`); absent, or
   * `eta`, means eta's own loop. Such a session takes no model or thinking level from the
   * settings: those name eta's models, and the runtime has its own.
   */
  runtime?: string | undefined;
}

export class SessionManager {
  private readonly store: SessionStore;
  private readonly modelsFor: SessionManagerOptions["modelsFor"];
  private readonly compaction: CompactionSummarizer | undefined;
  private readonly baseSystemPromptFor: SessionManagerOptions["baseSystemPromptFor"];
  private readonly defaults: SessionManagerOptions["defaults"];
  private readonly settings: (() => Promise<Settings>) | undefined;
  private readonly platformFor: SessionManagerOptions["platformFor"];
  private readonly personasFor: SessionManagerOptions["personasFor"];
  private readonly skillsFor: SessionManagerOptions["skillsFor"];
  private readonly runtimeExtrasFor: SessionManagerOptions["runtimeExtrasFor"];
  private readonly memoryFor: SessionManagerOptions["memoryFor"];
  private readonly mcpFor: SessionManagerOptions["mcpFor"];
  private readonly mcpOf = new Map<string, SessionMcpWiring>();
  private readonly memoryEnabledFor: SessionManagerOptions["memoryEnabledFor"];
  private readonly agentPromptFor: SessionManagerOptions["agentPromptFor"];
  private readonly toolMiddleware: SessionManagerOptions["toolMiddleware"];
  private readonly sessionTools: SessionManagerOptions["sessionTools"];
  private readonly sessionAttach: SessionManagerOptions["sessionAttach"];
  private readonly askObserve: SessionManagerOptions["askObserve"];
  private readonly runtimes: SessionRuntimes | undefined;
  private readonly machineScope: PluginMachineScope | undefined;
  private readonly warn: (message: string) => void;
  private readonly open = new Map<string, ManagedSession>();
  /** The external runtime behind each open session that has one, let go when it closes. */
  private readonly runtimeOf = new Map<string, SessionRuntime>();
  /** The row writes a session's runtime asked for, in flight (`keepMeta`). */
  private readonly metaWrites = new Map<string, Promise<void>>();
  private readonly runtimeIdle: RuntimeIdlePolicy | null;
  /** The idle sweep, running while a runtime session is open. */
  private sweepTimer: ReturnType<typeof setInterval> | undefined;
  private sweeping: Promise<void> | undefined;

  constructor(options: SessionManagerOptions) {
    this.store = options.store;
    this.modelsFor = options.modelsFor;
    this.compaction = options.compaction;
    this.baseSystemPromptFor = options.baseSystemPromptFor;
    this.defaults = options.defaults;
    this.settings = options.settings;
    this.platformFor = options.platformFor;
    this.personasFor = options.personasFor;
    this.skillsFor = options.skillsFor;
    this.runtimeExtrasFor = options.runtimeExtrasFor;
    this.memoryFor = options.memoryFor;
    this.mcpFor = options.mcpFor;
    this.memoryEnabledFor = options.memoryEnabledFor;
    this.agentPromptFor = options.agentPromptFor;
    this.toolMiddleware = options.toolMiddleware;
    this.sessionTools = options.sessionTools;
    this.sessionAttach = options.sessionAttach;
    this.askObserve = options.askObserve;
    this.runtimes = options.runtimes;
    this.machineScope = options.machineScope;
    this.warn = options.warn ?? (() => undefined);
    this.runtimeIdle =
      options.runtimeIdle === undefined
        ? runtimeIdlePolicyFromEnv()
        : options.runtimeIdle;
  }

  /** Start a session and open it, on whatever the settings say today. */
  async create(options: CreateSessionOptions = {}): Promise<ManagedSession> {
    const runtime =
      options.runtime === undefined || options.runtime === "eta"
        ? undefined
        : options.runtime;
    if (
      runtime !== undefined &&
      options.persona !== undefined &&
      options.persona.trim() !== ""
    ) {
      throw new Error(`sessions on ${runtime} cannot take a persona card`);
    }
    // The settings name eta's own levels; a runtime session has its own. No model comes from them:
    // a session without one is told so when it first runs.
    const settings =
      runtime === undefined ? ((await this.settings?.()) ?? {}) : {};
    const persona =
      runtime === undefined
        ? (options.persona ?? this.defaults?.persona ?? settings.persona)
        : undefined;
    const model =
      options.model ??
      (runtime === undefined ? this.defaults?.model : undefined);
    const meta: SessionMeta = {
      id: newSessionId(),
      createdAt: Date.now(),
      cwd: options.cwd ?? settings.cwd ?? process.cwd(),
      ...((options.title ?? this.defaults?.title) === undefined
        ? {}
        : { title: (options.title ?? this.defaults?.title) as string }),
      ...(persona === undefined ? {} : { persona }),
      ...(model === undefined ? {} : { model }),
      ...(options.agentId === undefined ? {} : { agentId: options.agentId }),
      ...(options.conversationId === undefined
        ? {}
        : { conversationId: options.conversationId }),
      ...(runtime === undefined ? {} : { runtime }),
    };
    await this.store.create(meta);
    return await this.openSession(meta, settings);
  }

  /**
   * The session behind an id, opening it the first time it is asked for.
   * `undefined` when the store has no such session; a session that is *there*
   * but cannot be opened is an error, because that is a bug worth hearing about.
   */
  async session(id: string): Promise<ManagedSession | undefined> {
    const already = this.open.get(id);
    if (already !== undefined) return already;
    const stored = await this.store.open(id);
    if (stored === undefined) return undefined;
    return await this.openSession(stored.meta);
  }

  /**
   * Close a session: its journal is flushed, its services stopped, its slot freed. Not a session
   * that is pending on background work (`pending`): that work lives in the runtime's process,
   * which a close would end, so the session stays open and this answers `false`. Only the host
   * going down (`closeAll`) or the session being deleted (`remove`) ends such work.
   */
  async close(id: string): Promise<boolean> {
    const managed = this.open.get(id);
    if (managed === undefined) return false;
    if (this.isPending(id)) {
      this.warn(
        `[eta-server] session ${id} keeps running: its runtime still has work in the background`,
      );
      return false;
    }
    this.open.delete(id);
    await this.disposeSession(managed);
    return true;
  }

  /** Whether an open session's runtime runs work in the background for the agent. */
  isPending(id: string): boolean {
    return (this.open.get(id)?.background?.() ?? 0) > 0;
  }

  /** Every session the store knows about, newest first — including unreadable ones. */
  async list(): Promise<SessionListing[]> {
    return await this.store.list();
  }

  /**
   * Change what a session's row says — its title, whether it is pinned, whether it is
   * archived. `undefined` when there is no such session.
   *
   * Only the row moves: a running session keeps the model, tools and persona it is
   * already running with, because a rename is not a reconfiguration.
   */
  async setMeta(
    id: string,
    patch: Partial<Omit<SessionMeta, "id" | "createdAt" | "cwd">>,
  ): Promise<SessionMeta | undefined> {
    // One after another per session: two writes at once (e.g. `remember` and `lostTold`) would
    // each start from the same row, and the later would put back what the earlier took out.
    const previous = this.metaWrites.get(id) ?? Promise.resolve();
    const write = previous
      .catch(() => undefined)
      .then(async (): Promise<SessionMeta | undefined> => {
        const live = this.open.get(id);
        const current = live?.meta ?? (await this.store.open(id))?.meta;
        if (current === undefined) return undefined;
        if (
          current.runtime !== undefined &&
          current.runtime !== "eta" &&
          patch.persona !== undefined &&
          patch.persona.trim() !== ""
        ) {
          throw new Error(
            `sessions on ${current.runtime} cannot take a persona card`,
          );
        }
        const next: SessionMeta = { ...current, ...patch };
        if (!(await this.store.save(next))) return undefined;
        // Keep the open handle's copy honest: `list()` and every state projection read it.
        if (live !== undefined) live.meta = next;
        return next;
      });
    const settled = write.then(
      () => undefined,
      () => undefined,
    );
    this.metaWrites.set(id, settled);
    try {
      return await write;
    } finally {
      if (this.metaWrites.get(id) === settled) this.metaWrites.delete(id);
    }
  }

  /**
   * Branch a session off another one and open the result.
   *
   * The copied part is the source's history up to the chosen entry (the entry itself,
   * or its parent) plus the lane configuration it was left on. A fork is a new
   * session: it does not point back at the source, and it drops the source's task
   * list — see `fork.ts` for why those two in particular.
   */
  async fork(
    sourceId: string,
    options: ForkSessionOptions = {},
  ): Promise<ManagedSession> {
    const source = await this.session(sourceId);
    if (source === undefined) throw new Error(`no such session: ${sourceId}`);
    const chain = forkChain(source.session.log.graph, {
      ...(options.entryId === undefined ? {} : { entryId: options.entryId }),
      position: options.position ?? "at",
    });
    const meta: SessionMeta = {
      id: newSessionId(),
      createdAt: Date.now(),
      cwd: source.meta.cwd,
      title: options.title ?? titleForFork(source.meta.title),
      ...(source.meta.persona === undefined
        ? {}
        : { persona: source.meta.persona }),
      ...(source.meta.model === undefined ? {} : { model: source.meta.model }),
    };
    const created = await this.store.create(meta);
    await created.storage.commit(
      await forkWrites(source.session.log.storage, chain),
    );
    return await this.openSession(meta);
  }

  /**
   * Forget a session: close it if it is open, then take its row and its directory away.
   * Closing first matters — deleting a journal out from under an open handle is a leak the
   * runtime reports much later, far from here.
   */
  async remove(id: string): Promise<boolean> {
    // Deleting the session is the user's word: its background work goes with it.
    const managed = this.open.get(id);
    if (managed !== undefined) {
      this.open.delete(id);
      await this.disposeSession(managed);
    }
    return await this.store.remove(id);
  }

  /**
   * `/compact` on a session an external runtime answers in: the runtime compacts its own context.
   * A runtime that offers no way to says so; only `completed` means it happened.
   */
  async compactRuntime(managed: ManagedSession): Promise<RuntimeCompaction> {
    const { id, runtime: runtimeId = "" } = managed.meta;
    const runtime = this.runtimeOf.get(id);
    const emit = kernelEmit(managed.session.kernel.ctx);
    const compact = runtime?.compact;
    if (compact === undefined)
      return { runtime: runtimeId, outcome: "unsupported" };
    // Said before it is asked, so the session reads as compacting for as long as the runtime is.
    emit("compaction:runtime", {
      phase: "start",
      reason: "manual",
      at: Date.now(),
    });
    let result: RuntimeCompaction;
    try {
      result = await compact(managed.session.kernel.config.get());
    } catch (error) {
      result = {
        runtime: runtimeId,
        outcome: "failed",
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    emit("compaction:runtime", {
      phase: "end",
      reason: "manual",
      at: Date.now(),
      status:
        result.outcome === "completed"
          ? "completed"
          : result.outcome === "failed"
            ? "failed"
            : "declined",
      ...(result.reason === undefined ? {} : { error: result.reason }),
    });
    if (result.outcome === "completed" || result.outcome === "unconfirmed") {
      const at = Date.now();
      emit("context:invalidated", {
        reason: "compacted",
        at,
        ...(result.outcome === "completed" ? { compactedAt: at } : {}),
      });
      await managed.session.journaling.flush();
    }
    return result;
  }

  /** The sessions that are open right now. */
  openSessions(): ManagedSession[] {
    return [...this.open.values()];
  }

  /** Close everything this manager opened. */
  async closeAll(): Promise<void> {
    if (this.sweepTimer !== undefined) clearInterval(this.sweepTimer);
    this.sweepTimer = undefined;
    await this.sweeping;
    const managed = [...this.open.values()];
    this.open.clear();
    for (const session of managed) await this.disposeSession(session);
  }

  private async openSession(
    meta: SessionMeta,
    settings: Settings = {},
  ): Promise<ManagedSession> {
    if (meta.runtime !== undefined)
      return await this.openRuntimeSession(meta, meta.runtime);
    const models = await this.modelsFor(meta);
    const platform = await this.platformFor?.(meta);
    const memoryEnabled = this.memoryEnabledFor?.(meta) ?? true;
    const wiring = memoryEnabled ? this.memoryFor?.(meta) : undefined;
    const skills = await this.skillsFor?.(meta);
    const memory: SessionMemoryOptions | undefined =
      wiring === undefined
        ? undefined
        : {
            // Memory belongs to the project, and the project is on this machine's disk.
            fs: nodeMemoryFs(),
            cwd: meta.cwd,
            ...(wiring.home === undefined ? {} : { home: wiring.home }),
            ...(wiring.agentMemoryPath === undefined
              ? {}
              : { agentMemoryPath: wiring.agentMemoryPath }),
            ...(wiring.author === undefined ? {} : { author: wiring.author }),
            ...(wiring.sessionKind === undefined
              ? {}
              : { sessionKind: wiring.sessionKind }),
            ...(wiring.autoConsolidate === undefined
              ? {}
              : { autoConsolidate: wiring.autoConsolidate }),
            agentHotCap: wiring.agentHotCap,
            ...(wiring.trashDays === undefined
              ? {}
              : { trashDays: wiring.trashDays }),
            ...(wiring.call === undefined ? {} : { call: wiring.call }),
            ...(wiring.onExtraction === undefined
              ? {}
              : { onExtraction: wiring.onExtraction }),
          };
    // Read once per open, like the settings: who hears about this session's questions is the
    // session's own answer, and it must not change under it while it runs.
    const observe = this.askObserve?.(meta);
    // The harness records an answer in the journal from its own registry. A host that wants to
    // watch the questions brings a registry (the seam the harness documents), and then it is
    // also the one recording answers, which needs the journal this very call builds: hence the
    // late binding. Nobody can answer before `openSession` returns, so nothing is lost.
    let recordAnswer: ((payload: AnswerPayload) => void) | undefined;
    const ask =
      observe === undefined
        ? true
        : new AskRegistry({
            observe,
            onAnswer: (payload) => recordAnswer?.(payload),
          });
    const agentPrompt = this.agentPromptFor?.(meta);
    // Only a session with a realm can use MCP; without one there is nothing to hand the sink to.
    const mcp =
      platform?.sessionDir === undefined ? undefined : this.mcpFor?.(meta);
    if (mcp !== undefined) this.mcpOf.set(meta.id, mcp);
    const baseSystemPrompt = await this.baseSystemPromptFor?.();
    const session = await openSession({
      storage: (await this.store.open(meta.id))!.storage,
      models,
      // The ESM realm: scripts resolve in the project; the session's own directory is the
      // personal layer, the project's .eta the shared one, ~/.eta/global the global one.
      cwd: meta.cwd,
      sessionId: meta.id,
      ...(platform?.sessionDir === undefined
        ? {}
        : {
            esm: {
              root: platform.sessionDir,
              project: join(meta.cwd, ".eta"),
              global: join(platform.home, ".eta", "global"),
              ...(mcp === undefined ? {} : { mcp: mcp.sink }),
            },
          }),
      ...(agentPrompt === undefined ? {} : { agentPrompt }),
      ...(baseSystemPrompt === undefined ? {} : { baseSystemPrompt }),
      // The app's own facts: the words are the harness's, the paths are this app's.
      ...(platform === undefined ? {} : { platform }),
      ...(skills === undefined || skills.length === 0
        ? {}
        : { skillsSection: skills }),
      ...(memory === undefined ? {} : { memory }),
      ...(this.compaction === undefined ? {} : { compaction: this.compaction }),
      config: {
        ...(meta.model === undefined
          ? {}
          : { model: parseModelId(meta.model) }),
        // The settings a session was created with, for the parts that are kernel
        // configuration rather than metadata. They are written into the journal's config
        // during assembly, which is what makes them the session's own from then on: a
        // later change to settings reaches the next session, not this one.
        ...(settings.thinkingLevel === undefined
          ? {}
          : { thinkingLevel: settings.thinkingLevel }),
        ...(settings.keepRecentTokens === undefined
          ? {}
          : {
              compaction: {
                ...DEFAULT_COMPACTION_SETTINGS,
                keepRecentTokens: settings.keepRecentTokens,
              },
            }),
      },
      // The ask channel is part of a session here: questions are answered over the
      // wire (`sessions.answer`), and without a registry the model's own ask tool is
      // not installed at all.
      ask,
      moreToolsFollow: true,
      // No shared root: each session is its own cordis scope, so its bus,
      // journaling, usage and goals cannot hear another session's events.
      kernel: { warn: this.warn },
    });
    if (observe !== undefined) {
      recordAnswer = (payload) => {
        void session.journaling.recordAnswer(payload);
      };
    }
    // The persona cards that apply here, and the one this session is on. A card that is gone
    // resolves to the fallback rather than leaving the session without one — the session keeps
    // its history either way, and a persona is one file.
    if (this.personasFor !== undefined) {
      const cards = await this.personasFor(meta);
      session.kernel.persona.loadCards(cards);
      if (meta.persona !== undefined) {
        const resolved = resolvePersona(
          new Map(cards.map((card) => [card.id, card])),
          meta.persona,
        );
        if (!resolved.exact)
          this.warn(
            `[eta-server] session ${meta.id}: persona ${meta.persona} is gone; using ${resolved.id}`,
          );
        session.kernel.persona.setActive([resolved.id]);
      }
    } else if (meta.persona !== undefined) {
      session.kernel.persona.setActive([meta.persona]);
    }
    // What the host adds to the toolset goes in before anything can run.
    for (const middleware of this.toolMiddleware?.({ meta, session }) ?? []) {
      session.kernel.tools.use(middleware);
    }
    const tools = this.sessionTools?.({ meta, session }) ?? [];
    registerSessionTools(session, tools);
    await attachSessionContext(session, meta, this.warn);
    attachSessionCompaction(session, () =>
      session.compaction === undefined
        ? { supported: false, reason: "no summarizer is configured" }
        : { supported: true },
    );
    await this.sessionAttach?.({ meta, session });
    warnOfMissingTools(session.kernel, this.warn);
    // A session the host opened is a session whose inbox becomes runs: the pump is what
    // decides that, and leaving it off would make "prompt a session nobody attached yet"
    // (a session from the store) quietly do nothing.
    session.pump.start();
    const managed: ManagedSession = { meta, session };
    this.open.set(meta.id, managed);
    return managed;
  }

  /**
   * A session an external runtime answers in. It is assembled like any other (journal, bus,
   * inbox, the host's tools) with the runtime's delegate taking its runs, and without the parts
   * that are the runtime's own business: no file and shell tools, no memory, no compaction, no
   * subagents. The runtime has all of those itself; `/compact` asks it (`compactRuntime`).
   *
   * The runtime keeps its own system prompt, so the words of eta's it needs reach it through
   * `agentPrompt`, the platform briefing written for it among them.
   */
  private async openRuntimeSession(
    meta: SessionMeta,
    runtimeId: string,
  ): Promise<ManagedSession> {
    const tools: { names: readonly string[] } = { names: [] };
    let allHostToolNames: readonly string[] = [];
    let activeCapabilities =
      this.runtimes?.capabilities?.(runtimeId) ?? ETA_HARNESS_CAPABILITIES;
    let activeTier = resolvePluginDeliveryTier({
      capabilities: activeCapabilities,
      machineScope: meta.machineScope ?? this.machineScope,
    });
    const syncOfferedTools = (): void => {
      tools.names =
        activeTier === "tier2"
          ? allHostToolNames
          : allHostToolNames.filter((name) => name !== "eta_plugin");
    };
    /** Starts a run for a turn the runtime began itself, once the session exists. */
    let wake: ((wanted: () => boolean) => void) | undefined;
    /** The session's ask channel, once the session exists. */
    let sessionAsk: AskRegistry | undefined;
    const agentPrompt = this.agentPromptFor?.(meta);
    let platform = await this.platformFor?.(meta);
    let extras = await this.runtimeExtrasFor?.(meta);
    const stored = (await this.store.open(meta.id))!;
    const memoryEnabled = this.memoryEnabledFor?.(meta) ?? true;
    const wiring = memoryEnabled ? this.memoryFor?.(meta) : undefined;
    const resumedBaseline =
      meta.runtimeSession !== undefined && wiring !== undefined
        ? (await stored.storage.getValue(MEMORY_SNAPSHOT_STATE))?.value
        : undefined;
    const memoryController =
      wiring === undefined
        ? undefined
        : await SessionMemoryController.open({
            fs: nodeMemoryFs(),
            cwd: meta.cwd,
            ...(wiring.home === undefined ? {} : { home: wiring.home }),
            ...(wiring.agentMemoryPath === undefined
              ? {}
              : { agentMemoryPath: wiring.agentMemoryPath }),
            ...(wiring.author === undefined ? {} : { author: wiring.author }),
            ...(wiring.sessionKind === undefined
              ? {}
              : { sessionKind: wiring.sessionKind }),
            ...(wiring.autoConsolidate === undefined
              ? {}
              : { autoConsolidate: wiring.autoConsolidate }),
            agentHotCap: wiring.agentHotCap,
            ...(wiring.trashDays === undefined
              ? {}
              : { trashDays: wiring.trashDays }),
            ...(wiring.call === undefined ? {} : { call: wiring.call }),
            ...(wiring.onExtraction === undefined
              ? {}
              : { onExtraction: wiring.onExtraction }),
            ...(resumedBaseline === undefined ? {} : { resumedBaseline }),
          });
    let persistBaseline: (() => Promise<void>) | undefined;
    let pendingMemoryRefresh: Promise<unknown> | undefined;
    let runtimeSession = meta.runtimeSession;
    let setContextSession: ((nativeSessionId: string) => void) | undefined;
    // What the row says ran in the background is from a process before this one: it is lost.
    // Kept apart (`backgroundLost`) until a prompt has told the agent, should the host go again first.
    const lost = [...tasksOf(meta.backgroundLost), ...tasksOf(meta.background)];
    if (meta.background !== undefined || meta.backgroundLost !== undefined) {
      const patch = {
        background: undefined,
        backgroundLost: lost.length === 0 ? undefined : lost,
      };
      await this.keepMeta(meta.id, patch);
      // The open session's copy is what later writes start from.
      meta = { ...meta, ...patch };
    }
    /** The ids of the background tasks the row says, to write it only when they change. */
    let keptIds = "";
    /** Tells the session's bus, once the session exists. */
    let told: ((tasks: readonly RuntimeBackgroundTask[]) => void) | undefined;
    const runtime = this.runtimes?.open({
      sessionId: meta.id,
      runtime: runtimeId,
      cwd: meta.cwd,
      resume: meta.runtimeSession,
      mcpServers: extras?.mcpServers,
      launchArgs: extras?.launchArgs,
      // Same channel, same order as an eta session's stable prefix: who it is, the app, skills,
      // and the frozen memory snapshot.
      agentPrompt: () => {
        const parts = [
          ...(agentPrompt === undefined ? [] : [agentPrompt]),
          renderRuntimePlatformBlock({
            configPath: platform?.configPath,
            sessionDir: platform?.sessionDir,
            tools: tools.names,
            memoryTarget: platform?.memoryTarget,
            ...(!memoryEnabled ? { memoryPaused: true } : {}),
            ...(platform?.etaPlatform === undefined
              ? {}
              : { etaPlatform: platform.etaPlatform }),
          }),
          ...(activeTier === "tier1" && extras?.skills !== undefined
            ? [extras.skills]
            : []),
          ...(memoryController === undefined ||
          memoryController.frozenText.length === 0
            ? []
            : [memoryController.frozenText]),
        ].filter((part) => part.length > 0);
        return parts.length === 0 ? undefined : parts.join("\n\n");
      },
      remember: async (nativeSession) => {
        if (nativeSession === runtimeSession) return;
        const previous = runtimeSession;
        runtimeSession = nativeSession;
        setContextSession?.(nativeSession);
        if (memoryController !== undefined) {
          if (previous !== undefined) {
            await memoryController.refreshSnapshot();
          }
          void persistBaseline?.();
        }
        try {
          if (await this.setMeta(meta.id, { runtimeSession: nativeSession }))
            return;
        } catch {
          // A metadata failure must not fail the runtime's turn.
        }
        this.warn(
          `[eta-server] could not remember the native session for ${runtimeId}`,
        );
      },
      hostTools: () => tools.names,
      ask: () => sessionAsk,
      onCapabilities: async (next) => {
        const nextTier = resolvePluginDeliveryTier({
          capabilities: next,
          machineScope: meta.machineScope ?? this.machineScope,
        });
        const changed =
          nextTier !== activeTier ||
          next.nativeSkills !== activeCapabilities.nativeSkills ||
          next.nativeMcp !== activeCapabilities.nativeMcp;
        activeCapabilities = next;
        activeTier = nextTier;
        syncOfferedTools();
        if (changed) {
          [platform, extras] = await Promise.all([
            this.platformFor?.(meta),
            this.runtimeExtrasFor?.(meta),
          ]);
        }
      },
      wake: (wanted) => wake?.(wanted),
      lost,
      lostTold: () => {
        void this.keepMeta(meta.id, { backgroundLost: undefined });
      },
      backgroundChanged: (tasks) => {
        told?.(tasks);
        const ids = tasks.map((task) => task.id).join("\n");
        if (ids === keptIds) return;
        keptIds = ids;
        void this.keepMeta(meta.id, {
          background: tasks.length === 0 ? undefined : tasks.map(keptTask),
        });
      },
    });
    if (runtime === undefined)
      throw new Error(`runtime_unavailable: ${runtimeId} does not run here`);
    try {
      const observe = this.askObserve?.(meta);
      let recordAnswer: ((payload: AnswerPayload) => void) | undefined;
      const ask =
        observe === undefined
          ? true
          : new AskRegistry({
              observe,
              onAnswer: (payload) => recordAnswer?.(payload),
            });
      // Wrap the runtime delegate so mid-session memory edits reach the runtime
      // as append-only `[memory update]` messages in `opening` without mutating
      // the runtime's frozen system prompt.
      const delegate: RunDelegate =
        memoryController === undefined
          ? runtime.delegate
          : {
              run: (context) => {
                memoryController.markRunStart();
                const executeTool: typeof context.executeTool = async (
                  name,
                  input,
                  call,
                ) => {
                  const result = await context.executeTool(name, input, call);
                  memoryController.observeToolCall(name, result);
                  return result;
                };
                // Unprompted runtime turns (empty opening, e.g. background task
                // notification waking the runtime itself) must enter
                // `runtime.delegate.run` synchronously so HostTools binds the
                // active run before the runtime's first MCP tool call lands.
                if (context.opening.length === 0) {
                  return runtime.delegate.run({ ...context, executeTool });
                }
                return (async () => {
                  if (pendingMemoryRefresh !== undefined) {
                    await pendingMemoryRefresh;
                  }
                  const delta = await memoryController.syncDelta();
                  const opening =
                    delta === undefined
                      ? context.opening
                      : [
                          ...context.opening,
                          {
                            role: "user" as const,
                            content: [{ type: "text" as const, text: delta }],
                            timestamp: Date.now(),
                          },
                        ];
                  if (delta !== undefined) void persistBaseline?.();
                  return await runtime.delegate.run({
                    ...context,
                    opening,
                    executeTool,
                  });
                })();
              },
            };
      // The host's own tools run here too. They reach the session's directory through the
      // tools' own cwd, not through an environment: eta's file and shell tools belong to the
      // runtime in such a session, not to the host.
      const session = await openSession({
        storage: stored.storage,
        models: runtime.models,
        ...(agentPrompt === undefined ? {} : { agentPrompt }),
        runner: { delegate },
        config:
          meta.model === undefined ? {} : { model: parseModelId(meta.model) },
        ask,
        moreToolsFollow: true,
        kernel: { warn: this.warn },
      });
      sessionAsk = session.ask;
      if (observe !== undefined) {
        recordAnswer = (payload) => {
          void session.journaling.recordAnswer(payload);
        };
      }
      if (memoryController !== undefined) {
        persistBaseline = async () => {
          try {
            await session.journaling.writeValues([
              setValue(
                MEMORY_SNAPSHOT_STATE,
                memoryController.observedBaseline(),
              ),
            ]);
          } catch {
            // Persisting the baseline is best-effort; never fail a turn over it.
          }
        };
        // Persist initial baseline on brand-new runtime sessions so a later restart
        // + resume can diff against what the runtime actually received at open.
        if (resumedBaseline === undefined) {
          await persistBaseline();
        }
        const on = kernelOn(session.kernel.ctx);
        on("tool:end", (event) => {
          memoryController.observeToolCall(event.toolName, event.result);
        });
        on("turn:run-end", () => {
          void memoryController.extractAtRunEnd(
            session.journaling.transcript(),
          );
        });
        on("compaction:runtime", (event) => {
          if (event.phase === "end" && event.status === "completed") {
            const refresh = memoryController
              .refreshSnapshot()
              .then(() => persistBaseline?.())
              .finally(() => {
                if (pendingMemoryRefresh === refresh) {
                  pendingMemoryRefresh = undefined;
                }
              });
            pendingMemoryRefresh = refresh;
          }
        });
      }
      // What the host adds to the toolset (an approval list, redaction) holds here as well: the
      // runtime reaches the host's tools through the same chain an eta session's model does.
      for (const middleware of this.toolMiddleware?.({ meta, session }) ?? []) {
        session.kernel.tools.use(middleware);
      }
      // The host attaches its tools (including eta's layered memory tools when enabled) and starts the pump.
      const memoryKernelTools: KernelTool[] =
        memoryController === undefined
          ? []
          : memoryController.tools.map(
              (tool) => toKernelTool(tool, (ctx) => ctx) as KernelTool,
            );
      const hostTools = [
        ...memoryKernelTools,
        ...(this.sessionTools?.({ meta, session }) ?? []),
      ];
      registerSessionTools(session, hostTools);
      setContextSession = await attachSessionContext(session, meta, this.warn);
      attachSessionCompaction(
        session,
        () =>
          runtime.manualCompaction?.() ??
          (runtime.compact === undefined
            ? { supported: false }
            : { supported: true }),
      );
      await this.sessionAttach?.({ meta, session });
      warnOfMissingTools(session.kernel, this.warn);
      session.pump.start();
      allHostToolNames = hostTools.map((tool) => tool.name);
      syncOfferedTools();
      wake = (wanted) => wakeRun(session, wanted);
      const background = runtime.background;
      const backgroundTasks = runtime.backgroundTasks;
      const pending =
        backgroundTasks === undefined
          ? undefined
          : (): SessionPending => {
              const tasks = backgroundTasks();
              return { background: tasks.length, tasks };
            };
      const emit = kernelEmit(session.kernel.ctx);
      told = (tasks) =>
        emit("runtime:background", { tasks: [...tasks], at: Date.now() });
      if (pending !== undefined)
        // What the session is pending on is part of its state, so a run panel following the
        // session lists it live; `runtime:background` is what pushes it.
        session.view.contribute({
          name: "background",
          project: () => pending().tasks,
          revision: () => JSON.stringify(pending().tasks),
        });
      const stopTask = runtime.stopTask;
      const managed: ManagedSession = {
        meta,
        session,
        ...(background === undefined ? {} : { background }),
        ...(pending === undefined ? {} : { pending }),
        ...(stopTask === undefined ? {} : { stopTask }),
      };
      this.open.set(meta.id, managed);
      this.runtimeOf.set(meta.id, runtime);
      this.startSweep();
      return managed;
    } catch (error) {
      await runtime.dispose().catch(() => undefined);
      throw error;
    }
  }

  /**
   * Write part of a session's row where a failure must not fail what asked (a runtime's turn, its
   * task reports): it is warned about instead.
   */
  private async keepMeta(
    id: string,
    patch: Partial<Omit<SessionMeta, "id" | "createdAt" | "cwd">>,
  ): Promise<void> {
    try {
      if (await this.setMeta(id, patch)) return;
    } catch {
      // Said below.
    }
    this.warn(`[eta-server] could not write the row of session ${id}`);
  }

  /** Look at the runtime sessions from time to time, while there are any. */
  private startSweep(): void {
    const policy = this.runtimeIdle;
    if (policy === null || this.sweepTimer !== undefined) return;
    if (policy.idleMs <= 0 && policy.maxResident <= 0) return;
    this.sweepTimer = setInterval(() => {
      if (this.runtimeOf.size === 0) {
        clearInterval(this.sweepTimer);
        this.sweepTimer = undefined;
        return;
      }
      void this.sweepRuntimes();
    }, policy.everyMs);
    // The sweep alone keeps nothing alive.
    this.sweepTimer.unref?.();
  }

  /**
   * Let idle runtime processes go: each idle past the policy's time, then, over the cap, the least
   * recently active. A runtime that is busy, or could not resume, keeps its process and says so by
   * answering `false`. Answers the sessions whose process was let go.
   */
  async sweepRuntimes(now = Date.now()): Promise<string[]> {
    const policy = this.runtimeIdle;
    if (policy === null) return [];
    while (this.sweeping !== undefined) await this.sweeping;
    const released: string[] = [];
    const work = (async () => {
      const resident = [...this.runtimeOf]
        .flatMap(([id, runtime]) => {
          const residency = runtime.residency?.();
          return residency?.resident === true && runtime.release !== undefined
            ? [{ id, runtime, lastActive: residency.lastActive }]
            : [];
        })
        // Least recently active first.
        .sort((a, b) => a.lastActive - b.lastActive);
      let left = resident.length;
      for (const entry of resident) {
        const idle = now - entry.lastActive;
        const stale = policy.idleMs > 0 && idle >= policy.idleMs;
        const over = policy.maxResident > 0 && left > policy.maxResident;
        if (!stale && !over) continue;
        const letGo = await entry.runtime.release!().catch((error: unknown) => {
          this.warn(
            `[eta-server] could not release the runtime of ${entry.id}: ${String(error)}`,
          );
          return false;
        });
        if (!letGo) continue;
        left -= 1;
        released.push(entry.id);
        this.warn(
          `[eta-server] session ${entry.id}: let its runtime process go after ${Math.round(idle / 60_000)} min idle${stale ? "" : " (over the resident cap)"}; the next run resumes it`,
        );
      }
    })();
    this.sweeping = work.finally(() => {
      this.sweeping = undefined;
    });
    await this.sweeping;
    return released;
  }

  /**
   * Let one session's runtime process go now, whatever the idle policy says (a task's run parked
   * on an external wait, #1285): the session stays open, its journal and its id stay, and its next
   * run resumes the runtime's conversation. Never while the runtime still runs tasks in the
   * background for the agent: they live in its process and would die with it. The runtime itself
   * keeps the process while anything else is under way (`SessionRuntime.release`).
   */
  async releaseRuntime(id: string): Promise<RuntimeRelease> {
    const runtime = this.runtimeOf.get(id);
    if (runtime?.release === undefined) return { kind: "none" };
    if (runtime.residency?.().resident === false) return { kind: "none" };
    const pending = runtime.background?.() ?? 0;
    if (pending > 0) return { kind: "background", pending };
    const letGo = await runtime.release().catch((error: unknown) => {
      this.warn(
        `[eta-server] could not release the runtime of ${id}: ${String(error)}`,
      );
      return false;
    });
    return letGo ? { kind: "released" } : { kind: "kept" };
  }

  private async disposeSession(managed: ManagedSession): Promise<void> {
    managed.session.pump.stop();
    try {
      await managed.session.journaling.flush();
    } catch (error) {
      this.warn(
        `[eta-server] could not flush ${managed.meta.id}: ${String(error)}`,
      );
    }
    managed.session.stop();
    await managed.session.kernel.dispose();
    const mcp = this.mcpOf.get(managed.meta.id);
    if (mcp !== undefined) {
      this.mcpOf.delete(managed.meta.id);
      mcp.dispose?.();
    }
    const runtime = this.runtimeOf.get(managed.meta.id);
    if (runtime !== undefined) {
      this.runtimeOf.delete(managed.meta.id);
      await runtime
        .dispose()
        .catch((error: unknown) =>
          this.warn(
            `[eta-server] could not release the runtime of ${managed.meta.id}: ${String(error)}`,
          ),
        );
    }
  }
}

/**
 * A run for a turn the runtime began itself. One in flight that has not ended yet cannot take it
 * (the delegate asks from that run's end), so the start waits for the end: asked again, since the
 * pump or a caller may have started a run meanwhile that took the turn.
 */
function wakeRun(session: OpenSession, wanted: () => boolean): void {
  if (!wanted()) return;
  if (!session.runner.running) {
    // A pumped run has nobody to throw to; its failure is on the bus.
    void session.runner.run().catch(() => undefined);
    return;
  }
  const off = kernelOn(session.kernel.ctx)("turn:run-end", () => {
    off();
    // From inside its run-end, run() would be handed the run that is ending.
    setTimeout(wakeRun, 0, session, wanted);
  });
}

/** The title a fork gets when the caller did not choose one. */
function titleForFork(title: string | undefined): string {
  return title === undefined || title.length === 0
    ? "forked session"
    : `${title} (fork)`;
}

/** A fresh session id in the shape the app has always used. */
export function newSessionId(): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `eta-${Date.now().toString(36)}${random}`;
}
