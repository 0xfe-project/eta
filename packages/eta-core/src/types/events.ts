/**
 * The kernel's event vocabulary, and the one cast that puts it on the cordis bus.
 *
 * Deliberately not a `declare module "cordis"` augmentation: a package meant to
 * be a stable floor should not widen its dependency's interfaces. The cast
 * lives here, once, and every call site stays checked against `KernelEvents`.
 *
 * Vocabulary discipline, aligned with eta-agent's events.ts:
 * - names are `category:action`, with eta-agent's categories;
 * - payloads mirror eta-agent's HarnessEventPayload shapes and are pure-data
 *   snapshots — nothing here hands out live objects from the runner or a
 *   service;
 * - a name enters `KernelEvents` only when something emits it.
 */
import type { Context } from "cordis";
import type { RunFailure } from "../kernel/failure";
import type { GoalStatus } from "../kernel/goal";
import type { UsageRow } from "../storage/types";
import type { Entry, GoalPayload } from "./entries";
import type { JsonValue } from "./json";
import type {
  AgentMessage,
  AssistantMessage,
  AssistantMessageEvent,
  Usage,
} from "./messages";
import type { PersonaCard } from "./persona";
import type { TaskChange } from "./tasks";

export type GoalStatusName = "none" | GoalStatus;

export interface GoalEvents {
  /** Fires with every transition; `payload.kind` carries the action. */
  "goal:changed": GoalPayload & {
    statusBefore: GoalStatusName;
    roundCount: number;
  };
  "goal:cleared": { objective: string | undefined };
}

export interface PersonaEvents {
  "persona:loaded": { card: PersonaCard };
  "persona:switched": { active: PersonaCard[]; missing: string[] };
  /** Degraded mode: a referenced persona card is absent; the session survives. */
  "persona:missing": { id: string };
}

export interface TaskEvents {
  "task:created": TaskChange;
  "task:updated": TaskChange;
  "task:removed": TaskChange;
  /** Semantic alias, fires alongside `task:updated` on that transition. */
  "task:completed": TaskChange;
  /** Semantic alias, fires alongside `task:updated` on that transition. */
  "task:cancelled": TaskChange;
}

/** Per-part token estimates for the context donut; runner reports, UI computes. */
export interface ContextPartStats {
  system: number;
  persona: number;
  user: number;
  assistant: number;
  toolDefs: number;
  total: number;
}

export interface TurnEvents {
  /** A run started. */
  "turn:run-start": { runId: string; startedAt: number };
  /** A turn started, with the resolved context assembly stats. */
  "turn:start": {
    runId: string;
    turnId: string;
    contextParts: ContextPartStats;
  };
  /** A turn's provider generation settled. */
  "turn:end": {
    runId: string;
    turnId: string;
    message: AssistantMessage;
    toolResults: AgentMessage[];
    usage: Usage;
  };
  /**
   * The run failed. Emitted once, before the run's durability flush and before
   * `turn:run-end`, so the journaling subscriber can record the failure and the
   * flush lands it: by the time `turn:run-end` reports `failed`, the record is
   * on disk. A cancelled run is `aborted`, never this.
   */
  "turn:run-failed": {
    runId: string;
    error: string;
    failedAt: number;
    /** The classified failure, when the run failed on one (never on a cancel). */
    failure?: RunFailure | undefined;
  };
  /** The run ended: a clean stop, a failure, or the caller cancelling it. */
  "turn:run-end": {
    runId: string;
    turns: number;
    endedAt: number;
    status: "completed" | "failed" | "aborted";
    error?: string;
  };
}

export interface MessageEvents {
  /** A provider generation opened. */
  "message:start": { runId: string; turnId: string };
  /** One stream frame: the delta plus the message as it stands. Snapshots, not live refs. */
  "message:update": {
    runId: string;
    turnId: string;
    message: AgentMessage;
    event: AssistantMessageEvent;
  };
  /**
   * The generation in flight was stopped and its partial output thrown away;
   * a new attempt follows in the same turn. Anything showing the half-written
   * message must drop it. The discarded text is never journaled — only this
   * fact and the messages the interrupt injected (as ordinary `message:end`).
   */
  "generation:interrupted": {
    runId: string;
    turnId: string;
    reason: string;
    source?: string;
    /** Which interruption of this turn's generation this is (1-based). */
    count: number;
    /** Characters of text, thinking and tool arguments that were thrown away. */
    discardedChars: number;
    /** What the discarded attempt had cost so far. */
    usage: Usage;
    /** How many messages the interrupt added to the transcript. */
    injected: number;
  };
  /**
   * A message became part of the transcript. The entry id does not exist yet:
   * the journaling subscriber assigns it and announces `entry:added`.
   */
  "message:end": { runId?: string; message: AgentMessage; terminate?: true };
}

