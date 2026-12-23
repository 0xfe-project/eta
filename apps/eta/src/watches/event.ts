import type { BoardTaskStatus, TaskActivityView } from "@eta/client-contracts";
/**
 * Waits on eta's own events (#1285 H): a reply on a task or in a conversation, another task
 * reaching a status, or a task's subtasks all ending. They share #778's watch row (`mode: "event"`),
 * its timeout and `onTimeout`, and its compare-and-set end; what differs is that nothing probes.
 *
 * - **Woken by the host's own events.** A comment on the task (`TaskRunner.deliver`), a task's status
 *   moving (`TaskBoard.onStatusChange`) or a message in a group (`WatchScheduler.ingestEvent`)
 *   brings the watches it concerns due now; the check reads the board and decides. An event watch
 *   is otherwise only due at its expiry: there is no interval and no polling.
 * - **Restarts.** The condition is read from the board, never from memory, so the scheduler's
 *   `start` makes every event watch due once: one whose condition became true while nobody looked
 *   (or before it was even kept) wakes on that check.
 *
 * The watch, as `wait_external` takes it:
 *
 * ```json
 * { "mode": "event",
 *   "condition": { "kind": "reply", "from": "user" },
 *   "handoff": "Carry on with what they said.", "timeoutMs": 3600000, "onTimeout": "wake" }
 * ```
 *
 * with `condition` one of
 * - `{ "kind": "reply", "from"?: "user" | "<agent name>", "since"?: ISO time }`: a comment on the
 *   task (or a message in the conversation when owned by one), at or after `since` (default: when
 *   the wait is kept), from whoever `from` names, else from anyone;
 * - `{ "kind": "task_status", "task": 12, "status": "done" | "in_review" | "blocked" | "ended" }`:
 *   another task gets there (`in_review` is also met by `done`; `ended` is done or cancelled; a task
 *   that is cancelled meets every status, since it will never reach the one asked for);
 * - `{ "kind": "subtasks_done" }`: every subtask of this task is done or cancelled (tasks only).
 *
 * A reply in a group, for `ask_group` (#1079): the host itself, not a model, keeps a reply watch with
 * `group: { conversationId }` (only {@link validateEventWatch} with `internal` takes it). Its replies
 * are the group's messages ({@link groupRepliesReader}), and whatever appends one calls
 * `WatchScheduler.ingestEvent({ kind: "group_message", conversationId })`.
 */
import type { Database } from "bun:sqlite";
import type { WatchOwnerKind, WatchTransition } from "./store";
import type { WatchValidationOptions } from "./tree";
import { validateWatchUrl } from "./link";
import { WATCH_MAX_TIMEOUT_MS } from "./tree";

/** The statuses `task_status` waits for. */
export const EVENT_TASK_STATUSES = [
  "done",
  "in_review",
  "blocked",
  "ended",
] as const;
type EventTaskStatus = (typeof EVENT_TASK_STATUSES)[number];

/** The state an event watch waits in, and the one it wakes in. */
export const EVENT_WAITING = "waiting";
const EVENT_MET = "met";

/** The most an event watch's handoff may take. */
export const EVENT_MAX_HANDOFF = 4000;
const MAX_HANDOFF = EVENT_MAX_HANDOFF;

/** The fields an event watch may have (what `persisted` adds is not what a caller sends). */
export const EVENT_WATCH_KEYS = [
  "mode",
  "condition",
  "handoff",
  "timeoutMs",
  "onTimeout",
] as const;
/** What a `reply` condition may name; only the host itself may name a `group`. */
export const EVENT_REPLY_CONDITION_KEYS = ["kind", "from", "since"] as const;
/** What a `task_status` condition may name. */
export const EVENT_TASK_STATUS_CONDITION_KEYS = [
  "kind",
  "task",
  "status",
] as const;
/** What a `subtasks_done` condition may name. */
export const EVENT_SUBTASKS_DONE_CONDITION_KEYS = ["kind"] as const;
/** What of one reply the wake carries. */
const REPLY_CHARS = 2000;
/** Replies the wake carries. */
const REPLIES_KEPT = 5;

