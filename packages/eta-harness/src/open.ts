/**
 * Opening a session (REFACTOR.md §K5).
 *
 * One path for both cases — a new session and a restart — because they are the
 * same thing: replay whatever the journal holds and hand back a kernel, a
 * runner, and the transcript. An empty journal yields an empty session, which is
 * what "start" means.
 *
 * What it restores, and from where:
 * - the entry graph and the branch tip       → the journal (SessionLog.load)
 * - the goal                                 → its entries, replayed
 * - the task ledger                          → the `eta.tasks.state` value
 * - the configuration                        → the `eta.session.config` value
 * - the transcript                           → the branch view of the graph
 * - usage totals and message count           → rebuilt by the storage layer
 *
 * It also wires the goal's journaling, because a goal that is only in memory is
 * a goal a restart loses: the primitive emits, this subscribes, the journal
 * keeps it.
 *
 * This is the harness's job rather than the kernel's: assembling a session means
 * knowing the services, and the services live here.
 *
 * The system prompt is assembled here too, from the harness's own composer: the
 * base prompt, the active persona, the skills catalog, the platform briefing, and
 * the adaptive blocks (goal, tasks, memory) that are rewritten every generation.
 * The order is the cache's order — stable blocks first — and the adaptive ones are
 * re-read per request, so a note written a second ago is in the next prompt. A
 * caller that passes its own `runner.systemPrompt` overrides all of it.
 *
 * Compaction arrives as a summarizer plugin. Passing one installs the driver;
 * passing none opens a session with no bound on its history, which is what "that
 * plugin is not installed" means. The two are different states on purpose: a
 * driver that exists always works, and one that cannot summarize throws
 * (`CompactionMisconfigured`) rather than acting like a history that fits.
 */

import type {
  AgentMessage,
  CompactionSummarizer,
  KernelConfig,
  KernelModels,
  KernelOptions,
  KernelTool,
  RunnerOptions,
  StoredTask,
  ToolBatchOutcome,
} from "@eta/core";
import type { GoalEntry } from "@eta/core/session";
import type { StorageService } from "@eta/core/storage";
import type { TSchema } from "typebox";
import type { EsmSession } from "./esm";
import type {
  MemoryExtractionOutcome,
  MemoryFile,
  MemoryFs,
  MemorySessionKind,
  MemorySnapshot,
} from "./memory";
import type {
  EtaPromptSection,
  EtaPromptState,
  PlatformPromptInfo,
} from "./prompts";
import type { RunPumpOptions } from "./pump";
import type { McpSink } from "./realm/hooks";
import type { HarnessTool, ToolResult } from "./tools/tool";
import {
  applyGoalEntries,
  defaultKernelConfig,
  Kernel,
  kernelOn,
  Runner,
  sessionScope,
} from "@eta/core";
import { recordGoalEntries, SessionLog } from "@eta/core/session";
import { setValue } from "@eta/core/storage";
import { AskRegistry, createAskUserTool } from "./ask";
import { CompactionService } from "./compaction-service";
import { ESM_TOOL_NAMES, openEsmSession } from "./esm";
import { imageLimitsFor } from "./image-limits";
import {
  CACHE_SESSION_ID,
  JournalingService,
  SESSION_CONFIG,
  TASKS_STATE,
} from "./journaling";
import {
  buildMemorySnapshot,
  diffMemorySnapshots,
  extractMemoryAtRunEnd,
  MemoryCache,
} from "./memory";
import { MemoryStore } from "./memory-store";
import { MetricsService } from "./metrics";
import { agentsFileOf } from "./project";
import {
  composeEtaSystemPrompt,
  DEFAULT_SYSTEM_PROMPT,
  etaPromptBlockChars,
  etaPromptSectionsDetailed,
  formatTaskReminder,
  renderActivePersona,
  renderAgentBlock,
  renderAgentsReference,
  renderCurrentSteps,
  renderPlatformBlock,
} from "./prompts";
import { convertToLlm } from "./prompts/summaries";
import { RunPump } from "./pump";
import { TaskReminderService } from "./reminder";
import { MODEL_STATE, sessionStateKV } from "./state";
import { createMemoryTools } from "./tools/memory";
import { createStepTools } from "./tools/tasks";
import { toKernelTool } from "./tools/tool";
import { describeRepair, repairTranscript } from "./transcript-repair";
import {
  builtinViewContributions,
  signatureOf,
  streamingBox,
  ViewService,
} from "./view";

