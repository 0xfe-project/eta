import type {
  ArtifactRef,
  MessageStatus,
  MessageView,
  PromptImage,
  RuntimeRelease,
  SendResult,
} from "@eta/client-contracts";
import type { KernelModels, KernelTool } from "@eta/core";
import type { AskObserver, ImageLimits } from "@eta/harness";
import type { ChannelFile } from "@eta/plugin-sdk";
import type { ManagedSession, SessionMeta, SessionsService } from "@eta/server";
import type { SshTransport } from "@eta/ssh";
/**
 * The engine: what a message does.
 *
 * A message names (or implies) the agents it wakes, and each wake is a reply row that is queued,
 * works, and ends. This file is the part that turns rows into runs:
 *
 * - **One session per (agent x conversation)**, made at the agent's first wake in the project's
 *   directory, with the agent's model, persona and instructions, and found again by the
 *   participant row ever after (a restart is a fresh process reading the same rows).
 * - **Serial on a session, parallel across sessions.** A session answers one thing at a time; an
 *   agent in three conversations has three sessions, and a conversation of three agents runs
 *   three at once. The chain key is the participant, because that is the session before it exists.
 * - **The row is the wake.** There is no queue beside the timeline: a reply row that is `queued`
 *   is a wake waiting for its session, `working` one that is running, and a restart fails whatever
 *   was left in flight.
 *
 * It holds the only in-memory state there is: which reply is running on which session (to stop or
 * steer it) and the chains. Everything else is a read of the database.
 */
import type { Database } from "bun:sqlite";
import type { AgentInput, AgentRecord, AgentStore } from "../agents/store";
import type {
  BudgetCheckpoint,
  BudgetScope,
} from "../captain/budget-checkpoint";
import type { MachineRecord, MachineStore } from "../machines/store";
import type { ProjectStore } from "../projects/store";
import type { RoutineCards } from "../routines/cards";
import type { ConversationWatchService } from "../watches/conversation";
import type { AttachmentRecord, AttachmentStore } from "./attachments";
import type { RunUsageSink, SessionHandle, SessionPlace } from "./places";
import type { ConversationPolicies } from "./policy";
import type { ConversationRecord, ConversationStore } from "./store";
import type { Timeline } from "./timeline";
import { homedir } from "node:os";
import {
  captainOutcomeOperationId,
  captainProposalOf,
  groupCoordinationInboundOf,
  groupCoordinationResolutionOf,
  isCaptainOutcome,
  isCaptainReview,
  isExternalRuntime,
} from "@eta/client-contracts";
import { heldFor } from "@eta/client-contracts/routing";
import { kernelOn } from "@eta/core";
import { lastSeq, LinkError, listen } from "@eta/daemon";
import { imageLimitsFor } from "@eta/harness";
import { externalAgentProjectError } from "../agents/bounds";
import { explainRunError, missingModel } from "../agents/model";
import { buildConversationProgressLog } from "../captain/budget-checkpoint";
import { heldIn } from "../session-owner";
import { viewOf as attachmentView } from "./attachments";
import { briefing } from "./briefing";
import { readOutgoing } from "./outgoing";
import { LocalPlace, messageOf } from "./places";
import { resolveNamed, WAKE_BUDGET } from "./routing";
import { conversationTools } from "./tools";

/** What a reply says when the process died under it. */
export const RESTART_TEXT = "The server restarted before this reply finished.";
/** What a reply that was being stopped when the server went says about it. */
export const RESTART_STOP_NOTE =
  "The server restarted while this reply was being stopped, so it was stopped here.";

/**
 * How long a run is given to end once it was told to stop. After that the reply is the user's:
 * it ends as stopped, and whatever the run says later is not written.
 */
const STOP_GRACE_MS = 5_000;

/** One wake, as a feature that wants to act around its run sees it. */
export interface RunInfo {
  conversationId: string;
  agentId: string;
  replyId: string;
  /** The session that runs it. */
  sessionId: string;
  /** The project's directory, when it is on this machine; a project elsewhere has none to read. */
  cwd: string | undefined;
  /** What the agent is told: the briefing. */
  told: string;
  /** The message that woke it. */
  trigger: MessageView;
}

/**
 * What a feature may do around a wake's run (memory is the first). Both are optional, and neither
 * can fail a reply: an error is reported and the run goes on as if the hook had nothing to say.
 */
export interface RunHooks {
  /**
   * The reply's run is starting. Not waited for. Every run that starts ends with `afterRun`
   * (unlike `beforeRun`, a stop that came while that hook asked ends the wake before this one).
   */
  started?: (run: RunInfo) => void;
  /** Words put ahead of the briefing for this run. Waited for, so it must be quick. */
  beforeRun?: (
    run: RunInfo,
  ) => string | undefined | Promise<string | undefined>;
  /**
   * The reply ended `done`, `failed` or `stopped` with this text. Not waited for.
   * `model` is the session's model (`provider:modelId`) when the session can say; a feature that
   * only listens does not need it.
   */
  afterRun?: (
    run: RunInfo & { status: MessageStatus; said: string; model?: string },
  ) => void | Promise<void>;
}

/**
 * Several features' hooks as one. Words from every `beforeRun` go ahead of the briefing, in list
 * order; every `afterRun` is told, and one that fails does not keep the others from hearing it.
 */
export function combineRunHooks(hooks: readonly RunHooks[]): RunHooks {
  return {
    started: (run) => {
      const failed: unknown[] = [];
      for (const hook of hooks) {
        try {
          hook.started?.(run);
        } catch (error) {
          failed.push(error);
        }
      }
      if (failed.length > 0) throw failed[0];
    },
    beforeRun: async (run) => {
      const words = (
        await Promise.all(hooks.map((hook) => hook.beforeRun?.(run)))
      ).filter(
        (text): text is string => text !== undefined && text.trim() !== "",
      );
      return words.length === 0 ? undefined : words.join("\n\n");
    },
    afterRun: async (run) => {
      const settled = await Promise.allSettled(
        hooks.map((hook) => hook.afterRun?.(run)),
      );
      const failed = settled.find((result) => result.status === "rejected");
      if (failed !== undefined) throw failed.reason;
    },
  };
}

export interface EngineOptions {
  runHooks?: RunHooks | undefined;
  /** What a run of this process's sessions on an external runtime used (`places.ts`). */
  runUsage?: RunUsageSink | undefined;
  /**
   * A file an agent sent with `send_file`, to be passed on to the chat the turn came from. Says in
   * a sentence what became of it (sent, or why not), which is the tool's result for the agent.
   */
  channelFile?:
    | ((input: {
        replyId: string;
        conversationId: string;
        /** The message of the conversation the file is attached to. */
        messageId: string;
        file: ChannelFile;
        caption: string;
      }) => Promise<string>)
    | undefined;
  /**
   * A message has become a message of the conversation: it was written and no lane was busy, or it
   * was held and has now reached one. Told for every author (the host decides which it cares
   * about), once per message, and never for a held one while it waits. Not waited for, and it
   * cannot fail the send: an error is reported.
   */
  messaged?: ((message: MessageView) => void | Promise<void>) | undefined;
  /** What an agent's plugins add to the stamp of its sessions: a change reopens them. */
  pluginStamp?: ((agent: AgentRecord) => string) | undefined;
  /** Look at the plugins on disk again; waited for before a session is brought in line. */
  pluginsRead?: (() => Promise<void>) | undefined;
  /** Product state (memory pause, Captain membership) that makes an open session stale. */
  sessionStamp?:
    | ((conversationId: string, agentId: string) => string)
    | undefined;
  /** Static per-adapter guidance injected only into isolated task sessions. */
  taskWorkspacePromptFor?:
    | ((conversationId: string) => string | undefined)
    | undefined;
  /**
   * Where the sessions of a project on a daemon machine live. Without one, such a project's
   * replies fail as unavailable, which is what a host with no link to other machines should say.
   */
  remote?: SessionPlace | undefined;
  db: Database;
  agents: AgentStore;
  machines: MachineStore;
  projects: ProjectStore;
  conversations: ConversationStore;
  /** What each kind of conversation does differently: who a message goes to, what an agent is told. */
  policies: ConversationPolicies;
  timeline: Timeline;
  /** The files people attach to messages. */
  attachments: AttachmentStore;
  /** A way to run a script on a machine other than this one, to put attached files there. */
  shell?: ((machine: MachineRecord) => SshTransport) | undefined;
  /** The model layer, to know whether a session's model takes images; not there until the server is up. */
  models?: (() => KernelModels | undefined) | undefined;
  /** Say that product state moved: these conversations, or all of them. */
  changed: (conversations?: readonly string[] | "all") => void;
  warn: (message: string) => void;
  /** How long a run told to stop has before its reply is stopped without it; 5 seconds. */
  stopGraceMs?: number | undefined;
  /** Shared Captain-gated linear wake-budget checkpoint service. */
  budgetCheckpoint?: BudgetCheckpoint | undefined;
}

/** A reply that is running: which session runs it, to stop it or to join it. */
interface Running {
  replyId: string;
  handle: SessionHandle;
  /** Who runs it and where, for the words a reply that is stopped without its run says. */
  agent: string;
  machine: { id: string; name: string; remote: boolean };
  /** Settles when the run itself has ended, however it ended. */
  ended: Promise<void>;
  /** Stop waiting for the run: its reply is over, whatever the run does. */
  release: () => void;
  /** The end of the wait for a run that was told to stop. */
  deadline?: ReturnType<typeof setTimeout> | undefined;
  /** Artifacts published during this reply, persisted onto `data.artifacts` when finishing. */
  artifacts: ArtifactRef[];
}

export interface GroupCoordinator {
  coordinate: (input: {
    conversationId: string;
    agentId: string;
    reply: MessageView;
    group?: string | undefined;
    agent?: string | undefined;
    request?: string | undefined;
    context?: string | undefined;
    replyTo?: string | undefined;
    message?: string | undefined;
    status?: "resolved" | "declined" | undefined;
    wakeRequester?: boolean | undefined;
  }) => Promise<{ ok: boolean; text: string }>;
  openInboundHint: (conversationId: string) => string | undefined;
  describeOpenRequests: (conversationId: string) => readonly string[];
}

export class Engine {
  readonly #db: Database;
  readonly #agents: AgentStore;
  readonly #machines: MachineStore;
  readonly #projects: ProjectStore;
  readonly #conversations: ConversationStore;
  readonly #policies: ConversationPolicies;
  readonly #timeline: Timeline;
  readonly #attachments: AttachmentStore;
  readonly #shell: EngineOptions["shell"];
  readonly #models: EngineOptions["models"];
  readonly #changed: EngineOptions["changed"];
  readonly #warn: (message: string) => void;
  readonly #hooks: RunHooks;
  readonly #channelFile: EngineOptions["channelFile"];
  readonly #messaged: EngineOptions["messaged"];
  readonly #local: LocalPlace;
  readonly #remote: SessionPlace | undefined;
  readonly #pluginStamp: EngineOptions["pluginStamp"];
  readonly #pluginsRead: EngineOptions["pluginsRead"];
  readonly #sessionStamp: EngineOptions["sessionStamp"];
  readonly #stopGraceMs: number;

  #closing = false;
  /** Replies waiting their turn on a participant's session, by `conversation:agent`. */
  readonly #chains = new Map<string, Promise<unknown>>();
  /** Agent edits and wakes share one settings update at a time on each session. */
  readonly #configuring = new Map<string, Promise<void>>();
  /** Session runtime releases in flight, by `conversation:agent`. */
  readonly #releasing = new Map<string, Promise<void>>();
  /** The reply each participant's session is running right now. */
  readonly #running = new Map<string, Running>();
  /**
   * Runs whose reply was stopped without them, by `conversation:agent`: they may still be going on
   * the session, and the next run there waits for them a moment first.
   */
  readonly #leftover = new Map<string, Promise<void>>();
  /** What each open session was opened with, to know when it has to be opened again. */
  readonly #opened = new Map<string, string>();
  /** What each session made away from its project's machine is told about that, by `conversation:agent`. */
  readonly #away = new Map<string, string>();
  /** Static per-adapter prompt cached for open task sessions, keyed by session key. */
  readonly #taskWorkspacePrompts = new Map<string, string>();
  readonly #taskWorkspacePromptFor: EngineOptions["taskWorkspacePromptFor"];
  #watches: ConversationWatchService | undefined;
  #routineCards: RoutineCards | undefined;
  #coordinator: GroupCoordinator | undefined;
  #budgetCheckpoint: BudgetCheckpoint | undefined;