export interface PromptEvents {
  /** Emitted once the system prompt and context are assembled for a request. */
  "prompt:assembled": {
    runId: string;
    systemPromptChars: number;
    messages: number;
    attempt: number;
  };
}

export interface ToolEvents {
  "tool:start": {
    runId: string;
    turnId: string;
    toolCallId: string;
    toolName: string;
    args: unknown;
  };
  /**
   * One progress report from a running tool (a streamed command's output, an
   * edit's progress). Transient by design: partial results are never journaled.
   */
  "tool:update": {
    runId: string;
    turnId: string;
    toolCallId: string;
    toolName: string;
    partialResult: unknown;
    /** The tool marked this update as one worth keeping (bash does, every 2s). */
    checkpoint?: boolean;
  };
  "tool:end": {
    runId: string;
    turnId: string;
    toolCallId: string;
    toolName: string;
    result: unknown;
    isError: boolean;
    terminate: boolean;
    /** Wall-clock ms of the call; middleware authors measure, not the runner. */
    durationMs: number;
  };
}

export interface CompactionEvents {
  "compaction:start": {
    runId: string;
    reason: "manual" | "threshold" | "overflow";
    startedAt: number;
  };
  "compaction:end": {
    runId: string;
    reason: "manual" | "threshold" | "overflow";
    endedAt: number;
    status: "completed" | "declined" | "failed";
    /** What the context was replaced with; the journaling subscriber writes it. */
    summary?: string;
    retainedTail?: AgentMessage[];
    tokensBefore?: number;
    details?: JsonValue;
    usage?: Usage;
    error?: string;
  };
  /**
   * An external runtime compacting its own context (Claude Code's `/compact`, a runtime's
   * automatic one). eta holds none of that context, so nothing is journaled from it: it is told
   * so the session can say it is compacting while it does. `end` follows every `start`.
   */
  "compaction:runtime": {
    phase: "start" | "end";
    reason: "manual" | "threshold";
    at: number;
    /** On `end`: what became of it. */
    status?: "completed" | "declined" | "failed";
    error?: string;
  };
}

export interface RetryEvents {
  /** A retryable failure scheduled another attempt, with the backoff that follows. */
  "retry:scheduled": {
    runId: string;
    step: string;
    /** The attempt that will run next (1-based). */
    attempt: number;
    maxAttempts: number;
    delayMs: number;
    notBefore: number;
    errorMessage: string;
    /**
     * Why another attempt is being made: a transient failure after a backoff,
     * or a request that was refused and whose transcript was just repaired.
     */
    reason?: "transient" | "repair" | undefined;
  };
  /** The backoff elapsed and the retried call is starting. */
  "retry:start": {
    runId: string;
    step: string;
    attempt: number;
  } /** A retried call finished: success, or the failure that ended the run. */;
  "retry:end": {
    runId: string;
    step: string;
    attempt: number;
    success: boolean;
    finalError?: string;
  };
}

export interface BtwEvents {
  /** A side thread was opened; its kind decides whether it inherits the run's context. */
  "btw:opened": { threadId: string; kind: "contextual" | "tangent" };
  /** A question went out to the side model. */
  "btw:asking": { threadId: string };
  /** An exchange was recorded in the thread (eta-agent's action name for it). */
  "btw:injected": { threadId: string };
  /** The side request failed; no exchange was recorded, so no fake answer replays. */
  "btw:failed": { threadId: string; message: string };
  /** The thread's notes were written to the main session. */
  "btw:saved": { threadId: string };
  "btw:cleared": { threadId: string };
  /** A handoff text was handed to the main run. */
  "btw:summarized": { threadId: string };
}

export interface EntryEvents {
  /** A journaled entry, with the id the journal assigned it. */
  "entry:added": { entry: Entry };
}

