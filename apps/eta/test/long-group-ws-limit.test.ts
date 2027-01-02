/**
 * Regression test for GitHub #1872:
 * Opening a long-history group (~2000 messages, 218 attachments) must keep every WebSocket frame
 * well within NSH's 8 MiB UTF-8 per-message limit so clients do not fall into a 1006 disconnect
 * loop and chunked image uploads (`conversations.attach`) continue to succeed, while preserving
 * full history paging via `conversations.history` and `sessions.history`.
 */
import type {
  AttachmentView,
  MessageView,
  SessionViewSections,
  TimelineSection,
} from "@eta/client-contracts";
import type { ServerFrame } from "@eta/client-wire-proto";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { world } from "./support/world";

/** NSH's WebSocket runtime enforces an 8 MiB UTF-8 per-message limit. */
const NSH_WS_MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

interface BoundedWsClient {
  frames: { frame: ServerFrame; utf8Bytes: number }[];
  oversized: { utf8Bytes: number; target?: string }[];
  closed: boolean;
  send: (frame: object) => void;
  waitFor: (
    predicate: (frame: ServerFrame) => boolean,
    timeoutMs?: number,
  ) => Promise<ServerFrame>;
  call: <T = unknown>(
    target: string,
    action: string,
    args?: unknown,
  ) => Promise<T>;
  close: () => void;
}

/**
 * Connect a real WebSocket to the host and enforce NSH's 8 MiB UTF-8 per-message limit: any frame
 * exceeding the limit immediately tears down the socket (matching NSH's `websocketCancel`, which
 * the host observes as a 1006 disconnect).
 */
