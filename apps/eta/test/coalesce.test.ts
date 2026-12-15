import type { AttachmentView, MessageView } from "@eta/client-contracts";
import { Buffer } from "node:buffer";
import { pasteBlocksOf } from "@eta/client-contracts/composer-draft";
import { Database } from "bun:sqlite";
import { describe, expect, it } from "vitest";
import { AttachmentStore } from "../src/conversations/attachments";
import { coalesceMessageParts } from "../src/conversations/timeline";
import { tempDir } from "./support/host";

function makeMessage(
  id: string,
  overrides: Partial<MessageView> = {},
): MessageView {
  return {
    id,
    conversationId: "conv-1",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: id,
    replyToId: null,
    data: { held: true, woke: ["ada"] },
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function makeAttachment(id: string, name = `${id}.txt`): AttachmentView {
  return {
    id,
    name,
    contentType: "text/plain",
    size: 12,
  };
}

describe("coalesceMessageParts", () => {
  it("joins non-empty user messages with blank lines and skips empty attachment-only items", () => {
    const m1 = makeMessage("m1", { text: "" });
    const m2 = makeMessage("m2", { text: "first" });
    const m3 = makeMessage("m3", { text: "" });
    const m4 = makeMessage("m4", { text: "second" });
    const m5 = makeMessage("m5", { text: "" });

    const merged = coalesceMessageParts([m1, m2, m3, m4, m5]);
    expect(merged.text).toBe("first\n\nsecond");
    expect(merged.absorbedIds).toEqual(["m2", "m3", "m4", "m5"]);
    expect(merged.data.held).toBeUndefined();
    expect(merged.data.mergedIds).toEqual(["m2", "m3", "m4", "m5"]);

    const allEmpty = coalesceMessageParts([
      makeMessage("e1", { text: "" }),
      makeMessage("e2", { text: "" }),
    ]);
    expect(allEmpty.text).toBe("");
  });

  it("shifts folded paste data.blocks by exact UTF-16 offsets across ASCII, CJK, and emoji", () => {
    const p1 = "hello 👋\n";
    const m1Text = `${p1}part one`;
    const p2 = "很长的中文粘贴\n第二行";
    const m2Text = `prefix ${p2} suffix`;

    const m1 = makeMessage("m1", {
      text: m1Text,
      data: { held: true, woke: ["ada"], blocks: [[0, p1.length]] },
    });
    const m2 = makeMessage("m2", {
      text: "",
      data: {
        held: true,
        woke: ["ada"],
        attachments: [makeAttachment("a1")],
      },
    });
    const m3 = makeMessage("m3", {
      text: m2Text,
      data: {
        held: true,
        woke: ["ada"],
        blocks: [["prefix ".length, "prefix ".length + p2.length]],
      },
    });
    const m4 = makeMessage("m4", {
      text: "bad blocks ignored",
      data: { held: true, woke: ["ada"], blocks: [[999, 1000]] },
    });

    const merged = coalesceMessageParts([m1, m2, m3, m4]);
    expect(merged.text).toBe(`${m1Text}\n\n${m2Text}\n\nbad blocks ignored`);

    const offsetM3 = `${m1Text}\n\n`.length;
    const expectedBlocks = [
      [0, p1.length],
      [offsetM3 + "prefix ".length, offsetM3 + "prefix ".length + p2.length],
    ];
    expect(merged.data.blocks).toEqual(expectedBlocks);
    const validated = pasteBlocksOf(merged.data, merged.text);
    expect(validated).toEqual(expectedBlocks);
    expect(merged.text.slice(validated![0]![0], validated![0]![1])).toBe(p1);
    expect(merged.text.slice(validated![1]![0], validated![1]![1])).toBe(p2);
  });

  it("deduplicates mentions and attachments in order and merges nested mergedIds", () => {
    const a1 = makeAttachment("att-1", "a.txt");
    const a2 = makeAttachment("att-2", "b.txt");
    const m1 = makeMessage("m1", {
      text: "one",
      mentions: ["ada", "bob"],
      data: {
        held: true,
        woke: ["ada", "bob"],
        attachments: [a1],
        mergedIds: ["m0"],
      },
    });
    const m2 = makeMessage("m2", {
      text: "two",
      mentions: ["bob", "cy"],
      data: {
        held: true,
        woke: ["ada", "bob"],
        attachments: [a1, a2],
        mergedIds: ["m1", "m1b"],
      },
    });

    const merged = coalesceMessageParts([m1, m2]);
    expect(merged.mentions).toEqual(["ada", "bob", "cy"]);
    expect(merged.data.attachments).toEqual([a1, a2]);
    expect(merged.data.woke).toEqual(["ada", "bob"]);
    expect(merged.data.mergedIds).toEqual(["m0", "m1b", "m2"]);
  });

  it("strips repeated quote headers for matching channel messages and keeps caption-less photos clean", () => {
    const header = '> telegram · account My bot · from "Ann"';
    const mark = {
      channelId: "ch-1",
      platform: "telegram",
      senderId: "42",
      senderName: "Ann",
    };
    const m1 = makeMessage("m1", {
      author: "system",
      text: header,
      data: {
        held: true,
        woke: ["ada"],
        channel: mark,
        attachments: [makeAttachment("img-1", "photo.jpg")],
      },
    });
    const m2 = makeMessage("m2", {
      author: "system",
      text: `${header}\n\nfirst line`,
      data: { held: true, woke: ["ada"], channel: mark },
    });
    const m3 = makeMessage("m3", {
      author: "system",
      text: `${header}\n\nsecond line`,
      data: { held: true, woke: ["ada"], channel: mark },
    });

    const merged = coalesceMessageParts([m1, m2, m3]);
    expect(merged.text).toBe(`${header}\n\nfirst line\n\nsecond line`);
    expect(merged.data.blocks).toBeUndefined();
    expect(merged.data.attachments).toEqual([
      makeAttachment("img-1", "photo.jpg"),
    ]);
  });
});

describe("attachment store reassign", () => {
  it("moves attachment message_id only for absorbed ids in the target owner", async () => {
    const db = new Database(":memory:");
    db.run(`CREATE TABLE attachment (
      id TEXT PRIMARY KEY,
      conversation_id TEXT,
      task_id TEXT,
      name TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      message_id TEXT,
      created_at INTEGER NOT NULL
    )`);
    const store = new AttachmentStore(db, await tempDir("eta-reassign-"));
    const a1 = await store.save(
      { conversationId: "c1" },
      {
        name: "a.txt",
        contentType: "text/plain",
        bytes: Buffer.from("one"),
      },
    );
    const a2 = await store.save(
      { conversationId: "c1" },
      {
        name: "b.txt",
        contentType: "text/plain",
        bytes: Buffer.from("two"),
      },
    );
    const other = await store.save(
      { conversationId: "c2" },
      {
        name: "c.txt",
        contentType: "text/plain",
        bytes: Buffer.from("three"),
      },
    );
    store.claim([a1.id], "m1");
    store.claim([a2.id], "m2");
    store.claim([other.id], "m2");

    store.reassign({ conversationId: "c1" }, ["m2"], "m1");

    expect(store.get(a1.id)?.messageId).toBe("m1");
    expect(store.get(a2.id)?.messageId).toBe("m1");
    expect(store.get(other.id)?.messageId).toBe("m2");
  });
});