  constructor(options: EngineOptions) {
    this.#db = options.db;
    this.#agents = options.agents;
    this.#machines = options.machines;
    this.#projects = options.projects;
    this.#conversations = options.conversations;
    this.#policies = options.policies;
    this.#timeline = options.timeline;
    this.#attachments = options.attachments;
    this.#shell = options.shell;
    this.#models = options.models;
    this.#changed = options.changed;
    this.#warn = options.warn;
    this.#hooks = options.runHooks ?? {};
    this.#channelFile = options.channelFile;
    this.#messaged = options.messaged;
    this.#remote = options.remote;
    this.#pluginStamp = options.pluginStamp;
    this.#pluginsRead = options.pluginsRead;
    this.#sessionStamp = options.sessionStamp;
    this.#taskWorkspacePromptFor = options.taskWorkspacePromptFor;
    this.#stopGraceMs = options.stopGraceMs ?? STOP_GRACE_MS;
    this.#budgetCheckpoint = options.budgetCheckpoint;
    options.remote?.onLost?.((machineId, reason) =>
      this.#machineLost(machineId, reason),
    );
    this.#local = new LocalPlace({
      opened: this.#opened,
      warn: options.warn,
      usage: options.runUsage,
    });
  }

  /** The session host this engine runs on; set when the conversations plugin is applied. */
  attach(sessions: SessionsService): void {
    this.#local.attach(sessions);
    this.#closing = false;
  }

  /** Attach the host's conversation watch service for non-blocking `wait_for` tools. */
  setWatches(watches: ConversationWatchService): void {
    this.#watches = watches;
  }

  /** Attach the shared Captain-gated linear wake-budget checkpoint service. */
  setBudgetCheckpoint(budgetCheckpoint: BudgetCheckpoint): void {
    this.#budgetCheckpoint = budgetCheckpoint;
  }

  /** Whether conversation watches (`wait_for`, `list_watches`, `cancel_watch`) are active. */
  hasWatches(): boolean {
    return this.#watches !== undefined;
  }

  /** Attach dual-mode cross-group coordinator for `coordinate_group`. */
  setGroupCoordinator(coordinator: GroupCoordinator): void {
    this.#coordinator = coordinator;
  }

  /** Whether `coordinate_group` is mounted for this session (group non-Captain members only). */
  canCoordinateGroup(conversationId: string, agentId: string): boolean {
    if (this.#coordinator === undefined) return false;
    if (this.#conversations.get(conversationId)?.kind !== "group") return false;
    return this.#agents.get(agentId)?.systemRole !== "captain";
  }

  /** The currently running reply row for `(conversationId, agentId)`, if any. */
  activeReplyMessage(
    conversationId: string,
    agentId: string,
  ): MessageView | undefined {
    const running = this.#running.get(keyOf(conversationId, agentId));
    return running === undefined
      ? undefined
      : this.#timeline.get(running.replyId);
  }

  /** Execute a `coordinate_group` request or reply from an active group member turn. */
  async coordinateGroup(input: {
    conversationId: string;
    agentId: string;
    group?: string | undefined;
    agent?: string | undefined;
    request?: string | undefined;
    context?: string | undefined;
    replyTo?: string | undefined;
    message?: string | undefined;
    status?: "resolved" | "declined" | undefined;
    wakeRequester?: boolean | undefined;
  }): Promise<{ ok: boolean; text: string }> {
    const coordinator = this.#coordinator;
    if (coordinator === undefined)
      return {
        ok: false,
        text: "Cross-group coordination is not available on this host. Ask the user directly in this group or via ask_user.",
      };
    const conversation = this.#conversations.get(input.conversationId);
    if (conversation === undefined || conversation.kind !== "group")
      return {
        ok: false,
        text: "coordinate_group is only available inside group conversations.",
      };
    if (conversation.archived)
      return {
        ok: false,
        text: "This group is archived and cannot coordinate with other groups.",
      };
    if (this.#agents.get(input.agentId)?.systemRole === "captain")
      return {
        ok: false,
        text: "Captain cannot call coordinate_group.",
      };
    const reply = this.activeReplyMessage(input.conversationId, input.agentId);
    if (reply === undefined)
      return {
        ok: false,
        text: "You can only call coordinate_group while you are answering a message.",
      };
    return await coordinator.coordinate({
      ...input,
      reply,
    });
  }

  /** The conversation watch service, when attached. */
  watches(): ConversationWatchService | undefined {
    return this.#watches;
  }

  /** Attach the host's routine confirmation card service for `draft_routine` / `edit_draft_routine`. */
  setRoutineCards(cards: RoutineCards): void {
    this.#routineCards = cards;
  }

  /** The routine confirmation card service, when attached. */
  routineCards(): RoutineCards | undefined {
    return this.#routineCards;
  }

  /**
   * Stop taking wakes and let the ones in flight go: runs are aborted, and whatever has not
   * ended becomes a failure that says why. Resolves when nothing of this engine is running.
   */
  async detach(): Promise<void> {
    this.#closing = true;
    for (const running of this.#running.values()) {
      clearTimeout(running.deadline);
      running.handle.abort();
    }
    await Promise.allSettled([
      ...this.#chains.values(),
      ...this.#releasing.values(),
    ]);
    this.#local.detach();
  }

  /* ---------------------------------------------------------------- hooks */

  /**
   * Who the agent is in this conversation and what it was told to be — the platform section of its
   * system prompt; the harness's base prompt stays as it is. Read when the session opens, so a
   * change to the agent reaches a session the next time it is opened (see `#syncSession`).
   */
  readonly agentPromptFor = (meta: SessionMeta): string | undefined => {
    if (meta.agentId === undefined) return undefined;
    const agent = this.#agents.get(meta.agentId);
    if (agent === undefined) return undefined;
    const held = heldIn(meta.conversationId);
    const away =
      meta.conversationId === undefined
        ? undefined
        : this.#away.get(keyOf(meta.conversationId, meta.agentId));
    const workspacePrompt =
      held === "task" && meta.conversationId !== undefined
        ? (this.#taskWorkspacePrompts.get(meta.conversationId) ??
          this.#taskWorkspacePromptFor?.(meta.conversationId))
        : undefined;
    this.#opened.set(
      meta.id,
      this.#stamp(agent, away, meta.conversationId, workspacePrompt),
    );
    return withAway(
      withWorkspacePrompt(agentPromptOf(agent, held), workspacePrompt),
      away,
    );
  };

  /** What a session's prompt, persona and plugins were read from. */
  #stamp(
    agent: AgentRecord,
    away?: string,
    conversationId?: string,
    workspacePrompt?: string,
  ): string {
    return `${stampOf(agent)}${this.#pluginStamp?.(agent) ?? ""}${away ?? ""}${workspacePrompt ?? ""}${
      conversationId === undefined || this.#sessionStamp === undefined
        ? ""
        : this.#sessionStamp(conversationId, agent.id)
    }`;
  }

  /**
   * The machine an agent's sessions in a project are made on: external runtimes use only their
   * pinned machine and never fall back to the project's; built-in `"eta"` agents use their pinned
   * machine when set, else the project's.
   */
  machineFor(
    agent: AgentRecord,
    projectMachineId: string,
  ): MachineRecord | undefined {
    if (isExternalRuntime(agent.runtime)) {
      return agent.machineId === null
        ? undefined
        : this.#machines.get(agent.machineId);
    }
    const pinned =
      agent.machineId === null
        ? undefined
        : this.#machines.get(agent.machineId);
    return pinned ?? this.#machines.get(projectMachineId);
  }

  /**
   * What a session made on another machine than its project's is told about that (the platform
   * section, never the transcript), by `conversation:agent`; read when the session opens.
   */
  #setAway(
    conversationId: string,
    agentId: string,
    away: string | undefined,
  ): void {
    const key = keyOf(conversationId, agentId);
    if (away === undefined) this.#away.delete(key);
    else this.#away.set(key, away);
  }

  /** The tools an agent's session has beyond the harness's: reaching the other members. */
  readonly sessionTools = (input: { meta: SessionMeta }): KernelTool[] => {
    const { agentId, conversationId } = input.meta;
    if (agentId === undefined || conversationId === undefined) return [];
    // A task's or a routine run's session is held in no conversation: it has no members to reach.
    if (heldIn(conversationId) !== "conversation") return [];
    return conversationTools(this, conversationId, agentId);
  };

  /**
   * A run on a member's session that no reply started: the runtime began a turn of its own (Claude
   * Code answering a background task's notification, after the reply that started the task
   * ended). It is said in the conversation like any reply, in a row of its own that works while
   * the run does, and that a message can join or the user can stop.
   *
   * Only a session on an external runtime: an eta session's runs are all started by somebody.
   */
  readonly sessionAttach = (input: ManagedSession): Promise<void> => {
    const { agentId, conversationId, runtime } = input.meta;
    if (
      agentId === undefined ||
      conversationId === undefined ||
      heldIn(conversationId) !== "conversation"
    )
      return Promise.resolve();
    if (input.session.kernel.tools?.get("wait_external") === undefined) {
      const pinned = input.session.kernel.config.read("activeToolNames");
      if (pinned.includes("wait_external")) {
        input.session.kernel.config.update({
          activeToolNames: pinned.filter((name) => name !== "wait_external"),
        });
      }
    }
    if (runtime === undefined) return Promise.resolve();
    kernelOn(input.session.kernel.ctx)("turn:run-start", () => {
      // A reply of the engine's is running on it (or its process is being released): skip unprompted capture.
      const key = keyOf(conversationId, agentId);
      if (this.#closing || this.#running.has(key) || this.#releasing.has(key))
        return;
      this.#unprompted(input, conversationId, agentId);
    });
    return Promise.resolve();
  };

  /**
   * The row of a run no reply started. It is written at the run's first turn, not its start: a
   * runtime can open a turn that says and does nothing (two notifications answered in the second
   * of two turns), and that is no reply. A run that fails before saying anything still gets one.
   */
  #unprompted(
    managed: ManagedSession,
    conversationId: string,
    agentId: string,
  ): void {
    if (this.#conversations.participant(conversationId, agentId) === undefined)
      return;
    const handle = this.#local.handleOf(managed);
    if (handle === undefined) return;
    const key = keyOf(conversationId, agentId);
    const on = kernelOn(managed.session.kernel.ctx);
    // The run has started: what it writes comes after what the journal holds now.
    const data = {
      runFrom: lastSeq(managed),
      unprompted: true,
      ...(handle.canCreateTask &&
      this.#conversations.get(conversationId)?.kind === "group"
        ? { taskHandoff: "available" }
        : {}),
    };
    const heard = listen(managed);
    let row: MessageView | undefined;
    const write = (
      status: "working" | "failed",
      text = "",
    ): MessageView | undefined => {
      try {
        return this.#timeline.append({
          conversationId,
          kind: "message",
          author: "agent",
          agentId,
          status,
          text,
          data: status === "failed" ? { ...data, code: "run_failed" } : data,
        });
      } catch (error) {
        this.#warn(
          `[eta] a run ${agentId} began on its own in ${conversationId} has no row: ${messageOf(error)}`,
        );
        return undefined;
      }
    };
    let runEnded!: () => void;
    const over = new Promise<void>((resolve) => (runEnded = resolve));
    const offStart = on("turn:start", () => {
      offStart();
      // A reply of the engine's took the session meanwhile (or its process is being released).
      if (this.#running.has(key) || this.#releasing.has(key)) return;
      row = write("working");
      if (row === undefined) return;
      const machine = this.#machines.primary();
      this.#running.set(key, {
        replyId: row.id,
        handle,
        agent: this.#agents.get(agentId)?.name ?? "The agent",
        machine: {
          id: machine?.id ?? "",
          name: machine?.name ?? "",
          remote: false,
        },
        ended: over,
        // Nothing waits for this run: the end below finds its row already over.
        release: () => undefined,
        artifacts: [],
      });
      this.#changed([conversationId]);
    });
    const offEnd = on("turn:run-end", ({ status, error }) => {
      offStart();
      offEnd();
      heard.stop();
      runEnded();
      if (row === undefined) {
        if (status === "failed" && !this.#running.has(key)) {
          write("failed", error ?? "The run failed.");
          this.#changed([conversationId]);
        }
        return;
      }
      const mine = this.#running.get(key);
      const published = mine?.replyId === row.id ? mine.artifacts : [];
      if (mine?.replyId === row.id) {
        clearTimeout(mine.deadline);
        this.#running.delete(key);
      }
      const said = heard.said(status);
      const ended = {
        ...row.data,
        ...(said.activity.length === 0 ? {} : { activity: said.activity }),
        ...(published.length === 0 ? {} : { artifacts: published }),
      };
      this.#timeline.finish(
        row.id,
        status === "failed"
          ? {
              status: "failed",
              text: error ?? "The run failed.",
              thinking: said.thinking,
              data: { ...ended, code: "run_failed" },
            }
          : {
              status: status === "aborted" ? "stopped" : "done",
              text: said.text,
              thinking: said.thinking,
              data: ended,
            },
      );
      this.#changed([conversationId]);
    });
  }

  /** Record an artifact published during the agent's active chat reply in `conversationId`. */
  artifactPublished(
    conversationId: string,
    agentId: string,
    artifact: { artifactId: string; title: string; version: number },
  ): void {
    const running = this.#running.get(keyOf(conversationId, agentId));
    if (running === undefined) return;
    if (
      running.artifacts.some(
        (entry) =>
          entry.artifactId === artifact.artifactId &&
          entry.version === artifact.version,
      )
    )
      return;
    running.artifacts.push({
      id: `${running.replyId}:artifact:${artifact.artifactId}:${artifact.version}`,
      artifactId: artifact.artifactId,
      title: artifact.title,
      version: artifact.version,
    });
  }

  /** A session's question turns its reply into one that waits for the user, and back. */
  readonly askObserve = (meta: SessionMeta): AskObserver | undefined => {
    const { agentId, conversationId } = meta;
    if (agentId === undefined || conversationId === undefined) return undefined;
    return (action) => {
      const running = this.#running.get(keyOf(conversationId, agentId));
      if (running === undefined) return;
      const row =
        action === "asked"
          ? this.#timeline.transition(
              running.replyId,
              ["working"],
              "waiting_for_input",
            )
          : this.#timeline.transition(
              running.replyId,
              ["waiting_for_input"],
              "working",
            );
      if (row !== undefined) this.#changed([conversationId]);
    };
  };

  /**
   * The task's session, on the machine and in the directory the task works in: the one this run
   * continues, or a new one made the way a conversation's session is made (the agent's model,
   * persona, instructions, skills, MCP servers and memory) and nothing of what that
   * session remembers: no history, no participant row. Where it lives is the machine's: this
   * process, or a daemon over the link.
   *
   * `key` is what the session is held in and `existing` the session to carry on in
   * (`session-owner.ts`): a run that continues another one passes the key that session was made
   * with, since that is what the machine holding it files its journal, prompt and tools under.
   */
  async openRunSession(input: {
    key: string;
    /** The session to carry on in; null opens a new one. */
    existing: string | null;
    title: string;
    agent: AgentRecord;
    machine: MachineRecord;
    cwd: string;
    /** The session was made: record it before anything else can fail. */
    created: (sessionId: string) => void;
    /** The machine the task's project is on, when the session is made on another one. */
    awayFrom?: MachineRecord | undefined;
    /** Static per-adapter guidance injected only into this task session. */
    workspacePrompt?: string | undefined;
  }): Promise<SessionHandle> {
    if (
      isExternalRuntime(input.agent.runtime) &&
      (input.agent.machineId === null ||
        input.machine.id !== input.agent.machineId)
    )
      throw new Error(
        `${input.agent.name} runs on ${input.agent.runtime} and may only run on its pinned machine`,
      );
    const unset = missingModel(input.agent);
    if (unset !== undefined) throw new Error(unset);
    const place = this.#placeOf(input.machine);
    if (place === undefined)
      throw new Error(`Sessions cannot run on ${input.machine.name} yet.`);
    const away =
      input.awayFrom === undefined
        ? undefined
        : awayNote(input.machine.name, input.awayFrom.name, true);
    this.#setAway(input.key, input.agent.id, away);
    const held = heldIn(input.key);
    const workspacePrompt = held === "task" ? input.workspacePrompt : undefined;
    if (workspacePrompt === undefined)
      this.#taskWorkspacePrompts.delete(input.key);
    else this.#taskWorkspacePrompts.set(input.key, workspacePrompt);
    await this.#pluginsRead?.();
    return await place.ensure({
      conversation: { id: input.key, name: input.title },
      agent: input.agent,
      machine: input.machine,
      cwd: input.cwd,
      existing: input.existing,
      prompt: withAway(
        withWorkspacePrompt(agentPromptOf(input.agent, held), workspacePrompt),
        away,
      ),
      stamp: this.#stamp(input.agent, away, input.key, workspacePrompt),
      created: input.created,
    });
  }

  /**
   * Let a session's idle runtime process go where it lives (`SessionPlace.release`): a task's run
   * that parked on an external wait does not hold a Claude Code or an ACP agent up while it waits.
   * The session stays, and `openRunSession` with it as `existing` resumes it.
   */
  async releaseSession(
    sessionId: string,
    machine: MachineRecord,
  ): Promise<RuntimeRelease> {
    const place = this.#placeOf(machine);
    if (place === undefined)
      throw new Error(`Sessions cannot run on ${machine.name}.`);
    return await place.release(sessionId, machine);
  }

  #placeOf(machine: MachineRecord): SessionPlace | undefined {
    return machine.kind === "primary"
      ? this.#local
      : machine.kind === "daemon"
        ? this.#remote
        : undefined;
  }

  /* ---------------------------------------------------------------- send */

  /**
   * The user says something. The row is written and the wakes are queued before this returns;
   * the runs happen after it. A `steer` joins an agent that is already answering instead of
   * starting a second reply, and a retry with the same `clientId` is the same message.
   */
  /**
   * Take back a held message. False when it is no longer waiting: a lane took it, and it is a
   * message of the conversation now — recalling then would be deleting what was already said.
   */
  recall(conversationId: string, messageId: string): boolean {
    this.#requireConversation(conversationId);
    const recalled = this.#db.transaction(() => {
      if (!this.#timeline.recall(conversationId, messageId)) return false;
      this.#attachments.unclaim({ conversationId }, messageId);
      return true;
    })();
    if (recalled) this.#changed([conversationId]);
    return recalled;
  }

  async send(input: {
    conversationId: string;
    text: string;
    /**
     * Only the host may write a Captain or system row; the public conversations.send action
     * never sets either.
     */
    author?: "user" | "captain" | "system" | undefined;
    /** The Captain agent id when `author` is Captain. */
    agentId?: string | undefined;
    /** The discussion root. Captain assignments keep their own root for an independent budget. */
    rootMessageId?: string | undefined;
    /**
     * A host hook after the message and its reply rows are written, but before any reply is
     * scheduled. Captain uses this to persist assignment provenance before a fast target can run.
     */
    dispatched?:
      | ((input: {
          message: MessageView;
          replies: readonly MessageView[];
        }) => void)
      | undefined;
    /**
     * Where the sender folded pastes inside `text` (`ConversationArgs["send"]["blocks"]`). Not
     * looked at: written verbatim into the row's `data.blocks`, for renderers. The prompt the
     * agents read is `text` alone, with the blocks in it as the plain text they stand for.
     */
    blocks?: readonly (readonly [number, number])[] | undefined;
    /**
     * Host-only marks merged into the row's `data`, for renderers (e.g. `captainOutcome`). The
     * public conversations.send action never sets it, and it never reaches the prompt.
     */
    data?: Readonly<Record<string, unknown>> | undefined;
    mentions: readonly string[];
    mode: "queue" | "steer";
    /**
     * A non-held message or card whose turns this one is put into (`ConversationArgs["send"]["into"]`):
     * it goes to every agent answering that target right now, whatever `mentions` and `mode` say,
     * and is recorded as `data.into`. With nobody answering it any more, it is sent as `mentions`
     * and `mode: "queue"` would have it, without the mark.
     */
    into?: string | undefined;
    clientId?: string | undefined;
    /** Ids of files uploaded to this conversation (`AttachmentStore.receive`). */
    attachments?: readonly string[] | undefined;
  }): Promise<SendResult> {
    const conversation = this.#requireConversation(input.conversationId);
    let into: string | undefined;
    let { mentions, mode } = input;
    if (input.into !== undefined) {
      const target = this.#timeline.get(input.into);
      if (
        target === undefined ||
        target.conversationId !== conversation.id ||
        target.data.held !== undefined
      )
        throw new Error(`no message ${input.into} in this conversation`);
      const answering = this.answering(conversation.id, target.id);
      if (answering.length > 0) {
        into = target.id;
        mentions = answering;
        mode = "steer";
      } else mode = "queue";
    }
    const text = input.text.trim();
    if (text === "" && (input.attachments?.length ?? 0) === 0)
      throw new Error("conversations.send needs text (or an attachment)");
    if (input.clientId !== undefined) {
      if (input.clientId === "" || input.clientId.length > 128)
        throw new Error("clientId must be 1 to 128 characters");
      const earlier = this.#timeline.findByClientId(
        conversation.id,
        input.clientId,
      );
      if (earlier !== undefined) {
        if (
          earlier.conversationId !== conversation.id ||
          earlier.author !== (input.author ?? "user")
        )
          throw new Error(`clientId ${input.clientId} is taken`);
        return this.#sent(earlier);
      }
    }

    const id = input.clientId ?? crypto.randomUUID();
    const files = this.#attachments.check(
      { conversationId: conversation.id },
      input.attachments ?? [],
    );
    const planned: { agentId: string; join: boolean }[] = [];
    const replies: MessageView[] = [];
    let message!: MessageView;
    let nobody = false;
    this.#db.transaction(() => {
      const routing = this.#policies.of(conversation.kind).route({
        members: this.#conversations
          .participants(conversation.id)
          .map((participant) => participant.agentId),
        mentions,
        steward: conversation.stewardId,
      });
      nobody = routing.targets.length === 0;
      for (const agentId of routing.targets) {
        planned.push({
          agentId,
          join: mode === "steer" && this.#joinable(conversation.id, agentId),
        });
      }
      // A plain steer (`/steer`, the TUI's Tab) is drawn where an Insert is: in the message whose
      // turns it joins.
      if (into === undefined && (input.author ?? "user") === "user")
        into = this.#insertTarget(
          conversation.id,
          planned.filter((p) => p.join).map((p) => p.agentId),
        );
      /*
       * A message nobody can take yet is not a message of the conversation yet: every target still
       * has a reply of its own in flight, so nothing would read it until one of them finished. It
       * is written as `queued` — the same status a reply waits in — and the lane that picks it up
       * turns it into a message. Sending two in a row while the first is unanswered used to put
       * both in the transcript and leave the second one unrecallable.
       */
      // The client tells it the same way as it sends (`heldFor`), and shows the message queued.
      const held =
        heldFor(
          routing.targets,
          (agentId) =>
            !planned.some(
              (target) => target.agentId === agentId && target.join,
            ) && this.#chains.has(keyOf(conversation.id, agentId)),
        ).length > 0;
      message = this.#timeline.append({
        id,
        conversationId: conversation.id,
        kind: "message",
        author: input.author ?? "user",
        agentId: input.agentId,
        text,
        mentions: routing.named,
        rootMessageId: input.rootMessageId ?? id,
        data: {
          ...input.data,
          // Held: written, but not a message of the conversation yet — see `held` above. `status`
          // is left alone on purpose: `queued` means "a reply waiting to run", and every in-flight
          // query in the store would pick a user row up as one.
          ...(held ? { held: true } : {}),
          woke: planned.filter((p) => !p.join).map((p) => p.agentId),
          joined: planned.filter((p) => p.join).map((p) => p.agentId),
          ...(into === undefined ? {} : { into }),
          // Where the sender's folded pastes sit in `text`, kept as sent (see `send`'s input).
          ...(input.blocks && input.blocks.length > 0
            ? { blocks: input.blocks }
            : {}),
          ...(files.length === 0
            ? {}
            : { attachments: files.map(attachmentView) }),
        },
      });
      this.#attachments.claim(
        files.map((file) => file.id),
        id,
      );
      for (const target of planned) {
        if (!target.join)
          replies.push(
            this.#timeline.queueReply(conversation.id, target.agentId, message),
          );
      }
    })();

    const joined: string[] = [];
    for (const target of planned) {
      if (!target.join) continue;
      try {
        await this.#join(conversation, target.agentId, message);
        joined.push(target.agentId);
      } catch (error) {
        // It could not join (the turn ended under it, the session would not take it): answer it
        // as a reply of its own instead, so the words are not lost.
        this.#warn(`[eta] could not steer ${target.agentId}: ${String(error)}`);
        replies.push(
          this.#timeline.queueReply(conversation.id, target.agentId, message),
        );
      }
    }
    if (joined.length !== planned.filter((p) => p.join).length) {
      // Joined by some, it stays in the message it was put into and the replies of the rest come
      // after it. Joined by none, it is not part of that message any more:
      // it reads as its own message, with its replies under it.
      const { into: _into, ...rest } = message.data;
      this.#timeline.setData(message.id, {
        ...(joined.length > 0 ? message.data : rest),
        woke: replies.map((reply) => reply.agentId),
        joined,
      });
    }
    input.dispatched?.({
      message: this.#timeline.get(message.id)!,
      replies: [...replies],
    });
    for (const reply of replies)
      this.#schedule(conversation.id, reply.agentId!, reply.id);

    // A held message is told when a lane takes it (`#execute`), not now.
    if ((input.author ?? "user") === "user") {
      this.#budgetCheckpoint?.resetConversation(conversation.id);
    }
    const written = this.#timeline.get(message.id)!;
    if (written.data.held === undefined) this.#tellMessaged(written);
    this.#changed([conversation.id]);
    return {
      message: this.#timeline.get(message.id)!,
      replies: replies.map((reply) => this.#timeline.get(reply.id)!),
      joined,
      nobody,
    };
  }

  /**
   * The agents answering a message or card right now, with a turn that can be steered: their reply
   * in flight answers `targetId` directly, through an @mention chain or `data.into` chain, through
   * a proposal's `captainOutcome` row, or directly as the reply row itself, in wake order.
   */
  answering(conversationId: string, targetId: string): string[] {
    const target = this.#timeline.get(targetId);
    if (
      target === undefined ||
      target.conversationId !== conversationId ||
      target.data.held !== undefined
    )
      return [];
    const targetProposalOpId = captainProposalOf(target)?.operationId;
    const seen = new Set<string>();
    const agents: string[] = [];
    for (const reply of this.#timeline.active(conversationId)) {
      if (
        reply.agentId === null ||
        seen.has(reply.agentId) ||
        this.#running.get(keyOf(conversationId, reply.agentId))?.replyId !==
          reply.id ||
        !this.#joinable(conversationId, reply.agentId)
      )
        continue;
      const directOrRoot =
        reply.replyToId === target.id ||
        reply.rootMessageId === target.id ||
        this.#followInto(
          reply.rootMessageId === null
            ? undefined
            : this.#timeline.get(reply.rootMessageId),
        )?.id === target.id;
      const directReply = reply.id === target.id;
      let proposalOutcome = false;
      if (targetProposalOpId !== undefined) {
        const trigger =
          reply.replyToId === null
            ? undefined
            : this.#timeline.get(reply.replyToId);
        const root =
          reply.rootMessageId === null
            ? undefined
            : this.#timeline.get(reply.rootMessageId);
        proposalOutcome =
          (trigger !== undefined &&
            captainOutcomeOperationId(trigger) === targetProposalOpId) ||
          (root !== undefined &&
            captainOutcomeOperationId(root) === targetProposalOpId);
      }
      if (!directOrRoot && !directReply && !proposalOutcome) continue;
      seen.add(reply.agentId);
      agents.push(reply.agentId);
    }
    return agents;
  }

  #followInto(row: MessageView | undefined): MessageView | undefined {
    let cur = row;
    for (let hops = 0; hops < 4 && typeof cur?.data.into === "string"; hops++) {
      const next = this.#timeline.get(cur.data.into);
      if (next === undefined || next.id === cur.id) break;
      cur = next;
    }
    return cur;
  }

  /**
   * The visible anchor a steer into `agentIds`' turns is drawn in (`data.into`), as an Insert from
   * that row's popover is: the visible user message, `<captain-review>` card, or `captain_proposal`
   * card each turn answers (falling back to the reply row itself when no visible prompt exists).
   * A root that was itself drawn in another row stands for that one. Turns answering different
   * anchors put it in the latest of them: the one nearest where it was written, so it does not jump
   * up the transcript (or out of the loaded part of it).
   */
  #insertTarget(
    conversationId: string,
    agentIds: readonly string[],
  ): string | undefined {
    let target: MessageView | undefined;
    for (const agentId of agentIds) {
      const running = this.#running.get(keyOf(conversationId, agentId));
      const reply =
        running === undefined ? undefined : this.#timeline.get(running.replyId);
      if (reply === undefined || reply.conversationId !== conversationId)
        continue;
      const root = this.#followInto(
        reply.rootMessageId == null
          ? undefined
          : this.#timeline.get(reply.rootMessageId),
      );
      let anchor: MessageView = reply;
      if (
        root !== undefined &&
        root.conversationId === conversationId &&
        root.data.held === undefined
      ) {
        if (
          root.author === "user" ||
          isCaptainReview(root) ||
          captainProposalOf(root) !== undefined
        )
          anchor = root;
        else if (isCaptainOutcome(root)) {
          const opId = captainOutcomeOperationId(root);
          const proposal =
            opId === undefined
              ? undefined
              : this.#timeline.proposalRowOf(conversationId, opId);
          anchor = proposal ?? reply;
        }
      }
      if (target === undefined || anchor.seq > target.seq) target = anchor;
    }
    return target?.id;
  }

  activeReply(conversationId: string, agentId: string) {
    return this.#running.get(keyOf(conversationId, agentId))?.replyId;
  }

  /** A private steer, never a group message. A refusal must not enqueue a new turn. */
  async moveToTask(conversationId: string, replyId: string): Promise<void> {
    const group = this.#requireConversation(conversationId);
    const reply = this.#timeline.get(replyId);
    if (
      group.kind !== "group" ||
      group.archived ||
      reply?.conversationId !== conversationId ||
      reply.author !== "agent" ||
      !reply.agentId ||
      reply.status !== "working" ||
      this.#closing
    )
      throw new Error("This group reply is no longer available for handoff.");
    const running = this.#running.get(keyOf(conversationId, reply.agentId));
    if (
      running?.replyId !== replyId ||
      !running.handle.running ||
      !running.handle.canCreateTask ||
      reply.data.taskHandoff !== "available"
    )
      throw new Error("This reply cannot start another handoff.");

    // Claim before the first await. Other clients and reloaded timelines see the same claim.
    this.#timeline.setData(replyId, { ...reply.data, taskHandoff: "pending" });
    this.#changed([conversationId]);
    try {
      await running.handle.steer(handoffPrompt(replyId), undefined, true);
    } catch (error) {
      const current = this.#timeline.get(replyId);
      if (current?.data.taskHandoff === "pending") {
        this.#timeline.setData(replyId, {
          ...current.data,
          taskHandoff: "available",
        });
        this.#changed([conversationId]);
      }
      throw error;
    }
  }

  /** Whether there is a turn to steer: the member's reply is running, and is not being stopped. */
  #joinable(conversationId: string, agentId: string): boolean {
    const running = this.#running.get(keyOf(conversationId, agentId));
    return (
      running !== undefined &&
      running.handle.running &&
      this.#timeline.get(running.replyId)?.status !== "stopping"
    );
  }

  /** What a send did, read back from the rows it wrote: a retried send answers the same. */
  #sent(message: MessageView): SendResult {
    const replies = this.#timeline.repliesTo(message.id);
    const joined = Array.isArray(message.data.joined)
      ? (message.data.joined as string[])
      : [];
    return {
      message,
      replies,
      joined,
      nobody: replies.length === 0 && joined.length === 0,
    };
  }

  /**
   * Put a message into the turn an agent is already running. It is told what it has not seen, like
   * any wake, and the words arrive at the turn's next boundary.
   */
  async #join(
    conversation: ConversationRecord,
    agentId: string,
    message: MessageView,
  ): Promise<void> {
    const participant = this.#conversations.participant(
      conversation.id,
      agentId,
    );
    const running = this.#running.get(keyOf(conversation.id, agentId));
    if (running === undefined || participant?.sessionId == null)
      throw new Error("no session to join");
    const held = this.#conversations.ofSession(participant.sessionId);
    const machine =
      held === undefined ? undefined : this.#machines.get(held.machineId);
    if (machine === undefined) throw new Error("no session to join");
    const told = await this.#briefingFor(
      conversation,
      participant,
      message,
      running.handle,
      machine,
    );
    // The briefing waits (on files, on the model), and the turn may end meanwhile. A steer into a
    // session with no turn would start a run nobody waits for, so its answer would reach no
    // reply. Whether there is a turn is the session's machine's to say (a daemon's turn can end
    // while the word of it is still on the link), so the steer is sent as one that only a run in
    // flight takes; a refusal throws, and the caller gives the message a reply of its own.
    await running.handle.steer(told.text, told.images);
    this.#conversations.setSeen(conversation.id, agentId, told.seen);
  }

  /* ---------------------------------------------------------------- mention */

  /**
   * An agent names other members from inside its reply. It costs one of the five wakes its user
   * message may start; the answer is what the agent reads back as the tool's result.
   */
  mention(input: {
    conversationId: string;
    agentId: string;
    names: readonly string[];
    text: string;
  }): { ok: boolean; text: string } {
    const running = this.#running.get(
      keyOf(input.conversationId, input.agentId),
    );
    const reply =
      running === undefined ? undefined : this.#timeline.get(running.replyId);
    if (reply?.rootMessageId == null) {
      return {
        ok: false,
        text: "You can only mention other members while you are answering a message.",
      };
    }
    const members = this.#conversations
      .participants(input.conversationId)
      .flatMap((participant) => {
        const agent = this.#agents.get(participant.agentId);
        return agent === undefined
          ? []
          : [{ id: agent.id, name: agent.name, systemRole: agent.systemRole }];
      });
    const { ids, unknown } = resolveNamed(input.names, members, input.agentId);
    if (ids.length === 0) {
      const others = members
        .filter((member) => member.id !== input.agentId)
        .map((member) => member.name);
      return {
        ok: false,
        text:
          `Nobody was woken: ${unknown.join(", ") || "no one"} is not another member of this conversation. ` +
          `The other members are: ${others.join(", ") || "(none)"}.`,
      };
    }

    const root = reply.rootMessageId;
    const names = ids.map((id) => nameIn(members, id)).join(", ");
    const unheard =
      unknown.length === 0 ? "" : ` (${unknown.join(", ")} is not a member.)`;
    const conversation = this.#conversations.get(input.conversationId);
    const userSeq = this.#timeline.lastUserSeq(input.conversationId);
    const scope: BudgetScope = {
      kind: "conversation_mention",
      scopeId: `${input.conversationId}:${root}`,
      base: WAKE_BUDGET,
      label: `Conversation "${conversation?.name ?? input.conversationId}" mentions`,
      userEpoch: userSeq,
      conversationId: input.conversationId,
    };
    const message = this.#timeline.append({
      conversationId: input.conversationId,
      kind: "mention",
      author: "agent",
      agentId: input.agentId,
      text: input.text,
      mentions: ids,
      rootMessageId: root,
    });
    const currentSpent = () =>
      this.#timeline.countWokenMentions(
        input.conversationId,
        root,
        this.#timeline.lastUserSeq(input.conversationId),
      );
    const wakeMention = (): string[] =>
      this.wakePostedMessage({
        conversationId: input.conversationId,
        messageId: message.id,
        wake: ids,
      });
    const postHardStopNotice = (limit: number): void => {
      if (
        this.#budgetCheckpoint !== undefined &&
        !this.#budgetCheckpoint.markNotified(scope, limit)
      )
        return;
      this.#timeline.system(
        input.conversationId,
        `This thread has used its ${limit} wake-ups; later mentions stay in the conversation but wake nobody until the user writes again.`,
        { event: "wake_budget", budget: limit },
      );
      this.#changed([input.conversationId]);
    };

    const spent = currentSpent();
    const budget = this.#budgetCheckpoint;
    if (budget === undefined) {
      if (spent >= WAKE_BUDGET) {
        this.#changed([input.conversationId]);
        return {
          ok: true,
          text: `Your message is in the conversation, but it woke nobody: this thread has used its ${WAKE_BUDGET} wake-ups.`,
        };
      }
      wakeMention();
      const wakeLast = spent + 1 === WAKE_BUDGET;
      if (wakeLast) postHardStopNotice(WAKE_BUDGET);
      this.#changed([input.conversationId]);
      return {
        ok: true,
        text: `Woke ${names}; they will answer in the conversation.${unheard}${wakeLast ? " That was the last wake-up this thread gets." : ""}`,
      };
    }

    const outcome = budget.gate({
      scope,
      spent,
      progressLog: () =>
        buildConversationProgressLog(
          this.#timeline.window(input.conversationId, 10).messages,
          (id) => this.#agents.get(id)?.name,
        ),
      wake: {
        currentSpent,
        onResume: () => {
          wakeMention();
        },
        stopNoticeKey: `conversation_mention:${input.conversationId}:${root}`,
        postStopNotice: (reason, limit) => {
          this.#timeline.system(
            input.conversationId,
            `Captain stopped automatic wake-ups after ${limit} wakes: ${reason}`,
            {
              event: "captain_wake_stop",
              scope: "conversation_mention",
              budget: limit,
              reason,
            },
          );
          this.#changed([input.conversationId]);
        },
        onHardStop: (limit) => {
          postHardStopNotice(limit);
        },
      },
    });

    if (outcome.action === "allow") {
      wakeMention();
      const hardLast =
        spent + 1 === outcome.currentLimit && !budget.canAdvance(scope);
      if (hardLast) postHardStopNotice(outcome.currentLimit);
      this.#changed([input.conversationId]);
      return {
        ok: true,
        text: `Woke ${names}; they will answer in the conversation.${unheard}${hardLast ? " That was the last wake-up this thread gets." : ""}`,
      };
    }

    this.#changed([input.conversationId]);
    if (outcome.action === "paused") {
      return {
        ok: true,
        text: `Your message is in the conversation; waking ${names} is paused at wake checkpoint (${outcome.currentLimit}/${outcome.hardCap}) pending Captain review.${unheard}`,
      };
    }

    if (outcome.reason === "captain_stopped") {
      return {
        ok: true,
        text: `Your message is in the conversation, but it woke nobody: Captain stopped automatic wake-ups after ${outcome.currentLimit} wakes${outcome.stopReason ? ` (${outcome.stopReason})` : ""}.`,
      };
    }
    postHardStopNotice(outcome.currentLimit);
    return {
      ok: true,
      text: `Your message is in the conversation, but it woke nobody: this thread has used its ${outcome.currentLimit} wake-ups.`,
    };
  }

  /**
   * Queue and schedule wakes for an already-posted mention or `postFrom` message (used when
   * Captain approves a paused wake checkpoint via `decide_budget_checkpoint`).
   */
  wakePostedMessage(input: {
    conversationId: string;
    messageId: string;
    wake: readonly string[];
    wokeData?: Record<string, unknown> | undefined;
  }): string[] {
    const message = this.#timeline.get(input.messageId);
    if (message === undefined) return [];
    const conversation = this.#conversations.get(input.conversationId);
    if (conversation === undefined || conversation.archived) return [];
    const members = new Set(
      this.#conversations
        .participants(input.conversationId)
        .map((participant) => participant.agentId),
    );
    const woke = [...new Set(input.wake)].filter((id) => members.has(id));
    if (woke.length === 0) return [];
    const replies: MessageView[] = [];
    this.#db.transaction(() => {
      if (message.kind === "message") {
        this.#timeline.setData(message.id, {
          ...message.data,
          ...(input.wokeData ?? {}),
          woke,
        });
      }
      for (const agentId of woke) {
        replies.push(
          this.#timeline.queueReply(input.conversationId, agentId, message),
        );
      }
    })();
    for (const reply of replies) {
      this.#schedule(input.conversationId, reply.agentId!, reply.id);
    }
    this.#changed([input.conversationId]);
    return woke;
  }

  /**
   * A message the host writes in an agent's name from outside the conversation (a task's result,
   * question, or escalated ask), naming `mentions` and waking `wake` of them: each woken member
   * answers it in the conversation, in its own session there, told everything it has not seen yet.
   * Because it originates from an external scope (such as an isolated task session) rather than a
   * member's conversation session, `wake` may include `input.agentId` itself (still requiring
   * `members.has(id)`). It is its own root, so what the woken members mention among themselves has
   * a wake budget of its own. Members who left are not woken. Returns the row and whom it woke.
   */
  postFrom(input: {
    conversationId: string;
    agentId: string;
    text: string;
    mentions: readonly string[];
    wake: readonly string[];
    data: Record<string, unknown>;
    /** Merged into `data` only when the row woke someone (what a wake budget counts). */
    wokeData?: Record<string, unknown> | undefined;
  }): { message: MessageView; woke: string[] } {
    const members = new Set(
      this.#conversations
        .participants(input.conversationId)
        .map((participant) => participant.agentId),
    );
    const woke = [...new Set(input.wake)].filter((id) => members.has(id));
    const replies: MessageView[] = [];
    let message!: MessageView;
    this.#db.transaction(() => {
      const id = crypto.randomUUID();
      message = this.#timeline.append({
        id,
        conversationId: input.conversationId,
        kind: "message",
        author: "agent",
        agentId: input.agentId,
        text: input.text,
        mentions: input.mentions,
        rootMessageId: id,
        data: {
          ...input.data,
          ...(woke.length > 0 ? input.wokeData : {}),
          woke,
        },
      });
      for (const agentId of woke)
        replies.push(
          this.#timeline.queueReply(input.conversationId, agentId, message),
        );
    })();
    for (const reply of replies)
      this.#schedule(input.conversationId, reply.agentId!, reply.id);
    this.#changed([input.conversationId]);
    return { message, woke };
  }

  /**
   * Wake ONLY the owning `(conversationId, agentId)` when an external watch settles, without
   * falling back to steward/other members and without showing a user-facing prompt row.
   */
  async wakeParticipant(input: {
    conversationId: string;
    agentId: string;
    text: string;
    data: Record<string, unknown>;
  }): Promise<MessageView | undefined> {
    let reply: MessageView | undefined;
    this.#db.transaction(() => {
      const conversation = this.#conversations.get(input.conversationId);
      if (conversation === undefined || conversation.archived) return;
      if (this.#agents.get(input.agentId) === undefined) return;
      if (
        this.#conversations.participant(conversation.id, input.agentId) ===
        undefined
      )
        return;
      const held = this.#chains.has(keyOf(conversation.id, input.agentId));
      const id = crypto.randomUUID();
      const message = this.#timeline.append({
        id,
        conversationId: conversation.id,
        kind: "message",
        author: "system",
        text: input.text,
        mentions: [input.agentId],
        rootMessageId: id,
        data: {
          ...input.data,
          ...(held ? { held: true } : {}),
          woke: [input.agentId],
          joined: [],
        },
      });
      reply = this.#timeline.queueReply(
        conversation.id,
        input.agentId,
        message,
      );
    })();
    if (reply === undefined) return undefined;
    this.#schedule(reply.conversationId, reply.agentId!, reply.id);
    this.#changed([reply.conversationId]);
    return reply;
  }

  /**
   * A file an agent hands to the user (`send_file`): written into the conversation as a message of
   * the agent's, with the file as its attachment, and passed on to the chat the turn came from when
   * there is one. Throws a sentence for the agent when the file cannot be sent. Only files on this
   * machine can; a relative path is read from the project's directory when the agent works in it.
   */
  async sendFile(input: {
    conversationId: string;
    agentId: string;
    path: string;
    caption: string;
  }): Promise<string> {
    const running = this.#running.get(
      keyOf(input.conversationId, input.agentId),
    );
    const reply =
      running === undefined ? undefined : this.#timeline.get(running.replyId);
    if (running === undefined || reply === undefined)
      throw new Error(
        "You can only send a file while you are answering a message.",
      );
    if (running.machine.remote)
      throw new Error(
        `You run on ${running.machine.name}, not on the machine eta runs on: send_file can only send files from the eta machine.`,
      );
    const conversation = this.#requireConversation(input.conversationId);
    const project = this.#projects.get(conversation.projectId);
    // The agent works in the project's directory only when its session is on the project's machine.
    const here =
      project !== undefined &&
      project.machineId === running.machine.id &&
      this.#machines.get(project.machineId)?.kind === "primary";
    const file = await readOutgoing({
      path: input.path,
      base: here ? project.path : undefined,
    });
    // The local attachment path prefixes the user-visible name with a storage UUID.
    const original = this.#attachments.get(file.name.slice(0, 36));
    if (
      original?.conversationId === conversation.id &&
      this.#attachments.pathOf(original) === input.path
    ) {
      file.name = original.name;
      file.contentType = original.contentType;
    }
    const caption = input.caption.trim();
    const saved = await this.#attachments.save(
      { conversationId: conversation.id },
      file,
    );
    let messageId = "";
    this.#db.transaction(() => {
      const message = this.#timeline.append({
        conversationId: conversation.id,
        kind: "message",
        author: "agent",
        agentId: input.agentId,
        text: caption,
        rootMessageId: reply.rootMessageId,
        data: { attachments: [saved] },
      });
      messageId = message.id;
      this.#attachments.claim([saved.id], message.id);
    })();
    this.#changed([conversation.id]);
    const chat =
      this.#channelFile === undefined
        ? "Not sent to a chat app: this turn was not started by a message from one."
        : await this.#channelFile({
            replyId: running.replyId,
            conversationId: conversation.id,
            messageId,
            file: { ...file, name: saved.name },
            caption,
          });
    return `${saved.name} is in the conversation. ${chat}`;
  }

  /**
   * An image of this conversation for the `read_image` tool. `ref` is an attachment id or the
   * path the agent was told, which starts with the id; only this conversation's files can be named.
   */
  async image(
    conversationId: string,
    agentId: string,
    ref: string,
  ): Promise<{ mime: string; dataBase64: string }> {
    const running = this.#running.get(keyOf(conversationId, agentId));
    const limits =
      running === undefined
        ? "unknown"
        : await this.#imageLimits(running.handle);
    if (typeof limits === "string")
      throw new Error(
        limits === "unknown"
          ? "Eta cannot tell whether the model you run on supports images."
          : "The model you run on does not support images.",
      );
    const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(
      ref.split(/[\\/]/).pop()!,
    )?.[0];
    const record = id === undefined ? undefined : this.#attachments.get(id);
    if (record === undefined || record.conversationId !== conversationId)
      throw new Error(`No such attachment in this conversation: ${ref}`);
    return await this.#attachments.image(record, limits);
  }

  /** Read the timeline of the room this agent belongs to. */
  history(
    conversationId: string,
    agentId: string,
    beforeSeq?: number,
    limit = 50,
  ): string {
    this.#requireConversation(conversationId);
    if (
      !this.#conversations
        .participants(conversationId)
        .some((member) => member.agentId === agentId)
    )
      throw new Error("You are no longer a member of this conversation.");
    const page = this.#timeline.page(conversationId, beforeSeq, limit);
    return JSON.stringify({
      messages: page.messages.map((row) => ({
        seq: row.seq,
        author:
          row.author === "agent"
            ? (this.#agents.get(row.agentId ?? "")?.name ?? "(deleted)")
            : row.author,
        text: row.text,
        status: row.status,
      })),
      hasMore: page.hasMore,
      ...(page.hasMore ? { nextBeforeSeq: page.messages[0]!.seq } : {}),
    });
  }

  /** The room an agent is in, as the `conversation_info` tool tells it. */
  describe(conversationId: string, me: string): string {
    const conversation = this.#requireConversation(conversationId);
    const project = this.#projects.get(conversation.projectId);
    const steward = conversation.stewardId;
    const participants = this.#conversations.participants(conversationId);
    const members = participants.map((participant) => {
      const agent = this.#agents.get(participant.agentId);
      const name = agent?.name ?? "(deleted)";
      const marks = [
        participant.agentId === me ? "you" : undefined,
        participant.agentId === steward ? "steward" : undefined,
      ].filter((mark) => mark !== undefined);
      const role = marks.length === 0 ? "" : ` (${marks.join(", ")})`;
      return `${name}${role}${memberTag(agent)}`;
    });
    const described = this.#policies
      .of(conversation.kind)
      .describe(conversation);
    const lines = [
      `Conversation: ${conversation.name}${described.note === undefined ? "" : ` (${described.note})`}`,
      `Project: ${project === undefined ? "(gone)" : `${project.name}, at ${project.path}`}`,
      `Members: ${members.join(", ")}`,
      ...described.lines,
    ];
    if (conversation.kind === "group") {
      const siblings = this.#conversations
        .ofKind("group")
        .filter((other) => !other.archived && other.id !== conversationId);
      if (siblings.length === 0) {
        lines.push("Other groups: none");
      } else {
        lines.push("Other groups:");
        for (const other of siblings) {
          const otherProject =
            this.#projects.get(other.projectId)?.name ?? "(gone)";
          const otherMembers = this.#conversations
            .participants(other.id)
            .filter(
              (p) => this.#agents.get(p.agentId)?.systemRole !== "captain",
            );
          const stewardLabel =
            other.stewardId !== null &&
            otherMembers.some((p) => p.agentId === other.stewardId)
              ? (this.#agents.get(other.stewardId)?.name ?? "(deleted)")
              : otherMembers.length === 1
                ? `${this.#agents.get(otherMembers[0]!.agentId)?.name ?? "(deleted)"} (sole member)`
                : "none";
          lines.push(
            `- ${other.name} (project: ${otherProject}, steward: ${stewardLabel})`,
          );
        }
      }
      const openLines =
        this.#coordinator?.describeOpenRequests(conversationId) ?? [];
      lines.push(...openLines);
    }
    return lines.join("\n");
  }

  /* ------------------------------------------------------------- context */

  /**
   * Release only the exact member session shown in the conversation menu, never a replacement or
   * another conversation's session. Any reply queued while the process exits waits on `#releasing`
   * and starts cleanly on the fresh process afterwards.
   */
  async releaseMemberSession(
    conversationId: string,
    agentId: string,
    sessionId: string,
  ): Promise<{ released: boolean }> {
    this.#requireConversation(conversationId);
    const owner = this.#conversations.ofSession(sessionId);
    const agent = this.#agents.get(agentId);
    if (
      owner?.conversationId !== conversationId ||
      owner.agentId !== agentId ||
      agent === undefined ||
      !isExternalRuntime(agent.runtime)
    )
      throw new Error("This member no longer holds that external session.");
    const key = keyOf(conversationId, agentId);
    if (this.#releasing.has(key))
      throw new Error("This agent process is already restarting.");
    if (
      this.#running.has(key) ||
      this.#chains.has(key) ||
      this.#timeline
        .active(conversationId)
        .some((row) => row.agentId === agentId)
    )
      throw new Error(
        "Wait for this agent's reply to finish before restarting its process.",
      );
    const machine = this.#machines.get(owner.machineId);
    if (!machine) throw new Error("The session's machine is unavailable.");

    const releasePromise = (
      this.#configuring.get(sessionId) ?? Promise.resolve()
    )
      .catch(() => undefined)
      .then(() => this.releaseSession(sessionId, machine));
    const gate = releasePromise.then(
      () => undefined,
      () => undefined,
    );
    this.#releasing.set(key, gate);
    try {
      const result = await releasePromise;
      if (result.kind === "none") return { released: false };
      if (result.kind === "background")
        throw new Error(
          `Restart refused: the agent still has ${result.pending} background task${result.pending === 1 ? "" : "s"} running.`,
        );
      if (result.kind !== "released")
        throw new Error(
          "Restart refused: the agent may be busy or unable to resume its context.",
        );
      return { released: true };
    } finally {
      if (this.#releasing.get(key) === gate) this.#releasing.delete(key);
    }
  }

  /**
   * Start every member's context over. After many compactions a session's context decays, and
   * the way out is a new session. Refused while a reply is in flight: the run holds its session.
   * What the members are told next is only what is said after this; settled team decisions live
   * in the project's layered memory (`.eta/MEMORY.md` and `memory/topics/*.md`).
   */
  resetContext(conversationId: string): number {
    this.#requireConversation(conversationId);
    if (
      this.#timeline.active(conversationId).length > 0 ||
      [...this.#running.keys()].some((key) =>
        key.startsWith(`${conversationId}:`),
      ) ||
      [...this.#releasing.keys()].some((key) =>
        key.startsWith(`${conversationId}:`),
      )
    )
      throw new Error(
        "a reply is still running here; stop it before clearing the context",
      );
    const released = this.#conversations.clearSessions(conversationId);
    this.#changed([conversationId]);
    return released.length;
  }

  /* ---------------------------------------------------------------- stop */

  /** Stop one reply, or every reply in flight in a conversation. Returns the rows as they now read. */
  stop(conversationId: string, messageId?: string): MessageView[] {
    this.#requireConversation(conversationId);
    const rows =
      messageId === undefined
        ? this.#timeline.active(conversationId)
        : [this.#timeline.get(messageId)].filter(
            (row): row is MessageView =>
              row !== undefined && row.conversationId === conversationId,
          );
    const stopped = rows.flatMap((row) => this.#stopRow(row) ?? []);
    if (stopped.length > 0) this.#changed([conversationId]);
    return stopped;
  }

  /** Stop everything an agent has in flight, everywhere (it is being deleted). */
  stopAgent(agentId: string): void {
    this.#watches?.cancelForAgent(agentId, "Agent deleted.");
    const touched = new Set<string>();
    for (const row of this.#timeline.active()) {
      if (row.agentId !== agentId) continue;
      if (this.#stopRow(row) !== undefined) touched.add(row.conversationId);
    }
    if (touched.size > 0) this.#changed([...touched]);
  }

  /** Save an agent edit and its pending session settings in one transaction. */
  saveAgent(
    before: AgentRecord,
    patch: Partial<AgentInput>,
    options: { reapplyModel?: boolean } = {},
  ): { agent: AgentRecord; sessions: string[] } {
    return this.#db.transaction(() => {
      const agent = this.#agents.update(before.id, patch)!;
      if (agent.runtime !== before.runtime) {
        // The next wake opens sessions on the new runtime with its own settings.
        this.#conversations.queueSessionSettings(agent.id, null);
        return { agent, sessions: [] };
      }
      const modelChanged =
        agent.model !== before.model || options.reapplyModel === true;
      const levelChanged = agent.thinkingLevel !== before.thinkingLevel;
      if (!modelChanged && !levelChanged) return { agent, sessions: [] };
      this.#conversations.queueSessionSettings(agent.id, {
        ...(modelChanged ? { model: agent.model } : {}),
        ...(levelChanged ? { thinkingLevel: agent.thinkingLevel } : {}),
      });
      return { agent, sessions: this.#conversations.sessionsOfAgent(agent.id) };
    })();
  }

  /** Idle sessions take an agent edit immediately. A wake retries what is still pending. */
  async applySettings(sessions: readonly string[]): Promise<void> {
    for (const sessionId of sessions) {
      const held = this.#conversations.ofSession(sessionId);
      const machine =
        held === undefined ? undefined : this.#machines.get(held.machineId);
      const place = machine === undefined ? undefined : this.#placeOf(machine);
      if (machine !== undefined && place !== undefined)
        await this.#applyPendingSettings(sessionId, machine, place);
    }
  }

  #applyPendingSettings(
    sessionId: string,
    machine: MachineRecord,
    place: SessionPlace,
  ): Promise<void> {
    const previous = this.#configuring.get(sessionId) ?? Promise.resolve();
    const configure = () => this.#configurePending(sessionId, machine, place);
    const next = previous.then(configure, configure);
    this.#configuring.set(sessionId, next);
    return next.finally(() => {
      if (this.#configuring.get(sessionId) === next)
        this.#configuring.delete(sessionId);
    });
  }

  async #configurePending(
    sessionId: string,
    machine: MachineRecord,
    place: SessionPlace,
  ): Promise<void> {
    let pending = this.#conversations.pendingSessionSettings(sessionId);
    while (pending !== undefined) {
      const {
        saved,
        settings: { model, ...remaining },
      } = pending;
      try {
        if (model !== undefined) {
          if (model !== null)
            await place.configure(sessionId, machine, { model });
        } else {
          await place.configure(sessionId, machine, remaining);
        }
        // A failed thinking-level change should not replay a model switch that already worked.
        this.#conversations.finishSessionSettings(
          sessionId,
          saved,
          model === undefined ? {} : remaining,
        );
      } catch (error) {
        this.#warn(
          `[eta] could not update session ${sessionId} to the edited agent: ${messageOf(error)}`,
        );
      }
      pending = this.#conversations.pendingSessionSettings(sessionId);
      // A busy session or an unreachable machine gets another chance on its next wake.
      if (pending?.saved === saved) return;
    }
  }

  /** Stop one member's replies in one conversation (it is being taken out). */
  stopMember(conversationId: string, agentId: string): void {
    this.#watches?.cancelForMember(
      conversationId,
      agentId,
      "Agent removed from conversation.",
    );
    for (const row of this.#timeline.active(conversationId)) {
      if (row.agentId === agentId) this.#stopRow(row);
    }
  }

  /** Cancel all active watches in a conversation (e.g. when its machine/project is removed). */
  cancelConversationWatches(conversationId: string, reason: string): void {
    this.#watches?.cancelForConversation(conversationId, reason);
  }

  /**
   * A reply that has not started simply never will; one that is running is told to stop and ends
   * as `stopped` when the run gives up. The stop is the user's, not the run's: a run that has not
   * ended within the grace, or whose machine could not be told, is let go of and its reply ends
   * as stopped anyway, saying why. Stopping a reply that is already stopping does that at once.
   */
  #stopRow(row: MessageView): MessageView | undefined {
    if (row.status === "queued") {
      return this.#timeline.finish(row.id, { status: "stopped", text: "" });
    }
    const running =
      row.agentId === null
        ? undefined
        : this.#running.get(keyOf(row.conversationId, row.agentId));
    const mine = running?.replyId === row.id ? running : undefined;
    if (row.status === "stopping") {
      return this.#letGo(
        row.id,
        "stop_unanswered",
        mine === undefined ? undefined : unanswered(mine),
      );
    }
    if (row.status !== "working" && row.status !== "waiting_for_input")
      return undefined;
    // Nothing runs it (its run is gone): there is nothing to wait for.
    if (mine === undefined) return this.#letGo(row.id, "stop_unanswered");
    const stopping = this.#timeline.transition(
      row.id,
      ["working", "waiting_for_input"],
      "stopping",
    );
    if (stopping === undefined) return undefined;
    clearTimeout(mine.deadline);
    mine.deadline = setTimeout(() => {
      if (
        this.#letGo(row.id, "stop_unanswered", unanswered(mine)) !== undefined
      )
        this.#changed([row.conversationId]);
    }, this.#stopGraceMs);
    mine.handle.stop().catch((error: unknown) => {
      this.#warn(`[eta] could not stop ${mine.handle.id}: ${messageOf(error)}`);
      const why = messageOf(error);
      const note = `Could not tell ${mine.machine.name} to stop ${mine.agent} (${why}), so it was stopped here.`;
      if (
        this.#letGo(row.id, "stop_unreachable", note, { stopError: why }) !==
        undefined
      )
        this.#changed([row.conversationId]);
    });
    return stopping;
  }

  /**
   * End a reply as stopped without waiting for its run any longer, and say why. The run, if there
   * is one, is let go of: what it says later is not written, and the session's next run waits for
   * it a moment before it starts. Undefined when the reply had already ended.
   */
  #letGo(
    replyId: string,
    code: string,
    note?: string,
    extra?: Record<string, unknown>,
  ): MessageView | undefined {
    const row = this.#timeline.get(replyId);
    if (row === undefined) {
      // Conversation/message may already have been cascade-deleted; still release any live run entry.
      for (const [key, running] of this.#running) {
        if (running.replyId !== replyId) continue;
        clearTimeout(running.deadline);
        this.#running.delete(key);
        this.#leftover.set(key, running.ended);
        void running.ended.then(() => {
          if (this.#leftover.get(key) === running.ended)
            this.#leftover.delete(key);
        });
        running.release();
      }
      return undefined;
    }
    const running =
      row.agentId === null
        ? undefined
        : this.#running.get(keyOf(row.conversationId, row.agentId));
    const published = running?.replyId === row.id ? running.artifacts : [];
    const ended = this.#timeline.finish(replyId, {
      status: "stopped",
      text: row.text,
      thinking: row.thinking,
      data: {
        ...row.data,
        ...(published.length === 0 ? {} : { artifacts: published }),
        ...extra,
        code,
        ...(note === undefined ? {} : { stopNote: note }),
      },
    });
    if (ended !== undefined) this.#release(row);
    return ended;
  }

  /** Stop waiting for the run of a reply that is over: the session's next run waits for it instead. */
  #release(row: MessageView): void {
    if (row.agentId === null) return;
    const key = keyOf(row.conversationId, row.agentId);
    const running = this.#running.get(key);
    if (running?.replyId !== row.id) return;
    clearTimeout(running.deadline);
    this.#running.delete(key);
    this.#leftover.set(key, running.ended);
    void running.ended.then(() => {
      if (this.#leftover.get(key) === running.ended) this.#leftover.delete(key);
    });
    running.release();
  }

  /**
   * A machine's link went down: every reply running there ends now, saying so. One being stopped
   * is stopped; one still working failed, since what it did there is unknown. What the machine may
   * still be running is stopped when it is back (`RemotePlace`).
   */
  #machineLost(machineId: string, reason: string): void {
    const touched = new Set<string>();
    for (const running of [...this.#running.values()]) {
      if (running.machine.id !== machineId) continue;
      const row = this.#timeline.get(running.replyId);
      if (row === undefined) continue;
      const lost = `The link to ${running.machine.name} was lost (${reason})`;
      if (row.status === "stopping") {
        this.#letGo(row.id, "link_lost", `${lost}, so it was stopped here.`);
      } else {
        const failed = this.#timeline.finish(row.id, {
          status: "failed",
          text: `${lost} while this reply was running, so what it did there is unknown. Nothing was run again.`,
          data: {
            ...row.data,
            ...(running.artifacts.length === 0
              ? {}
              : { artifacts: running.artifacts }),
            code: "link_lost",
          },
        });
        if (failed === undefined) continue;
        this.#release(row);
      }
      touched.add(row.conversationId);
    }
    if (touched.size > 0) this.#changed([...touched]);
  }

  /* ---------------------------------------------------------------- running */

  /** Queue a reply behind whatever its participant's session is doing. */
  #schedule(conversationId: string, agentId: string, replyId: string): void {
    const key = keyOf(conversationId, agentId);
    const prior =
      this.#chains.get(key) ?? this.#releasing.get(key) ?? Promise.resolve();
    const next = prior
      .then(() => this.#releasing.get(key))
      .then(() => this.#execute(replyId))
      .catch((error: unknown) => {
        this.#warn(`[eta] a reply could not run: ${String(error)}`);
      });
    this.#chains.set(key, next);
    // A participant that has answered everything leaves no promise behind.
    void next.finally(() => {
      if (this.#chains.get(key) === next) this.#chains.delete(key);
    });
  }

  #deliverFor(replyId: string): MessageView | undefined {
    const outcome = this.#timeline.deliverAndCoalesce(
      replyId,
      (owner, fromIds, toId) => {
        this.#attachments.reassign(owner, fromIds, toId);
      },
    );
    if (outcome === undefined) return undefined;
    if (outcome.delivered !== undefined) this.#tellMessaged(outcome.delivered);
    if (outcome.changed) this.#changed([outcome.reply.conversationId]);
    return outcome.reply;
  }

  async #execute(replyId: string): Promise<void> {
    const pendingRow = this.#timeline.get(replyId);
    if (pendingRow?.agentId != null) {
      await this.#releasing.get(
        keyOf(pendingRow.conversationId, pendingRow.agentId),
      );
    }
    if (this.#closing) {
      const pending = this.#timeline.get(replyId);
      if (pending === undefined || pending.status !== "queued") return;
      const answered = pending.replyToId ?? pending.rootMessageId;
      if (answered !== null) this.#timeline.deliver(answered);
      this.#timeline.finish(replyId, {
        status: "failed",
        text: RESTART_TEXT,
        data: { ...pending.data, code: "restart" },
      });
      this.#changed([pending.conversationId]);
      return;
    }
    const reply = this.#deliverFor(replyId);
    // Stopped before its turn, absorbed into an earlier batch, or gone with its conversation: nothing to run.
    if (reply === undefined) return;
    const { conversationId } = reply;
    const fail = (code: string, text: string): void => {
      this.#timeline.finish(replyId, {
        status: "failed",
        text,
        data: { ...reply.data, code },
      });
      this.#changed([conversationId]);
    };

    const conversation = this.#conversations.get(conversationId);
    const agent = this.#agents.get(reply.agentId ?? "");
    const participant =
      conversation === undefined || agent === undefined
        ? undefined
        : this.#conversations.participant(conversation.id, agent.id);
    if (
      conversation === undefined ||
      agent === undefined ||
      participant === undefined
    )
      return fail("gone", "The agent is no longer part of this conversation.");
    if (conversation.kind === "group" && agent.systemRole === "captain")
      return fail(
        "unavailable",
        "Captain only runs in its global conversation and never in a group.",
      );
    const project = this.#projects.get(conversation.projectId);
    const home =
      project === undefined ? undefined : this.#machines.get(project.machineId);
    if (project === undefined || home === undefined)
      return fail("unavailable", "The conversation's project is gone.");
    const boundProblem = externalAgentProjectError(
      agent,
      project,
      this.#machines,
    );
    if (boundProblem !== undefined) return fail("unavailable", boundProblem);
    // An agent pinned to a machine answers from there, wherever the project is: in its home
    // directory, told (out of the transcript's sight) that the project's paths are another
    // machine's.
    const machine = this.machineFor(agent, project.machineId);
    if (machine === undefined)
      return fail(
        "unavailable",
        `${agent.name}'s machine (${agent.machineId ?? "unassigned"}) is not registered.`,
      );
    const elsewhere = machine.id !== home.id;
    const cwd = elsewhere ? homeOf(machine) : project.path;
    const away = elsewhere
      ? awayNote(machine.name, home.name, false)
      : undefined;
    const place = this.#placeOf(machine);
    if (place === undefined) {
      return fail("unavailable", `Sessions cannot run on ${machine.name} yet.`);
    }
    const trigger = this.#timeline.get(reply.replyToId ?? "");
    if (trigger === undefined)
      return fail("gone", "The message this reply answers is gone.");
    const unset = missingModel(agent);
    if (unset !== undefined) return fail("unavailable", unset);
    this.#setAway(conversation.id, agent.id, away);

    let handle: SessionHandle;
    try {
      await this.#pluginsRead?.();
      handle = await place.ensure({
        conversation,
        agent,
        machine,
        cwd,
        // A session lives on the machine it was made on: one made elsewhere (the agent was
        // pinned, or moved) is not reached for here, and a new one is made.
        existing:
          (participant.machineId ?? home.id) === machine.id
            ? participant.sessionId
            : null,
        prompt: withAway(agentPromptOf(agent), away),
        stamp: this.#stamp(agent, away, conversation.id),
        created: (id) =>
          this.#conversations.setSession(
            conversation.id,
            agent.id,
            id,
            machine.id,
          ),
      });
    } catch (error) {
      return fail("unavailable", explainRunError(messageOf(error)));
    }
    // A stop that arrived while the session was being made.
    if (this.#timeline.get(replyId)?.status !== "queued") return;
    // A run whose reply was stopped without it may still be going on this session. It was told to
    // stop; it gets one more telling and a moment. A session still busy with it cannot take the
    // words: they would wait behind a run nobody waits for.
    const key = keyOf(conversationId, agent.id);
    const leftover = this.#leftover.get(key);
    if (leftover !== undefined) {
      handle.abort();
      if (!(await settlesWithin(leftover, this.#stopGraceMs)))
        return fail(
          "still_running",
          `${agent.name} is still busy with the reply you stopped, so this message was not given to it. Send it again in a moment.`,
        );
      if (this.#timeline.get(replyId)?.status !== "queued") return;
    }

    await this.#applyPendingSettings(handle.id, machine, place);
    if (this.#timeline.get(replyId)?.status !== "queued") return;
    // What it is told is settled before the row says it is working, so one push carries both.
    const told = await this.#briefingFor(
      conversation,
      this.#conversations.participant(conversationId, agent.id) ?? participant,
      trigger,
      handle,
      machine,
    );
    const info: RunInfo = {
      conversationId,
      agentId: agent.id,
      replyId,
      sessionId: handle.id,
      cwd: machine.kind === "primary" ? cwd : undefined,
      told: told.text,
      trigger,
    };
    const extra = await this.#beforeRun(info);
    const runFrom = await this.#lastSeq(handle);
    // A stop that arrived while the hook was asking.
    if (this.#timeline.get(replyId)?.status !== "queued") return;
    const prompt = extra === undefined ? told.text : `${extra}\n\n${told.text}`;
    this.#conversations.setSeen(conversationId, agent.id, told.seen);
    let release!: () => void;
    const released = new Promise<undefined>(
      (resolve) => (release = () => resolve(undefined)),
    );
    const running: Running = {
      replyId,
      handle,
      agent: agent.name,
      machine: {
        id: machine.id,
        name: machine.name,
        remote: machine.kind !== "primary",
      },
      ended: Promise.resolve(),
      release,
      artifacts: [],
    };
    this.#running.set(key, running);
    // The row says where the run starts in the session. The page cannot tell from the session: its
    // view is sent on a pace of its own, so for a moment after this push the newest things the
    // view holds are still the last run's.
    const canMove = conversation.kind === "group" && handle.canCreateTask;
    if (runFrom !== undefined || canMove)
      this.#timeline.setData(replyId, {
        ...reply.data,
        runFrom,
        ...(canMove ? { taskHandoff: "available" } : {}),
      });
    this.#timeline.transition(replyId, ["queued"], "working");
    this.#changed([conversationId]);
    this.#started(info);

    try {
      const run = handle.run(prompt, () => !this.#closing, told.images);
      running.ended = run.then(
        () => undefined,
        () => undefined,
      );
      // The reply is let go of when the run would not stop (`#letGo`): it is over, and what the run
      // says when it does end is nobody's.
      const result = await Promise.race([run, released]);
      if (result === undefined) return;
      // What the run did with tools, and the order of its steps, stay on the row, so the page draws
      // it after the run as it did during it.
      const activity = {
        ...(result.activity === undefined ? {} : { activity: result.activity }),
        ...(result.process === undefined ? {} : { process: result.process }),
        ...(running.artifacts.length === 0
          ? {}
          : { artifacts: running.artifacts }),
      };
      if (this.#closing && result.status === "aborted") {
        this.#timeline.finish(replyId, {
          status: "failed",
          // Words the run had written must not read as a whole answer: the reason follows them.
          text: [result.text, RESTART_TEXT].filter(Boolean).join("\n\n"),
          thinking: result.thinking,
          data: { ...reply.data, ...activity, code: "restart" },
        });
      } else if (result.status === "failed") {
        this.#timeline.finish(replyId, {
          status: "failed",
          text:
            result.error === undefined
              ? "The run failed."
              : explainRunError(result.error),
          thinking: result.thinking,
          data: { ...reply.data, ...activity, code: "run_failed" },
        });
      } else {
        this.#timeline.finish(replyId, {
          status: result.status === "aborted" ? "stopped" : "done",
          text: result.text,
          thinking: result.thinking,
          data: { ...reply.data, ...activity },
        });
      }
    } catch (error) {
      // A link cut under the run: what the machine did is unknown, and nothing is run again.
      const lost =
        error instanceof LinkError &&
        (error.kind === "lost" || error.kind === "timeout");
      this.#timeline.finish(replyId, {
        status: "failed",
        text: lost
          ? `The link to ${machine.name} failed while this reply was running, so what it did there is unknown. Nothing was run again. (${error.message})`
          : explainRunError(messageOf(error)),
        data: {
          ...reply.data,
          ...(running.artifacts.length === 0
            ? {}
            : { artifacts: running.artifacts }),
          code: lost ? "link_lost" : "run_failed",
        },
      });
    } finally {
      clearTimeout(running.deadline);
      if (this.#running.get(key) === running) this.#running.delete(key);
      this.#changed([conversationId]);
      this.#afterRun(info, await this.#modelOf(handle));
    }
  }

  /** Where the session stands before a run; a machine that cannot say does not stop the run. */
  async #lastSeq(handle: SessionHandle): Promise<number | undefined> {
    try {
      return await handle.lastSeq();
    } catch (error) {
      this.#warn(`[eta] no position for ${handle.id}: ${messageOf(error)}`);
      return undefined;
    }
  }

  /** The hook's words for this run; a hook that fails or says nothing leaves the run as it was. */
  async #beforeRun(info: RunInfo): Promise<string | undefined> {
    try {
      const extra = await this.#hooks.beforeRun?.(info);
      return extra === undefined || extra.trim() === "" ? undefined : extra;
    } catch (error) {
      this.#warn(`[eta] beforeRun failed: ${messageOf(error)}`);
      return undefined;
    }
  }

  /** Tell the hook the run is starting; a hook that fails does not stop the run. */
  #started(info: RunInfo): void {
    try {
      this.#hooks.started?.(info);
    } catch (error) {
      this.#warn(`[eta] started hook failed: ${messageOf(error)}`);
    }
  }

  /** Tell the host a message is part of the conversation, without waiting or letting it fail the send. */
  #tellMessaged(message: MessageView): void {
    const told = this.#messaged;
    if (told === undefined) return;
    void Promise.resolve()
      .then(() => told(message))
      .catch((error: unknown) =>
        this.#warn(`[eta] messaged failed: ${messageOf(error)}`),
      );
  }

  /** The session's model; a session that cannot say does not stop the hook. */
  async #modelOf(handle: SessionHandle): Promise<string | undefined> {
    try {
      return await handle.model();
    } catch (error) {
      this.#warn(`[eta] no model for ${handle.id}: ${messageOf(error)}`);
      return undefined;
    }
  }

  /** Tell the hook how the reply ended, without waiting for it or letting it fail the reply. */
  #afterRun(info: RunInfo, model: string | undefined): void {
    const ended = this.#timeline.get(info.replyId);
    if (ended === undefined || this.#hooks.afterRun === undefined) return;
    const hook = this.#hooks.afterRun;
    void Promise.resolve()
      .then(() =>
        hook({ ...info, status: ended.status, said: ended.text, model }),
      )
      .catch((error: unknown) =>
        this.#warn(`[eta] afterRun failed: ${messageOf(error)}`),
      );
  }

  /**
   * What the agent is told for this wake, and how far that brings it. Files that came with the
   * messages it is told about are put where it can open them (on its session's machine) and named
   * under their messages; the images among them also go in as image input when its model takes
   * them.
   */
  async #briefingFor(
    conversation: ConversationRecord,
    participant: { agentId: string; lastSeq: number },
    trigger: MessageView,
    handle: SessionHandle,
    machine: MachineRecord,
  ) {
    const rows = this.#timeline.after(conversation.id, participant.lastSeq);
    const shown = rows.some((row) => row.id === trigger.id)
      ? rows
      : [...rows, trigger];
    const files = new Map<string, AttachmentRecord[]>();
    for (const row of shown) {
      const carried = this.#attachments.carried(row.data);
      if (carried.length > 0) files.set(row.id, carried);
    }
    const lines = new Map<string, string[]>();
    let images: PromptImage[] = [];
    if (files.size > 0) {
      const handed = await this.filesFor(
        [...files.values()].flat(),
        handle,
        machine,
      );
      for (const [rowId, carried] of files)
        lines.set(
          rowId,
          carried.map((file) => handed.lines.get(file.id) ?? ""),
        );
      images = handed.images;
    }
    return {
      ...briefing({
        conversation: conversation.name,
        me: participant.agentId,
        lastSeq: participant.lastSeq,
        rows,
        trigger,
        nameOf: (message) => this.#nameOf(message),
        agentName: (agentId) =>
          this.#agents.get(agentId)?.name ?? "another agent",
        filesOf: (message) => lines.get(message.id) ?? [],
        activeWatchesHint: this.#watches?.activeHint(
          conversation.id,
          participant.agentId,
        ),
        openCoordinationHint:
          conversation.kind === "group"
            ? this.#coordinator?.openInboundHint(conversation.id)
            : undefined,
      }),
      images,
    };
  }

  /**
   * Files that came with what a session is about to be told, as it can take them: put where it
   * can open them (on its machine), each named in a line for the text, and the images among them
   * as image input when its model takes them. `unseen` says there were images its model was not
   * shown. How a conversation's briefing hands files over (`#briefingFor`), for a task's comment.
   */
  async filesFor(
    files: readonly AttachmentRecord[],
    handle: SessionHandle,
    machine: MachineRecord,
  ): Promise<{
    lines: Map<string, string>;
    images: PromptImage[];
    unseen: boolean;
  }> {
    const lines = new Map<string, string>();
    if (files.length === 0) return { lines, images: [], unseen: false };
    const placed = await this.#place(files, machine);
    const limits = await this.#imageLimits(handle);
    const prepared =
      typeof limits === "string"
        ? { images: [], omitted: new Map<string, string>() }
        : await this.#attachments.images(
            files.filter((file) => placed.paths.has(file.id)),
            limits,
          );
    let unseen = false;
    for (const file of files) {
      const path = placed.paths.get(file.id);
      const image = file.contentType.startsWith("image/");
      const note =
        path === undefined
          ? undefined
          : !image
            ? undefined
            : limits === "unseen"
              ? "the model you run on does not support images"
              : typeof limits === "string"
                ? "whether the model you run on supports images is unknown"
                : prepared.omitted.get(file.id);
      if (note !== undefined) unseen = true;
      lines.set(
        file.id,
        path === undefined
          ? `[attachment ${file.name} could not be put where you can read it: ${placed.failed.get(file.id) ?? "unknown error"}]`
          : `[attachment: ${path} (${file.contentType}, ${file.size} bytes)${
              note === undefined ? "" : `; not shown: ${note}`
            }]`,
      );
    }
    return { lines, images: prepared.images, unseen };
  }

  /** Put the files where the conversation's sessions can open them; a machine out of reach fails them all. */
  async #place(files: readonly AttachmentRecord[], machine: MachineRecord) {
    try {
      return await this.#attachments.deliver(
        files,
        this.#transportFor(machine),
      );
    } catch (error) {
      const failed = new Map(files.map((file) => [file.id, messageOf(error)]));
      return { paths: new Map<string, string>(), failed };
    }
  }

  /** How to run a script on the machine a session is on; undefined for this machine. */
  #transportFor(machine: MachineRecord): SshTransport | undefined {
    if (machine.kind === "primary") return undefined;
    if (this.#shell === undefined)
      throw new Error(`files cannot be sent to ${machine.name} from here`);
    return this.#shell(machine);
  }

  /**
   * The image limits of the session's model. `"unseen"` when the model is declared not to take
   * images, `"unknown"` when neither the session's layer nor this one can say — `read_image`
   * tells the two apart, a briefing just drops the images.
   */
  async #imageLimits(
    handle: SessionHandle,
  ): Promise<ImageLimits | "unseen" | "unknown"> {
    try {
      // The session's own model layer first: a runtime session's models are its runtime's
      // catalogue, which this process's provider catalogue knows nothing about. Only when that
      // layer cannot say does the host's catalogue answer.
      const session = await handle.modelInput();
      if (session === undefined) return "unknown";
      const host =
        session.input === undefined
          ? this.#models?.()?.getModel(session.id.provider, session.id.modelId)
          : undefined;
      const input =
        session.input ??
        (host === undefined ? undefined : (host.input ?? ["text"]));
      if (input === undefined) return "unknown";
      if (input.includes("image") !== true) return "unseen";
      return imageLimitsFor(session.id);
    } catch {
      return "unknown";
    }
  }

  #nameOf(message: MessageView): string {
    const inbound = groupCoordinationInboundOf(message);
    if (inbound !== undefined) {
      const name =
        this.#agents.get(inbound.fromAgentId)?.name ?? inbound.fromAgentName;
      return `${name} (from group "${inbound.fromConversationName}")`;
    }
    const resolution = groupCoordinationResolutionOf(message);
    if (resolution !== undefined) {
      const name =
        this.#agents.get(resolution.fromAgentId)?.name ??
        resolution.fromAgentName;
      return `${name} (from group "${resolution.fromConversationName}")`;
    }
    if (message.author === "user") return "the user";
    if (message.author === "system") return "system";
    return this.#agents.get(message.agentId ?? "")?.name ?? "another agent";
  }

  /* ---------------------------------------------------------------- reading */

  #requireConversation(id: string): ConversationRecord {
    const conversation = this.#conversations.get(id);
    if (conversation === undefined)
      throw new Error(`no such conversation: ${id}`);
    return conversation;
  }
}

