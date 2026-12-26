import type { ConversationSummary } from "@eta/client-contracts";

interface TilingActivitySnapshot {
  /** Whether any participant was actively working on the previous tick. */
  working: boolean;
  /** Last observed message timestamp for this conversation. */
  lastMessageAt: number;
  /** Effective ordering timestamp bumped on user send or agent reply completion. */
  activityAt: number;
}

export type TilingActivityMap = Readonly<
  Record<string, TilingActivitySnapshot>
>;

/** Returns true if any participant in the conversation is currently working (non-idle). */
export function isConversationWorking(group: ConversationSummary): boolean {
  return group.participants.some(
    (participant) => participant.status !== "idle",
  );
}

function baseTimestamp(group: ConversationSummary): number {
  return Math.max(group.lastMessageAt ?? 0, group.updatedAt);
}

/**
 * Reconciles live conversation summaries against the previous snapshot so that:
 * - When an agent transitions from working -> idle (reply finished), `activityAt` bumps to `now`.
 * - When `lastMessageAt` advances (new user message or reply), `activityAt` bumps to at least `now`
 *   when the conversation is idle (finished) or `Math.max(prev.activityAt, lastMessageAt)`.
 */
export function reconcileTilingActivity(
  prev: TilingActivityMap,
  groups: readonly ConversationSummary[],
  now: number,
): TilingActivityMap {
  const next: Record<string, TilingActivitySnapshot> = {};
  for (const group of groups) {
    const working = isConversationWorking(group);
    const lastMessageAt = baseTimestamp(group);
    const prior = prev[group.id];
    if (!prior) {
      next[group.id] = {
        working,
        lastMessageAt,
        activityAt: lastMessageAt,
      };
      continue;
    }

    const agentFinished = prior.working && !working;
    const messageAdvanced = lastMessageAt > prior.lastMessageAt;
    let activityAt = prior.activityAt;
    if (agentFinished) {
      activityAt = Math.max(activityAt, lastMessageAt, now);
    } else if (messageAdvanced) {
      activityAt = Math.max(
        activityAt,
        lastMessageAt,
        working ? lastMessageAt : now,
      );
    }

    next[group.id] = {
      working,
      lastMessageAt,
      activityAt,
    };
  }
  return next;
}

/**
 * Bumps a conversation's activity timestamp immediately when the user sends a message,
 * ensuring it surfaces promptly without waiting for a server round-trip.
 */
export function bumpUserActivity(
  prev: TilingActivityMap,
  conversationId: string,
  now: number,
): TilingActivityMap {
  const prior = prev[conversationId];
  return {
    ...prev,
    [conversationId]: {
      working: prior?.working ?? false,
      lastMessageAt: Math.max(prior?.lastMessageAt ?? 0, now),
      activityAt: Math.max(prior?.activityAt ?? 0, now),
    },
  };
}

/**
 * Sorts groups for the Top Groups bar and tiling strip:
 * 1. Most recent user-sent or agent-finished activity first (`activityAt` desc).
 * 2. Tie-break by `updatedAt` desc, then stable `id` asc.
 */
export function sortTilingGroups(
  groups: readonly ConversationSummary[],
  activity: TilingActivityMap,
): ConversationSummary[] {
  return [...groups].sort((a, b) => {
    const aAct = activity[a.id]?.activityAt ?? baseTimestamp(a);
    const bAct = activity[b.id]?.activityAt ?? baseTimestamp(b);
    if (bAct !== aAct) return bAct - aAct;
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Orders the currently open tile IDs in the horizontal scrollable strip:
 * - Drops IDs that no longer exist in `groups`.
 * - Orders tiles by latest user/agent-completion activity (`activityAt` desc).
 * - If `focusedId` is present and active, keeps `focusedId` anchored at index 0
 *   while newly finished background replies surface immediately beside it (index 1+),
 *   preventing the tile the user is actively typing in from jumping away.
 */
export function orderOpenTilingIds(params: {
  openIds: readonly string[];
  groups: readonly ConversationSummary[];
  activity: TilingActivityMap;
  focusedId?: string;
}): string[] {
  const byId = new Map(params.groups.map((g) => [g.id, g]));
  const valid = params.openIds.filter((id) => byId.has(id));
  const sorted = [...valid].sort((a, b) => {
    const aGroup = byId.get(a)!;
    const bGroup = byId.get(b)!;
    const aAct = params.activity[a]?.activityAt ?? baseTimestamp(aGroup);
    const bAct = params.activity[b]?.activityAt ?? baseTimestamp(bGroup);
    if (bAct !== aAct) return bAct - aAct;
    if (bGroup.updatedAt !== aGroup.updatedAt) {
      return bGroup.updatedAt - aGroup.updatedAt;
    }
    return a.localeCompare(b);
  });

  if (params.focusedId && sorted.includes(params.focusedId)) {
    return [
      params.focusedId,
      ...sorted.filter((id) => id !== params.focusedId),
    ];
  }
  return sorted;
}
