import type { MessageView } from "@eta/client-contracts";

/** Whether the scroll viewport is far enough from the bottom to offer a Jump-to-Latest pill. */
export function isAwayFromBottom(
  offsetY: number,
  viewportHeight: number,
  contentHeight: number,
  threshold = 96,
): boolean {
  if (contentHeight <= 0 || viewportHeight <= 0) return false;
  if (contentHeight <= viewportHeight) return false;
  const distanceFromBottom = contentHeight - (offsetY + viewportHeight);
  return distanceFromBottom > threshold;
}

/** Whether upward scroll should trigger loading older history via `beforeSeq`. */
export function shouldAutoLoadOlder(
  offsetY: number,
  contentHeight: number,
  viewportHeight: number,
  hasOlder: boolean,
  loading: boolean,
  threshold = 120,
): boolean {
  return (
    hasOlder &&
    !loading &&
    contentHeight > viewportHeight &&
    offsetY <= threshold
  );
}

/**
 * Finds the latest user message appended strictly *after* `prevTailId`.
 * Returns `undefined` when older history is prepended at the start of the list so
 * upward pagination never snaps scroll back to the bottom.
 */
export function hasNewAppendedUserMessage(
  prevTailId: string | undefined,
  prevLen: number,
  messages: readonly MessageView[],
): MessageView | undefined {
  if (messages.length === 0 || prevLen === 0 || !prevTailId) return undefined;
  const prevTailIndex = messages.findIndex(
    (message) => message.id === prevTailId,
  );
  if (prevTailIndex === -1 || prevTailIndex >= messages.length - 1) {
    return undefined;
  }
  return messages.slice(prevTailIndex + 1).findLast((m) => m.author === "user");
}