export interface OpenSessionOptions {
  storage: StorageService;
  /** The model layer the runner generates through. */
  models: KernelModels;
  /**
   * The summarizer this session compacts with, behind the harness's compaction
   * service. Omit it for a session with no compaction at all — no driver, no
   * threshold check, nothing between the history and the provider's window.
   */
  compaction?: CompactionSummarizer;
  /**
   * Everything a kernel takes, except the config and the journal: those come
   * from the journal, or from `config` when it holds none.
   */
  kernel?: Omit<KernelOptions, "journal" | "config">;
  /** What a brand-new session starts as. Ignored when the journal has a config. */
  config?: Partial<KernelConfig>;
  /** Runner options, minus the ones this assembly supplies. */
  runner?: Omit<
    RunnerOptions,
    "models" | "initialTranscript" | "compaction" | "journal"
  >;
  /**
   * The base prompt the composed system prompt starts from. Defaults to the
   * harness's own (`DEFAULT_SYSTEM_PROMPT`); a product with its own voice passes
   * its own, and nothing else changes about the assembly.
   */
  baseSystemPrompt?: string | undefined;
  /**
   * Facts for the platform briefing — **paths only**: the words live in
   * `prompts/platform.ts`, and only the app knows where its config, session
   * directories and project memory are. Rendered per generation, so a caller that
   * learns something new about the session (memory now exists) can say so.
   */
  platform?: PlatformPromptInfo | undefined;
  /**
   * Who the agent is in this deployment — its name, its place, its standing
   * instructions. The app's words, not the harness's: it is rendered into the
   * platform section (`renderAgentBlock`), not the base prompt, so the base stays
   * the same for every agent and a product's agents differ only past it.
   */
  agentPrompt?: string | undefined;
  /**
   * The rendered `<skills>` catalog block. Skill *discovery* is the app's (it knows
   * the cwd, the home directory and the git roots); this is the block a session
   * shows the model, and it is stable for the session.
   */
  skillsSection?: string | undefined;
  /**
   * The memory block, re-read per generation. The caller owns where memory comes
   * from (`MemoryCache` over `.eta/MEMORY.md` is the usual answer) so a session can
   * run without any memory at all.
   */
  memorySource?:
    | (() => string | undefined | Promise<string | undefined>)
    | undefined;
  /**
   * The ask channel. `true` installs `ask_user` with the session owning the
   * registry (see `OpenSession.ask`); passing a registry the host built keeps the
   * host's own answer policy, but then the host is also the one recording answers.
   */
  ask?: boolean | AskRegistry | undefined;
  /** How long `ask_user` waits for a human. Defaults to no timeout. */
  askTimeoutMs?: number | undefined;
  /**
   * Extra tools, appended after the standard set and installed the same way. A
   * deployment that adds a tool does not have to assemble the standard ones itself.
   */
  tools?: readonly HarnessTool<unknown, TSchema, unknown>[] | undefined;
  /**
   * The project's memory, wired end to end: the block is read (and re-read when a
   * file changes), and what is worth keeping is asked for at the end of a run.
   * Supplying this replaces `memorySource`.
   */
  memory?: SessionMemoryOptions | undefined;
  /** How the idle waker reports a run it started that then failed. */
  pump?: RunPumpOptions;
  /** The session's id, for the view's core. The store knows it; the assembler passes it. */
  sessionId?: string | undefined;
  /** The project this session works in, for the view's core. */
  cwd?: string | undefined;
  /** Turns without a task-tool call before the reminder nudge is due. */
  reminderInterval?: number | undefined;
  /**
   * The ESM realm (`esmrun` / `esmrunandkeep`). `root` is the personal layer
   * (the session's own directory); scripts resolve paths in `cwd`.
   */
  esm?:
    | {
        root: string;
        project?: string | undefined;
        global?: string | undefined;
        /** MCP on this machine: `import "mcp:<server>"` and `eta.mcp`. Absent for remote sessions. */
        mcp?: McpSink | undefined;
      }
    | undefined;
}

/** The project's memory, as a session needs it: where it is, and how to write it. */
export interface SessionMemoryOptions {
  /** How memory is reached: `nodeMemoryFs()` for the local disk. */
  fs: MemoryFs;
  /** The project's working directory; memory is scanned up from here. */
  cwd: string;
  /** The agent's home, for the `~/.eta` label. Optional. */
  home?: string | undefined;
  /** Optional path to the agent-private `MEMORY.md` (follows the agent across projects). */
  agentMemoryPath?: string | undefined;
  /** Author label attached to notes written by this session (e.g. agent name). */
  author?: string | undefined;
  /** Session kind used to enforce write-time provenance gates. */
  sessionKind?: MemorySessionKind | undefined;
  /** Soft-archive extraction removals into `memory/_archive/` (default true). */
  softArchive?: boolean | undefined;
  /**
   * The one-shot call the extraction makes. Without it memory is read and never
   * written — a session without a model that may spend tokens on notes.
   */
  call?:
    | ((systemPrompt: string, prompt: string) => Promise<string>)
    | undefined;
  /** Under this many characters of conversation, no extraction is attempted. */
  minTranscriptChars?: number | undefined;
  /** Where an extraction's outcome is reported (a log line, a panel). */
  onExtraction?: ((outcome: MemoryExtractionOutcome) => void) | undefined;
}

export interface OpenSession {
  kernel: Kernel;
  /**
   * The model layer this session generates through — what `modelSet` resolves a choice
   * against before it becomes the session's configuration.
   */
  models: KernelModels;
  /**
   * The tools this assembly installed, by name — what `activeToolNames` was pinned
   * to when the journal did not already say.
   */
  tools: string[];
  /**
   * The ask channel: what a UI answers through (`answer(questionId, response)`,
   * `pendingAsks()`), and what a restart re-surfaces questions from. Present when the
   * session was opened with `ask`; the session records both halves of the exchange,
   * so a replay can tell what is still waiting.
   */
  ask: AskRegistry | undefined;
  runner: Runner;
  log: SessionLog;
  /** The journal's owner: what wrote the entries this session replayed. */
  journaling: JournalingService;
  /** Observable numbers for this session (tokens/sec, and what they are made of). */
  metrics: MetricsService;
  /** The task-reminder cadence; the prompts plugin reads its signal. */
  taskReminder: TaskReminderService;
  /**
   * The idle waker, built and not started: whether an inject should become a run
   * is the host's policy, so the host calls `start()`.
   */
  pump: RunPump;
  /**
   * The compaction driver this session runs with; the host asks it to compact
   * (`/compact`). Undefined when the session was opened without a summarizer.
   */
  compaction: CompactionService | undefined;
  /** The transcript the journal replayed into, oldest first. */
  transcript: AgentMessage[];
  /** Entries whose parent the journal does not hold; their branch ends there. */
  orphans: number;
  /** The configuration the session is on right now — a live read, not a snapshot. */
  readonly config: KernelConfig;
  /** False when the journal held none and the caller's default was used. */
  configRestored: boolean;
  /** What the task restore kept, when the journal held a ledger. */
  tasks: { kept: number; dropped: string[] } | undefined;
  /**
   * The prompt as it stands right now: its named blocks, and how many characters
   * are cacheable against rewritten. What a prompt panel reads.
   */
  promptSections: () => Promise<{
    sections: EtaPromptSection[];
    stableChars: number;
    adaptiveChars: number;
  }>;
  /** The project's memory, when the session was opened with one. */
  memory: MemoryCache | undefined;
  /**
   * The view: what a UI can see about this session, assembled from whatever its
   * services and plugins contributed. The server maps it to the wire; the harness
   * knows nothing about frames.
   */
  view: ViewService;
  /** Stop the journaling this assembly wired (the host may want to take over). */
  stop: () => void;
  /** The session's ESM realm, when `esm` was given. */
  esm: EsmSession | undefined;
}

