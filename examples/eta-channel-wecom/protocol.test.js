import { serve } from "bun";
import { afterEach, expect, test } from "bun:test";
import { openWeCom } from "./session.js";

const config = {
  botId: "test-bot",
  secret: "offline-test-secret",
  allowedGroups: "group-A, group-B",
};
const servers = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

function ack(ws, frame, errcode = 0) {
  ws.send(
    JSON.stringify({
      headers: frame.headers,
      errcode,
      errmsg: errcode ? config.secret : "ok",
    }),
  );
}

// Real client and server sockets. No service credentials, clock mocks or external calls.
function peer(onRequest = ack) {
  let socket;
  const frames = [];
  const httpRequests = [];
  const closed = Promise.withResolvers();
  const server = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, server) {
      if (server.upgrade(req)) return;
      httpRequests.push(req.url);
      return new Response(null, { status: 404 });
    },
    websocket: {
      open(ws) {
        socket = ws;
      },
      message(ws, data) {
        const frame = JSON.parse(data.toString());
        frames.push(frame);
        onRequest(ws, frame);
      },
      close() {
        closed.resolve();
      },
    },
  });
  servers.push(server);
  return {
    frames,
    closed: closed.promise,
    httpRequests,
    fileUrl: new URL("/unsolicited", server.url).href,
    open(input = {}, deadlines = {}) {
      return openWeCom(
        { config, signal: new AbortController().signal, ...input },
        {
          url: `ws://127.0.0.1:${server.port}`,
          ...deadlines,
        },
      );
    },
    push(frame) {
      socket.send(JSON.stringify(frame));
    },
    disconnect() {
      socket.terminate();
    },
  };
}

function callback(msgid, props = {}, reqId = `delivery-${msgid}`) {
  return {
    cmd: "aibot_msg_callback",
    headers: { req_id: reqId },
    body: {
      aibotid: config.botId,
      msgid,
      chattype: "single",
      from: { userid: "alice" },
      msgtype: "text",
      text: { content: "hello" },
      ...props,
    },
  };
}

const group = {
  chattype: "group",
  chatid: "group-A",
  text: { content: "@Helper /help" },
};

async function throughMarker(session) {
  const events = [];
  let cursor = await session.baseline();
  for (;;) {
    const batch = await session.poll(cursor);
    expect(batch.events.length).toBeGreaterThan(0);
    events.push(...batch.events);
    cursor = batch.cursor;
    if (events.at(-1).text === "marker") return events.slice(0, -1);
  }
}

function mark(p) {
  p.push(callback("marker", { text: { content: "marker" } }));
}

test("subscribes, filters callbacks and sends acknowledged Markdown to the originating conversation", async () => {
  const p = peer();
  const session = await p.open({ guilds: true });
  expect(p.frames[0]).toEqual({
    cmd: "aibot_subscribe",
    headers: { req_id: expect.any(String) },
    body: { bot_id: config.botId, secret: config.secret },
  });
  p.push(callback("other-bot", { aibotid: "elsewhere" }));
  p.push(callback("self", { from: { userid: config.botId } }));
  p.push(callback("assistant", { compat_info: { source: "ai_assistant" } }));
  p.push(callback("unlisted", { ...group, chatid: "other-group" }));
  p.push(callback("attachment", { msgtype: "file", file: { url: p.fileUrl } }));
  p.push(callback("base64/DM+message=="));
  p.push(callback("base64/DM+message==", {}, "different-request"));
  p.push(callback("group-message", group));
  mark(p);
  const events = await throughMarker(session);
  expect(events).toHaveLength(2);
  const [dm, mention] = events;
  expect(dm).toMatchObject({
    kind: "message",
    senderId: "alice",
    text: "hello",
  });
  expect(dm.chat).toBeUndefined();
  expect(mention).toMatchObject({
    chat: "group-A",
    command: { name: "help", args: "" },
  });
  expect(dm.id).not.toBe(mention.id);
  expect(`channel-${"x".repeat(36)}-${dm.id}`.length).toBeLessThanOrEqual(64);
  expect(p.httpRequests).toEqual([]);
  for (const message of events)
    await session.send(message.senderId, "**reply**", undefined, message.chat);
  await expect(
    session.send("alice", "denied", undefined, "other-group"),
  ).rejects.toMatchObject({
    name: "ChannelRouteDeniedError",
    message: "WeCom group is not allowed",
  });
  const sends = p.frames.filter((frame) => frame.cmd === "aibot_send_msg");
  expect(sends.map((frame) => frame.body)).toEqual([
    {
      chatid: "alice",
      chat_type: 1,
      msgtype: "markdown",
      markdown: { content: "**reply**" },
    },
    {
      chatid: "group-A",
      chat_type: 2,
      msgtype: "markdown",
      markdown: { content: "**reply**" },
    },
  ]);
  expect(new Set(sends.map((frame) => frame.headers.req_id)).size).toBe(2);
  expect(
    sends.some((frame) => frame.headers.req_id.startsWith("delivery-")),
  ).toBe(false);
  session.close();
  await p.closed;

  // If the host committed only the DM, skip its redelivery on reconnect. The uncommitted
  // group message has the same eta ID even though the new socket has no queue or request history.
  const next = peer();
  const reopened = await next.open({ cursor: dm.cursor, guilds: true });
  next.push(callback("base64/DM+message==", {}, "redelivered-dm"));
  next.push(callback("group-message", group, "redelivered-group"));
  await reopened.send("alice", "barrier");
  expect((await reopened.poll(dm.cursor)).events).toEqual([mention]);
  reopened.close();
});

