import { createHash, randomUUID } from "node:crypto";

const ENDPOINT = "wss://openws.work.weixin.qq.com";
const MAX_QUEUE = 256;
const BATCH = 32;

function validId(id) {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    !/[\s,\p{Cc}]/u.test(id) &&
    id !== "*"
  );
}

export function parseSender(raw) {
  const id = raw.trim();
  if (!validId(id))
    throw new Error(
      "Enter the WeCom sender's exact userid, not a display name or list",
    );
  return id;
}

function allowedGroups(raw) {
  if (raw === "none") return new Set();
  const ids = raw.split(",").map((s) => s.trim());
  if (ids.some((id) => !validId(id) || id === "none")) {
    throw new Error("Enter exact group chat IDs separated by commas, or none");
  }
  return new Set(ids);
}

function messageOf(body, botId, groups) {
  if (
    body?.aibotid !== botId ||
    body.compat_info !== undefined ||
    body.msgtype !== "text"
  )
    return;
  const senderId = body.from?.userid;
  if (!validId(senderId) || senderId === botId) return;
  const group = body.chattype === "group";
  // On the authenticated stream, WeCom only sends ordinary group callbacks when the bot is @mentioned.
  // A display name in user-controlled text is not evidence of a mention.
  if (group ? !groups.has(body.chatid) : body.chattype !== "single") return;
  const text = body.text?.content;
  if (
    typeof text !== "string" ||
    !text.trim() ||
    typeof body.msgid !== "string" ||
    !body.msgid.length
  )
    return;
  // req_id identifies a request, not a delivery. Hash msgid to fit eta's account-prefixed client ID.
  const id = createHash("sha256")
    .update(body.msgid)
    .digest("base64url")
    .slice(0, 18);
  const command = /^\/(\w{1,32})(?:\s+(\S[\s\S]*))?$/.exec(
    (group ? text.replace(/^@\S+\s+/, "") : text).trim(),
  );
  return {
    kind: "message",
    id,
    cursor: id,
    senderId,
    senderName: senderId,
    text,
    ...(group ? { chat: body.chatid } : {}),
    ...(command
      ? { command: { name: command[1].toLowerCase(), args: command[2] ?? "" } }
      : {}),
  };
}

// Only documented credential/configuration failures stop eta's retry loop.
const subscriptionAuthErrors = new Set([40001, 40091, 93019, 846601, 853000]);

function ackError(cmd, code) {
  // Never echo errmsg, frame bodies or credentials: host diagnostics are user-visible.
  if (cmd === "aibot_subscribe" && subscriptionAuthErrors.has(code)) {
    const error = new Error(
      `WeCom rejected the subscription (${code}); check Bot ID, Secret and long-connection mode`,
    );
    error.name = "ChannelAuthError";
    return error;
  }
  return new Error(`WeCom rejected ${cmd} (${code})`);
}