/** Kept off the shared timeline so no other participant is instructed to make a task. */
function handoffPrompt(replyId: string): string {
  return [
    "The user clicked Move to task for this reply only. At the next safe point hand off this work to yourself in this group. This explicitly authorizes one immediate task, without a draft or confirmation.",
    `Call create_task once, alone, with handoffReplyId: "${replyId}", title and a self-contained description. Omit assignee, status, parent and dependencies.`,
    "Include the goal, constraints, decisions, completed and remaining work, checks and results, relevant paths, branch/base, artifacts and next steps. The fresh session has no chat history or uncommitted changes. Provide accessible inputs (e.g. a scoped patch and how to apply it or a reachable commit and base). Exclude secrets and unrelated chat or changes.",
    "If the work cannot be transferred safely or creation fails, explain why here. Only on success, reply briefly with the returned #number and end this turn immediately. Do not continue the work or wait for the task here.",
  ].join("\n");
}

/** One participant, which is one session. */
function keyOf(conversationId: string, agentId: string): string {
  return `${conversationId}:${agentId}`;
}

/** What a session's prompt and persona were read from; equal means it need not be reopened. */
function stampOf(agent: AgentRecord): string {
  return JSON.stringify([agent.name, agent.instructions, agent.persona]);
}

/** What a reply stopped without its run says: the run was told and did not end. */
function unanswered(running: Running): string {
  const where = running.machine.remote ? ` on ${running.machine.name}` : "";
  return `${running.agent}${where} did not stop when asked, so it was stopped here.`;
}