/** Who a reply must come from. */
type ReplyFrom =
  | { kind: "user" }
  | { kind: "agent"; agentId: string; name: string };

export type EventCondition =
  | {
      kind: "reply";
      /** Null: anyone but the executor itself. */
      from: ReplyFrom | null;
      /** Replies at or after this time; null: from when the wait was kept. */
      since: number | null;
      /** A reply in this conversation (`ask_group`, or a conversation-owned watch). */
      group: { conversationId: string; afterSeq?: number } | null;
    }
  | {
      kind: "task_status";
      taskId: string;
      number: number;
      status: EventTaskStatus;
    }
  | { kind: "subtasks_done" };

/** An event watch, checked and resolved (names to ids), as its row keeps it. */
export interface EventWatch {
  mode: "event";
  condition: EventCondition;
  handoff: string;
  /** Optional explicit http(s) URL shown on the external wait card. */
  url?: string | undefined;
  timeoutMs: number;
  onTimeout: "wake" | "block";
}

export interface EventWatchIssue {
  path: string;
  message: string;
}

/** What validation looks up on the board. */
export interface EventWatchResolver {
  /** The task that waits (null when owned by a conversation). */
  taskId: string | null;
  /** An agent by name or id. */
  agent: (nameOrId: string) => { id: string; name: string } | undefined;
  /** A task by `#12`, `12` or id. */
  task: (ref: string) => { id: string; number: number } | undefined;
  /** How many subtasks the waiting task has. */
  subtasks: (taskId: string) => number;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `input` asks for an event watch (and so is checked here, not as a machine). */
export const isEventWatchInput = (input: unknown): boolean =>
  isObject(input) && input.mode === "event";

/**
 * The static check of an event watch, resolving the names it uses. `internal` is the host making a
 * watch itself (`ask_group`): only it may name a group directly. Conversation-owned reply watches
 * automatically bind to `options.conversationId`.
 */
export function validateEventWatch(
  input: unknown,
  resolve: EventWatchResolver,
  options: {
    internal?: boolean;
    ownerKind?: WatchOwnerKind;
    conversationId?: string;
  } & WatchValidationOptions = {},
): { ok: true; watch: EventWatch } | { ok: false; errors: EventWatchIssue[] } {
  const errors: EventWatchIssue[] = [];
  const fail = (path: string, message: string) =>
    errors.push({ path, message });
  if (!isObject(input))
    return {
      ok: false,
      errors: [{ path: "", message: "a watch is a JSON object" }],
    };
  const keys = (value: Json, allowed: readonly string[], path: string) => {
    for (const key of Object.keys(value))
      if (!allowed.includes(key))
        fail(
          path === "" ? key : `${path}.${key}`,
          `unknown field "${key}"; expected one of ${allowed.join(", ")}`,
        );
  };
  const persisted = options.persisted === true;
  keys(input, [...EVENT_WATCH_KEYS, ...(persisted ? ["url"] : [])], "");
  if (input.mode !== "event") fail("mode", 'must be "event"');

  let handoff = "";
  if (input.handoff !== undefined) {
    if (typeof input.handoff !== "string") fail("handoff", "must be a string");
    else if (input.handoff.length > MAX_HANDOFF)
      fail("handoff", `must be at most ${MAX_HANDOFF} characters`);
    else handoff = input.handoff;
  }

  let url: string | undefined;
  if (persisted && input.url !== undefined) {
    const checkedUrl = validateWatchUrl(input.url);
    if (!checkedUrl.ok) fail("url", checkedUrl.message);
    else url = checkedUrl.url;
  }

  const maxTimeoutMs = options.maxTimeoutMs ?? WATCH_MAX_TIMEOUT_MS;
  let timeoutMs = 0;
  const rawTimeout =
    input.timeoutMs === undefined ? options.defaultTimeoutMs : input.timeoutMs;
  if (typeof rawTimeout !== "number" || !Number.isInteger(rawTimeout))
    fail("timeoutMs", "must be a whole number of milliseconds");
  else if (rawTimeout <= 0) fail("timeoutMs", "must be above 0");
  else if (rawTimeout > maxTimeoutMs)
    fail(
      "timeoutMs",
      `${rawTimeout} ms is over ${Math.round(maxTimeoutMs / 3_600_000)} hours (${maxTimeoutMs} ms)`,
    );
  else timeoutMs = rawTimeout;

  let onTimeout: EventWatch["onTimeout"] = "wake";
  if (input.onTimeout !== undefined) {
    if (input.onTimeout === "wake" || input.onTimeout === "block")
      onTimeout = input.onTimeout;
    else fail("onTimeout", 'must be "wake" or "block"');
  }

  const condition = conditionOf(input.condition, resolve, options, fail, keys);
  if (errors.length > 0 || condition === undefined)
    return { ok: false, errors };
  return {
    ok: true,
    watch: {
      mode: "event",
      condition,
      handoff,
      ...(url === undefined ? {} : { url }),
      timeoutMs,
      onTimeout,
    },
  };
}

function conditionOf(
  raw: unknown,
  resolve: EventWatchResolver,
  options: {
    internal?: boolean;
    ownerKind?: WatchOwnerKind;
    conversationId?: string;
  },
  fail: (path: string, message: string) => void,
  keys: (value: Json, allowed: readonly string[], path: string) => void,
): EventCondition | undefined {
  const path = "condition";
  if (!isObject(raw)) {
    fail(
      path,
      'must be { "kind": "reply" | "task_status" | "subtasks_done", … }',
    );
    return undefined;
  }
  switch (raw.kind) {
    case "reply": {
      keys(
        raw,
        options.internal === true
          ? [...EVENT_REPLY_CONDITION_KEYS, "group"]
          : EVENT_REPLY_CONDITION_KEYS,
        path,
      );
      let from: ReplyFrom | null = null;
      if (raw.from !== undefined && raw.from !== null) {
        if (typeof raw.from !== "string" || raw.from.trim() === "")
          fail(`${path}.from`, 'must be "user" or the name of an agent');
        else if (raw.from.trim().toLowerCase() === "user")
          from = { kind: "user" };
        else {
          const agent = resolve.agent(raw.from.trim().replace(/^@/, ""));
          if (agent === undefined)
            fail(`${path}.from`, `no agent is called "${raw.from}"`);
          else from = { kind: "agent", agentId: agent.id, name: agent.name };
        }
      }
      let since: number | null = null;
      if (raw.since !== undefined && raw.since !== null) {
        const at =
          typeof raw.since === "number"
            ? raw.since
            : typeof raw.since === "string"
              ? Date.parse(raw.since)
              : Number.NaN;
        if (!Number.isFinite(at))
          fail(`${path}.since`, "must be a time (ISO 8601)");
        else since = at;
      }
      let group: { conversationId: string; afterSeq?: number } | null = null;
      if (raw.group !== undefined && raw.group !== null) {
        if (
          !isObject(raw.group) ||
          typeof raw.group.conversationId !== "string" ||
          raw.group.conversationId === ""
        )
          fail(`${path}.group`, "must be { conversationId }");
        else group = { conversationId: raw.group.conversationId };
      } else if (
        options.ownerKind === "conversation" &&
        options.conversationId !== undefined
      ) {
        group = { conversationId: options.conversationId };
      }
      return { kind: "reply", from, since, group };
    }
    case "task_status": {
      keys(raw, EVENT_TASK_STATUS_CONDITION_KEYS, path);
      const status = raw.status as EventTaskStatus;
      if (!EVENT_TASK_STATUSES.includes(status))
        fail(
          `${path}.status`,
          `must be one of ${EVENT_TASK_STATUSES.join(", ")}`,
        );
      const ref =
        typeof raw.task === "number"
          ? String(raw.task)
          : typeof raw.task === "string"
            ? raw.task.trim().replace(/^#/, "")
            : undefined;
      const task =
        ref === undefined || ref === "" ? undefined : resolve.task(ref);
      if (task === undefined) {
        fail(
          `${path}.task`,
          ref === undefined || ref === ""
            ? "must name a task (its number)"
            : `there is no task ${String(raw.task)}`,
        );
        return undefined;
      }
      if (resolve.taskId !== null && task.id === resolve.taskId) {
        fail(
          `${path}.task`,
          "a task cannot wait on its own status; finish it instead",
        );
        return undefined;
      }
      return {
        kind: "task_status",
        taskId: task.id,
        number: task.number,
        status,
      };
    }
    case "subtasks_done": {
      keys(raw, EVENT_SUBTASKS_DONE_CONDITION_KEYS, path);
      if (options.ownerKind === "conversation" || resolve.taskId === null) {
        fail(
          path,
          "subtasks_done is only available inside a task session; use task_status for a specific task",
        );
        return undefined;
      }
      if (resolve.subtasks(resolve.taskId) === 0) {
        fail(
          path,
          "this task has no subtasks to wait for; make them first (create_subtask)",
        );
        return undefined;
      }
      return { kind: "subtasks_done" };
    }
    default:
      fail(`${path}.kind`, 'must be "reply", "task_status" or "subtasks_done"');
      return undefined;
  }
}

/** The event watch a row keeps; throws when it does not read as one. */
export function eventWatchOf(spec: unknown): EventWatch {
  if (
    !isObject(spec) ||
    spec.mode !== "event" ||
    !isObject(spec.condition) ||
    typeof spec.condition.kind !== "string"
  )
    throw new Error("the watch is not an event watch");
  return spec as unknown as EventWatch;
}

/** What a watch does when it runs out of time, whatever its mode. */
export function onTimeoutOf(spec: unknown): "wake" | "block" {
  return isObject(spec) && spec.onTimeout === "block" ? "block" : "wake";
}

// ---- Checking -------------------------------------------------------------------------------

/** A reply as a check sees it. */
export interface EventReply {
  /** `user`, or an agent's id. */
  author: { kind: "user" } | { kind: "agent"; agentId: string };
  name: string;
  at: number;
  text: string;
  /** Agents this comment routed a wake to (cross-scope self-comments include the executor). */
  wakes?: readonly string[];
}

/** What a check reads of the board. */
export interface EventWatchReader {
  task: (
    id: string,
  ) =>
    | { id: string; number: number; title: string; status: BoardTaskStatus }
    | undefined;
  /** The task's subtasks. */
  subtasks: (
    id: string,
  ) => { id: string; number: number; title: string; status: BoardTaskStatus }[];
  /** The task's timeline (its comments among it). */
  activity: (taskId: string) => TaskActivityView[];
  /** Who an agent is called. */
  agentName: (agentId: string) => string | undefined;
  /** The task's executor, whose own words are not a reply. */
  executor: (taskId: string) => string | null;
  /** A group's messages from `since` on (or strictly after `afterSeq`). */
  groupReplies?: (
    conversationId: string,
    since: number,
    afterSeq?: number,
  ) => EventReply[];
}

export type EventCheck =
  /** `holds`: the condition is met and the watch wakes; `seen` is what the wake is told. */
  | { kind: "checked"; holds: boolean; label: string; seen: Json }
  /** It can never be met (the task it waits on is gone): the watch ends `failed`. */
  | { kind: "gone"; error: string };

/** Whether a reply is one the condition waits for. */
export function replyMatches(
  condition: Extract<EventCondition, { kind: "reply" }>,
  reply: Pick<EventReply, "author" | "wakes">,
  executor: string | null,
): boolean {
  const { author } = reply;
  const crossScopeExecutorWake =
    executor !== null &&
    Array.isArray(reply.wakes) &&
    reply.wakes.includes(executor);
  if (
    author.kind === "agent" &&
    author.agentId === executor &&
    !crossScopeExecutorWake
  )
    return false;
  const from = condition.from;
  if (from === null) return true;
  return from.kind === "user"
    ? author.kind === "user"
    : author.kind === "agent" && author.agentId === from.agentId;
}

/** A comment on a task as a reply, or undefined when it is not one (the system's). */
export function replyOfComment(
  activity: TaskActivityView,
  agentName: (agentId: string) => string | undefined,
): EventReply | undefined {
  if (activity.kind !== "comment" || activity.body === null) return undefined;
  const { actor } = activity;
  if (actor.kind === "user")
    return {
      author: { kind: "user" },
      name: "the user",
      at: activity.createdAt,
      text: activity.body,
    };
  if (actor.kind === "agent" && actor.agentId !== null) {
    const wakes = Array.isArray(activity.data.wakes)
      ? activity.data.wakes.filter((id): id is string => typeof id === "string")
      : [];
    return {
      author: { kind: "agent", agentId: actor.agentId },
      name: agentName(actor.agentId) ?? "an agent",
      at: activity.createdAt,
      text: activity.body,
      ...(wakes.length === 0 ? {} : { wakes }),
    };
  }
  return undefined;
}

/** The replies a wake carries, as its `seen`. */
export function repliesSeen(replies: readonly EventReply[]): Json {
  return {
    replies: replies.slice(0, REPLIES_KEPT).map((reply) => ({
      from: reply.name,
      at: new Date(reply.at).toISOString(),
      text:
        reply.text.length > REPLY_CHARS
          ? `${reply.text.slice(0, REPLY_CHARS)}…`
          : reply.text,
    })),
  };
}

/** Who a reply condition waits for, in words. */
function replyFromText(
  condition: Extract<EventCondition, { kind: "reply" }>,
): string {
  const who =
    condition.from === null
      ? "anyone"
      : condition.from.kind === "user"
        ? "the user"
        : condition.from.name;
  return condition.group === null
    ? `a reply from ${who}`
    : `a reply in the group from ${who}`;
}

const statusMet = (wanted: EventTaskStatus, status: BoardTaskStatus) =>
  wanted === "ended"
    ? status === "done" || status === "cancelled"
    : wanted === "in_review"
      ? status === "in_review" || status === "done"
      : status === wanted;

/** One check of an event watch, from what the board says now. Never throws on what it reads. */
export function checkEventWatch(
  watch: EventWatch,
  where: {
    ownerKind?: WatchOwnerKind;
    ownerId?: string;
    taskId?: string | null;
    agentId?: string | null;
    createdAt: number;
  },
  reader: EventWatchReader,
): EventCheck {
  const { condition } = watch;
  const ownerKind = where.ownerKind ?? "task";
  const taskId =
    where.taskId ?? (ownerKind === "task" ? (where.ownerId ?? "") : null);
  switch (condition.kind) {
    case "reply": {
      const afterSeq = condition.group?.afterSeq;
      const since =
        condition.since ?? (afterSeq !== undefined ? 0 : where.createdAt);
      const executor =
        ownerKind === "conversation"
          ? (where.agentId ?? null)
          : taskId === null
            ? null
            : reader.executor(taskId);
      const taskReplies =
        ownerKind === "conversation" || taskId === null
          ? []
          : reader
              .activity(taskId)
              .filter((entry) => entry.createdAt >= since)
              .map((entry) => replyOfComment(entry, reader.agentName))
              .filter((reply) => reply !== undefined);
      const groupReplies =
        condition.group === null
          ? []
          : (reader.groupReplies?.(
              condition.group.conversationId,
              since,
              afterSeq,
            ) ?? []);
      // Task-owned reply watches treat linked-group messages as cross-scope even when written by
      // the same agent (task broadcast rows are already excluded by groupRepliesReader).
      const groupExecutor = ownerKind === "conversation" ? executor : null;
      const met = [
        ...taskReplies.filter((reply) =>
          replyMatches(condition, reply, executor),
        ),
        ...groupReplies.filter((reply) =>
          replyMatches(condition, reply, groupExecutor),
        ),
      ].sort((a, b) => a.at - b.at);
      return {
        kind: "checked",
        holds: met.length > 0,
        label:
          met.length > 0
            ? `${met[0]!.name} replied`
            : `waiting for ${replyFromText(condition)}`,
        seen: repliesSeen(met),
      };
    }
    case "task_status": {
      const task = reader.task(condition.taskId);
      if (task === undefined)
        return {
          kind: "gone",
          error: `task #${condition.number}, which this wait was on, is gone`,
        };
      const met = statusMet(condition.status, task.status);
      const cancelled = task.status === "cancelled";
      return {
        kind: "checked",
        holds: met || cancelled,
        label:
          met || !cancelled
            ? `#${task.number} is ${task.status}`
            : `#${task.number} was cancelled, so it will not be ${condition.status}`,
        seen: {
          task: {
            number: task.number,
            title: task.title,
            status: task.status,
          },
          waitedFor: condition.status,
        },
      };
    }
    case "subtasks_done": {
      if (taskId === null)
        return { kind: "gone", error: "subtasks_done requires a task watch" };
      const subtasks = reader.subtasks(taskId);
      const open = subtasks.filter(
        (task) => task.status !== "done" && task.status !== "cancelled",
      );
      return {
        kind: "checked",
        holds: open.length === 0,
        label:
          open.length === 0
            ? "every subtask ended"
            : `${open.length} of ${subtasks.length} subtasks open`,
        seen: {
          subtasks: subtasks.map((task) => ({
            number: task.number,
            title: task.title,
            status: task.status,
          })),
        },
      };
    }
  }
}

/** What an event watch waits for, in a line. */
export function eventSummaryOf(watch: EventWatch): string {
  const { condition } = watch;
  switch (condition.kind) {
    case "reply":
      return replyFromText(condition);
    case "task_status":
      return `#${condition.number} to be ${condition.status}`;
    case "subtasks_done":
      return "every subtask to be done or cancelled";
  }
}

/**
 * A group's replies, from the conversations' own table: messages (not system rows) that are done,
 * from the user or an agent, at or after `since` (and strictly after `afterSeq` when given). What
 * `ask_group` (#1079) and conversation reply watches wait on.
 */
export function groupRepliesReader(
  db: Database,
  agentName: (agentId: string) => string | undefined,
): (conversationId: string, since: number, afterSeq?: number) => EventReply[] {
  return (conversationId, since, afterSeq) =>
    db
      .query<
        {
          author: string;
          agent_id: string | null;
          text: string;
          created_at: number;
        },
        [string, number, number | null, number | null]
      >(
        `SELECT author, agent_id, text, created_at FROM message
          WHERE conversation_id = ? AND created_at >= ?
            AND (? IS NULL OR seq > ?)
            AND kind IN ('message', 'mention')
            AND COALESCE(json_extract(data, '$.event'), '') NOT IN ('task_result', 'task_question', 'task_ask')
            AND status = 'done' AND author IN ('user', 'agent') AND text <> ''
          ORDER BY seq LIMIT 50`,
      )
      .all(conversationId, since, afterSeq ?? null, afterSeq ?? null)
      .map((row) =>
        row.author === "user"
          ? {
              author: { kind: "user" as const },
              name: "the user",
              at: row.created_at,
              text: row.text,
            }
          : {
              author: { kind: "agent" as const, agentId: row.agent_id ?? "" },
              name: agentName(row.agent_id ?? "") ?? "an agent",
              at: row.created_at,
              text: row.text,
            },
      );
}

/** What a met check writes as its watch ends `woken`: the move to {@link EVENT_MET} and what it saw. */
export function metPatch(
  watch: { currentState: string; history: WatchTransition[] },
  check: { label: string; seen: Json },
  at: number,
  kept = 50,
): {
  currentState: string;
  phaseLabel: string;
  history: WatchTransition[];
  lastResult: Json;
  lastError: null;
} {
  return {
    currentState: EVENT_MET,
    phaseLabel: check.label,
    history: [
      ...watch.history,
      { from: watch.currentState, to: EVENT_MET, label: check.label, at },
    ].slice(-kept),
    lastResult: { data: check.seen },
    lastError: null,
  };
}
