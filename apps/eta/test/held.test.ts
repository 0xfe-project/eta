/**
 * A message that arrives while every lane that would answer it is busy is not a message of the
 * conversation yet: it waits, it is shown above the box, and it can be taken back. Until the lane
 * picks it up nothing about it is in the record.
 */
import type { AttachmentView } from "@eta/client-contracts";
import type { World } from "./support/world";
import { Buffer } from "node:buffer";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pasteBlocksOf } from "@eta/client-contracts/composer-draft";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

async function uploadBytes(
  w: World,
  conversationId: string,
  bytes: Uint8Array,
  name: string,
  contentType: string,
): Promise<AttachmentView> {
  const result = (await w.client.call("conversations", "attach", {
    conversationId,
    uploadId: crypto.randomUUID(),
    name,
    contentType,
    index: 0,
    last: true,
    data: Buffer.from(bytes).toString("base64"),
  })) as { attachment: AttachmentView | null };
  return result.attachment!;
}

async function upload(
  w: World,
  conversationId: string,
  text: string,
  name = "notes.txt",
): Promise<AttachmentView> {
  return uploadBytes(
    w,
    conversationId,
    Buffer.from(text, "utf8"),
    name,
    "text/plain",
  );
}

/** One agent who is the project's steward, and a conversation she is in. */
async function ada(w: World) {
  const agent = await w.agent("Ada");
  const project = await w.project();
  const group = await w.group(project.id, [agent.id]);
  await w.watch(group.id);
  return { agent, project, group };
}

