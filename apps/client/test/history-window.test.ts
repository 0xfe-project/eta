import type { HistoryResult, MessageView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { focusIn, paged, shownRows } from "../src/pages/chat/history-window";

const message = (seq: number, text = `Reply number ${seq}.`): MessageView => ({
  id: `m${seq}`,
  conversationId: "group",
  seq,
  kind: "message",
  author: seq % 2 === 0 ? "agent" : "user",
  status: "done",
  revision: 1,
  agentId: seq % 2 === 0 ? "Ada" : null,
  text,
  thinking: "",
  rootMessageId: null,
  replyToId: null,
  mentions: [],
  createdAt: seq,
  updatedAt: seq,
  data: {},
});

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => message(from + i));

const page = (
  messages: MessageView[],
  hasMore: boolean,
  hasNewer: boolean,
): HistoryResult => ({ conversationId: "group", messages, hasMore, hasNewer });

const seqs = (rows: readonly MessageView[]) => rows.map((row) => row.seq);

const latestWith = (rows: MessageView[], hasOlder: boolean | undefined) => ({
  detached: false as const,
  rows,
  hasOlder,
});

const detachedAt = (anchor: number, rows: MessageView[]) => ({
  detached: true as const,
  anchor,
  rows,
  hasOlder: true,
});

const timeline = range(161, 165);

test("a detached window shows only its own rows, not the timeline", () => {
  const state = detachedAt(20, range(18, 22));
  expect(seqs(shownRows(state, timeline))).toEqual([18, 19, 20, 21, 22]);
});

test("without the seq, the focus is the first row after it", () => {
  const focus = focusIn([message(18), message(22), message(24)], 20);
  expect(focus?.message.id).toBe("m22");
  expect(focus?.exact).toBe(false);
});

test("an older page from the latest window takes its older flag from the page, not from the window", () => {
  const state = latestWith(range(150, 152), true);
  const next = paged(state, page(range(140, 149), false, false), timeline, {
    toward: "before",
  });
  expect(next).toEqual(latestWith(range(140, 152), false));
});
