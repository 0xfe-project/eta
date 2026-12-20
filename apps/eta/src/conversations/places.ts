/**
 * Where an agent's session lives.
 *
 * The engine decides what a message does; where the session that answers it runs is a separate
 * matter, and the engine should not care. It asks a *place* for the agent's session in a
 * conversation and gets a handle on it, and everything it does with the session (join a turn,
 * stop it, run it and wait for what it said) is a method of that handle. There are two places: this
 * process (the primary's own sessions, which is what the engine used to talk to directly) and a
 * machine that runs the daemon (`machines/remote-place.ts`, over the link). The engine's rows,
 * chains, steering, stopping and recovery are the same for both.
 */
import type {
  Backgrounded,
  DaemonRunEvent,
  PendingView,
  PromptImage,
  RunMessageUsage,
  RunOutcome,
  RuntimeRelease,
  ThinkingLevel,
} from "@eta/client-contracts";
import type { BackgroundWait } from "@eta/daemon";
import type { ManagedSession, SessionsService } from "@eta/server";
import type { AgentRecord } from "../agents/store";
import type { MachineRecord } from "../machines/store";
import { kernelOn } from "@eta/core";
import { lastSeq, runAndWait, waitBackground } from "@eta/daemon";
import { formatModelId } from "@eta/server";
import { runWithBackups } from "../model-fallback";

/** One session, as the engine drives it. */
export interface SessionHandle {
  readonly id: string;
  /** Whether a turn is in flight, which a steer can join. */
  readonly running: boolean;
  /**
   * Put words (and images) into the turn in flight; they arrive at its next boundary. Fails, with
   * nothing queued, when the session itself has no run in flight: it never starts one.
   */
  steer: (text: string, images?: PromptImage[]) => Promise<void>;
  /** The model the session runs on now, as `provider:modelId`; undefined when it cannot say. */
  model: () => Promise<string | undefined>;
  /**
   * What the session's own model layer says its model takes: {provider, modelId} and the input
   * list, with an undeclared input already defaulted to text-only. `input` is undefined when the
   * layer resolves no such model (or a machine's daemon predates the answer), so the caller
   * falls back to its own catalogue.
   */
  modelInput: () => Promise<
    | {
        id: { provider: string; modelId: string };
        input: readonly string[] | undefined;
      }
    | undefined
  >;
  /** How far the session's journal has got: what its next run writes comes after this. */
  lastSeq: () => Promise<number>;
  /**
   * Give the session these words as its next run and wait until it is quiet. `keepGoing` lets a
   * caller that is shutting down end the wait between two runs of the same reply.
   */
  run: (
    prompt: string,
    keepGoing: () => boolean,
    images?: PromptImage[],
  ) => Promise<RunOutcome>;
  /** Ask the run in flight to stop. */
  abort: () => void;
  /**
   * Ask the run in flight to stop, and say whether the asking got there: rejects, with why, when
   * the session's machine could not be told. It does not wait for the run to end.
   */
  stop: () => Promise<void>;
  /** Observe run activity while a caller needs liveness evidence. */
  onActivity?: (listener: (kind: DaemonRunEvent["kind"]) => void) => () => void;
  /**
   * After `run`: wait while the session's runtime still runs work in the background for the
   * agent (`waitBackground` in `@eta/daemon`, here or on the session's daemon). Absent where the
   * session cannot tell: such a session is done when its run is.
   */
  backgrounded?: (wait: BackgroundWait) => Promise<Backgrounded>;
  /**
   * How many tasks the session's runtime still runs in the background for the agent now (the
   * oar delegate's count). Absent where the session cannot tell.
   */
  pendingBackground?: () => number;
  /**
   * The work the session's runtime runs in the background for the agent now (`backgrounded` waits
   * on it). Absent where the session cannot tell, as `backgrounded` is.
   */
  pending?: () => PendingView;
  /** Be told whenever that work changes, until the returned call. Absent with `pending`. */
  onPending?: (listener: () => void) => () => void;
}

export type { Backgrounded, BackgroundWait };

/** What a place needs to find or make an agent's session in a conversation. */
export interface EnsureInput {
  /**
   * What the session is held in: a conversation, or a task (`session-owner.ts`). Its id is the
   * session's `conversationId`; its name is the session's title.
   */
  conversation: { id: string; name: string };
  agent: AgentRecord;
  /** The machine the project is on. */
  machine: MachineRecord;
  /** The project's directory, on that machine. */
  cwd: string;
  /** The session the participant row names, when it names one. */
  existing: string | null;
  /** Who the agent is and what it was told: the platform section of its system prompt. */
  prompt: string;
  /** What `prompt` and the persona were read from; a session opened with another is reopened. */
  stamp: string;
  /** A session was made: record it before anything else can fail. */
  created: (sessionId: string) => void;
}