function memberTag(agent: AgentRecord | undefined): string {
  if (agent === undefined) return "";
  const runtime = agent.runtime !== "eta" ? agent.runtime : undefined;
  const rawModel = agent.model?.trim() || undefined;
  const model =
    rawModel !== undefined &&
    runtime !== undefined &&
    rawModel.startsWith(`${runtime}:`)
      ? rawModel.slice(runtime.length + 1)
      : rawModel;
  const parts = [runtime, model].filter((part) => part !== undefined);
  return parts.length === 0 ? "" : ` [${parts.join(" · ")}]`;
}

function nameIn(
  members: readonly { id: string; name: string }[],
  id: string,
): string {
  return members.find((member) => member.id === id)?.name ?? id;
}

/** Where a session on a machine starts when the project's directory is another machine's. */
function homeOf(machine: MachineRecord): string {
  return machine.home ?? (machine.kind === "primary" ? homedir() : "/");
}

/**
 * What an agent working on another machine than its project's is told. Only what is known for
 * certain: which machine it is on and whose the context is. Finding a checkout, or making one, is
 * the agent's to do with what the context gives it.
 */
function awayNote(here: string, there: string, task: boolean): string {
  return [
    "<system-reminder>",
    `You are running on ${here}, not on the machine this ${task ? "task" : "conversation"} belongs to (${there}).`,
    "Paths and files mentioned in the context may refer to that machine and may not exist here.",
    "Find what you need to do the work on this machine yourself.",
    "</system-reminder>",
  ].join("\n");
}

