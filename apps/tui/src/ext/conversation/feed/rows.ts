// The row handling, as plain functions over the rows a
// feed holds.
import type { MessageView } from "@eta/client-contracts";
import { mergeRows } from "../model/timeline";

function mergedIdsOf(rows: readonly MessageView[]): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    const merged = row.data.mergedIds;
    if (!Array.isArray(merged)) continue;
    for (const id of merged) {
      if (typeof id === "string") ids.add(id);
    }
  }
  return ids;
}

function isAbsorbed(row: MessageView, absorbed: ReadonlySet<string>): boolean {
  return (
    absorbed.has(row.id) ||
    (row.replyToId !== null && absorbed.has(row.replyToId)) ||
    (row.rootMessageId !== null && absorbed.has(row.rootMessageId))
  );
}

/**
 * `known` with the newest window folded in. Inside the span of seqs the window covers, the window
 * is the whole truth: a row missing from it is waiting for a lane, was recalled, or a compaction
 * dropped it. Outside the span nothing is dropped: an older page lies below it, and a message sent
 * a moment ago can lie above it until the next window. Rows absorbed into a coalesced message
 * (`data.mergedIds`) and their replies are dropped across the entire feed so tail queued turns
 * never linger as phantoms. Answers `known` itself when nothing changed.
 */
export function foldWindow(
  known: readonly MessageView[],
  window: readonly MessageView[],
): readonly MessageView[] {
  if (window.length === 0) return known;
  const merged = mergeRows(known, window);
  const absorbed = mergedIdsOf(merged);
  const seqs = window.map((row) => row.seq);
  const from = Math.min(...seqs);
  const to = Math.max(...seqs);
  const present = new Set(window.map((row) => row.id));
  const kept = merged.filter(
    (row) =>
      !(absorbed.size > 0 && isAbsorbed(row, absorbed)) &&
      (row.seq < from || row.seq > to || present.has(row.id)),
  );
  return kept.length === merged.length ? merged : kept;
}

/**
 * The rows to draw: a reply waiting under a held message is not in the conversation yet, and the
 * host keeps such replies in its window (they carry no `held` of their own). The reply answers the
 * held message (`replyToId`) and usually descends from it too; a message Captain sends from inside
 * its own turn carries that turn's root, so only `replyToId` names it. Any row or reply belonging
 * to an absorbed `data.mergedIds` id is also suppressed. Answers `known` itself when nothing is
 * hidden.
 */
export function visibleRows(
  known: readonly MessageView[],
  held: readonly MessageView[],
): readonly MessageView[] {
  const absorbed = mergedIdsOf(known);
  if (held.length === 0 && absorbed.size === 0) return known;
  const waitingOn = new Set(held.map((row) => row.id));
  const shown = known.filter(
    (row) =>
      !(absorbed.size > 0 && isAbsorbed(row, absorbed)) &&
      !(
        row.author === "agent" &&
        (waitingOn.has(row.rootMessageId ?? "") ||
          waitingOn.has(row.replyToId ?? ""))
      ),
  );
  return shown.length === known.length ? known : shown;
}
