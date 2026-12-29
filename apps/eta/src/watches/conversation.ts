/**
 * Conversation watches (Captain & group chat agents, #1079 Phase 2): non-blocking, invisible
 * external waits with 4-layer automatic lifecycle GC and no dedicated client UI.
 *
 * - **Non-blocking creation**: `wait_for` validates, dry-runs one probe/check, persists the
 *   watch (atomically replacing any active watch sharing `dedupeKey`), and returns immediately while
 *   the conversation carries on.
 * - **Hard TTL + silent timeout/failure**: group watches default to 2h (max 24h), Captain watches
 *   default to 6h (max 72h). Timeouts transition silently to `timed_out` unless
 *   `notifyOnTimeout: true`; consecutive probe failures trip silently to `failed`.
 * - **Cascade cancel**: archiving/deleting a conversation, removing a member, or deleting an agent
 *   cancels matching active watches in place (`status = 'cancelled'`, never `DELETE`).
 * - **Targeted single-agent wake**: when a watch wakes (`woken`, or `timed_out` with
 *   `notifyOnTimeout: true`), ONLY the owning `(conversationId, agentId)` is woken with `handoff`
 *   and `lastResult`, via an internal `watch_wake` row hidden from users and teammates.
 */
import type { AgentRecord, AgentStore } from "../agents/store";
import type {
  ConversationRecord,
  ConversationStore,
} from "../conversations/store";
import type { Timeline } from "../conversations/timeline";
import type { MachineRecord } from "../machines/store";
import type { ProjectStore } from "../projects/store";
import type { EventCheck, EventWatchReader } from "./event";
import type { EsmWatchDryRun } from "./realm";
import type { WatchEnding, WatchSchedulerProbe } from "./scheduler";
import type { WatchRecord, WatchStore } from "./store";
import type { TimerWatchIssue } from "./timer";
import type { WatchDryRun } from "./tree";
import { CAPTAIN_KIND } from "../captain/policy";
import { partialCiFailureGuidance } from "./adapters";
import {
  checkEventWatch,
  EVENT_WAITING,
  isEventWatchInput,
  validateEventWatch,
} from "./event";
import { validateWatchUrl } from "./link";
import { dryRunEsmWatch, fitWatchExtract } from "./realm";
import { machineOfWatch } from "./scheduler";
import { WatchError } from "./store";
import { isTimerWatchInput, TIMER_WAITING, validateTimerWatch } from "./timer";
import { dryRunWatch } from "./tree";

export const GROUP_WATCH_DEFAULT_TIMEOUT_MS = 2 * 60 * 60 * 1000;
export const GROUP_WATCH_MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;
export const GROUP_WATCH_MAX_ACTIVE = 5;

export const CAPTAIN_WATCH_DEFAULT_TIMEOUT_MS = 6 * 60 * 60 * 1000;
export const CAPTAIN_WATCH_MAX_TIMEOUT_MS = 72 * 60 * 60 * 1000;
export const CAPTAIN_WATCH_MAX_ACTIVE = 10;

const WAKE_DATA_CHARS = 6000;
const HINT_SUMMARY_CHARS = 60;

type AnyWatchDryRun = WatchDryRun | EsmWatchDryRun;

export type ConversationWatchOutcome =
  | { kind: "invalid"; dryRun: Extract<AnyWatchDryRun, { ok: false }> }
  | { kind: "ready"; dryRun: Extract<AnyWatchDryRun, { ok: true }> }
  | { kind: "timer_invalid"; errors: TimerWatchIssue[] }
  | { kind: "event_invalid"; errors: { path: string; message: string }[] }
  | { kind: "event_ready"; check: Extract<EventCheck, { kind: "checked" }> }
  | { kind: "limit_exceeded"; limit: number }
  | {
      kind: "watching";
      watch: WatchRecord;
      replaced: WatchRecord | undefined;
      warnings: string[];
    };

export interface ConversationWatchDeps {
  store: WatchStore;
  probe: WatchSchedulerProbe;
  poke: () => void;
  conversations: ConversationStore;
  timeline?: Pick<Timeline, "active"> | undefined;
  agents: AgentStore;
  projects: ProjectStore;
  events?: EventWatchReader | undefined;
  resolveTask?:
    | ((ref: string) => { id: string; number: number } | undefined)
    | undefined;
  machineFor: (
    agent: AgentRecord,
    projectMachineId: string,
  ) => MachineRecord | undefined;
  wake: (input: {
    conversationId: string;
    agentId: string;
    text: string;
    data: Record<string, unknown>;
  }) => Promise<unknown>;
  warn: (message: string) => void;
  now?: (() => number) | undefined;
}

