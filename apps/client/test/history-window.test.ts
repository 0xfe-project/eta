import type { HistoryResult, MessageView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  claimAnchor,
  focusIn,
  joinRows,
  latestWindow,
  paged,
  pagingEdges,
  shownRows,
} from "../src/pages/chat/history-window";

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

test("rows from two lists join by id, in seq order, and the later copy of a row wins", () => {
  const later = { ...message(5), text: "Edited." };
  const joined = joinRows(range(3, 5), [later, message(7)]);
  expect(seqs(joined)).toEqual([3, 4, 5, 7]);
  expect(joined[2]!.text).toBe("Edited.");
});

test("joining nothing gives nothing", () => {
  expect(joinRows()).toEqual([]);
  expect(joinRows([], [])).toEqual([]);
});

test("the latest window shows the older rows joined with the timeline", () => {
  const state = latestWith(range(1, 3), true);
  expect(seqs(shownRows(state, timeline))).toEqual([
    1, 2, 3, 161, 162, 163, 164, 165,
  ]);
});

test("a detached window shows only its own rows, not the timeline", () => {
  const state = detachedAt(20, range(18, 22));
  expect(seqs(shownRows(state, timeline))).toEqual([18, 19, 20, 21, 22]);
});

test("leaving for the latest window drops the loaded segment and shows the timeline alone", () => {
  expect(seqs(shownRows(latestWindow, timeline))).toEqual([
    161, 162, 163, 164, 165,
  ]);
});

test("the row with the seq is the focus, and it is exact", () => {
  const focus = focusIn(range(18, 22), 20);
  expect(focus?.message.id).toBe("m20");
  expect(focus?.exact).toBe(true);
});

test("without the seq, the focus is the first row after it", () => {
  const focus = focusIn([message(18), message(22), message(24)], 20);
  expect(focus?.message.id).toBe("m22");
  expect(focus?.exact).toBe(false);
});

test("without a row after the seq, the focus is the last row", () => {
  const focus = focusIn(range(10, 12), 20);
  expect(focus?.message.id).toBe("m12");
  expect(focus?.exact).toBe(false);
});

test("an empty page has no focus", () => {
  expect(focusIn([], 20)).toBeUndefined();
});

test("a page around a seq that has newer rows past the page and no overlap detaches the list", () => {
  const next = paged(latestWindow, page(range(15, 24), true, true), timeline, {
    toward: "around",
    seq: 20,
  });
  expect(next).toEqual(detachedAt(20, range(15, 24)));
});

test("a page around a seq that has no newer rows past it does not detach", () => {
  const next = paged(latestWindow, page(range(15, 24), true, false), timeline, {
    toward: "around",
    seq: 20,
  });
  expect(next).toEqual(latestWith(range(15, 24), true));
});

test("a page around a seq that holds rows of the timeline does not detach", () => {
  const next = paged(
    latestWindow,
    page(range(158, 163), true, true),
    timeline,
    { toward: "around", seq: 158 },
  );
  expect(next).toEqual(latestWith(range(158, 163), true));
});

test("an older page from the latest window goes in front and leaves the window as it is", () => {
  const state = latestWith(range(150, 152), true);
  const next = paged(state, page(range(140, 149), true, false), timeline, {
    toward: "before",
  });
  expect(next).toEqual(latestWith(range(140, 152), true));
});

test("an older page from a detached window goes in front and keeps the anchor", () => {
  const state = detachedAt(20, range(18, 22));
  const next = paged(state, page(range(8, 17), true, false), timeline, {
    toward: "before",
  });
  expect(next).toEqual({
    detached: true,
    anchor: 20,
    rows: range(8, 22),
    hasOlder: true,
  });
});

test("an older page that holds rows of the timeline brings the window back to the latest", () => {
  const state = detachedAt(20, range(18, 22));
  const next = paged(state, page(range(158, 163), true, false), timeline, {
    toward: "before",
  });
  expect(next).toEqual({
    detached: false,
    rows: joinRows(range(158, 163), range(18, 22)),
    hasOlder: true,
  });
});

test("a newer page from a detached window goes behind and keeps the detached state while more is newer", () => {
  const state = detachedAt(20, range(18, 22));
  const next = paged(state, page(range(23, 27), false, true), timeline, {
    toward: "after",
  });
  expect(next).toEqual({
    detached: true,
    anchor: 20,
    rows: range(18, 27),
    hasOlder: true,
  });
});

test("a newer page with no newer rows past it brings the window back to the latest", () => {
  const state = detachedAt(20, range(18, 22));
  const next = paged(state, page(range(23, 24), false, false), timeline, {
    toward: "after",
  });
  expect(next).toEqual({
    detached: false,
    rows: range(18, 24),
    hasOlder: true,
  });
});

test("a newer page that holds rows of the timeline brings the window back to the latest", () => {
  const state = detachedAt(20, range(18, 22));
  const next = paged(state, page(range(160, 163), false, true), timeline, {
    toward: "after",
  });
  expect(next).toEqual({
    detached: false,
    rows: joinRows(range(18, 22), range(160, 163)),
    hasOlder: true,
  });
});

test("a newer page from the latest window changes nothing", () => {
  const state = latestWith(range(1, 3), true);
  expect(
    paged(state, page(range(4, 6), false, true), timeline, { toward: "after" }),
  ).toEqual(state);
});

test("paging edges are the first and last loaded rows of the segment", () => {
  expect(pagingEdges(detachedAt(20, range(18, 22)))).toEqual({
    beforeSeq: 18,
    afterSeq: 22,
  });
});

test("a segment with no rows pages from its anchor both ways", () => {
  expect(pagingEdges(detachedAt(20, []))).toEqual({
    beforeSeq: 20,
    afterSeq: 20,
  });
});

test("a page around a seq takes its older flag from the page, not from the window it replaces", () => {
  const next = paged(
    latestWith(range(1, 3), true),
    page(range(15, 24), false, true),
    timeline,
    { toward: "around", seq: 20 },
  );
  expect(next).toEqual({
    detached: true,
    anchor: 20,
    rows: range(15, 24),
    hasOlder: false,
  });
});

test("an older page from the latest window takes its older flag from the page, not from the window", () => {
  const state = latestWith(range(150, 152), true);
  const next = paged(state, page(range(140, 149), false, false), timeline, {
    toward: "before",
  });
  expect(next).toEqual(latestWith(range(140, 152), false));
});

test("an older page from a detached window takes its older flag from the page, not from the window", () => {
  const state = detachedAt(20, range(18, 22));
  const next = paged(state, page(range(8, 17), false, false), timeline, {
    toward: "before",
  });
  expect(next).toEqual({
    detached: true,
    anchor: 20,
    rows: range(8, 22),
    hasOlder: false,
  });
});

test("an anchor is claimed once per token, so asking the same seq again is a new request", () => {
  const first = 9001;
  expect(claimAnchor(first)).toBe(true);
  expect(claimAnchor(first)).toBe(false);
  expect(claimAnchor(first + 1)).toBe(true);
});