describe("一条消息在送达之前", () => {
  it("每个能回答它的人都在忙时，它不进对话，只在 held 里", async () => {
    const first = gate();
    const { models } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on it");
      }
      return say("done");
    });
    const w = await world({ models });
    const { group } = await ada(w);

    const one = await w.send(group.id, "write the report");
    await w.settled(group.id, one.replies[0]!.id, ["working"]);

    const two = await w.send(group.id, "and the summary");
    // Written, waiting — but not a message of the conversation.
    await until(() => w.held(group.id).length === 1);
    expect(w.held(group.id).map((row) => row.text)).toEqual([
      "and the summary",
    ]);
    expect(w.rows(group.id).some((row) => row.id === two.message.id)).toBe(
      false,
    );

    // The lane frees up: it becomes a message, and stops being held.
    first.open();
    await w.settled(group.id, two.replies[0]!.id, ["done"]);
    expect(w.rows(group.id).some((row) => row.id === two.message.id)).toBe(
      true,
    );
    expect(w.held(group.id)).toEqual([]);
  });

  it("在自己那一轮里 Captain 派给忙碌 agent 的消息，排到之后也进对话、不再 held", async () => {
    const first = gate();
    const { models } = scriptedModels(async (request) => {
      if (request.agent === "Ada" && request.index === 0) {
        await first.opened;
        return say("on it");
      }
      return say("checked the changelog");
    });
    const w = await world({ models, captain: true });
    const { agent, group } = await ada(w);

    const one = await w.send(group.id, "write the report");
    await w.settled(group.id, one.replies[0]!.id, ["working"]);
    // From inside a Captain turn the assignment carries that turn's root, not its own id.
    const assigned = await w.host.product.captain.assign({
      conversationId: group.id,
      text: "Please also check the changelog.",
      agentIds: [agent.id],
      rootMessageId: one.message.id,
    });
    await until(() => w.held(group.id).length === 1);
    expect(w.held(group.id)[0]!.author).toBe("captain");

    first.open();
    await w.settled(group.id, assigned.replyIds[0]!, ["done"]);
    expect(w.held(group.id)).toEqual([]);
    expect(
      w.rows(group.id).find((row) => row.id === assigned.messageId)?.data.held,
    ).toBeUndefined();
  });

  it("拉回：删掉那条等待中的消息和它的回复，对话里从头到尾没有它", async () => {
    const first = gate();
    const { models, requests } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on it");
      }
      return say("should never run");
    });
    const w = await world({ models });
    const { group } = await ada(w);

    const one = await w.send(group.id, "write the report");
    await w.settled(group.id, one.replies[0]!.id, ["working"]);
    const two = await w.send(group.id, "and the summary");
    await until(() => w.held(group.id).length === 1);

    const recalled = (await w.client.call("conversations", "recall", {
      conversationId: group.id,
      messageId: two.message.id,
    })) as { recalled: boolean };
    expect(recalled.recalled).toBe(true);
    expect(w.held(group.id)).toEqual([]);

    first.open();
    await w.settled(group.id, one.replies[0]!.id, ["done"]);
    // Nothing was ever said: not in the timeline, and the reply it was waiting for never ran.
    expect(w.rows(group.id).some((row) => row.id === two.message.id)).toBe(
      false,
    );
    expect(w.rows(group.id).some((row) => row.id === two.replies[0]!.id)).toBe(
      false,
    );
    expect(requests).toHaveLength(1);
  });

  it("已经送达的召不回来：那已经说出口了", async () => {
    const { models } = scriptedModels(async () => say("done"));
    const w = await world({ models });
    const { group } = await ada(w);

    const sent = await w.send(group.id, "write the report");
    await w.settled(group.id, sent.replies[0]!.id, ["done"]);
    const recalled = (await w.client.call("conversations", "recall", {
      conversationId: group.id,
      messageId: sent.message.id,
    })) as { recalled: boolean };
    expect(recalled.recalled).toBe(false);
    expect(w.rows(group.id).some((row) => row.id === sent.message.id)).toBe(
      true,
    );
  });

  it("空闲时发的消息立刻是消息，不是等待中的", async () => {
    const { models } = scriptedModels(async () => say("done"));
    const w = await world({ models });
    const { group } = await ada(w);

    const sent = await w.send(group.id, "write the report");
    expect(w.held(group.id)).toEqual([]);
    expect(w.rows(group.id).some((row) => row.id === sent.message.id)).toBe(
      true,
    );
  });

  it("拉回带附件的等待消息后，可以用同一个附件重新发送", async () => {
    const first = gate();
    const { models, requests } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on it");
      }
      return say("got the file");
    });
    const w = await world({ models });
    const { group } = await ada(w);

    const one = await w.send(group.id, "write the report");
    await w.settled(group.id, one.replies[0]!.id, ["working"]);

    try {
      const file = await upload(w, group.id, "quarterly numbers", "report.txt");
      const held = await w.send(group.id, "read this", {
        clientId: crypto.randomUUID(),
        attachments: [file.id],
      });
      await until(() => w.held(group.id).length === 1);

      const recalled = (await w.client.call("conversations", "recall", {
        conversationId: group.id,
        messageId: held.message.id,
      })) as { recalled: boolean };
      expect(recalled.recalled).toBe(true);

      // Pulled back into the composer and sent again with a new clientId, naming the same attachment.
      const resent = await w.send(group.id, "read this carefully", {
        clientId: crypto.randomUUID(),
        attachments: [file.id],
      });
      await until(() => w.held(group.id).length === 1);

      first.open();
      await w.settled(group.id, resent.replies[0]!.id, ["done"]);
      expect(requests).toHaveLength(2);
      expect(requests[1]!.transcript.join("\n")).toContain("report.txt");
      expect(w.row(group.id, resent.message.id)?.data.attachments).toEqual([
        expect.objectContaining({ id: file.id, name: "report.txt" }),
      ]);
    } finally {
      first.open();
    }
  });

  it("拉回带附件的等待消息后，可以从未发送列表移除该附件", async () => {
    const first = gate();
    const { models } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on it");
      }
      return say("done");
    });
    const w = await world({ models });
    const { group } = await ada(w);

    const one = await w.send(group.id, "write the report");
    await w.settled(group.id, one.replies[0]!.id, ["working"]);

    try {
      const file = await upload(w, group.id, "temporary note", "draft.txt");
      const stored = join(
        w.host.dataDir,
        "attachments",
        group.id,
        `${file.id}-draft.txt`,
      );
      expect(existsSync(stored)).toBe(true);

      const held = await w.send(group.id, "ignore later", {
        attachments: [file.id],
      });
      await until(() => w.held(group.id).length === 1);

      const recalled = (await w.client.call("conversations", "recall", {
        conversationId: group.id,
        messageId: held.message.id,
      })) as { recalled: boolean };
      expect(recalled.recalled).toBe(true);

      const removed = (await w.client.call("conversations", "unattach", {
        conversationId: group.id,
        attachmentId: file.id,
      })) as { removed: boolean };
      expect(removed.removed).toBe(true);
      expect(existsSync(stored)).toBe(false);

      first.open();
      await w.settled(group.id, one.replies[0]!.id, ["done"]);
    } finally {
      first.open();
    }
  });

  it("已送达消息或跨会话召回失败时，不会释放附件", async () => {
    const first = gate();
    const { models } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on it");
      }
      return say("done");
    });
    const w = await world({ models });
    const { agent, project, group } = await ada(w);
    const other = await w.group(project.id, [agent.id], "Other");
    await w.watch(other.id);

    const deliveredFile = await upload(w, group.id, "sent already", "sent.txt");
    const one = await w.send(group.id, "write the report", {
      attachments: [deliveredFile.id],
    });
    await w.settled(group.id, one.replies[0]!.id, ["working"]);

    try {
      const heldFile = await upload(w, group.id, "still waiting", "queued.txt");
      const two = await w.send(group.id, "queued message", {
        attachments: [heldFile.id],
      });
      await until(() => w.held(group.id).length === 1);

      // Recalling a delivered message fails and leaves its attachment claimed.
      const recalledDelivered = (await w.client.call(
        "conversations",
        "recall",
        {
          conversationId: group.id,
          messageId: one.message.id,
        },
      )) as { recalled: boolean };
      expect(recalledDelivered.recalled).toBe(false);
      expect(
        (
          (await w.client.call("conversations", "unattach", {
            conversationId: group.id,
            attachmentId: deliveredFile.id,
          })) as { removed: boolean }
        ).removed,
      ).toBe(false);

      // Recalling with the wrong conversationId fails and leaves the held message and attachment intact.
      const recalledWrongConversation = (await w.client.call(
        "conversations",
        "recall",
        {
          conversationId: other.id,
          messageId: two.message.id,
        },
      )) as { recalled: boolean };
      expect(recalledWrongConversation.recalled).toBe(false);
      expect(w.held(group.id)).toHaveLength(1);
      expect(
        (
          (await w.client.call("conversations", "unattach", {
            conversationId: group.id,
            attachmentId: heldFile.id,
          })) as { removed: boolean }
        ).removed,
      ).toBe(false);

      first.open();
      await w.settled(group.id, two.replies[0]!.id, ["done"]);
    } finally {
      first.open();
    }
  });
});

