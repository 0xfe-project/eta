// The host's timeline rows, merged.
import type { MessageStatus, MessageView } from "@eta/client-contracts";
import { createMemory } from "./remember";

// A conversation's timeline, as rows the page has seen: the newest window the host publishes,
// older pages fetched on demand, and what our own `send` and `stop` calls answered with. A row
// changes in place (a reply goes queued -> working -> done), and `revision` is what tells a newer
// copy from an older one.

/** A reply that is running its session now (not merely waiting its turn). */
export const RUNNING_STATUSES: ReadonlySet<MessageStatus> = new Set([
  "working",
  "waiting_for_input",
  "stopping",
]);

const runningOfRows = createMemory<
  readonly MessageView[],
  readonly (MessageView & { agentId: string })[]
>();

export function runningReplies(rows: readonly MessageView[]) {
  return runningOfRows(rows, [], () =>
    rows.filter(
      (row): row is MessageView & { agentId: string } =>
        row.author === "agent" &&
        row.agentId !== null &&
        RUNNING_STATUSES.has(row.status),
    ),
  );
}

/**
 * `known` with `incoming` folded in: a row we already hold at the same or a later revision stays
 * as it is, a newer one replaces it where it stands, a new one goes in `seq` order. When nothing
 * changes the answer is `known` itself, and rows that did not change keep their objects, which is
 * what lets a memoised row skip rendering.
 */
export function mergeRows(
  known: readonly MessageView[],
  incoming: readonly MessageView[],
): readonly MessageView[] {
  if (incoming.length === 0) return known;
  const byId = new Map(known.map((row) => [row.id, row]));
  let changed = false;
  for (const row of incoming) {
    const held = byId.get(row.id);
    if (held !== undefined && held.revision >= row.revision) continue;
    byId.set(row.id, row);
    changed = true;
  }
  if (!changed) return known;
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}