async function connectBoundedWs(url: string): Promise<BoundedWsClient> {
  const ws = new WebSocket(url);
  const frames: { frame: ServerFrame; utf8Bytes: number }[] = [];
  const oversized: { utf8Bytes: number; target?: string }[] = [];
  const waiters: {
    predicate: (frame: ServerFrame) => boolean;
    resolve: (frame: ServerFrame) => void;
    reject: (error: Error) => void;
  }[] = [];
  let closed = false;
  let reqCounter = 0;

  const failWaiters = (reason: string) => {
    for (const waiter of waiters.splice(0)) waiter.reject(new Error(reason));
  };

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("ws open failed")), {
      once: true,
    });
  });

  ws.addEventListener("message", (event) => {
    const raw = typeof event.data === "string" ? event.data : "";
    const utf8Bytes = Buffer.byteLength(raw, "utf8");
    if (utf8Bytes > NSH_WS_MAX_MESSAGE_BYTES) {
      let target: string | undefined;
      try {
        const parsed = JSON.parse(raw) as { target?: unknown };
        if (typeof parsed.target === "string") target = parsed.target;
      } catch {
        // ignore
      }
      oversized.push({
        utf8Bytes,
        ...(target === undefined ? {} : { target }),
      });
      ws.close();
      failWaiters(
        `WebSocket frame exceeded 8 MiB limit (${utf8Bytes} UTF-8 bytes${target ? ` on ${target}` : ""})`,
      );
      return;
    }
    const frame = JSON.parse(raw) as ServerFrame;
    frames.push({ frame, utf8Bytes });
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i]!.predicate(frame)) {
        const [matched] = waiters.splice(i, 1);
        matched!.resolve(frame);
      }
    }
  });

  ws.addEventListener("close", () => {
    closed = true;
    failWaiters("WebSocket closed");
  });

  const send = (frame: object) => {
    ws.send(JSON.stringify(frame));
  };

  const waitFor = (
    predicate: (frame: ServerFrame) => boolean,
    timeoutMs = 10_000,
  ): Promise<ServerFrame> => {
    const existing = frames.find((entry) => predicate(entry.frame));
    if (existing !== undefined) return Promise.resolve(existing.frame);
    if (closed) return Promise.reject(new Error("WebSocket already closed"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.resolve === resolve);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error("Timed out waiting for WebSocket frame"));
      }, timeoutMs);
      waiters.push({
        predicate,
        resolve: (frame) => {
          clearTimeout(timer);
          resolve(frame);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  };

  const call = async <T = unknown>(
    target: string,
    action: string,
    args?: unknown,
  ): Promise<T> => {
    const requestId = `req-${++reqCounter}`;
    send({ op: "call", target, action, args, requestId });
    const reply = await waitFor(
      (frame) => frame.type === "reply" && frame.requestId === requestId,
    );
    if (reply.type !== "reply" || !reply.ok) {
      throw new Error(
        reply.type === "reply" ? reply.error : "unexpected frame",
      );
    }
    return reply.result as T;
  };

  return {
    frames,
    oversized,
    get closed() {
      return closed;
    },
    send,
    waitFor,
    call,
    close: () => ws.close(),
  };
}

describe("long-history group WebSocket frame bounds (#1872)", () => {
  it("keeps sessions.<id> and conversations.<id> snapshots under 8 MiB on a 2000-message / 218-attachment group and allows image upload + history paging", async () => {
    const w = await world();
    const agent = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id], "Long History Group");

    // 1. Seed a real member session with 2000 messages, 218 base64 images, and large Chinese
    //    thinking + tool results (matching #1872's scale: ~2000 messages, 218 attachments).
    const created = (await w.client.call("sessions", "create", {
      cwd: project.path,
      title: "Long Group Member Session",
    })) as { session: string };
    const sessionId = created.session;
    const managed = (await w.host.server.sessions.session(sessionId))!;

    // Attach sessionId to the group's participant row in SQLite so it reflects a real group.
    w.host.db
      .query(
        "UPDATE participant SET session_id = ? WHERE conversation_id = ? AND agent_id = ?",
      )
      .run(sessionId, group.id, agent.id);

    const log = managed.session.log;
    const cjkThinking = "思考分析过程：检查长历史群组的消息与附件结构。".repeat(
      180,
    ); // ~12 KiB UTF-8 per assistant turn
    const largeToolOutput = "tool output line 0123456789abcdef\n".repeat(900); // ~30 KiB per tool result
    const fakeImageBase64 = Buffer.alloc(6 * 1024, 0x42).toString("base64");

    for (let i = 0; i < 2000; i++) {
      if (i % 3 === 0) {
        const hasImage = i < 218 * 3;
        log.recordMessage({
          role: "user",
          content: hasImage
            ? [
                { type: "text", text: `用户消息 #${i}` },
                {
                  type: "image",
                  mimeType: "image/png",
                  data: fakeImageBase64,
                },
              ]
            : [{ type: "text", text: `用户消息 #${i}` }],
          timestamp: 1_700_000_000_000 + i * 1000,
        });
      } else if (i % 3 === 1) {
        log.recordMessage({
          role: "assistant",
          api: "openai-completions",
          provider: "fake",
          model: "fake-model",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total: 0,
            },
          },
          stopReason: "stop",
          content: [
            { type: "thinking", thinking: `[#${i}] ${cjkThinking}` },
            { type: "text", text: `助手回复 #${i}` },
          ],
          timestamp: 1_700_000_000_000 + i * 1000,
        });
      } else {
        log.recordMessage({
          role: "toolResult",
          toolCallId: `tc-${i}`,
          toolName: "read",
          content: [{ type: "text", text: `[#${i}] ${largeToolOutput}` }],
          isError: false,
          timestamp: 1_700_000_000_000 + i * 1000,
        });
      }
    }

    // 2. Seed 2000 timeline messages + 218 attachment records in the group's SQLite table,
    //    with heavy recent messages (large text/thinking/process) so the newest 50-row window
    //    would exceed 8 MiB UTF-8 if unbounded.
    const heavyMessageText = "详细分析结果与日志内容：".repeat(3500); // ~126 KiB UTF-8
    const heavyMessageThinking = "推理步骤记录：".repeat(2500); // ~52 KiB UTF-8
    const insertMessage = w.host.db.query(
      `INSERT INTO message (id, conversation_id, seq, kind, author, agent_id, text, thinking, status, revision, mentions, root_message_id, reply_to_id, data, created_at, updated_at)
         VALUES (?, ?, ?, 'message', ?, ?, ?, ?, 'done', 1, '[]', NULL, NULL, ?, ?, ?)`,
    );
    const insertAttachment = w.host.db.query(
      `INSERT INTO attachment (id, conversation_id, name, content_type, size, message_id, created_at)
         VALUES (?, ?, ?, 'image/png', ?, ?, ?)`,
    );
    w.host.db.transaction(() => {
      for (let seq = 1; seq <= 2000; seq++) {
        const msgId = `msg-${seq}`;
        const isAgent = seq % 2 === 0;
        const isRecent = seq > 1950;
        const attachments =
          seq <= 218
            ? [
                {
                  id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
                  name: `shot-${seq}.png`,
                  contentType: "image/png",
                  size: 210_000,
                },
              ]
            : undefined;
        const data = attachments ? { attachments } : {};
        insertMessage.run(
          msgId,
          group.id,
          seq,
          isAgent ? "agent" : "user",
          isAgent ? agent.id : null,
          isRecent ? `[seq ${seq}] ${heavyMessageText}` : `message #${seq}`,
          isRecent && isAgent ? heavyMessageThinking : "",
          JSON.stringify(data),
          1_700_000_000_000 + seq * 1000,
          1_700_000_000_000 + seq * 1000,
        );
        if (attachments) {
          insertAttachment.run(
            attachments[0]!.id,
            group.id,
            attachments[0]!.name,
            attachments[0]!.size,
            msgId,
            1_700_000_000_000 + seq * 1000,
          );
        }
      }
      w.host.db
        .query("UPDATE conversation SET last_seq = 2000 WHERE id = ?")
        .run(group.id);
    })();

    // 3. Connect a real WebSocket enforcing NSH's 8 MiB UTF-8 frame limit, subscribe to both
    //    `conversations.<id>` and `sessions.<id>`, and assert neither drops the connection.
    const ws = await connectBoundedWs(`ws://127.0.0.1:${w.host.port}/ws`);
    try {
      await ws.waitFor((frame) => frame.type === "hello");
      ws.send({ op: "subscribe", target: `conversations.${group.id}` });
      ws.send({ op: "subscribe", target: `sessions.${sessionId}` });

      const convState = await ws.waitFor(
        (frame) =>
          frame.type === "state" &&
          frame.target === `conversations.${group.id}`,
      );
      const sessState = await ws.waitFor(
        (frame) =>
          frame.type === "state" && frame.target === `sessions.${sessionId}`,
      );

      expect(ws.oversized).toEqual([]);
      expect(ws.closed).toBe(false);

      // Every frame received must be well below 8 MiB UTF-8.
      for (const entry of ws.frames) {
        expect(entry.utf8Bytes).toBeLessThan(NSH_WS_MAX_MESSAGE_BYTES);
      }

      // Verify conversation snapshot keeps newest messages and signals `hasMore: true`.
      const timeline = (convState as Extract<ServerFrame, { type: "state" }>)
        .snapshot?.sections.timeline as TimelineSection;
      expect(timeline.messages.length).toBeGreaterThan(0);
      expect(timeline.messages.at(-1)?.seq).toBe(2000);
      expect(timeline.hasMore).toBe(true);

      // Verify session snapshot keeps newest transcript rows and reports `messagesBefore`.
      const sessSections = (
        sessState as Extract<ServerFrame, { type: "state" }>
      ).snapshot?.sections as unknown as SessionViewSections;
      expect(sessSections.transcript.messages.length).toBeGreaterThan(0);
      expect(sessSections.transcript.messagesBefore).toBeGreaterThan(0);

      // 4. Verify chunked image upload (`conversations.attach`) succeeds on the same live WS.
      const uploadId = crypto.randomUUID();
      const uploaded = await ws.call<{ attachment: AttachmentView | null }>(
        "conversations",
        "attach",
        {
          conversationId: group.id,
          uploadId,
          name: "pasted.png",
          contentType: "image/png",
          index: 0,
          last: true,
          data: PNG.toString("base64"),
        },
      );
      expect(uploaded.attachment).toMatchObject({
        id: uploadId,
        name: "pasted.png",
        contentType: "image/png",
        size: PNG.byteLength,
      });

      // 5. Verify older conversation history remains browsable via `conversations.history`.
      const oldestInWindow = timeline.messages[0]!.seq;
      const olderPage = await ws.call<{
        conversationId: string;
        messages: MessageView[];
        hasMore: boolean;
      }>("conversations", "history", {
        conversationId: group.id,
        beforeSeq: oldestInWindow,
        limit: 50,
      });
      expect(olderPage.messages.length).toBeGreaterThan(0);
      expect(olderPage.messages.at(-1)!.seq).toBe(oldestInWindow - 1);
      expect(olderPage.hasMore).toBe(true);

      // 6. Verify `sessions.history` paging also stays under 8 MiB and returns older rows.
      const oldestSessionSeq = sessSections.transcript.messages[0]!.seq;
      const sessionOlder = await ws.call<{
        session: string;
        rows: { seq: number }[];
      }>("sessions", "history", {
        session: sessionId,
        beforeSeq: oldestSessionSeq,
        limit: 100,
      });
      expect(sessionOlder.rows.length).toBeGreaterThan(0);
      expect(sessionOlder.rows.at(-1)!.seq).toBeLessThan(oldestSessionSeq);
      expect(ws.oversized).toEqual([]);
      expect(ws.closed).toBe(false);
    } finally {
      ws.close();
    }
  }, 30_000);

  it("clamps a single pathological >8 MiB message in wire projections without mutating SQLite or the session journal", async () => {
    const w = await world();
    const agent = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id], "Single Giant Row");

    const created = (await w.client.call("sessions", "create", {
      cwd: project.path,
      title: "Giant Tool Result Session",
    })) as { session: string };
    const sessionId = created.session;
    const managed = (await w.host.server.sessions.session(sessionId))!;

    const giantText = "超长日志输出内容".repeat(450_000); // ~10.8 MiB UTF-8
    const giantEntry = managed.session.log.recordMessage({
      role: "toolResult",
      toolCallId: "tc-giant",
      toolName: "bash",
      content: [{ type: "text", text: giantText }],
      isError: false,
      timestamp: Date.now(),
    });

    w.host.db
      .query(
        `INSERT INTO message (id, conversation_id, seq, kind, author, agent_id, text, thinking, status, revision, mentions, root_message_id, reply_to_id, data, created_at, updated_at)
         VALUES ('msg-giant', ?, 1, 'message', 'agent', ?, ?, '', 'done', 1, '[]', NULL, NULL, '{}', ?, ?)`,
      )
      .run(group.id, agent.id, giantText, Date.now(), Date.now());
    w.host.db
      .query("UPDATE conversation SET last_seq = 1 WHERE id = ?")
      .run(group.id);

    const ws = await connectBoundedWs(`ws://127.0.0.1:${w.host.port}/ws`);
    try {
      await ws.waitFor((frame) => frame.type === "hello");
      ws.send({ op: "subscribe", target: `conversations.${group.id}` });
      ws.send({ op: "subscribe", target: `sessions.${sessionId}` });

      await ws.waitFor(
        (frame) =>
          frame.type === "state" &&
          frame.target === `conversations.${group.id}`,
      );
      await ws.waitFor(
        (frame) =>
          frame.type === "state" && frame.target === `sessions.${sessionId}`,
      );

      expect(ws.oversized).toEqual([]);
      expect(ws.closed).toBe(false);
      for (const entry of ws.frames) {
        expect(entry.utf8Bytes).toBeLessThan(NSH_WS_MAX_MESSAGE_BYTES);
      }

      // Verify persisted SQLite row and session journal remain intact (untruncated).
      const storedRow = w.host.db
        .query<{ text: string }, []>(
          "SELECT text FROM message WHERE id = 'msg-giant'",
        )
        .get();
      expect(storedRow?.text.length).toBe(giantText.length);
      const journalMsg = managed.session.log.graph
        .pathOldestFirst()
        .find((entry) => entry.id === giantEntry.id);
      expect(journalMsg?.type).toBe("message");
      if (
        journalMsg?.type === "message" &&
        journalMsg.message.role === "toolResult"
      ) {
        const content = journalMsg.message.content as { text: string }[];
        expect(content[0]!.text.length).toBe(giantText.length);
      }
    } finally {
      ws.close();
    }
  }, 30_000);
});