export interface UsageEvents {
  "context:invalidated": {
    reason: "compacted" | "model";
    at: number;
    compactedAt?: number;
    model?: string;
    nativeSessionId?: string;
    runId?: string;
  };
  /** A root runtime observation, bound to the run that subscribed to the native stream. */
  "context:observed": {
    runId: string;
    nativeSessionId: string;
    model: string;
    observedAt: number;
    compactedAt?: number;
    used: number | null;
    window: number | null;
    reason?: "compacted" | "model" | "inconsistent" | "missing";
  };
  /** A runtime reported the prompt's bill after its last assistant message was closed. */
  "usage:detached": { usage: Usage };
  /** One usage measurement landed; totals are the session aggregate after it. */
  "usage:recorded": { row: UsageRow; totals: Usage };
}

export interface StateEvents {
  /** A configuration property changed; the runner reads config live, so this is how a UI learns. */
  "state:config-update": {
    property: string;
    value: unknown;
    previous: unknown;
  };
}

export interface StorageEvents {
  "storage:appended": { entry: Entry };
  "storage:compacted": { before: number; after: number };
  "storage:error": { op: string; error: string };
}

export interface QueueEvents {
  /** The inbox changed; the runner reports what is left after taking its share. */
  "queue:update": { queues: { entryId: string; kind: string }[] };
}

/**
 * What a subagent pool announces. Only transitions, and only the ones a panel needs:
 * a spawn is already visible as the tool call that caused it.
 */
export interface SubagentEvents {
  "subagents:completed": { id: string; parentId: string | undefined };
  "subagents:failed": { id: string; parentId: string | undefined };
  "subagents:steered": {
    id: string;
    parentId: string | undefined;
    note: string;
  };
}

/**
 * One piece of work an external runtime runs in the background for the agent (a backgrounded
 * build, a subagent): what keeps a session pending after its turn ended. The runtime's own
 * housekeeping is not one.
 */
export interface RuntimeBackgroundTask {
  /** The runtime's id for the task. */
  id: string;
  /** What the runtime called it when it started (its description), else its kind. */
  name: string;
  /** Epoch milliseconds. */
  startedAt: number;
  /** Its latest state as the runtime reports it. */
  status: "pending" | "running" | "paused";
  /** The runtime's latest word on it (a progress description), when it gave one after the start. */
  detail?: string | undefined;
}

/**
 * What came of asking the runtime to stop one of its tasks (`stopTask`). `stopped` is only the
 * runtime's acknowledgement: the task's end is told by the runtime as it happens
 * (`runtime:background`), not by this answer.
 */
export type RuntimeTaskStop =
  | { stopped: true }
  | { stopped: false; reason: string };

export interface BackgroundEvents {
  /**
   * The background work of the session's runtime changed: a task started, moved, said something
   * new or ended. `tasks` is all of it now; empty means the session is not pending on any.
   */
  "runtime:background": { tasks: RuntimeBackgroundTask[]; at: number };
}

export interface InjectEvents {
  /** A message entered the kernel through `inject()`. */
  "inject:received": { message: AgentMessage };
}

export interface KernelEvents
  extends BtwEvents,
    BackgroundEvents,
    CompactionEvents,
    EntryEvents,
    GoalEvents,
    PersonaEvents,
    TaskEvents,
    TurnEvents,
    MessageEvents,
    PromptEvents,
    QueueEvents,
    RetryEvents,
    ToolEvents,
    UsageEvents,
    StateEvents,
    StorageEvents,
    SubagentEvents,
    InjectEvents {}

/** A bus emit that is checked against the kernel's own vocabulary. */
export type Emit = <K extends keyof KernelEvents>(
  name: K,
  payload: KernelEvents[K],
) => void;

/** The mirror of `Emit` for consumers: a checked `on`. */
export type On = <K extends keyof KernelEvents>(
  name: K,
  listener: (payload: KernelEvents[K]) => void,
) => () => boolean;

/**
 * The single cast. Cordis' `emit`/`on` are keyed on its own `Events`
 * interface, which cannot see the kernel's names without an augmentation;
 * this bridges it without widening cordis' surface.
 */
export function kernelEmit(ctx: Context): Emit {
  const raw = (
    ctx as unknown as { emit: (name: string, payload: unknown) => void }
  ).emit.bind(ctx);
  return raw as Emit;
}

/** The mirror of `kernelEmit`, for plugins and the host that consume the bus. */
export function kernelOn(ctx: Context): On {
  const raw = (
    ctx as unknown as {
      on: (name: string, listener: (payload: unknown) => void) => () => boolean;
    }
  ).on.bind(ctx);
  return raw as On;
}
