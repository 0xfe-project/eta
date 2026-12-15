/** The rows a conversation's feed keeps: windows and older pages folded in, held ones left out. */
import type { MessageView } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { foldWindow, visibleRows } from "../../src/ext/conversation/feed/rows";

function row(seq: number, fields: Partial<MessageView> = {}): MessageView {
  return {
    id: `m${seq}`,
    conversationId: "c1",
    seq,
    kind: "message",
    author: "user",
    agentId: null,
    text: `row ${seq}`,
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 0,
    updatedAt: 0,
    ...fields,
  };
}

const ids = (rows: readonly MessageView[]) => rows.map((r) => r.id);

describe("foldWindow", () => {
  it("drops a row inside the window's span that the window no longer has", () => {
    const known = [row(1), row(2), row(3), row(4)];
    expect(ids(foldWindow(known, [row(2), row(4)]))).toEqual([
      "m1",
      "m2",
      "m4",
    ]);
  });

  it("keeps a row above the window's span (one just sent)", () => {
    const known = [row(1), row(2), row(9)];
    expect(ids(foldWindow(known, [row(1), row(2)]))).toEqual([
      "m1",
      "m2",
      "m9",
    ]);
  });

  it("takes a newer revision in place and keeps an older one out", () => {
    const working = row(2, { status: "working", revision: 2 });
    const done = row(2, { status: "done", revision: 3 });
    expect(foldWindow([row(1), working], [row(1), done])[1]).toBe(done);
    expect(foldWindow([row(1), done], [row(1), working])[1]).toBe(done);
  });

  it("drops absorbed rows and tail queued replies beyond the window span when mergedIds is present", () => {
    const m1 = row(1, { id: "m1", text: "one", revision: 1 });
    const r1 = row(2, {
      id: "r1",
      author: "agent",
      agentId: "a",
      status: "queued",
      rootMessageId: "m1",
      replyToId: "m1",
    });
    const m2 = row(3, { id: "m2", text: "two" });
    const r2Tail = row(9, {
      id: "r2",
      author: "agent",
      agentId: "a",
      status: "queued",
      rootMessageId: "m2",
      replyToId: "m2",
    });
    const m1Merged = row(1, {
      id: "m1",
      text: "one\n\ntwo",
      revision: 2,
      data: { mergedIds: ["m2"] },
    });
    const known = [m1, r1, m2, r2Tail];
    // Window ends at seq 2 (r2Tail has seq > to), yet absorbed m2 and r2Tail are dropped.
    expect(ids(foldWindow(known, [m1Merged, r1]))).toEqual(["m1", "r1"]);
  });
});

describe("visibleRows", () => {
  it("hides the replies waiting under a held message, and nothing else", () => {
    const held = row(5, { id: "held1" });
    const waiting = row(6, {
      author: "agent",
      rootMessageId: "held1",
      agentId: "a",
    });
    const other = row(7, {
      author: "agent",
      rootMessageId: "m1",
      agentId: "a",
    });
    const userUnder = row(8, { rootMessageId: "held1" });
    const known = [row(1), waiting, other, userUnder];
    expect(ids(visibleRows(known, [held]))).toEqual(["m1", "m7", "m8"]);
  });

  it("hides the reply queued under a held message Captain sent from inside its own turn", () => {
    const held = row(5, {
      id: "assigned",
      author: "captain",
      rootMessageId: "m3",
    });
    const waiting = row(6, {
      author: "agent",
      agentId: "a",
      rootMessageId: "m3",
      replyToId: "assigned",
    });
    const captainReply = row(4, {
      author: "agent",
      agentId: "captain",
      rootMessageId: "m3",
      replyToId: "m3",
    });
    const known = [row(3), captainReply, waiting];
    expect(ids(visibleRows(known, [held]))).toEqual(["m3", "m4"]);
  });

  it("drops absorbed rows and replies named in data.mergedIds even when held is empty", () => {
    const merged = row(1, {
      id: "m1",
      text: "one\n\ntwo",
      revision: 2,
      data: { mergedIds: ["m2"] },
    });
    const r1 = row(2, {
      id: "r1",
      author: "agent",
      agentId: "a",
      rootMessageId: "m1",
      replyToId: "m1",
    });
    const m2 = row(3, { id: "m2", text: "two" });
    const r2 = row(4, {
      id: "r2",
      author: "agent",
      agentId: "a",
      status: "queued",
      rootMessageId: "m2",
      replyToId: "m2",
    });
    expect(ids(visibleRows([merged, r1, m2, r2], []))).toEqual(["m1", "r1"]);
  });
});
