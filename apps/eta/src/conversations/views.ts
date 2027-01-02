/**
 * Conversations as the wire shows them: a row of the list, the conversation's own facts, and its
 * members. Each is a read of the database at the moment it is asked for.
 */
import type {
  ConversationInfo,
  ConversationKind,
  ConversationSummary,
  ConversationWatchView,
  MemberView,
  PendingView,
} from "@eta/client-contracts";
import type { SessionsService } from "@eta/server";
import type { WatchRecord, WatchStore } from "../watches/store";
import type { ConversationRecord, ConversationStore } from "./store";
import type { Timeline } from "./timeline";

export interface ViewDeps {
  conversations: ConversationStore;
  timeline: Timeline;
  /** What members' sessions run in the background; without it, members show none. */
  pending?: MemberPending;
  movingToTaskReplyId?: (
    conversationId: string,
    agentId: string,
  ) => string | undefined;
  /** Active conversation watches (`wait_for`); without it, conversations expose `[]`. */
  watches?: Pick<WatchStore, "activeForOwner" | "onChange">;
}

/**
 * The background work of this process's sessions, for the member list: read from the session host
 * once the conversations plugin has it (`attach`). A daemon's session says none, for now.
 */
export class MemberPending {
  #sessions: SessionsService | undefined;

  attach(sessions: SessionsService): void {
    this.#sessions = sessions;
  }

  detach(): void {
    this.#sessions = undefined;
  }

  of(sessionId: string | null): PendingView | undefined {
    if (sessionId === null) return undefined;
    const tasks = this.#sessions?.pending(sessionId) ?? [];
    return tasks.length === 0
      ? undefined
      : { background: tasks.length, tasks: tasks.map((task) => ({ ...task })) };
  }
}

/**
 * What a group is called when nobody named it: the project it lives in, so a second group in the
 * same project is a second row with the same name. Only a project with no name at all falls back
 * to its members, because a group with an empty name is a row nobody can tell apart.
 */
export function defaultGroupName(
  projectName: string,
  memberNames: readonly (string | undefined)[],
): string {
  if (projectName !== "") return projectName;
  return memberNames.filter((name) => name !== undefined).join(", ");
}

export function membersOf(
  deps: ViewDeps,
  conversationId: string,
): MemberView[] {
  const activity = deps.timeline.memberActivity(conversationId);
  return deps.conversations.participants(conversationId).map((member) => {
    // Background work does not make a member busy: it is free, with a badge.
    const pending = deps.pending?.of(member.sessionId);
    const movingToTaskReplyId = deps.movingToTaskReplyId?.(
      conversationId,
      member.agentId,
    );
    return {
      agentId: member.agentId,
      sessionId: member.sessionId,
      lastSeq: member.lastSeq,
      ...(activity.get(member.agentId) ?? { status: "idle" }),
      ...(pending === undefined ? {} : { pending }),
      ...(movingToTaskReplyId === undefined ? {} : { movingToTaskReplyId }),
    };
  });
}

export function summaryOf(
  deps: ViewDeps,
  conversation: ConversationRecord,
): ConversationSummary {
  const digest = deps.timeline.digest(conversation.id, conversation.readSeq);
  return {
    id: conversation.id,
    projectId: conversation.projectId,
    kind: conversation.kind as ConversationKind,
    name: conversation.name,
    archived: conversation.archived,
    stewardId: conversation.stewardId,
    participants: membersOf(deps, conversation.id),
    lastSeq: conversation.lastSeq,
    readSeq: conversation.readSeq,
    unread: digest.unread,
    preview: digest.preview,
    lastMessageAt: digest.lastMessageAt,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  };
}

export function infoOf(
  deps: ViewDeps,
  conversation: ConversationRecord,
): ConversationInfo {
  return {
    id: conversation.id,
    projectId: conversation.projectId,
    kind: conversation.kind as ConversationKind,
    name: conversation.name,
    archived: conversation.archived,
    stewardId: conversation.stewardId,
    readSeq: conversation.readSeq,
    lastSeq: conversation.lastSeq,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  };
}

function currentStateIntervalMs(watch: WatchRecord): number | null {
  if (watch.mode !== "declarative" && watch.mode !== "esm") return null;
  if (typeof watch.spec !== "object" || watch.spec === null) return 60_000;
  const states = (watch.spec as { states?: unknown }).states;
  if (typeof states !== "object" || states === null) return 60_000;
  const state = (states as Record<string, unknown>)[watch.currentState];
  if (typeof state !== "object" || state === null) return 60_000;
  const interval = (state as { intervalMs?: unknown }).intervalMs;
  return typeof interval === "number" &&
    Number.isFinite(interval) &&
    interval > 0
    ? interval
    : 60_000;
}

/** Active non-blocking external watches owned by a conversation (`[]` when idle). */
export function watchesOf(
  deps: ViewDeps,
  conversationId: string,
): ConversationWatchView[] {
  if (deps.watches === undefined) return [];
  return deps.watches
    .activeForOwner("conversation", conversationId)
    .flatMap((watch) => {
      if (watch.agentId === null) return [];
      const lastCheckedAt =
        watch.mode === "timer"
          ? null
          : watch.updatedAt > watch.createdAt
            ? watch.updatedAt
            : watch.lastResult !== null && watch.mode !== "event"
              ? watch.createdAt
              : null;
      return [
        {
          id: watch.id,
          agentId: watch.agentId,
          turnMessageId: watch.turnMessageId,
          mode: watch.mode,
          summary: watch.summary,
          currentState: watch.currentState,
          phaseLabel: watch.phaseLabel,
          intervalMs: currentStateIntervalMs(watch),
          consecutiveFailures: watch.consecutiveFailures,
          lastError: watch.lastError,
          createdAt: watch.createdAt,
          deadlineAt: watch.expiresAt,
          lastCheckedAt,
          nextCheckAt: watch.nextCheckAt,
        },
      ];
    });
}