export interface SessionPlace {
  /**
   * The agent's session in this conversation: the one the participant row names, brought in line
   * with the agent as it is now, or a new one made on the spot.
   */
  ensure: (input: EnsureInput) => Promise<SessionHandle>;
  /**
   * Put these settings on a session that exists (an agent was edited). A session that cannot be
   * reached or is busy throws; the caller makes a warning of it.
   */
  configure: (
    sessionId: string,
    machine: MachineRecord,
    settings: SessionSettings,
  ) => Promise<void>;
  /**
   * Let a session's idle external runtime process go (a Claude Code, a Codex, an ACP agent),
   * keeping the session: its journal, its id and the runtime's own conversation stay, and the next
   * `ensure` with it as `existing` resumes the same context. Refused, with the process kept, while
   * the runtime still runs tasks in the background for the agent, or anything else is under way
   * (`RuntimeRelease`). A session on eta's own loop has no process: `none`. Rejects when the
   * session's machine could not be asked.
   */
  release: (
    sessionId: string,
    machine: MachineRecord,
  ) => Promise<RuntimeRelease>;
  /** A machine of this place went out of reach, and why: whatever ran there is lost to us. */
  onLost?: (
    listener: (machineId: string, reason: string) => void,
  ) => () => void;
}

/** The settings of an agent that its sessions carry as their own. */
export interface SessionSettings {
  model?: string;
  /** `null` is back to the model's default. */
  thinkingLevel?: ThinkingLevel | null;
}

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Whose session a run was: what a usage row is counted for. */
export interface RunOwner {
  sessionId: string;
  agentId: string | undefined;
  /** What the session is held in: a conversation, a task or a routine's run (`session-owner.ts`). */
  conversationId: string | undefined;
  cwd: string;
}

/**
 * A run on an external runtime ended and said what its messages used (`RunOutcome.usage`). eta's
 * own loop never reports here: its requests are counted where they go out, in the model layer.
 * Told for every run, wherever its session is (this process or a daemon) and whatever it was for
 * (a reply in a conversation, a task's run, a routine's run): the one road all of them share.
 */
export type RunUsageSink = (
  owner: RunOwner,
  usage: readonly RunMessageUsage[],
) => void;

/** Tell the sink what an outcome used, never failing the run over it. */
export function tellUsage(
  sink: RunUsageSink | undefined,
  owner: RunOwner,
  outcome: RunOutcome,
  warn: (message: string) => void,
): void {
  if (sink === undefined || outcome.usage === undefined) return;
  if (outcome.usage.length === 0) return;
  try {
    sink(owner, outcome.usage);
  } catch (error) {
    warn(
      `[eta] could not count what session ${owner.sessionId} used: ${messageOf(error)}`,
    );
  }
}

/** The runtime a session's row names; a row that names none runs on eta's own loop. */
const runtimeOf = (runtime: string | undefined): string => runtime ?? "eta";

type AcpModels = (id: string) => readonly { id: string }[];

/** A session in this process. */
class LocalHandle implements SessionHandle {
  readonly #sessions: SessionsService;
  readonly #managed: ManagedSession;
  readonly #primary: string | null;
  readonly #acpModels: AcpModels | undefined;
  #stops = 0;
  readonly #usage: RunUsageSink | undefined;
  readonly #warn: (message: string) => void;

  constructor(
    sessions: SessionsService,
    managed: ManagedSession,
    usage: RunUsageSink | undefined,
    warn: (message: string) => void,
    acpModels: AcpModels | undefined,
    primary: string | null = null,
  ) {
    this.#primary = primary;
    this.#acpModels = acpModels;
    this.#sessions = sessions;
    this.#managed = managed;
    this.#usage = usage;
    this.#warn = warn;
  }

  get id(): string {
    return this.#managed.meta.id;
  }

  get running(): boolean {
    return this.#managed.session.runner.running;
  }