function withAway(prompt: string, away: string | undefined): string {
  return away === undefined ? prompt : `${prompt}\n\n${away}`;
}

function withWorkspacePrompt(
  prompt: string,
  workspacePrompt: string | undefined,
): string {
  return workspacePrompt === undefined || workspacePrompt.trim() === ""
    ? prompt
    : `${prompt}\n\n${workspacePrompt.trim()}`;
}

/** Who an agent is here and what it was told: its system prompt's platform section, not its base. */
function agentPromptOf(
  agent: AgentRecord,
  held: "conversation" | "task" | "routine" = "conversation",
): string {
  const parts = [
    held === "task"
      ? `In this task you are ${agent.name}. You work on it alone, in a session of your own: nobody else is in it, and what you report on the task is what the user reads.`
      : held === "routine"
        ? `In this session you are ${agent.name}, running one of the user's routines. It is a session of your own: nobody else is in it, and the user reads only the report you send with the report tool.`
        : `In this conversation you are ${agent.name}. The other members, and the user, address you by that name.`,
  ];
  if (agent.instructions.trim() !== "") parts.push(agent.instructions);
  return parts.join("\n\n");
}

/** Whether the promise settles within `ms`. */
async function settlesWithin(
  promise: Promise<void>,
  ms: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(resolve, ms, false);
  });
  try {
    return await Promise.race([promise.then(() => true as const), late]);
  } finally {
    clearTimeout(timer);
  }
}