/**
 * Names a session may have pinned that are now called something else. Only renames that keep the
 * meaning: the journal's own `task:*` entries are a different thing and are not touched.
 */
const RENAMED_TOOLS: Record<string, string> = {
  TaskCreate: "create_step",
  TaskList: "list_steps",
  TaskGet: "get_step",
  TaskUpdate: "update_step",
};

/**
 * Tools that no longer exist and have no successor. A journal that pinned one would otherwise fail
 * its next run with `configured_tools_unavailable`; the pin is dropped instead, because the session
 * asked for something that is gone, not for something else under a new name.
 */
const REMOVED_TOOLS: ReadonlySet<string> = new Set([
  "read",
  "write",
  "edit",
  "bash",
  "update_state",
  "check_state",
  "list_state",
  "Agent",
  "get_subagent_result",
  "steer_subagent",
  // The GitHub connection's; a host started with `--github` pinned them on every session.
  "open_pull_request",
  "draft_issue",
  // The mailbox's; every agent session of a host that had email pinned them.
  "list_emails",
  "read_email",
  "send_email",
  "reply",
]);

/** Replay a journal and hand back a session ready to run. */
export async function openSession(
  options: OpenSessionOptions,
): Promise<OpenSession> {
  const log = await SessionLog.load(options.storage);

  // The journal's own words win; a caller's default is for a session that has
  // never been configured. Read before the repair: which images a request may
  // carry is part of what "a transcript the provider will accept" means, and
  // that answer depends on the session's model.
  const storedConfig = (await options.storage.getValue(SESSION_CONFIG))?.value;
  const config: KernelConfig =
    storedConfig ?? defaultKernelConfig(options.config);

  // Two things make a transcript no provider will accept, and both fail the
  // same way: the request is refused at the door, so there is no assistant
  // message and no error the user can act on. A tool call and its result that
  // do not pair; and an image the model cannot decode. Repair both before
  // anything reads the branch — and say so, because a session that healed
  // itself is a fact the operator needs to see, not a secret.
  const repaired = await repairTranscript(log, imageLimitsFor(config.model));
  if (repaired !== undefined)
    options.kernel?.warn?.(
      `[eta-harness] transcript repaired: ${describeRepair(repaired)}`,
    );

  const kernel = Kernel.create({
    ...options.kernel,
    config,
  });

  // The harness's own services live in their own scope too, for the same reason
  // the kernel's do: two sessions under one root are two sessions.
  const servicesCtx = sessionScope(kernel.ctx, [
    "compaction",
    "journaling",
    "metrics",
    "taskReminder",
  ]);

  // The journal's owner: one service per session, wired to the log this
  // assembly just replayed.
  const journaling = new JournalingService(servicesCtx, {
    journal: log,
    config: kernel.config,
    tasks: kernel.tasks,
    ...(options.kernel?.warn === undefined
      ? {}
      : { warn: options.kernel.warn }),
  });

  // The goal comes back from its entries, in order.
  const goalEntries = log.graph
    .pathOldestFirst()
    .filter((entry): entry is GoalEntry => entry.type === "goal");
  if (goalEntries.length > 0) applyGoalEntries(kernel.goal, goalEntries);

  // The standard battery: what a session is for. It is assembled here rather than by
  // every host because "a session" means the same set of capabilities everywhere —
  // and what is *absent* is expressed by what was passed in, not by leaving pieces
  // of the battery out.
  // The ask channel: one registry per session, recording both halves of the
  // exchange — the question before it waits (so a killed process still has it) and
  // the answer when it lands (so a replay never re-surfaces a settled question).
  const ask =
    options.ask === true
      ? new AskRegistry({
          onAnswer: (payload) => {
            void journaling.recordAnswer(payload);
          },
        })
      : options.ask === undefined || options.ask === false
        ? undefined
        : options.ask;

  const esm =
    options.esm === undefined
      ? undefined
      : openEsmSession({
          kernel,
          models: options.models,
          // eslint-disable-next-line ts/no-use-before-define -- read when a script runs, after assembly
          runner: () => runner,
          state: sessionStateKV(log, journaling),
          root: options.esm.root,
          project: options.esm.project,
          global: options.esm.global,
          cwd: options.cwd,
          mcp: options.esm.mcp,
        });

  // Memory caches and stores initialized ahead of tool registration so memory
  // tools share the exact backing paths and frozen snapshot state.
  const memory =
    options.memory === undefined
      ? undefined
      : new MemoryCache(
          options.memory.fs,
          options.memory.home ?? "",
          "project",
        );
  const initialProjectMemory =
    memory === undefined ? undefined : await memory.load(options.memory!.cwd);
  const memoryTarget: MemoryFile | undefined = initialProjectMemory?.target;

  const agentMemoryCache =
    options.memory?.agentMemoryPath === undefined
      ? undefined
      : new MemoryCache(options.memory.fs, options.memory.home ?? "", "agent");
  const initialAgentMemory =
    agentMemoryCache === undefined
      ? undefined
      : await agentMemoryCache.loadFile(options.memory!.agentMemoryPath!);
  const agentMemoryTarget: MemoryFile | undefined = initialAgentMemory?.target;

  const projectMemoryStore =
    options.memory === undefined || memoryTarget === undefined
      ? undefined
      : new MemoryStore({
          fs: options.memory.fs,
          mainPath: memoryTarget.path,
          label: memoryTarget.label,
          scope: "project",
        });
  const agentMemoryStore =
    options.memory === undefined || agentMemoryTarget === undefined
      ? undefined
      : new MemoryStore({
          fs: options.memory.fs,
          mainPath: agentMemoryTarget.path,
          label: agentMemoryTarget.label,
          scope: "agent",
        });

  let frozenSnapshot: MemorySnapshot | undefined =
    memory === undefined
      ? undefined
      : buildMemorySnapshot(initialProjectMemory, initialAgentMemory);
  let lastObservedSnapshot: MemorySnapshot | undefined = frozenSnapshot;

  const installedTools: HarnessTool<unknown, TSchema, unknown>[] = [
    ...(esm?.tools ?? []),
    ...(createStepTools(kernel.tasks) as HarnessTool<
      unknown,
      TSchema,
      unknown
    >[]),
    ...(projectMemoryStore === undefined
      ? []
      : createMemoryTools({
          project: projectMemoryStore,
          agent: agentMemoryStore,
          author: options.memory?.author,
        })),
    ...(ask === undefined
      ? []
      : [
          createAskUserTool({
            registry: ask,
            // The entry lands before the wait: that is what makes a question
            // survive the process that asked it.
            onAsk: async (payload) => {
              await journaling.recordAsk(payload);
            },
            ...(options.askTimeoutMs === undefined
              ? {}
              : { timeoutMs: options.askTimeoutMs }),
          }) as HarnessTool<unknown, TSchema, unknown>,
        ]),
    ...(options.tools ?? []),
  ];
  for (const tool of installedTools) {
    // Whatever the run resolved for tools is handed through as it is.
    const adapted = toKernelTool(tool, (toolContext) => toolContext);
    // A description that is a getter (esmrun's d.ts) is read per request, so it
    // sees the tools a host registers after the session opened.
    const described = Object.getOwnPropertyDescriptor(tool, "description");
    if (described?.get !== undefined)
      Object.defineProperty(adapted, "description", {
        get: () => tool.description,
        enumerable: true,
      });
    kernel.tools.register(adapted as KernelTool<unknown, ToolResult<unknown>>);
  }
  // A question that was waiting when the process died is waiting again.
  ask?.replay(log.graph.pathOldestFirst());

  // What the model may call. A session whose journal already chose a set keeps it —
  // a narrower toolset is a decision somebody made, not something to overwrite — and
  // a name that is not installed is reported rather than silently dropped. The realm is
  // the exception: it is how a session acts at all, so a pin that predates it gains it below.
  const installedNames = installedTools.map((tool) => tool.name);
  // A session's journal pins the names it was opened with, and a pinned name that no longer
  // exists fails the next run (`configured_tools_unavailable`) instead of quietly losing a tool.
  // Renaming a tool with the same meaning therefore has to carry the pin along: a session that
  // asked for `TaskCreate` asked for what `create_step` now is.
  const pinned = kernel.config.read("activeToolNames");
  const removed = pinned.filter((name) => REMOVED_TOOLS.has(name));
  if (removed.length > 0) {
    kernel.config.update({
      activeToolNames: pinned.filter((name) => !REMOVED_TOOLS.has(name)),
    });
    options.kernel?.warn?.(
      `[eta-harness] removed tools dropped from this session: ${removed.join(", ")}`,
    );
  }
  const kept = kernel.config.read("activeToolNames");
  const renamed = kept.map((name) => RENAMED_TOOLS[name] ?? name);
  if (renamed.some((name, at) => name !== kept[at])) {
    kernel.config.update({ activeToolNames: renamed });
    options.kernel?.warn?.(
      `[eta-harness] tools renamed for this session: ${kept
        .map((name, at) =>
          name === renamed[at] ? undefined : `${name} → ${renamed[at]}`,
        )
        .filter((one) => one !== undefined)
        .join(", ")}`,
    );
  }
  if (kernel.config.read("activeToolNames").length === 0) {
    kernel.config.update({ activeToolNames: installedNames });
  } else {
    // Read off the pin, not off what was dropped above: a session that lost `read` and `bash` on
    // an earlier open has nothing left to drop, and it still has no way to run anything. Only the
    // names that are missing are added, so a second open writes nothing.
    const active = kernel.config.read("activeToolNames");
    const realm = ESM_TOOL_NAMES.filter(
      (name) =>
        esm !== undefined &&
        installedNames.includes(name) &&
        !active.includes(name),
    );
    if (realm.length > 0) {
      kernel.config.update({ activeToolNames: [...active, ...realm] });
      options.kernel?.warn?.(
        `[eta-harness] realm tools added to this session: ${realm.join(", ")}`,
      );
    }
    const missing = kernel.config
      .read("activeToolNames")
      .filter((name) => !installedNames.includes(name));
    if (missing.length > 0) {
      // Not an error: the session may have been configured by a deployment that had
      // more (or other) tools. The run reports the gap when it builds its request.
      options.kernel?.warn?.(
        `[eta-harness] tools this session was configured for are not installed: ${missing.join(", ")}`,
      );
    }
  }

  // The ledger comes back from its value, malformed rows and all.
  const storedTasks = (await options.storage.getValue(TASKS_STATE))?.value as
    | StoredTask[]
    | undefined;
  const tasks =
    storedTasks === undefined ? undefined : kernel.tasks.restore(storedTasks);

  // A goal that is only in memory is a goal a restart loses: wire its journaling
  // with the session, so every transition lands as an entry.
  const { stop: stopGoalEntries } = recordGoalEntries(
    log,
    kernelOn(kernel.ctx),
  );

  // Compaction: the service decides, the runner only asks. The cut is taken on
  // the journal's entries, which the journaling service owns. No summarizer, no
  // driver: a session without the plugin runs unbound rather than pretending.
  const compaction =
    options.compaction === undefined
      ? undefined
      : new CompactionService(servicesCtx, {
          config: kernel.config,
          journaling,
          summarizer: options.compaction,
          ...(options.kernel?.warn === undefined
            ? {}
            : { warn: options.kernel.warn }),
        });

  const metrics = new MetricsService(servicesCtx);
  const taskReminder = new TaskReminderService(servicesCtx, {
    tasks: kernel.tasks,
    ...(options.reminderInterval === undefined
      ? {}
      : { reminderInterval: options.reminderInterval }),
  });

  const transcript = log.transcript();

  // Track ledger mutations occurring inside a main-loop tool batch (including
  // mutations performed via `esmrun` + `eta.platform.*` or nested `eta.ask`),
  // plus a simple dirty flag for any step mutation since the last snapshot sent
  // to the model.
  let inToolBatch = false;
  let ledgerMutatedInBatch = false;
  let stepsDirty =
    kernel.tasks.list().length > 0 && needsPostCompactionStepSync(transcript);
  const stopBatchTrackers = [
    kernelOn(kernel.ctx)("turn:start", () => {
      inToolBatch = false;
      ledgerMutatedInBatch = false;
    }),
    kernelOn(kernel.ctx)("tool:start", () => {
      if (!inToolBatch) {
        inToolBatch = true;
        ledgerMutatedInBatch = false;
      }
    }),
    kernelOn(kernel.ctx)("turn:run-end", () => {
      inToolBatch = false;
      ledgerMutatedInBatch = false;
    }),
    kernelOn(kernel.ctx)("task:created", () => {
      stepsDirty = true;
      if (inToolBatch) ledgerMutatedInBatch = true;
    }),
    kernelOn(kernel.ctx)("task:updated", () => {
      stepsDirty = true;
      if (inToolBatch) ledgerMutatedInBatch = true;
    }),
    kernelOn(kernel.ctx)("task:removed", () => {
      stepsDirty = true;
      if (inToolBatch) ledgerMutatedInBatch = true;
    }),
  ];

  // Unified post-batch tool-result finalizer: runs once after every call in a
  // turn's batch has settled (in call order, including blocked, unknown, and
  // throwing calls) so step-ledger deltas and due reminders attach strictly
  // append-only onto the batch's trailing non-terminating `tool_result`.
  const finalizeHarnessToolBatch = (
    batch: readonly ToolBatchOutcome[],
  ): readonly ToolBatchOutcome[] => {
    const mutatedInBatch = ledgerMutatedInBatch;
    inToolBatch = false;
    ledgerMutatedInBatch = false;

    let targetIndex = -1;
    for (let i = batch.length - 1; i >= 0; i -= 1) {
      if (!isTerminatingToolResult(batch[i]!.result)) {
        targetIndex = i;
        break;
      }
    }

    const batchHasStepTool = batch.some((item) =>
      taskReminder.isStepTool(item.name),
    );
    const stepsTouched = batchHasStepTool || mutatedInBatch;
    const nonTerminatingNames = batch
      .filter((item) => !isTerminatingToolResult(item.result))
      .map((item) => item.name);
    const reminderDue = taskReminder.consumeForBatch(
      stepsTouched ? batch.map((item) => item.name) : nonTerminatingNames,
      { stepsTouched },
    );

    if (targetIndex < 0) return batch;

    const liveTasks = kernel.tasks.list();
    const target = batch[targetIndex]!;
    let suffix: string | undefined;
    if (reminderDue) {
      // `formatTaskReminder` already carries `renderCurrentSteps(liveTasks)` when
      // tasks exist (which is required for a reminder to be due).
      suffix = formatTaskReminder(undefined, liveTasks);
      stepsDirty = false;
    } else if (stepsDirty) {
      const renderedDelta = renderCurrentSteps(liveTasks);
      stepsDirty = false;
      if (
        !(
          target.name === "list_steps" &&
          toolResultPlainText(target.result) === renderedDelta
        )
      ) {
        suffix = renderedDelta;
      }
    }

    if (suffix === undefined) return batch;
    const next = batch.slice();
    next[targetIndex] = {
      ...target,
      result: appendToolResultText(target.result, suffix),
    };
    return next;
  };

  // Resolve a stable prompt-cache key: an explicit `runner.sessionId` or
  // `options.sessionId` wins, and any resolved non-empty key is persisted in
  // storage so reopening the same session without repeating `sessionId` reuses
  // the same `prompt_cache_key`.
  const hasRunnerSessionId = options.runner?.sessionId !== undefined;
  let cacheSessionId: string | undefined = hasRunnerSessionId
    ? options.runner?.sessionId
    : options.sessionId !== undefined && options.sessionId.length > 0
      ? options.sessionId
      : undefined;
  const storedCacheId = (await options.storage.getValue(CACHE_SESSION_ID))
    ?.value;
  if (!hasRunnerSessionId && cacheSessionId === undefined) {
    if (typeof storedCacheId === "string" && storedCacheId.length > 0) {
      cacheSessionId = storedCacheId;
    } else {
      cacheSessionId = crypto.randomUUID();
    }
  }
  if (
    cacheSessionId !== undefined &&
    cacheSessionId.length > 0 &&
    storedCacheId !== cacheSessionId
  ) {
    await journaling.writeValues([setValue(CACHE_SESSION_ID, cacheSessionId)]);
  }

  const callerFinalizeToolBatch = options.runner?.finalizeToolBatch;
  const runner = new Runner(kernel, {
    // The caller's runner options come first, so an explicit `systemPrompt` or
    // `sessionId` from the host wins over the assembly below.
    ...options.runner,
    sessionId: cacheSessionId,
    models: options.models,
    // A summary standing in for history becomes text here; without it a session that
    // compacts could never run again (the kernel refuses to invent prompt text).
    ...(options.runner?.toProviderMessages === undefined
      ? { toProviderMessages: convertToLlm }
      : {}),
    journal: journaling,
    ...(compaction === undefined ? {} : { compaction }),
    initialTranscript: transcript,
    finalizeToolBatch: async (batch) => {
      let fromCaller = batch;
      if (callerFinalizeToolBatch !== undefined) {
        try {
          const next = await callerFinalizeToolBatch(
            batch.map((item) => ({ ...item })),
          );
          if (next !== undefined) {
            const byId = new Map(next.map((item) => [item.id, item]));
            fromCaller = batch.map((item) => byId.get(item.id) ?? item);
          }
        } catch {
          fromCaller = batch;
        }
      }
      return finalizeHarnessToolBatch(fromCaller);
    },
    ...(options.runner?.systemPrompt === undefined
      ? {
          systemPrompt: async () => {
            // Sync any mid-session memory changes as an append-only user message
            // so the frozen system-prompt prefix stays byte-identical for caching.
            if (memory !== undefined && lastObservedSnapshot !== undefined) {
              const latestProject = await memory.load(options.memory!.cwd);
              const latestAgent =
                agentMemoryCache === undefined
                  ? undefined
                  : await agentMemoryCache.loadFile(
                      options.memory!.agentMemoryPath!,
                    );
              const latest = buildMemorySnapshot(latestProject, latestAgent);
              const delta = diffMemorySnapshots(lastObservedSnapshot, latest);
              if (delta !== undefined) {
                lastObservedSnapshot = latest;
                runner.adoptTranscript([
                  {
                    role: "user",
                    content: [{ type: "text", text: delta }],
                    timestamp: Date.now(),
                  },
                ]);
              }
            }
            // eslint-disable-next-line ts/no-use-before-define -- only read when a prompt is composed, after the assembly below
            const { state } = await refreshPrompt();
            // eslint-disable-next-line ts/no-use-before-define -- only read when a prompt is composed, after the assembly below
            return composeEtaSystemPrompt(base, state);
          },
        }
      : {}),
  });

  // The prompt: composed per request so the adaptive blocks are current, in the
  // order a provider cache wants (stable first). A caller's own runner prompt
  // overrides the whole thing — the harness supplies a default, not a policy.
  const base = options.baseSystemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  // Resolve project AGENTS.md once at session open so the stable prompt prefix stays
  // immutable across turns (prompt caching). Only built-in harness sessions get this
  // pointer; delegated external runtimes load project instructions natively.
  const projectCwd =
    options.cwd !== undefined && options.cwd.length > 0
      ? options.cwd
      : options.platform?.cwd !== undefined && options.platform.cwd.length > 0
        ? options.platform.cwd
        : undefined;
  const agentsFile =
    options.runner?.delegate === undefined
      ? (options.platform?.agentsFile ??
        (projectCwd === undefined ? undefined : agentsFileOf(projectCwd)))
      : undefined;
  // Step updates are intentionally excluded from `systemPrompt` so mutating the
  // task ledger never invalidates the prefix KV cache ahead of `tools[]` and the
  // transcript. Instead, live `<current_steps>` updates reach the model via
  // append-only `tool_result`s and tail reminders, while the UI view's `tasks`
  // contribution continues to serve live tasks directly from `kernel.tasks`.
  const promptState = async (): Promise<EtaPromptState> => {
    // The platform section: who this agent is here, then where the app's files live.
    // Both describe the deployment rather than the conversation, so it stays stable.
    const platformText = [
      ...(options.agentPrompt === undefined
        ? []
        : [renderAgentBlock(options.agentPrompt)]),
      ...(options.platform === undefined
        ? agentsFile === undefined
          ? []
          : [renderAgentsReference(agentsFile)]
        : [
            renderPlatformBlock({
              ...options.platform,
              agentsFile,
              realm: esm !== undefined,
              // Read when the prompt is composed, so the host's tools (registered after
              // assembly) are counted: the artifact paragraph follows `publish_artifact`.
              tools: kernel.config.read("activeToolNames"),
              ...(options.esm?.mcp === undefined
                ? {}
                : {
                    // Order is not meaningful, but it is part of the provider's prefix.
                    mcpServers: options.esm.mcp
                      .servers()
                      .map((server) => server.name)
                      .sort(),
                  }),
            }),
          ]),
    ]
      .filter((part) => part.length > 0)
      .join("\n\n");
    const persona = renderActivePersona(kernel.persona).text;
    const memoryBlock =
      memory === undefined
        ? await options.memorySource?.()
        : frozenSnapshot?.text;
    // What the view shows the Context panel: the last blocks a generation used, and
    // the size of what memory said. Both are reads of what already happened, so the
    // frame never waits on I/O.
    // eslint-disable-next-line ts/no-use-before-define -- only read when a prompt is composed, after the assembly below
    memoryBox.chars = memoryBlock?.length ?? 0;
    return {
      ...(kernel.goal.current === undefined
        ? {}
        : {
            goal: {
              objective: kernel.goal.current.objective,
              status: kernel.goal.current.status,
            },
          }),
      ...(persona.length === 0 ? {} : { persona }),
      ...(options.skillsSection === undefined ||
      options.skillsSection.length === 0
        ? {}
        : { skills: options.skillsSection }),
      ...(platformText.length === 0 ? {} : { platform: platformText }),
      ...(memoryBlock === undefined || memoryBlock.length === 0
        ? {}
        : {
            memory: memoryBlock,
            ...(memory !== undefined ? { memoryFrozen: true } : {}),
          }),
    };
  };
  // One refresh, two consumers: the runner composes its system prompt from the state
  // this returns, and the view's `prompt` section reads the box the same read leaves
  // behind. The Context panel asks "what will it send?" before the first run as often
  // as "what did it send?" after one, so every composition writes the box — not just
  // the ones a caller asked for. A refresh that a newer one superseded drops its
  // write: a persona switch mid-read must not come back as the card it replaced.
  let promptRevision = 0;
  const refreshPrompt = async (): Promise<{
    state: EtaPromptState;
    sections: EtaPromptSection[];
    stableChars: number;
    adaptiveChars: number;
  }> => {
    const revision = ++promptRevision;
    const state = await promptState();
    const blocks = etaPromptBlockChars(base, state);
    const sections = etaPromptSectionsDetailed(base, state);
    // eslint-disable-next-line ts/no-use-before-define -- only read when a prompt is composed, after the assembly below
    if (revision === promptRevision) promptBox.value = { sections, ...blocks };
    return { state, sections, ...blocks };
  };
  const promptSections = async () => {
    const { sections, stableChars, adaptiveChars } = await refreshPrompt();
    return { sections, stableChars, adaptiveChars };
  };

  // The end of a run is when a stretch of work stops being read: ask what was worth
  // keeping. Off the run's critical path (the boundary does not wait for it) and
  // never fatal — a provider that is down costs a note, not a turn.
  const memoryOptions = options.memory;
  const stopExtraction =
    memoryOptions?.call === undefined || memoryTarget === undefined
      ? undefined
      : kernelOn(kernel.ctx)("turn:run-end", () => {
          void extractMemoryAtRunEnd(
            {
              fs: memoryOptions.fs,
              target: memoryTarget,
              ...(agentMemoryTarget === undefined
                ? {}
                : { agentTarget: agentMemoryTarget }),
              ...(memoryOptions.author === undefined
                ? {}
                : { author: memoryOptions.author }),
              ...(memoryOptions.sessionKind === undefined
                ? {}
                : { sessionKind: memoryOptions.sessionKind }),
              softArchive: memoryOptions.softArchive ?? true,
              call: memoryOptions.call!,
              ...(memoryOptions.minTranscriptChars === undefined
                ? {}
                : { minTranscriptChars: memoryOptions.minTranscriptChars }),
            },
            // The journal is the transcript of record: what a run wrote is what
            // the extraction reads, whether or not the host kept its own copy.
            journaling.transcript(),
            memoryOptions.onExtraction,
          );
        });

  // A request whose *content* the provider refuses fails before the stream
  // starts, and the next request rebuilds the same content: unhandled, the
  // session is wedged until someone repairs the branch by hand. So when a run
  // fails, read the branch again; if the repair changed something, the failure
  // had a cause that can be removed, and the turn gets one more go.
  //
  // A repair that changes nothing means the cause was elsewhere — a 500, a
  // dropped connection, a key — and that failure is reported as it happened.
  // This is not a retry loop: a failed run buys one repair, two in a row is as
  // far as it goes, and the count resets on any run that does not fail.
  const MAX_AUTO_REPAIRS = 2;
  let autoRepairs = 0;
  const stopMediaRepair = kernelOn(kernel.ctx)("turn:run-end", (event) => {
    if (event.status !== "failed") {
      autoRepairs = 0;
      return;
    }
    if (autoRepairs >= MAX_AUTO_REPAIRS) return;
    void (async () => {
      const again = await repairTranscript(
        log,
        imageLimitsFor(kernel.config.get().model),
      );
      if (again === undefined) return;
      autoRepairs += 1;
      options.kernel?.warn?.(
        `[eta-harness] the run failed and the transcript could be repaired, so the turn was retried: ${describeRepair(again)}`,
      );
      // The runner read its messages when the session opened; the repair moved
      // the branch under it, and a run on the stale copy would rebuild exactly
      // the request that was refused.
      runner.setTranscript(log.transcript());
      // Once this run has really finished: a run started from inside its own
      // run-end would be handed the run that is ending (`inFlight`).
      setTimeout(() => {
        void runner.run().catch(() => undefined);
      }, 0);
    })();
  });

  // Capability delta (ESMMODE-IMPL): what the realm's layers gained or lost since
  // the last run goes into that run as a user message — journaled like any other,
  // never in the system prompt. The runner adopts the inbox right after this event.
  const stopDelta =
    esm === undefined
      ? undefined
      : kernelOn(kernel.ctx)("turn:run-start", () => {
          const text = esm.delta();
          if (text !== undefined) kernel.nextRun(text);
        });

  const pump = new RunPump(kernel, runner, options.pump);

  // The view: a container plus every section its owner contributes. Nothing here
  // enumerates the sections the way a struct would — a plugin that wants a panel adds
  // one, and the frame that carries it is the same frame as everything else.
  const streaming = streamingBox(kernel.ctx);
  const promptBox: {
    value?:
      | {
          stableChars: number;
          adaptiveChars: number;
          sections: { name: string; stable: boolean; text: string }[];
        }
      | undefined;
  } = {};
  const memoryBox: { chars?: number } = {};
  const view = new ViewService(servicesCtx, {
    core: () => ({
      session: options.sessionId ?? "",
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      running: runner.running,
      ...(streaming.current() === undefined
        ? {}
        : { streaming: streaming.current() }),
    }),
    ...(options.kernel?.warn === undefined
      ? {}
      : { warn: options.kernel.warn }),
  });
  for (const contribution of builtinViewContributions({
    session: options.sessionId ?? "",
    cwd: options.cwd,
    running: () => runner.running,
    streaming: () => streaming.current(),
    entries: () => journaling.entries(),
    entryVersion: () => journaling.version,
    branch: () => ({
      tipId: log.graph.tipId(),
      compactionEpoch: journaling.compactionEpoch,
    }),
    usage: () => journaling.usage,
    goal: () => kernel.goal.current,
    tasks: () => kernel.tasks.list(),
    personaNames: () => kernel.persona.activeNamesList(),
    config: () => kernel.config.get(),
    queue: () => kernel.inbox.list(),
    tools: () => kernel.tools.list(),
    // The model's own state, not the journal's bookkeeping: the config and the branch tip
    // are values too, and a panel that listed them would be showing plumbing as state.
    stateKeys: () => journaling.valueNames(MODEL_STATE),
    tokensPerSec: () => metrics.tokensPerSec,
    ask: () =>
      ask === undefined
        ? undefined
        : {
            ...(ask.pendingAsks()[0] === undefined
              ? {}
              : { pending: ask.pendingAsks()[0] }),
          },
    // Side threads and subagents are gone from the harness; the sections stay
    // empty until the view drops them.
    sideThread: () => [],
    subagents: () => [],
  })) {
    view.contribute(contribution);
  }
  // The two sections whose sources are async: their owners hand the view what they last
  // read, so a frame never waits on I/O.
  view.contribute({
    name: "prompt",
    project: () => promptBox.value,
    revision: () => signatureOf(promptBox.value ?? null),
  });
  view.contribute({
    name: "memory",
    project: () => ({ chars: memoryBox.chars ?? 0 }),
    revision: () => String(memoryBox.chars ?? -1),
  });

  // The panel is filled before the first generation, not by it: a prompt section that
  // stays empty until the model has run answers "what did it send?" when the person is
  // asking "what will it send?". A persona switch re-reads it the way eta-agent's
  // `applyPersona` refreshed its blocks — the card moved, so the panel moves with it.
  await refreshPrompt();
  const stopPromptRefresh = kernelOn(kernel.ctx)("persona:switched", () => {
    void refreshPrompt();
  });
  // Compaction replaces old tool results with a summary, so mark steps dirty if
  // tasks exist and rebuild the frozen memory snapshot (cache is rebuilt anyway).
  const stopCompactionStepSync = kernelOn(kernel.ctx)(
    "compaction:end",
    (event) => {
      if (event.status !== "completed") return;
      if (kernel.tasks.list().length > 0) {
        stepsDirty = true;
      }
      if (memory !== undefined) {
        void (async () => {
          const refreshedProject = await memory.load(options.memory!.cwd);
          const refreshedAgent =
            agentMemoryCache === undefined
              ? undefined
              : await agentMemoryCache.loadFile(
                  options.memory!.agentMemoryPath!,
                );
          frozenSnapshot = buildMemorySnapshot(
            refreshedProject,
            refreshedAgent,
          );
          lastObservedSnapshot = frozenSnapshot;
          await refreshPrompt();
        })();
      }
    },
  );

  return {
    kernel,
    models: options.models,
    runner,
    log,
    journaling,
    metrics,
    taskReminder,
    pump,
    memory,
    view,
    tools: installedTools.map((tool) => tool.name),
    ask,
    promptSections,
    compaction,
    transcript,
    orphans: log.orphans,
    // A live read, not a copy: a session's configuration changes during its life (the model,
    // the thinking level, the tool set), and a snapshot here is how a caller ends up holding
    // a session's settings from the moment it was opened while believing it holds the truth.
    config: new Proxy({} as KernelConfig, {
      get: (_target, property: string) =>
        kernel.config.get()[property as keyof KernelConfig],
      has: (_target, property: string) => property in kernel.config.get(),
      ownKeys: () => Reflect.ownKeys(kernel.config.get()),
      getOwnPropertyDescriptor: (_target, property: string) =>
        Reflect.getOwnPropertyDescriptor(kernel.config.get(), property),
    }),
    configRestored: storedConfig !== undefined,
    tasks,
    esm,
    stop: () => {
      stopDelta?.();
      esm?.dispose();
      stopMediaRepair();
      stopExtraction?.();
      stopPromptRefresh();
      stopCompactionStepSync();
      for (const off of stopBatchTrackers) off();
      stopGoalEntries();
    },
  };
}