for (const [name, input] of [
  ["without opt-in", { guilds: false }],
  [
    "without allowed groups",
    { guilds: true, config: { ...config, allowedGroups: "none" } },
  ],
]) {
  test(`groups are denied ${name}, even if the sender can DM`, async () => {
    const p = peer();
    const session = await p.open(input);
    p.push(callback("from-group", group));
    mark(p);
    expect(await throughMarker(session)).toEqual([]);
    await expect(
      session.send("alice", "reply", undefined, "group-A"),
    ).rejects.toThrow("not allowed");
    session.close();
  });
}

test("a failed subscription distinguishes bad credentials from temporary failure and never echoes the peer's diagnostic", async () => {
  for (const [code, name] of [
    [853000, "ChannelAuthError"],
    [-1, "Error"],
  ]) {
    const p = peer((ws, frame) => ack(ws, frame, code));
    const err = await p.open().catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe(name);
    expect(err.message).not.toContain(config.secret);
    await p.closed;
  }
});

test("aborting an unacknowledged subscription closes the transport and releases open", async () => {
  const arrived = Promise.withResolvers();
  const p = peer(() => arrived.resolve());
  const ac = new AbortController();
  const opening = p.open({ signal: ac.signal });
  await arrived.promise;
  ac.abort();
  await expect(opening).rejects.toThrow("closed");
  await p.closed;
});

test("only a matching send ACK settles a request; abort releases outstanding sends and polls", async () => {
  const second = Promise.withResolvers();
  const p = peer((ws, frame) => {
    if (frame.cmd !== "aibot_send_msg") return ack(ws, frame);
    if (frame.body.markdown.content === "second") {
      ack(ws, frame, 846607);
      second.resolve();
    } else {
      ack(ws, { headers: { req_id: "unrelated" } });
    }
  });
  const ac = new AbortController();
  const session = await p.open({ signal: ac.signal });
  const results = Promise.allSettled([
    session.send("alice", "first"),
    session.send("bob", "second"),
  ]);
  await second.promise;
  // Barrier: a callback after the negative ACK wakes poll on the same socket.
  mark(p);
  const barrier = await session.poll("0");
  expect(barrier.events[0].text).toBe("marker");
  const polling = session.poll(barrier.cursor);
  ac.abort();
  await expect(polling).rejects.toThrow("closed");
  const [firstSend, secondSend] = await results;
  expect(firstSend.reason.message).toContain("closed");
  expect(secondSend.reason.message).toContain("846607");
  expect(secondSend.reason.message).not.toContain(config.secret);
  await p.closed;
});

test("heartbeat ACKs keep a session alive and polling drains a burst in bounded batches", async () => {
  const heartbeats = [];
  const secondPing = Promise.withResolvers();
  const p = peer((ws, frame) => {
    ack(ws, frame);
    if (frame.cmd === "ping") {
      heartbeats.push(frame);
      if (heartbeats.length === 2) secondPing.resolve();
    }
  });
  const session = await p.open({}, { heartbeatMs: 30 });
  await secondPing.promise;
  expect(heartbeats[0]).toEqual({
    cmd: "ping",
    headers: { req_id: expect.any(String) },
  });
  expect(heartbeats[1].headers.req_id).not.toBe(heartbeats[0].headers.req_id);
  for (let n = 0; n < 70; n++)
    p.push(callback(`burst-${n}`, { text: { content: String(n) } }));
  // Its ACK travels on the same ordered socket after all 70 callbacks.
  await session.send("alice", "barrier");
  let cursor = "0";
  const received = [];
  for (const size of [32, 32, 6]) {
    const batch = await session.poll(cursor);
    expect(batch.events).toHaveLength(size);
    expect(batch.cursor).toBe(batch.events.at(-1).id);
    cursor = batch.cursor;
    received.push(...batch.events.map((event) => Number(event.text)));
  }
  expect(received).toEqual(Array.from({ length: 70 }, (_, n) => n));
  session.close();
  await p.closed;
});

