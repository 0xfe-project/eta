import type { MessageView } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { Timeline } from "../src/conversations/timeline";
import { world } from "./support/world";

interface HistoryReply {
  conversationId: string;
  messages: MessageView[];
  hasMore: boolean;
  hasNewer: boolean;
  held: MessageView[];
}

async function fixture(count: number) {
  const w = await world();
  const ada = await w.agent("Ada");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id]);
  const timeline = new Timeline(w.host.db);
  const rows = Array.from({ length: count }, (_, n) =>
    timeline.append({
      conversationId: group.id,
      kind: "message",
      author: "user",
      text: `m${n + 1}`,
    }),
  );
  const read = (args: Record<string, unknown>) =>
    w.client.call("conversations", "history", {
      conversationId: group.id,
      ...args,
    }) as Promise<HistoryReply>;
  return { w, group, timeline, rows, read };
}

const seqsOf = (reply: HistoryReply) => reply.messages.map((m) => m.seq);

describe("conversations.history 以某条为锚", () => {
  it("aroundSeq 以那条为中心，两侧的数与 hasMore、hasNewer 随之确定", async () => {
    const { timeline, group, rows, read } = await fixture(10);
    const held = timeline.append({
      conversationId: group.id,
      kind: "message",
      author: "user",
      text: "held",
      data: { held: true },
    });
    const reply = await read({ aroundSeq: rows[5]!.seq, limit: 5 });
    expect(reply.conversationId).toBe(group.id);
    expect(seqsOf(reply)).toEqual(rows.slice(3, 8).map((m) => m.seq));
    expect(reply).toMatchObject({ hasMore: true, hasNewer: true });
    expect(reply.held.map((m) => m.id)).toEqual([held.id]);
  });

  it("afterSeq 从那条之后取，从旧到新；取到最新时 hasNewer 为假，页为空也一样", async () => {
    const { rows, read } = await fixture(10);
    const first = await read({ afterSeq: rows[2]!.seq, limit: 3 });
    expect(seqsOf(first)).toEqual(rows.slice(3, 6).map((m) => m.seq));
    expect(first).toMatchObject({ hasMore: true, hasNewer: true });

    const tail = await read({ afterSeq: rows[7]!.seq, limit: 3 });
    expect(seqsOf(tail)).toEqual(rows.slice(8, 10).map((m) => m.seq));
    expect(tail).toMatchObject({ hasMore: true, hasNewer: false });

    const empty = await read({ afterSeq: rows[9]!.seq, limit: 3 });
    expect(empty.messages).toEqual([]);
    expect(empty).toMatchObject({ hasMore: true, hasNewer: false });
  });

  it("aroundSeq on a held row with no room for a visible neighbour: an empty page, both sides still reported", async () => {
    const { timeline, group, read } = await fixture(3);
    const held = timeline.append({
      conversationId: group.id,
      kind: "message",
      author: "user",
      text: "held",
      data: { held: true },
    });
    timeline.append({
      conversationId: group.id,
      kind: "message",
      author: "user",
      text: "after",
    });
    const reply = await read({ aroundSeq: held.seq, limit: 1 });
    expect(reply.messages).toEqual([]);
    expect(reply).toMatchObject({ hasMore: true, hasNewer: true });
  });

  it("beforeSeq 与不给锚时，hasNewer 也照实给出", async () => {
    const { rows, read } = await fixture(10);
    const before = await read({ beforeSeq: rows[5]!.seq, limit: 3 });
    expect(seqsOf(before)).toEqual(rows.slice(2, 5).map((m) => m.seq));
    expect(before).toMatchObject({ hasMore: true, hasNewer: true });

    const newest = await read({ limit: 3 });
    expect(seqsOf(newest)).toEqual(rows.slice(7, 10).map((m) => m.seq));
    expect(newest).toMatchObject({ hasMore: true, hasNewer: false });
  });

  it("同时给两个或三个锚，报错", async () => {
    const { rows, read } = await fixture(3);
    const seq = rows[1]!.seq;
    const message = /at most one of beforeSeq, aroundSeq, afterSeq/;
    await expect(read({ beforeSeq: seq, aroundSeq: seq })).rejects.toThrow(
      message,
    );
    await expect(read({ aroundSeq: seq, afterSeq: seq })).rejects.toThrow(
      message,
    );
    await expect(
      read({ beforeSeq: seq, aroundSeq: seq, afterSeq: seq }),
    ).rejects.toThrow(message);
  });

  it("锚必须是整数", async () => {
    const { read } = await fixture(3);
    await expect(read({ aroundSeq: "3" })).rejects.toThrow(
      /aroundSeq must be an integer/,
    );
    await expect(read({ afterSeq: 1.5 })).rejects.toThrow(
      /afterSeq must be an integer/,
    );
  });

  it("limit 的默认值与上下界在三种锚下都一样：默认 50，最少 1，最多 200", async () => {
    const { rows, read } = await fixture(260);
    expect(seqsOf(await read({}))).toEqual(rows.slice(210).map((m) => m.seq));
    expect(seqsOf(await read({ limit: 0 }))).toEqual([rows[259]!.seq]);
    expect(seqsOf(await read({ limit: 500 }))).toEqual(
      rows.slice(60).map((m) => m.seq),
    );
    expect(seqsOf(await read({ aroundSeq: rows[130]!.seq }))).toEqual(
      rows.slice(106, 156).map((m) => m.seq),
    );
    expect(seqsOf(await read({ afterSeq: rows[9]!.seq, limit: 500 }))).toEqual(
      rows.slice(10, 210).map((m) => m.seq),
    );
    expect(seqsOf(await read({ afterSeq: rows[258]!.seq, limit: 0 }))).toEqual([
      rows[259]!.seq,
    ]);
  });
});