function needsPostCompactionStepSync(
  messages: readonly AgentMessage[],
): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const role = messages[i]?.role;
    if (role === "toolResult") return false;
    if (role === "compactionSummary") return true;
  }
  return false;
}

function isTerminatingToolResult(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as { terminate?: unknown }).terminate === true
  );
}

/** Read the exact plain text of a single-text-block (or string) tool result. */
function toolResultPlainText(result: unknown): string | undefined {
  if (typeof result === "string") return result;
  if (typeof result !== "object" || result === null) return undefined;
  const content = (result as { content?: unknown }).content;
  if (Array.isArray(content) && content.length === 1) {
    const part = content[0] as { type?: unknown; text?: unknown } | undefined;
    if (part?.type === "text" && typeof part.text === "string")
      return part.text;
  }
  return undefined;
}

/** Stringify an unstructured tool result using the same rules as `Runner`. */
function stringifyUnstructuredResult(raw: unknown): string {
  if (typeof raw === "string") return raw;
  try {
    return JSON.stringify(raw) ?? "";
  } catch {
    return String(raw);
  }
}

/**
 * Append a trailing text suffix (e.g. `<current_steps>` or `<system-reminder>`)
 * onto a tool result of any shape while preserving `isError`, `details`,
 * `terminate`, arbitrary business fields, and existing content blocks (including images).
 */
function appendToolResultText(result: unknown, suffix: string): unknown {
  if (typeof result === "string") {
    return result.length > 0 ? `${result}\n\n${suffix}` : suffix;
  }
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    if (
      Array.isArray(record.content) &&
      record.content.length > 0 &&
      record.content.every(
        (part) =>
          typeof part === "object" &&
          part !== null &&
          typeof (part as { type?: unknown }).type === "string",
      )
    ) {
      return {
        ...record,
        content: [...record.content, { type: "text", text: suffix }],
      };
    }
    const serialized = stringifyUnstructuredResult(result);
    return {
      ...(Array.isArray(result) ? {} : record),
      ...(typeof record.isError === "boolean"
        ? { isError: record.isError }
        : {}),
      ...("details" in record && record.details !== undefined
        ? { details: record.details }
        : {}),
      ...("terminate" in record && record.terminate === true
        ? { terminate: true }
        : {}),
      content: [
        {
          type: "text",
          text: serialized.length > 0 ? `${serialized}\n\n${suffix}` : suffix,
        },
      ],
    };
  }
  const serialized = stringifyUnstructuredResult(result);
  return serialized.length > 0 ? `${serialized}\n\n${suffix}` : suffix;
}
