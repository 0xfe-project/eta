import type { ScrollRef } from "nsh";
import { effect } from "nsh";

/**
 * Where each task's detail was last being read (#1399). In memory only: a task
 * read again after a restart starts from the top, which is what first opening
 * it does too.
 */
export interface TaskScrollMemory {
  /** The position a task was last read at, or none for a task never read. */
  target: (id: string) => number | undefined;
  /** Takes a position as a task's last read one, forgetting the oldest task
   * past the memory's limit. */
  remember: (id: string, offset: number) => void;
}

/** How many tasks keep their reading position: enough for a review session
 * going back and forth; the task read longest ago falls off first, so the
 * memory cannot grow without end. */
const defaultLimit = 64;

/** A scroll memory for task details, keeping `limit` tasks' positions. */
export function createTaskScrollMemory(
  options: { limit?: number } = {},
): TaskScrollMemory {
  const limit = options.limit ?? defaultLimit;
  const positions = new Map<string, number>();
  return {
    target(id) {
      return positions.get(id);
    },
    remember(id, offset) {
      // Delete first: a task read again moves to the newest end, so the one
      // the memory drops is the one gone unread longest.
      positions.delete(id);
      positions.set(id, offset);
      while (positions.size > limit) {
        const oldest = positions.keys().next();
        if (oldest.done) break;
        positions.delete(oldest.value);
      }
    },
  };
}

/** The task detail's shared scroll memory, one for every layout and dock. */
const taskScroll = createTaskScrollMemory();

/**
 * One scroll area's handshake with the memory. A task being read again aims at
 * its remembered position while the content is still arriving: a layout that
 * lays out aims there, and a scroll that reaches it ends the restore. While a
 * restore is pending the area does not save — the clamped bottom of still-short
 * content is not the reader's position. The restore stands down when the
 * content has settled short of the position (two scrolls standing still, or the
 * reader moving on their own), and reading on from there is what gets kept.
 */
export function createScrollRestore(
  memory: TaskScrollMemory,
  id: string,
): {
  /** Where the area should stand when it is read again. */
  target: () => number | undefined;
  /** The content laid out: aim again at the position while it is pending. */
  onLayout: (scrollTo: (offset: number) => void) => void;
  /** The area now stands at `offset`; saves it, and a restore pending on a
   * position it has reached ends there. */
  onScroll: (offset: number) => void;
} {
  let pending = memory.target(id);
  let last = Number.NaN;
  let settled = 0;
  let aimed = false;
  return {
    target: () => memory.target(id),
    onLayout(scrollTo) {
      if (pending !== undefined) {
        aimed = true;
        scrollTo(pending);
      }
    },
    onScroll(offset) {
      if (pending === undefined) {
        memory.remember(id, offset);
        return;
      }
      if (offset >= pending) {
        // Reaching the position is a read too: the area stands where it was
        // to be put, and that keeps it fresh in the memory.
        pending = undefined;
        memory.remember(id, offset);
        return;
      }
      if (offset !== last) {
        if (aimed) {
          // Where the aim landed on the content as it stands now.
          aimed = false;
          settled = 0;
          last = offset;
          return;
        }
        // The reader moved while the content is still short: theirs is the
        // position now.
        pending = undefined;
        memory.remember(id, offset);
        return;
      }
      // Standing still at what the short content allows: give up once it is
      // clear the content is not still growing toward the position.
      settled += 1;
      if (settled >= 2) {
        pending = undefined;
        memory.remember(id, offset);
      }
    },
  };
}

/**
 * Scroll tracking for one task detail's scroll area: `scroll` goes on the
 * `SmoothScroll`, `content` on the view holding the detail. The area remembers
 * where each task was being read (#1399) and puts a task being read again back
 * at that position — from the top the first time, and at the content's end when
 * the remembered position no longer fits. A detail that takes another task's
 * place without remounting starts that task's restore on the change.
 */
export function taskScrollTracking(id: () => string): {
  scroll: {
    ref: (node: ScrollRef) => void;
    onScroll: (event: { offset: { y: number } }) => void;
  };
  content: { onLayout: () => void };
} {
  let scroll: ScrollRef | undefined;
  let restore = createScrollRestore(taskScroll, id());
  effect(() => {
    id();
    restore = createScrollRestore(taskScroll, id());
  });
  return {
    scroll: {
      ref: (node) => {
        scroll = node;
      },
      onScroll: (event) => restore.onScroll(event.offset.y),
    },
    content: {
      onLayout: () =>
        restore.onLayout((offset) =>
          scroll?.scrollTo({ y: offset, animated: false }),
        ),
    },
  };
}