test("a stalled host retries the whole batch or just its uncommitted suffix", async () => {
  const p = peer();
  const session = await p.open({}, { pollMs: 30 });
  const start = await session.baseline();
  for (const text of ["first", "second", "third"])
    p.push(callback(text, { text: { content: text } }));
  await session.send("alice", "barrier");

  const batch = await session.poll(start);
  expect(batch.events.map((event) => event.text)).toEqual([
    "first",
    "second",
    "third",
  ]);
  expect(await session.poll(start)).toEqual(batch);
  const partial = batch.events[0].cursor;
  const suffix = { events: batch.events.slice(1), cursor: batch.cursor };
  expect(await session.poll(partial)).toEqual(suffix);
  expect(await session.poll(partial)).toEqual(suffix);
  expect(await session.poll(batch.cursor)).toEqual({
    events: [],
    cursor: batch.cursor,
  });
  session.close();
});

test("only acknowledged callbacks free queue space; overflow drains before reconnect", async () => {
  const p = peer();
  const session = await p.open();
  const push = (n) =>
    p.push(callback(String(n), { text: { content: String(n) } }));
  push(0);
  push(1);
  await session.send("alice", "barrier");
  const first = await session.poll(await session.baseline());
  let after = first.events[0].cursor;

  for (let n = 2; n < 256; n++) push(n);
  await session.send("alice", "barrier");
  await session.poll(after); // Commits just callback 0.
  push(256);
  push(1); // Duplicate at capacity does not displace an unacknowledged callback.
  await session.send("alice", "barrier");
  push(257);
  await expect(session.send("alice", "barrier")).rejects.toThrow("queue full");

  for (let n = 1; n <= 256; n += 32) {
    const batch = await session.poll(after);
    expect(batch.events.map((event) => Number(event.text))).toEqual(
      Array.from({ length: 32 }, (_, i) => n + i),
    );
    after = batch.cursor;
  }
  await expect(session.poll(after)).rejects.toThrow("queue full");
  session.close();
  await p.closed;
});

test("poll has an idle deadline and a pending poll wakes on close", async () => {
  const p = peer();
  const session = await p.open({}, { pollMs: 30 });
  expect(await session.poll("position")).toEqual({
    events: [],
    cursor: "position",
  });
  const waiting = session.poll("position");
  session.close();
  await expect(waiting).rejects.toThrow("closed");
  await p.closed;
});

for (const stalled of ["aibot_subscribe", "ping", "aibot_send_msg"]) {
  test(`missing ${stalled} ACK expires the session instead of silently reconnecting or resending`, async () => {
    const p = peer((ws, frame) => {
      if (frame.cmd !== stalled) ack(ws, frame);
    });
    const opening = p.open(
      {},
      { timeoutMs: 200, heartbeatMs: stalled === "ping" ? 30 : 30_000 },
    );
    if (stalled === "aibot_subscribe") {
      await expect(opening).rejects.toThrow("acknowledgement timed out");
    } else {
      const session = await opening;
      if (stalled === "aibot_send_msg")
        await expect(session.send("alice", "once")).rejects.toThrow(
          "timed out",
        );
      await expect(session.poll("0")).rejects.toThrow(
        "acknowledgement timed out",
      );
    }
    expect(p.frames.filter((frame) => frame.cmd === stalled)).toHaveLength(1);
    expect(
      p.frames.filter((frame) => frame.cmd === "aibot_subscribe"),
    ).toHaveLength(1);
    await p.closed;
  });
}

test("a lost socket or a displacement wakes the host reader", async () => {
  for (const replaced of [false, true]) {
    const p = peer();
    const session = await p.open();
    const reading = session.poll("0");
    if (replaced) {
      p.push({
        cmd: "aibot_event_callback",
        headers: { req_id: "disconnect" },
        body: {
          aibotid: config.botId,
          msgtype: "event",
          event: { eventtype: "disconnected_event" },
        },
      });
    } else {
      p.disconnect();
    }
    const error = await reading.catch((e) => e);
    expect(error.name).toBe(replaced ? "ChannelConflictError" : "Error");
    await p.closed;
  }
});