  steer(text: string, images?: PromptImage[]): Promise<void> {
    return this.#sessions.prompt(this.id, {
      text,
      mode: "steer",
      ifRunning: true,
      ...(images === undefined || images.length === 0 ? {} : { images }),
    });
  }

  model(): Promise<string | undefined> {
    return Promise.resolve(
      formatModelId(this.#managed.session.kernel.config.read("model")),
    );
  }

  modelInput() {
    const raw = this.#managed.session.kernel.config.read("model");
    if (raw === undefined) return Promise.resolve(undefined);
    // An external runtime with no explicit model runs that runtime's default.
    const runtime = this.#managed.meta.runtime;
    const identity =
      runtime !== undefined && raw.provider !== runtime
        ? { provider: runtime, modelId: "default" }
        : raw;
    const model = this.#managed.session.models.getModel(
      identity.provider,
      identity.modelId,
    );
    return Promise.resolve({
      id: { provider: identity.provider, modelId: identity.modelId },
      // Unresolved is for the caller's own catalogue; undeclared is text-only.
      input: model === undefined ? undefined : (model.input ?? ["text"]),
    });
  }

  lastSeq(): Promise<number> {
    return Promise.resolve(lastSeq(this.#managed));
  }

  run(
    prompt: string,
    keepGoing: () => boolean,
    images?: PromptImage[],
  ): Promise<RunOutcome> {
    const { meta, session } = this.#managed;
    const stops = this.#stops;
    const active = () => stops === this.#stops && keepGoing();
    return runWithBackups({
      agentId: meta.agentId,
      runtime: runtimeOf(meta.runtime),
      primary: this.#primary,
      images: !!images?.length,
      models: () => session.models,
      acpModels: async (id) => this.#acpModels?.(id) ?? [],
      current: () => this.model(),
      select: (model) => this.#sessions.modelSet(this.id, model),
      keepGoing: active,
      warn: this.#warn,
      run: async () => {
        const outcome = await runAndWait(this.#managed, prompt, active, images);
        this.#tellUsage(outcome);
        return outcome;
      },
    });
  }

  #tellUsage(outcome: RunOutcome): void {
    const { meta } = this.#managed;
    tellUsage(
      this.#usage,
      {
        sessionId: meta.id,
        agentId: meta.agentId,
        conversationId: meta.conversationId,
        cwd: meta.cwd,
      },
      outcome,
      this.#warn,
    );
  }

  get pending(): (() => PendingView) | undefined {
    const pending = this.#managed.pending;
    return pending === undefined ? undefined : () => pending();
  }

  get onPending(): ((listener: () => void) => () => void) | undefined {
    if (this.#managed.pending === undefined) return undefined;
    const on = kernelOn(this.#managed.session.kernel.ctx);
    return (listener) => {
      const off = on("runtime:background", () => listener());
      return () => void off();
    };
  }

  abort(): void {
    this.#stops++;
    this.#managed.session.runner.abort();
  }

  stop(): Promise<void> {
    this.abort();
    return Promise.resolve();
  }

  /**
   * The runtime's turn ended with work still running in the background: wait for the turn the
   * runtime opens on that work's end (`waitBackground`). That turn's usage is told like a run's.
   */
  pendingBackground(): number {
    return this.#managed.background?.() ?? 0;
  }

  backgrounded(wait: BackgroundWait): Promise<Backgrounded> {
    return waitBackground(this.#managed, wait).then((came) => {
      if (came.kind === "turn") this.#tellUsage(came.outcome);
      return came;
    });
  }

  onActivity(listener: (kind: DaemonRunEvent["kind"]) => void): () => void {
    const ctx = this.#managed.session.kernel.ctx;
    const offs = [
      kernelOn(ctx)("tool:start", () => listener("tool-start")),
      kernelOn(ctx)("tool:update", () => listener("tool-update")),
      kernelOn(ctx)("tool:end", () => listener("tool-end")),
      kernelOn(ctx)("message:start", () => listener("message")),
      kernelOn(ctx)("message:update", () => listener("message")),
      kernelOn(ctx)("message:end", () => listener("message")),
    ];
    return () => {
      for (const off of offs) off();
    };
  }
}

/** This process's own sessions, through the upstream session host. */
export class LocalPlace implements SessionPlace {
  readonly #opened: Map<string, string>;
  readonly #acpModels: AcpModels | undefined;
  readonly #warn: (message: string) => void;
  readonly #usage: RunUsageSink | undefined;
  #sessions: SessionsService | undefined;

  /**
   * `opened` is what each open session's prompt was read from (the engine fills it in when the
   * session host asks for the prompt), to know when a session has to be opened again.
   */
  constructor(options: {
    opened: Map<string, string>;
    acpModels?: AcpModels | undefined;
    warn: (message: string) => void;
    usage?: RunUsageSink | undefined;
  }) {
    this.#opened = options.opened;
    this.#acpModels = options.acpModels;
    this.#warn = options.warn;
    this.#usage = options.usage;
  }

  attach(sessions: SessionsService): void {
    this.#sessions = sessions;
  }

  detach(): void {
    this.#sessions = undefined;
  }

  /** A handle on a session this process has open; undefined when the host is not running. */
  handleOf(managed: ManagedSession): SessionHandle | undefined {
    return this.#sessions === undefined
      ? undefined
      : new LocalHandle(
          this.#sessions,
          managed,
          this.#usage,
          this.#warn,
          this.#acpModels,
        );
  }

  async ensure(input: EnsureInput): Promise<SessionHandle> {
    const sessions = this.#sessions;
    if (sessions === undefined)
      throw new Error("the session host is not running");
    const { agent, conversation } = input;
    if (input.existing !== null) {
      try {
        const { managed } = await sessions.open(input.existing);
        if (runtimeOf(managed.meta.runtime) === agent.runtime) {
          await this.#sync(sessions, input.existing, agent, input.stamp);
          return new LocalHandle(
            sessions,
            (await sessions.open(input.existing)).managed,
            this.#usage,
            this.#warn,
            this.#acpModels,
            agent.model,
          );
        }
        // The agent moved to another runtime: a conversation is one runtime's, so it starts over.
        this.#warn(
          `[eta] session ${input.existing} (agent ${agent.id} in ${conversation.id}) runs on ${runtimeOf(managed.meta.runtime)}, the agent on ${agent.runtime}; starting a new one`,
        );
      } catch (error) {
        // The row outlived its journal: say so, then start over rather than failing every wake.
        if (!messageOf(error).startsWith("no such session")) throw error;
        this.#warn(
          `[eta] session ${input.existing} (agent ${agent.id} in ${conversation.id}) is gone; starting a new one`,
        );
      }
    }
    const id = await sessions.create({
      cwd: input.cwd,
      title: `${conversation.name} · ${agent.name}`,
      agentId: agent.id,
      conversationId: conversation.id,
      ...(agent.runtime === "eta" ? {} : { runtime: agent.runtime }),
      ...(agent.model === null ? {} : { model: agent.model }),
      ...(agent.runtime !== "eta" || agent.persona === ""
        ? {}
        : { persona: agent.persona }),
    });
    input.created(id);
    if (agent.thinkingLevel !== null) {
      // The agent's level was saved without knowing what the model takes: one it does not take
      // is kept as the ask, and the session runs on the model's default.
      await sessions
        .thinkingLevel(id, agent.thinkingLevel, { fallback: true })
        .catch((error: unknown) => this.#warn(`[eta] ${messageOf(error)}`));
    }
    const handle = new LocalHandle(
      sessions,
      (await sessions.open(id)).managed,
      this.#usage,
      this.#warn,
      this.#acpModels,
      agent.model,
    );
    return handle;
  }

  async configure(
    sessionId: string,
    _machine: MachineRecord,
    settings: SessionSettings,
  ): Promise<void> {
    const sessions = this.#sessions;
    if (sessions === undefined)
      throw new Error("the session host is not running");
    if (settings.model !== undefined)
      await sessions.modelSet(sessionId, settings.model);
    if (settings.thinkingLevel !== undefined)
      await sessions.thinkingLevel(sessionId, settings.thinkingLevel, {
        fallback: true,
      });
  }

  release(sessionId: string, _machine: MachineRecord): Promise<RuntimeRelease> {
    const sessions = this.#sessions;
    if (sessions === undefined)
      return Promise.reject(new Error("the session host is not running"));
    return sessions.release(sessionId);
  }

  /**
   * An agent can be edited after its sessions exist. The model and the thinking level are given
   * to a session when it is made and are its own after that (`configure` is how an edit of the
   * agent overrides them). The
   * instructions and the persona are read when a session opens, so a session that was opened with
   * other ones is closed here and the open that follows reads the new ones. Never while it is
   * running: wakes are serial, so by the time one starts its session is idle.
   */
  async #sync(
    sessions: SessionsService,
    id: string,
    agent: AgentRecord,
    stamp: string,
  ): Promise<void> {
    await sessions.open(id);
    if (this.#opened.get(id) !== stamp) {
      await sessions.setMeta(id, {
        persona:
          agent.runtime !== "eta" || agent.persona === ""
            ? undefined
            : agent.persona,
      });
      await sessions.close(id);
    }
  }
}