const clock = (at: number): string => new Date(at).toISOString();

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

function clipHint(text: string, max = HINT_SUMMARY_CHARS): string {
  const clean = oneLine(text).replace(/"/g, "'");
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

function seenOf(watch: WatchRecord): string {
  const data = watch.lastResult?.data;
  if (data === undefined || data === null) return "(no check got an answer)";
  let json = JSON.stringify(data, null, 2);
  if (json.length > WAKE_DATA_CHARS)
    json = `${json.slice(0, WAKE_DATA_CHARS)}\n… (cut)`;
  return `\`\`\`json\n${json}\n\`\`\``;
}

function trailOf(watch: WatchRecord, initial: string): string {
  return [
    `- ${clock(watch.createdAt)}: waiting from "${initial}"`,
    ...watch.history.map(
      (move) =>
        `- ${clock(move.at)}: ${move.from} → ${move.to}${move.label === null ? "" : ` (${move.label})`}`,
    ),
    `- now: "${watch.currentState}"${watch.phaseLabel === null ? "" : ` (${watch.phaseLabel})`}`,
  ].join("\n");
}

function conversationWakeMessageOf(
  watch: WatchRecord,
  end: Extract<WatchEnding["end"], "woken" | "timed_out">,
): string {
  let initial = watch.currentState;
  try {
    initial =
      watch.mode === "timer"
        ? TIMER_WAITING
        : watch.mode === "event"
          ? EVENT_WAITING
          : machineOfWatch(watch).initial;
  } catch {
    // Keep row state when spec cannot be re-parsed.
  }
  const why =
    end === "woken"
      ? watch.mode === "timer"
        ? `your timer reached ${clock(watch.nextCheckAt)}`
        : watch.mode === "event"
          ? `what you waited for happened${watch.phaseLabel === null ? "" : ` (${watch.phaseLabel})`}`
          : `it reached "${watch.currentState}"${watch.phaseLabel === null ? "" : ` (${watch.phaseLabel})`}, a state you said to wake on`
      : `it ran out of time (${clock(watch.expiresAt)}) while still in "${watch.currentState}"`;
  return [
    `Your non-blocking external wait "${watch.summary}" (watch ${watch.id}) is over: ${why}.`,
    `## State trail\n\n${trailOf(watch, initial)}`,
    `## What the last check saw\n\n${seenOf(watch)}`,
    end === "woken"
      ? partialCiFailureGuidance(watch.lastResult, "wait_for")
      : undefined,
    watch.handoff.trim() === ""
      ? undefined
      : `## Your handoff\n\n${watch.handoff.trim()}`,
    "## Carrying on\n\nAct on what the wait found and reply in this conversation if the user or teammates should know.",
  ]
    .filter((part) => part !== undefined)
    .join("\n\n");
}

export class ConversationWatchService {
  readonly #deps: ConversationWatchDeps;
  readonly #now: () => number;

  constructor(deps: ConversationWatchDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** TTL and active watch caps for a conversation (`captain` vs `group`). */
  limitsFor(conversation: Pick<ConversationRecord, "kind">): {
    defaultTimeoutMs: number;
    maxTimeoutMs: number;
    maxActive: number;
  } {
    return conversation.kind === CAPTAIN_KIND
      ? {
          defaultTimeoutMs: CAPTAIN_WATCH_DEFAULT_TIMEOUT_MS,
          maxTimeoutMs: CAPTAIN_WATCH_MAX_TIMEOUT_MS,
          maxActive: CAPTAIN_WATCH_MAX_ACTIVE,
        }
      : {
          defaultTimeoutMs: GROUP_WATCH_DEFAULT_TIMEOUT_MS,
          maxTimeoutMs: GROUP_WATCH_MAX_TIMEOUT_MS,
          maxActive: GROUP_WATCH_MAX_ACTIVE,
        };
  }

  /** Validate, dry-run, and persist a non-blocking watch for `(conversationId, agentId)`. */
  async create(
    input: {
      conversationId: string;
      agentId: string;
      turnMessageId?: string | null | undefined;
      summary: string;
      watch: unknown;
      url?: string | undefined;
      dedupeKey?: string | undefined;
      notifyOnTimeout?: boolean | undefined;
    },
    signal?: AbortSignal,
  ): Promise<ConversationWatchOutcome> {
    const summary = input.summary.trim();
    if (summary === "")
      throw new Error("say in a line what you are waiting for (summary)");
    const urlCheck = validateWatchUrl(input.url);
    if (!urlCheck.ok) throw new Error(`invalid url: ${urlCheck.message}`);
    const explicitUrl = urlCheck.url;
    const conversation = this.#deps.conversations.get(input.conversationId);
    if (conversation === undefined)
      throw new Error(`no such conversation: ${input.conversationId}`);
    if (conversation.archived)
      throw new Error("cannot create a watch in an archived conversation");
    const agent = this.#deps.agents.get(input.agentId);
    if (agent === undefined) throw new Error(`no such agent: ${input.agentId}`);
    const participant = this.#deps.conversations.participant(
      conversation.id,
      agent.id,
    );
    if (participant === undefined)
      throw new Error("you are no longer a member of this conversation");

    const project = this.#deps.projects.get(conversation.projectId);
    const machineId =
      participant.machineId ??
      (project === undefined
        ? null
        : (this.#deps.machineFor(agent, project.machineId)?.id ?? null));

    const limits = this.limitsFor(conversation);
    const turnMessageId =
      input.turnMessageId !== undefined
        ? input.turnMessageId?.trim() || null
        : (this.#turnMessageIdOf(conversation.id, agent.id) ?? null);
    const now = this.#now;
    let kept: Omit<
      Parameters<WatchStore["createOrReplace"]>[0],
      | "ownerKind"
      | "ownerId"
      | "agentId"
      | "turnMessageId"
      | "dedupeKey"
      | "notifyOnTimeout"
      | "maxActiveForOwner"
      | "machineId"
      | "summary"
    >;
    let warnings: string[];

    if (isTimerWatchInput(input.watch)) {
      const at = now();
      const checked = validateTimerWatch(input.watch, {
        now: at,
        maxTimeoutMs: limits.maxTimeoutMs,
      });
      if (!checked.ok) return { kind: "timer_invalid", errors: checked.errors };
      const spec = checked.watch;
      kept = {
        mode: "timer",
        handoff: spec.handoff,
        spec,
        initialState: TIMER_WAITING,
        phaseLabel: `wake at ${clock(spec.wakeAt)}`,
        lastResult: {
          data: { kind: "timer", wakeAt: spec.wakeAt, delayMs: spec.delayMs },
        },
        nextCheckAt: spec.wakeAt,
        expiresAt: spec.wakeAt,
        createdAt: at,
      };
      warnings = [];
    } else if (isEventWatchInput(input.watch)) {
      const events = this.#deps.events;
      if (events === undefined)
        throw new Error("this host does not keep waits on eta's own events");
      const checked = validateEventWatch(
        input.watch,
        {
          taskId: null,
          agent: (name) => {
            const found =
              this.#deps.agents.get(name) ??
              this.#deps.agents
                .list()
                .find(
                  (candidate) =>
                    candidate.name.toLowerCase() === name.toLowerCase(),
                );
            return found === undefined
              ? undefined
              : { id: found.id, name: found.name };
          },
          task: (ref) => this.#deps.resolveTask?.(ref),
          subtasks: () => 0,
        },
        {
          ownerKind: "conversation",
          conversationId: conversation.id,
          defaultTimeoutMs: limits.defaultTimeoutMs,
          maxTimeoutMs: limits.maxTimeoutMs,
        },
      );
      if (!checked.ok) return { kind: "event_invalid", errors: checked.errors };
      const spec = checked.watch;
      if (
        spec.condition.kind === "reply" &&
        spec.condition.since === null &&
        spec.condition.group !== null
      ) {
        const latestSeq =
          this.#deps.conversations.get(conversation.id)?.lastSeq ??
          conversation.lastSeq;
        spec.condition.group.afterSeq = latestSeq;
      }
      const at = now();
      const check = checkEventWatch(
        spec,
        {
          ownerKind: "conversation",
          ownerId: conversation.id,
          agentId: agent.id,
          createdAt: at,
        },
        events,
      );
      if (check.kind === "gone")
        return {
          kind: "event_invalid",
          errors: [{ path: "condition", message: check.error }],
        };
      if (check.holds) return { kind: "event_ready", check };
      kept = {
        mode: "event",
        handoff: spec.handoff,
        spec: explicitUrl === undefined ? spec : { ...spec, url: explicitUrl },
        initialState: EVENT_WAITING,
        phaseLabel: check.label,
        lastResult: { data: check.seen },
        nextCheckAt: at + spec.timeoutMs,
        expiresAt: at + spec.timeoutMs,
        createdAt: at,
      };
      warnings = [];
    } else {
      const probe = (
        spec: Parameters<WatchSchedulerProbe>[0],
        options: { signal?: AbortSignal | undefined },
      ) =>
        this.#deps.probe(spec, machineId, {
          signal: options.signal ?? new AbortController().signal,
        });
      const isEsm =
        typeof input.watch === "object" &&
        input.watch !== null &&
        !Array.isArray(input.watch) &&
        (input.watch as { mode?: unknown }).mode === "esm";
      const dryRun: AnyWatchDryRun = isEsm
        ? await dryRunEsmWatch(input.watch, probe, {
            signal,
            now: this.#deps.now?.(),
            defaultTimeoutMs: limits.defaultTimeoutMs,
            maxTimeoutMs: limits.maxTimeoutMs,
          })
        : await dryRunWatch(input.watch, probe, {
            signal,
            defaultTimeoutMs: limits.defaultTimeoutMs,
            maxTimeoutMs: limits.maxTimeoutMs,
          });
      if (!dryRun.ok) return { kind: "invalid", dryRun };
      if (dryRun.decision.wake) return { kind: "ready", dryRun };
      const at = now();
      const { machine: spec, decision } = dryRun;
      const specWithLink =
        explicitUrl !== undefined
          ? { ...spec, url: explicitUrl }
          : "probedLink" in dryRun &&
              dryRun.probedLink !== undefined &&
              (spec as { url?: string }).url === undefined
            ? { ...spec, probedLink: dryRun.probedLink }
            : spec;
      kept = {
        mode: spec.mode,
        handoff: spec.handoff,
        spec: specWithLink,
        initialState: decision.state,
        phaseLabel: decision.phaseLabel,
        vars: "vars" in dryRun ? dryRun.vars : {},
        history: decision.moves.map((move) => ({ ...move, at })),
        lastEffects: "effects" in dryRun ? dryRun.effects : [],
        lastResult:
          "result" in dryRun
            ? (dryRun.result as unknown as Record<string, unknown>)
            : Object.hasOwn(dryRun, "extract")
              ? fitWatchExtract(dryRun.extract)
              : null,
        nextCheckAt: at + decision.intervalMs,
        expiresAt: at + spec.timeoutMs,
        createdAt: at,
      };
      warnings = dryRun.warnings;
    }

    // Re-check liveness after the async probe in case the conversation archived or member left.
    const currentConversation = this.#deps.conversations.get(conversation.id);
    if (
      currentConversation === undefined ||
      currentConversation.archived ||
      this.#deps.agents.get(agent.id) === undefined ||
      this.#deps.conversations.participant(conversation.id, agent.id) ===
        undefined
    ) {
      throw new Error(
        "this conversation or your membership ended while checking the watch",
      );
    }

    let created: { watch: WatchRecord; replaced: WatchRecord | undefined };
    try {
      created = this.#deps.store.createOrReplace({
        ...kept,
        ownerKind: "conversation",
        ownerId: conversation.id,
        agentId: agent.id,
        turnMessageId,
        dedupeKey: input.dedupeKey,
        notifyOnTimeout: input.notifyOnTimeout === true,
        maxActiveForOwner: limits.maxActive,
        machineId,
        summary,
      });
    } catch (error) {
      if (error instanceof WatchError && error.code === "limit_exceeded") {
        return { kind: "limit_exceeded", limit: limits.maxActive };
      }
      throw error;
    }
    this.#deps.poke();
    return {
      kind: "watching",
      watch: created.watch,
      replaced: created.replaced,
      warnings,
    };
  }

  /** List watches owned by `(conversationId, agentId)`. */
  list(
    conversationId: string,
    agentId: string,
    includeEnded = false,
  ): WatchRecord[] {
    return this.#deps.store.listForOwner("conversation", conversationId, {
      agentId,
      includeEnded,
      limit: 20,
    });
  }

  /** Cancel one active watch in a conversation on behalf of the user (any member agent's watch). */
  cancel(
    conversationId: string,
    watchId: string,
    reason: string,
  ): WatchRecord | undefined;
  /** Cancel one watch (by id or dedupeKey) or all active watches owned by `(conversationId, agentId)`. */
  cancel(
    conversationId: string,
    agentId: string,
    input: {
      watchId?: string | undefined;
      dedupeKey?: string | undefined;
      all?: boolean | undefined;
      reason?: string | undefined;
    },
  ): { cancelled: WatchRecord[]; error?: string };
  cancel(
    conversationId: string,
    agentIdOrWatchId: string,
    inputOrReason:
      | string
      | {
          watchId?: string | undefined;
          dedupeKey?: string | undefined;
          all?: boolean | undefined;
          reason?: string | undefined;
        },
  ): WatchRecord | undefined | { cancelled: WatchRecord[]; error?: string } {
    if (typeof inputOrReason === "string") {
      const watchId = agentIdOrWatchId.trim();
      if (watchId === "") throw new Error("cancelWatch needs watchId");
      const exact = this.#deps.store.get(watchId);
      if (
        exact === undefined ||
        exact.ownerKind !== "conversation" ||
        exact.ownerId !== conversationId
      ) {
        throw new Error(
          `no such watch in conversation ${conversationId}: ${watchId}`,
        );
      }
      if (exact.status !== "active") return undefined;
      const reason = inputOrReason.trim() || "cancelled_by_user";
      const ended = this.#deps.store.cancel(exact.id, reason);
      if (ended !== undefined) this.#deps.poke();
      return ended;
    }
    const agentId = agentIdOrWatchId;
    const input = inputOrReason;
    const reason = input.reason?.trim() || "Cancelled by agent.";
    if (input.all === true) {
      const cancelled = this.#deps.store.cancelAllForOwner(
        "conversation",
        conversationId,
        reason,
        agentId,
      );
      if (cancelled.length > 0) this.#deps.poke();
      return { cancelled };
    }
    if (input.dedupeKey !== undefined && input.dedupeKey.trim() !== "") {
      const key = input.dedupeKey.trim();
      const found = this.#deps.store
        .activeForOwner("conversation", conversationId, agentId)
        .find((watch) => watch.dedupeKey === key);
      if (found === undefined)
        return {
          cancelled: [],
          error: `no active watch with dedupeKey "${key}" in this conversation`,
        };
      const ended = this.#deps.store.cancel(found.id, reason);
      if (ended !== undefined) this.#deps.poke();
      return { cancelled: ended === undefined ? [] : [ended] };
    }
    if (input.watchId !== undefined && input.watchId.trim() !== "") {
      const ref = input.watchId.trim();
      const exact = this.#deps.store.get(ref);
      if (exact !== undefined) {
        if (
          exact.ownerKind !== "conversation" ||
          exact.ownerId !== conversationId ||
          exact.agentId !== agentId
        ) {
          return {
            cancelled: [],
            error: "you can only cancel your own watches in this conversation",
          };
        }
        if (exact.status !== "active") {
          return {
            cancelled: [],
            error: `watch ${exact.id} is already ${exact.status}`,
          };
        }
        const ended = this.#deps.store.cancel(exact.id, reason);
        if (ended !== undefined) this.#deps.poke();
        return { cancelled: ended === undefined ? [] : [ended] };
      }
      if (ref.length >= 8) {
        const matches = this.#deps.store
          .activeForOwner("conversation", conversationId, agentId)
          .filter((watch) => watch.id.startsWith(ref));
        if (matches.length === 1) {
          const ended = this.#deps.store.cancel(matches[0]!.id, reason);
          if (ended !== undefined) this.#deps.poke();
          return { cancelled: ended === undefined ? [] : [ended] };
        }
        if (matches.length > 1) {
          return {
            cancelled: [],
            error: `multiple active watches match prefix "${ref}"`,
          };
        }
      }
      return {
        cancelled: [],
        error: `no active watch "${ref}" found for you in this conversation`,
      };
    }
    return {
      cancelled: [],
      error: "pass watchId, dedupeKey, or all: true",
    };
  }

  /** Compact 1-line active-watch summary injected ONLY into the owning agent's briefing. */
  activeHint(conversationId: string, agentId: string): string | undefined {
    const active = this.#deps.store.activeForOwner(
      "conversation",
      conversationId,
      agentId,
    );
    if (active.length === 0) return undefined;
    const items = active.map((watch) => {
      const key =
        watch.dedupeKey === null ? "" : ` [${oneLine(watch.dedupeKey)}]`;
      return `${watch.id} "${clipHint(watch.summary)}"${key}`;
    });
    return `[active watches (${active.length}): ${items.join(", ")} — use cancel_watch or list_watches]`;
  }

  /**
   * Liveness check called by WatchScheduler before probing or firing a wake. Returns a non-empty
   * cancellation reason when the owning conversation/membership/agent is gone or archived.
   */
  isAlive(watch: WatchRecord): string | undefined {
    if (watch.ownerKind !== "conversation") return undefined;
    const conversation = this.#deps.conversations.get(watch.ownerId);
    if (conversation === undefined) return "Conversation deleted.";
    if (conversation.archived) return "Conversation archived.";
    if (
      watch.agentId === null ||
      this.#deps.agents.get(watch.agentId) === undefined
    )
      return "Agent deleted.";
    if (
      this.#deps.conversations.participant(conversation.id, watch.agentId) ===
      undefined
    )
      return "Agent removed from conversation.";
    return undefined;
  }

  /** Handle a conversation watch that ended in the scheduler. */
  handleEnded({ watch, end }: WatchEnding): void {
    if (watch.ownerKind !== "conversation" || watch.agentId === null) return;
    if (end === "timed_out" && !watch.notifyOnTimeout) return;
    if (end === "failed") {
      this.#deps.warn(
        `[eta] conversation watch ${watch.id} ("${watch.summary}") ended silently after ${watch.consecutiveFailures} probe failure(s): ${watch.lastError ?? "unknown"}`,
      );
      return;
    }
    if (this.isAlive(watch) !== undefined) return;
    const text = conversationWakeMessageOf(watch, end);
    void this.#deps
      .wake({
        conversationId: watch.ownerId,
        agentId: watch.agentId,
        text,
        data: {
          event: "watch_wake",
          watchWake: {
            watchId: watch.id,
            agentId: watch.agentId,
            summary: watch.summary,
            end,
            state: watch.currentState,
            dedupeKey: watch.dedupeKey,
          },
        },
      })
      .catch((error: unknown) => {
        this.#deps.warn(
          `[eta] conversation watch ${watch.id} ended, but ${watch.agentId} could not be woken in ${watch.ownerId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
  }

  /** Cascade-cancel all active watches of a conversation (archived or deleted). */
  cancelForConversation(conversationId: string, reason: string): number {
    const ended = this.#deps.store.cancelAllForOwner(
      "conversation",
      conversationId,
      reason,
    );
    if (ended.length > 0) this.#deps.poke();
    return ended.length;
  }

  /** Cascade-cancel all active watches of one member removed from a conversation. */
  cancelForMember(
    conversationId: string,
    agentId: string,
    reason: string,
  ): number {
    const ended = this.#deps.store.cancelAllForOwner(
      "conversation",
      conversationId,
      reason,
      agentId,
    );
    if (ended.length > 0) this.#deps.poke();
    return ended.length;
  }

  /** Cascade-cancel all active watches owned by a deleted agent across all conversations. */
  cancelForAgent(agentId: string, reason: string): number {
    const ended = this.#deps.store.cancelAllForAgent(agentId, reason);
    if (ended.length > 0) this.#deps.poke();
    return ended.length;
  }

  #turnMessageIdOf(
    conversationId: string,
    agentId: string,
  ): string | undefined {
    const active = this.#deps.timeline?.active(conversationId);
    if (active === undefined) return undefined;
    const running = active.find(
      (row) =>
        row.agentId === agentId &&
        (row.status === "working" || row.status === "waiting_for_input"),
    );
    if (running !== undefined) return running.id;
    return active.find((row) => row.agentId === agentId)?.id;
  }
}
