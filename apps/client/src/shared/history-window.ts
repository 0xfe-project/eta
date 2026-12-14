import type { HistoryResult, MessageView } from "@eta/client-contracts";

export interface MessageAnchor {
  conversationId: string;
  seq: number;
  token: number;
}

export interface Focus {
  messageId: string;
  highlight: boolean;
  token: number;
  /** Scroll to it in place, with nothing drawn in between: the list was hidden until it is there. */
  jump?: boolean;
}

interface Latest {
  readonly detached: false;
  readonly rows: readonly MessageView[];
  readonly hasOlder: boolean | undefined;
}

interface Detached {
  readonly detached: true;
  readonly anchor: number;
  readonly rows: readonly MessageView[];
  readonly hasOlder: boolean | undefined;
}

export type HistoryWindow = Latest | Detached;

export type PageStep =
  | { readonly toward: "around"; readonly seq: number }
  | { readonly toward: "before" }
  | { readonly toward: "after" };

export const latestWindow: HistoryWindow = {
  detached: false,
  rows: [],
  hasOlder: undefined,
};

const claimed = new Set<number>();
let anchors = 0;

export function anchorAt(conversationId: string, seq: number): MessageAnchor {
  anchors += 1;
  return { conversationId, seq, token: anchors };
}

/** Whether a conversation went to the anchor already. */
export function anchorClaimed(token: number): boolean {
  return claimed.has(token);
}

export function claimAnchor(token: number): boolean {
  if (claimed.has(token)) return false;
  claimed.add(token);
  return true;
}

function joinRows(...lists: (readonly MessageView[])[]): MessageView[] {
  const byId = new Map<string, MessageView>();
  for (const list of lists)
    for (const message of list) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

export function shownRows(
  state: HistoryWindow,
  timeline: readonly MessageView[],
): MessageView[] {
  return state.detached ? [...state.rows] : joinRows(state.rows, timeline);
}

export function pagingEdges(state: Detached): {
  beforeSeq: number;
  afterSeq: number;
} {
  return {
    beforeSeq: state.rows[0]?.seq ?? state.anchor,
    afterSeq: state.rows.at(-1)?.seq ?? state.anchor,
  };
}

export function focusIn(
  rows: readonly MessageView[],
  seq: number,
): { message: MessageView; exact: boolean } | undefined {
  const exact = rows.find((message) => message.seq === seq);
  if (exact) return { message: exact, exact: true };
  const next = rows.find((message) => message.seq > seq) ?? rows.at(-1);
  return next ? { message: next, exact: false } : undefined;
}

export function paged(
  state: HistoryWindow,
  page: HistoryResult,
  timeline: readonly MessageView[],
  step: PageStep,
): HistoryWindow {
  const timelineIds = new Set(timeline.map((message) => message.id));
  const overlaps = page.messages.some((message) => timelineIds.has(message.id));
  switch (step.toward) {
    case "around":
      return settle(
        step.seq,
        joinRows(page.messages),
        page.hasMore,
        !page.hasNewer || overlaps,
      );
    case "before":
      if (!state.detached)
        return {
          detached: false,
          rows: joinRows(page.messages, state.rows),
          hasOlder: page.hasMore,
        };
      return settle(
        state.anchor,
        joinRows(page.messages, state.rows),
        page.hasMore,
        overlaps,
      );
    case "after":
      if (!state.detached) return state;
      return settle(
        state.anchor,
        joinRows(state.rows, page.messages),
        state.hasOlder,
        !page.hasNewer || overlaps,
      );
  }
}

function settle(
  anchor: number,
  rows: MessageView[],
  hasOlder: boolean | undefined,
  connected: boolean,
): HistoryWindow {
  return connected
    ? { detached: false, rows, hasOlder }
    : { detached: true, anchor, rows, hasOlder };
}