// Only the local protocol tests override the peer and deadlines. Account config never selects a URL.
export async function openWeCom(
  { config, guilds, cursor, signal },
  {
    url = ENDPOINT,
    timeoutMs = 10_000,
    heartbeatMs = 30_000,
    pollMs = 20_000,
  } = {},
) {
  signal.throwIfAborted();
  const { botId, secret } = config;
  const groups =
    guilds === true ? allowedGroups(config.allowedGroups) : new Set();
  const ws = new WebSocket(url);
  const ready = Promise.withResolvers();
  const pending = new Map();
  const queue = [];
  const seen = new Set(cursor ? [cursor] : []);
  let offered = 0;
  let authenticated = false;
  let failure;
  let heartbeat;
  let wake;
  const connectTimer = setTimeout(
    () => stop(new Error("WeCom connection timed out")),
    timeoutMs,
  );

  function stop(error) {
    if (failure) return;
    failure = error;
    clearTimeout(connectTimer);
    clearTimeout(heartbeat);
    signal.removeEventListener("abort", close);
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    ws.close();
    ready.reject(error);
    for (const req of pending.values()) {
      clearTimeout(req.timer);
      req.reject(error);
    }
    pending.clear();
    wake?.();
  }

  function close() {
    queue.length = 0;
    offered = 0;
    stop(new Error("WeCom session closed"));
  }

  async function request(cmd, body) {
    if (failure) throw failure;
    const reqId = randomUUID();
    const { promise, resolve, reject } = Promise.withResolvers();
    const timer = setTimeout(
      () => stop(new Error(`WeCom ${cmd} acknowledgement timed out`)),
      timeoutMs,
    );
    pending.set(reqId, { cmd, resolve, reject, timer });
    try {
      ws.send(JSON.stringify({ cmd, headers: { req_id: reqId }, body }));
    } catch {
      stop(new Error("WeCom socket could not send"));
    }
    return promise;
  }

  signal.addEventListener("abort", close, { once: true });
  ws.onerror = ws.onclose = () => stop(new Error("WeCom connection lost"));
  ws.onopen = () => {
    clearTimeout(connectTimer);
    request("aibot_subscribe", { bot_id: botId, secret }).catch(stop);
  };
  ws.onmessage = ({ data }) => {
    let frame;
    try {
      if (typeof data !== "string" || data.length > 128 * 1024)
        throw new Error("Expected a bounded text frame");
      frame = JSON.parse(data);
    } catch {
      stop(new Error("Invalid WeCom WebSocket frame"));
      return;
    }
    if (!frame || typeof frame !== "object") return;
    if (frame.cmd === undefined) {
      const reqId = frame.headers?.req_id;
      const req = pending.get(reqId);
      if (!req) return;
      if (!Number.isSafeInteger(frame.errcode)) {
        stop(new Error("Invalid WeCom acknowledgement"));
        return;
      }
      pending.delete(reqId);
      clearTimeout(req.timer);
      if (frame.errcode !== 0) {
        const error = ackError(req.cmd, frame.errcode);
        req.reject(error);
        if (frame.errcode === 846609 || req.cmd !== "aibot_send_msg")
          stop(error);
        return;
      }
      if (req.cmd === "aibot_subscribe") {
        authenticated = true;
        ready.resolve();
      }
      if (req.cmd === "aibot_subscribe" || req.cmd === "ping") {
        heartbeat = setTimeout(() => request("ping").catch(stop), heartbeatMs);
      }
      req.resolve();
      return;
    }
    if (!authenticated) return;
    if (
      frame.cmd === "aibot_event_callback" &&
      frame.body?.event?.eventtype === "disconnected_event"
    ) {
      const error = new Error(
        "Another connection has subscribed to this WeCom bot",
      );
      error.name = "ChannelConflictError";
      stop(error);
      return;
    }
    if (frame.cmd !== "aibot_msg_callback") return;
    const event = messageOf(frame.body, botId, groups);
    if (!event || seen.has(event.id)) return;
    if (queue.length === MAX_QUEUE) {
      stop(
        new Error("WeCom receive queue full; messages may have been missed"),
      );
      return;
    }
    if (seen.size === MAX_QUEUE) seen.delete(seen.values().next().value);
    seen.add(event.id);
    queue.push(event);
    wake?.();
  };
  await ready.promise;

  return {
    kind: "poll",
    // WeCom pushes live callbacks; there is no history to seek or fetch.
    baseline: async () => "0",
    async poll(after) {
      // The host commits one event at a time. Returning a batch does not acknowledge it.
      for (let i = 0; i < offered; i++) {
        if (queue[i].cursor === after) {
          queue.splice(0, i + 1);
          offered -= i + 1;
          break;
        }
      }
      if (!queue.length && !failure) {
        await new Promise((resolve) => {
          const timer = setTimeout(done, pollMs);
          function done() {
            clearTimeout(timer);
            wake = undefined;
            resolve();
          }
          wake = done;
        });
      }
      // Drain callbacks accepted before a transport failure, including retries, before reopening.
      if (!queue.length && failure) throw failure;
      const events = queue.slice(0, BATCH);
      offered = events.length;
      return { events, cursor: events.at(-1)?.cursor ?? after };
    },
    async send(to, text, _buttons, chat) {
      if (chat !== undefined && !groups.has(chat))
        throw Object.assign(new Error("WeCom group is not allowed"), {
          name: "ChannelRouteDeniedError",
        });
      await request("aibot_send_msg", {
        chatid: chat ?? parseSender(to),
        chat_type: chat === undefined ? 1 : 2,
        msgtype: "markdown",
        markdown: { content: text },
      });
    },
    close,
  };
}