describe("连续等待消息的合并送达", () => {
  it("三条排队的 user 消息保持各自 held，空出后合并成一条送达并只跑一轮", async () => {
    const first = gate();
    const { models, requests } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on first");
      }
      return say("answered batch");
    });
    const w = await world({ models });
    const { group } = await ada(w);

    const initial = await w.send(group.id, "initial");
    await w.settled(group.id, initial.replies[0]!.id, ["working"]);

    const m1 = await w.send(group.id, "one");
    const m2 = await w.send(group.id, "two");
    const m3 = await w.send(group.id, "three");
    await until(() => w.held(group.id).length === 3);
    expect(w.held(group.id).map((row) => row.text)).toEqual([
      "one",
      "two",
      "three",
    ]);

    first.open();
    await w.settled(group.id, m1.replies[0]!.id, ["done"]);

    expect(w.held(group.id)).toEqual([]);
    const delivered = w.row(group.id, m1.message.id)!;
    expect(delivered.text).toBe("one\n\ntwo\n\nthree");
    expect(delivered.data.held).toBeUndefined();
    expect(delivered.data.mergedIds).toEqual([m2.message.id, m3.message.id]);
    expect(requests).toHaveLength(2);
    expect(requests[1]!.last).toContain("one\n\ntwo\n\nthree");

    const agentReplies = w
      .rows(group.id)
      .filter((row) => row.author === "agent");
    expect(agentReplies).toHaveLength(2);
    expect(agentReplies[1]!.text).toBe("answered batch");

    const remainingIds = w.host.db
      .query<{ id: string }, [string, string, string, string]>(
        "SELECT id FROM message WHERE id IN (?, ?, ?, ?)",
      )
      .all(m2.message.id, m3.message.id, m2.replies[0]!.id, m3.replies[0]!.id);
    expect(remainingIds).toEqual([]);
  });

  it("合并时精确平移折叠粘贴的 data.blocks UTF-16 偏移", async () => {
    const first = gate();
    const { models } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on first");
      }
      return say("got pastes");
    });
    const w = await world({ models });
    const { group } = await ada(w);

    const initial = await w.send(group.id, "initial");
    await w.settled(group.id, initial.replies[0]!.id, ["working"]);

    const paste1 = "很长的第一段粘贴\n第二行";
    const text1 = `前文👋\n${paste1}`;
    const start1 = "前文👋\n".length;
    const paste2 = "second long paste\nline 2\nline 3\nline 4";
    const text2 = `prefix ${paste2} end`;
    const start2 = "prefix ".length;

    const m1 = await w.send(group.id, text1, {
      blocks: [[start1, start1 + paste1.length]],
    });
    await w.send(group.id, text2, {
      blocks: [[start2, start2 + paste2.length]],
    });
    await until(() => w.held(group.id).length === 2);

    first.open();
    await w.settled(group.id, m1.replies[0]!.id, ["done"]);

    const merged = w.row(group.id, m1.message.id)!;
    const offset2 = `${text1}\n\n`.length;
    const expectedBlocks = [
      [start1, start1 + paste1.length],
      [offset2 + start2, offset2 + start2 + paste2.length],
    ];
    expect(merged.data.blocks).toEqual(expectedBlocks);
    const validated = pasteBlocksOf(merged.data, merged.text);
    expect(validated).toEqual(expectedBlocks);
    expect(merged.text.slice(validated![0]![0], validated![0]![1])).toBe(
      paste1,
    );
    expect(merged.text.slice(validated![1]![0], validated![1]![1])).toBe(
      paste2,
    );
  });

  it("多条排队消息中的图片与附件会合并到同一条送达消息且无多余空行", async () => {
    const first = gate();
    const { models, requests } = scriptedModels(
      async (request) => {
        if (request.index === 0) {
          await first.opened;
          return say("on first");
        }
        return say("got all files");
      },
      { vision: true },
    );
    const w = await world({ models });
    const { group } = await ada(w);

    const initial = await w.send(group.id, "initial");
    await w.settled(group.id, initial.replies[0]!.id, ["working"]);

    try {
      const img1 = await uploadBytes(
        w,
        group.id,
        PNG,
        "first.png",
        "image/png",
      );
      const note = await upload(w, group.id, "hello file", "notes.txt");
      const img2 = await uploadBytes(
        w,
        group.id,
        PNG,
        "second.png",
        "image/png",
      );

      // Attachment-only empty-text message followed by text+attachment and another attachment-only.
      const m1 = await w.send(group.id, "", { attachments: [img1.id] });
      const m2 = await w.send(group.id, "look at these", {
        attachments: [note.id],
      });
      await w.send(group.id, "", { attachments: [img2.id] });
      await until(() => w.held(group.id).length === 3);

      first.open();
      await w.settled(group.id, m1.replies[0]!.id, ["done"]);

      const merged = w.row(group.id, m1.message.id)!;
      expect(merged.text).toBe("look at these");
      expect(merged.data.attachments).toEqual([
        expect.objectContaining({ id: img1.id, name: "first.png" }),
        expect.objectContaining({ id: note.id, name: "notes.txt" }),
        expect.objectContaining({ id: img2.id, name: "second.png" }),
      ]);
      const claimed = w.host.db
        .query<{ id: string; message_id: string | null }, [string]>(
          "SELECT id, message_id FROM attachment WHERE conversation_id = ? ORDER BY created_at, id",
        )
        .all(group.id);
      expect(claimed).toHaveLength(3);
      for (const row of claimed) expect(row.message_id).toBe(m1.message.id);

      expect(requests).toHaveLength(2);
      expect(requests[1]!.images).toBe(2);
      expect(requests[1]!.transcript.join("\n")).toContain("first.png");
      expect(requests[1]!.transcript.join("\n")).toContain("notes.txt");
      expect(requests[1]!.transcript.join("\n")).toContain("second.png");
      expect(m2.message.id).not.toBe(m1.message.id);
    } finally {
      first.open();
    }
  });

  it("召回中间那条排队消息后，第 1 条和第 3 条仍能干净合并", async () => {
    const first = gate();
    const { models, requests } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on first");
      }
      return say("got 1 and 3");
    });
    const w = await world({ models });
    const { group } = await ada(w);

    const initial = await w.send(group.id, "initial");
    await w.settled(group.id, initial.replies[0]!.id, ["working"]);

    const m1 = await w.send(group.id, "one");
    const m2 = await w.send(group.id, "two");
    const m3 = await w.send(group.id, "three");
    await until(() => w.held(group.id).length === 3);

    const recalled = (await w.client.call("conversations", "recall", {
      conversationId: group.id,
      messageId: m2.message.id,
    })) as { recalled: boolean };
    expect(recalled.recalled).toBe(true);

    first.open();
    await w.settled(group.id, m1.replies[0]!.id, ["done"]);

    const merged = w.row(group.id, m1.message.id)!;
    expect(merged.text).toBe("one\n\nthree");
    expect(merged.data.mergedIds).toEqual([m3.message.id]);
    expect(requests).toHaveLength(2);
    expect(requests[1]!.last).toContain("one\n\nthree");
  });

  it("多 agent 完全相同目标集合连续排队时会合并，不同目标集合不合并且保持顺序", async () => {
    const adaGate = gate();
    const bobGate = gate();
    const seen: Record<string, string[]> = { Ada: [], Bob: [] };
    const { models } = scriptedModels(async (request) => {
      if (request.agent === "Ada") {
        seen.Ada!.push(request.last);
        if (seen.Ada!.length === 1) await adaGate.opened;
        return say(`ada-${seen.Ada!.length}`);
      }
      if (request.agent === "Bob") {
        seen.Bob!.push(request.last);
        if (seen.Bob!.length === 1) await bobGate.opened;
        return say(`bob-${seen.Bob!.length}`);
      }
      return say("ok");
    });
    const w = await world({ models });
    const adaAgent = await w.agent("Ada");
    const bobAgent = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [adaAgent.id, bobAgent.id]);
    await w.watch(group.id);

    const init = await w.send(group.id, "start both", {
      mentions: [adaAgent.id, bobAgent.id],
    });
    for (const r of init.replies) await w.settled(group.id, r.id, ["working"]);

    const both1 = await w.send(group.id, "batch one", {
      mentions: [adaAgent.id, bobAgent.id],
    });
    const both2 = await w.send(group.id, "batch two", {
      mentions: [bobAgent.id, adaAgent.id],
    });
    const onlyAda = await w.send(group.id, "only ada", {
      mentions: [adaAgent.id],
    });
    const bothAfter = await w.send(group.id, "both again", {
      mentions: [adaAgent.id, bobAgent.id],
    });
    const onlyAdaLast = await w.send(group.id, "ada tail", {
      mentions: [adaAgent.id],
    });
    await until(() => w.held(group.id).length === 5);

    // Ada becomes idle first while Bob is still busy on the initial turn.
    adaGate.open();
    await w.settled(group.id, both1.replies[0]!.id, ["done"]);
    await w.settled(group.id, onlyAda.replies[0]!.id, ["done"]);
    await w.settled(group.id, bothAfter.replies[0]!.id, ["done"]);
    await w.settled(group.id, onlyAdaLast.replies[0]!.id, ["done"]);

    // Bob now becomes idle and should answer the merged both1+both2 once and bothAfter once.
    bobGate.open();
    await w.settled(group.id, both1.replies[1]!.id, ["done"]);
    await w.settled(group.id, bothAfter.replies[1]!.id, ["done"]);

    const mergedBoth = w.row(group.id, both1.message.id)!;
    expect(mergedBoth.text).toBe("batch one\n\nbatch two");
    expect(mergedBoth.data.mergedIds).toEqual([both2.message.id]);
    expect(w.row(group.id, onlyAda.message.id)!.text).toBe("only ada");
    expect(w.row(group.id, bothAfter.message.id)!.text).toBe("both again");
    expect(w.row(group.id, onlyAdaLast.message.id)!.text).toBe("ada tail");

    // Ada answered initial, merged both1+both2, onlyAda, bothAfter, onlyAdaLast (5 requests, not 6).
    expect(seen.Ada).toHaveLength(5);
    expect(seen.Ada![1]).toContain("batch one\n\nbatch two");
    expect(seen.Ada![2]).toContain("only ada");
    expect(seen.Ada![3]).toContain("both again");
    expect(seen.Ada![4]).toContain("ada tail");

    // Bob answered initial, merged both1+both2, bothAfter (3 requests, not 4).
    expect(seen.Bob).toHaveLength(3);
    expect(seen.Bob![1]).toContain("batch one\n\nbatch two");
    expect(seen.Bob![2]).toContain("both again");
  });

  it("遇到 Captain 指派、非 held 消息、或部分回复已停止时停止合并且不重排", async () => {
    const first = gate();
    const { models, requests } = scriptedModels(async (request) => {
      if (request.agent === "Ada" && request.last.includes("initial")) {
        await first.opened;
        return say("on first");
      }
      return say("ok");
    });
    const w = await world({ models, captain: true });
    const agent = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id, bob.id]);
    await w.watch(group.id);

    const initial = await w.send(group.id, "initial");
    await w.settled(group.id, initial.replies[0]!.id, ["working"]);

    const u1 = await w.send(group.id, "user one");
    await w.host.product.captain.assign({
      conversationId: group.id,
      text: "captain instruction",
      agentIds: [agent.id],
      rootMessageId: initial.message.id,
    });
    const u2 = await w.send(group.id, "user two");
    // A non-held barrier (task_result via postFrom writes a visible agent message waking Ada).
    const posted = w.host.product.engine.postFrom({
      conversationId: group.id,
      agentId: bob.id,
      text: "task result notice",
      mentions: [agent.id],
      wake: [agent.id],
      data: { event: "task_result" },
    });
    const u3 = await w.send(group.id, "user three");
    await until(() => w.held(group.id).length === 4);

    first.open();
    await w.settled(group.id, u1.replies[0]!.id, ["done"]);
    await w.settled(group.id, u2.replies[0]!.id, ["done"]);
    const postedReply = w
      .rows(group.id)
      .find((row) => row.replyToId === posted.message.id)!;
    await w.settled(group.id, postedReply.id, ["done"]);
    await w.settled(group.id, u3.replies[0]!.id, ["done"]);

    expect(w.row(group.id, u1.message.id)!.text).toBe("user one");
    expect(w.row(group.id, u2.message.id)!.text).toBe("user two");
    expect(w.row(group.id, u3.message.id)!.text).toBe("user three");
    expect(
      requests.filter((r) => r.agent === "Ada").map((r) => r.last),
    ).toEqual([
      expect.stringContaining("initial"),
      expect.stringContaining("user one"),
      expect.stringContaining("captain instruction"),
      expect.stringContaining("user two"),
      expect.stringContaining("task result notice"),
      expect.stringContaining("user three"),
    ]);
  });

  it("多 agent 批次中首条消息的某一个回复被停止时，不会吸收下一条消息", async () => {
    const adaGate = gate();
    const bobGate = gate();
    const seenBob: string[] = [];
    const { models } = scriptedModels(async (request) => {
      if (request.agent === "Ada") {
        if (request.index <= 1) await adaGate.opened;
        return say("ada ok");
      }
      seenBob.push(request.last);
      if (seenBob.length === 1) await bobGate.opened;
      return say("bob ok");
    });
    const w = await world({ models });
    const adaAgent = await w.agent("Ada");
    const bobAgent = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [adaAgent.id, bobAgent.id]);
    await w.watch(group.id);

    const init = await w.send(group.id, "init", {
      mentions: [adaAgent.id, bobAgent.id],
    });
    for (const r of init.replies) await w.settled(group.id, r.id, ["working"]);

    const m1 = await w.send(group.id, "first batch", {
      mentions: [adaAgent.id, bobAgent.id],
    });
    const m2 = await w.send(group.id, "second batch", {
      mentions: [adaAgent.id, bobAgent.id],
    });
    await until(() => w.held(group.id).length === 2);

    // Stop Bob's queued reply on m1 while Ada and Bob are still busy on init.
    const bobM1Reply = m1.replies.find((r) => r.agentId === bobAgent.id)!;
    await w.client.call("conversations", "stop", {
      conversationId: group.id,
      messageId: bobM1Reply.id,
    });

    adaGate.open();
    bobGate.open();
    await w.settled(group.id, m2.replies[0]!.id, ["done"]);
    await w.settled(group.id, m2.replies[1]!.id, ["done"]);

    expect(w.row(group.id, m1.message.id)!.text).toBe("first batch");
    expect(w.row(group.id, m2.message.id)!.text).toBe("second batch");
    expect(seenBob.some((text) => text.includes("second batch"))).toBe(true);
  });

  it("用已被合并吸收的 clientId 重试 send 是幂等的，返回合并后的消息而不重复发送", async () => {
    const first = gate();
    const { models, requests } = scriptedModels(async (request) => {
      if (request.index === 0) {
        await first.opened;
        return say("on first");
      }
      return say("merged reply");
    });
    const w = await world({ models });
    const { group } = await ada(w);

    const initial = await w.send(group.id, "initial");
    await w.settled(group.id, initial.replies[0]!.id, ["working"]);

    const cid1 = crypto.randomUUID();
    const cid2 = crypto.randomUUID();
    const file2 = await upload(w, group.id, "attached on 2", "two.txt");
    const m1 = await w.send(group.id, "first queued", { clientId: cid1 });
    await w.send(group.id, "second queued", {
      clientId: cid2,
      attachments: [file2.id],
    });
    await until(() => w.held(group.id).length === 2);

    first.open();
    await w.settled(group.id, m1.replies[0]!.id, ["done"]);

    const retried = await w.send(group.id, "second queued", {
      clientId: cid2,
      attachments: [file2.id],
    });
    expect(retried.message.id).toBe(m1.message.id);
    expect(retried.message.text).toBe("first queued\n\nsecond queued");
    expect(retried.message.data.mergedIds).toEqual([cid2]);
    expect(retried.replies).toHaveLength(1);
    expect(retried.replies[0]!.id).toBe(m1.replies[0]!.id);
    expect(requests).toHaveLength(2);
  });
});
