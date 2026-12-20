import type { ChannelView } from "@eta/client-contracts";
import type { ServerWebSocket } from "bun";
import { Buffer } from "node:buffer";
import { createCipheriv } from "node:crypto";
import { WsClient as QQSocket } from "@satorijs/adapter-qq";
import { WsClient as SlackSocket } from "@satorijs/adapter-slack";
import { expect, it, onTestFinished, vi } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import {
  checkChoice,
  checkTranscripts,
  choiceModel,
  decisionModel,
  reportModel,
  watchTyping,
} from "./support/im-decisions";
import { download, picture, sample, transfer } from "./support/im-media";
import { localGateway } from "./support/im-socket";
import { world } from "./support/world";

const fixtures = {
  slack: {
    accounts: ["A11111111", "A22222222"],
    token: (id: string) => `xapp-fixture-${id}:xoxb-fixture-${id}`,
  },
  wecom: {
    accounts: ["bot41", "bot42"],
    token: (id: string) => `fixture-${id}`,
  },
  qq: { accounts: ["41", "42"], token: (id: string) => `fixture-${id}` },
};

for (const platform of Object.keys(fixtures) as (keyof typeof fixtures)[]) {
  it.each([
    "choices",
    "isolates private replies, commands, reconnect and replay",
    ...(platform === "slack" ? ["threads"] : []),
    ...(platform === "wecom" ? ["transcripts"] : []),
  ])(`${platform} %s`, async (scenario) => {
    const accepted =
      platform === "qq"
        ? vi.spyOn(QQSocket.prototype, "accept")
        : platform === "slack"
          ? vi.spyOn(SlackSocket.prototype, "accept")
          : undefined;
    onTestFinished(() => {
      accepted?.mockRestore();
    });
    const { accounts, token } = fixtures[platform];
    const senderId = "U11111111";
    const sockets = new Map<string, ServerWebSocket<string>>();
    const sent: {
      account: string;
      to: string;
      text: string;
      ref: string;
      seq?: number;
    }[] = [];
    let choice = "";
    let rejectRich = false;
    const uploaded: Buffer[] = [];
    const key = Buffer.alloc(32, 5);
    function encrypt(bytes: Buffer) {
      const pad = 32 - (bytes.length % 32);
      const cipher = createCipheriv("aes-256-cbc", key, key.subarray(0, 16));
      cipher.setAutoPadding(false);
      return Buffer.concat([
        cipher.update(Buffer.concat([bytes, Buffer.alloc(pad, pad)])),
        cipher.final(),
      ]);
    }
    let slackHost =
      scenario === "threads" ? "wss-primary.slack.com" : "wss.slack.com";
    let qqHost = "api.bot.qq.com";
    const envelopes: string[] = [];
    const beats: unknown[] = [];
    const send = (ws: ServerWebSocket<string>, data: unknown) =>
      ws.send(JSON.stringify(data));
    const server = Bun.serve<string>({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req, server) {
        const path = new URL(req.url).pathname;
        if (path.endsWith("/face") || path.endsWith("/640"))
          return new Response(new Uint8Array([137, 80, 78, 71]), {
            headers: { "Content-Type": "image/png" },
          });
        if (path.endsWith("/users.info"))
          return Response.json({
            ok: true,
            user: {
              id: senderId,
              real_name: "Alice",
              profile: {
                display_name: "Ann",
                image_72: "https://avatars.slack-edge.com/face",
              },
            },
          });
        if (server.upgrade(req, { data: path.slice(1) })) return;
        if (path === "/img" || path === "/plan") {
          const source = path === "/img" ? picture : sample;
          return download(
            platform === "wecom" ? encrypt(source.bytes) : source.bytes,
            source,
          );
        }
        if (path === "/upload") {
          uploaded.push(Buffer.from(await req.arrayBuffer()));
          return new Response("ok");
        }
        const auth = req.headers.get("authorization") ?? "";
        const body = (
          req.method === "POST" &&
          req.headers.get("content-type")?.startsWith("application/json")
            ? await req.json()
            : {}
        ) as {
          mrkdwn?: boolean;
          blocks?: string;
          keyboard?: {
            content: { rows: { buttons: { action: { data: string } }[] }[] };
          };
          markdown?: { content: string };
          file_data: string;
          file_name: string;
          initial_comment: string;
          channel_id: string;
          clientSecret: string;
          appId: string;
          content: string;
          msg_id: string;
          msg_type: number;
          msg_seq: number;
          channel: string;
          text: string;
          thread_ts: string;
        };
        if (body.blocks) choice = JSON.parse(body.blocks)[1].elements[0].value;
        if (body.keyboard)
          choice = body.keyboard.content.rows[0]!.buttons[0]!.action.data;
        if (path.startsWith("/api/")) {
          const app = path.endsWith("/apps.connections.open");
          const account = auth.replace(
            app ? "Bearer xapp-fixture-" : "Bearer xoxb-fixture-",
            "",
          );
          if (!accounts.includes(account))
            return Response.json({ ok: false, error: "invalid_auth" });
          if (path.endsWith("/files.getUploadURLExternal"))
            return Response.json({
              ok: true,
              upload_url: "https://files.slack.com/upload",
              file_id: "f",
            });
          if (path.endsWith("/files.completeUploadExternal"))
            sent.push({
              account,
              to: body.channel_id,
              text: body.initial_comment,
              ref: body.thread_ts,
            });
          if (path.endsWith("/auth.test"))
            return Response.json({
              ok: true,
              user_id: "U00000000",
              team_id: "T1",
              bot_id: `B${account}`,
            });
          if (path.endsWith("/bots.info"))
            return Response.json({ ok: true, bot: { app_id: account } });
          if (app)
            return Response.json({
              ok: true,
              url: `wss://${slackHost}/${account}`,
            });
          if (rejectRich && body.mrkdwn)
            return Response.json({ ok: false, error: "invalid_blocks" });
          if (path.endsWith("/chat.postMessage"))
            sent.push({
              account,
              to: body.channel,
              text: body.text,
              ref: body.thread_ts,
            });
          return Response.json({ ok: true });
        }
        if (path === "/app/getAppAccessToken")
          return Response.json(
            body.clientSecret === token(body.appId)
              ? { access_token: `access-${body.appId}`, expires_in: 7200 }
              : { code: 400 },
          );
        const account = auth.replace("QQBot access-", "");
        if (path === "/users/@me")
          return Response.json({ id: "U00000000", username: "bot" });
        if (path === "/gateway")
          return Response.json({ url: `wss://${qqHost}/${account}` });
        if (path.endsWith("/files")) {
          if (body.file_name === sample.name || body.file_name === picture.name)
            uploaded.push(Buffer.from(body.file_data, "base64"));
          return Response.json({ file_info: "new" });
        }
        if (rejectRich && body.markdown)
          return Response.json({ code: 400 }, { status: 400 });
        if (path.startsWith("/v2/users/")) {
          sent.push({
            account,
            to: path.split("/")[3]!,
            text:
              body.msg_type === 6
                ? "typing"
                : (body.markdown?.content ?? body.content),
            ref: body.msg_id,
            seq: body.msg_seq,
          });
          return Response.json({ id: "sent" });
        }
        return new Response(null, { status: 404 });
      },
      websocket: {
        open(ws) {
          if (platform === "wecom") return;
          sockets.set(ws.data, ws);
          if (platform === "slack") {
            send(ws, { type: "hello", connection_info: { app_id: ws.data } });
            return;
          }
          // A second tick before the ACK closes the socket. Don't turn a busy
          // runner's scheduling delay into a disconnect during unrelated sends.
          send(ws, { op: 10, d: { heartbeat_interval: 30_000 } });
        },
        message(ws, raw) {
          const msg = JSON.parse(raw.toString());
          if (msg.envelope_id) envelopes.push(msg.envelope_id);
          if (msg.cmd === "aibot_subscribe") {
            ws.data = msg.body.bot_id;
            const ok = msg.body.secret === token(ws.data);
            if (ok) sockets.set(ws.data, ws);
            send(ws, { headers: msg.headers, errcode: ok ? 0 : 40013 });
          }
          if (msg.cmd?.startsWith("aibot_upload_media_")) {
            if (msg.body.base64_data)
              uploaded.push(Buffer.from(msg.body.base64_data, "base64"));
            send(ws, {
              headers: msg.headers,
              errcode: 0,
              body: { upload_id: "upload", media_id: "file" },
            });
          }
          if (msg.body?.template_card)
            choice = msg.body.template_card.button_list[0].key;
          if (rejectRich && msg.body?.markdown?.content.startsWith("**")) {
            send(ws, { headers: msg.headers, errcode: 400 });
            return;
          }
          if (msg.cmd === "aibot_respond_msg" || msg.cmd === "aibot_send_msg") {
            sent.push({
              account: ws.data,
              to: senderId,
              text:
                msg.body.markdown?.content ??
                msg.body.template_card?.main_title.desc ??
                msg.body.msgtype,
              ref:
                msg.cmd === "aibot_send_msg"
                  ? msg.body.chatid
                  : msg.headers.req_id,
            });
            send(ws, { headers: msg.headers, errcode: 0 });
          }
          if (
            msg.op === 2 &&
            msg.d.token === `QQBot access-${ws.data}` &&
            msg.d.intents === ((1 << 25) | (1 << 26))
          )
            send(ws, {
              op: 0,
              t: "READY",
              s: 1,
              d: { user: { id: "U00000000" } },
            });
          if (msg.op === 1) {
            beats.push(msg.d);
            send(ws, { op: 11 });
          }
        },
        close(ws) {
          sockets.delete(ws.data);
        },
      },
    });
    const base = `127.0.0.1:${server.port}`;
    const hosts = localGateway(() => server.port!);
    const gateway = () =>
      ({ slack: slackHost, qq: qqHost, wecom: "openws.work.weixin.qq.com" })[
        platform
      ];
    onTestFinished(() => {
      server.stop(true);
    });
    const { models, requests } =
      scenario === "threads"
        ? reportModel()
        : scenario === "choices"
          ? choiceModel()
          : decisionModel();
    let now = 100000;
    const dataDir = await tempDir();
    const start = (runs = false) =>
      world({
        dataDir,
        ...(!scenario.startsWith("isolates") ? { models } : {}),
        captain: true,
        tasks: { runs },
        channels: {
          timer: false,
          now: () => now,
          backoffBaseMs: 1,
          fetch: async (url, init) =>
            fetch(`http://${base}${new URL(url).pathname}`, {
              ...init,
              body: init.body ?? null,
            }),
        },
      });
    const w = await start();
    const channels = w.host.product.channels;
    const group = !scenario.startsWith("isolates")
      ? await w.group((await w.project({ path: await tempDir() })).id, [
          (await w.agent("Ada")).id,
        ])
      : undefined;
    const target = group
      ? { kind: "group" as const, id: group.id }
      : ({ kind: "captain" } as const);
    const { conversationId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await w.watch(conversationId);
    const add = async (accountId: string, secret = token(accountId)) => {
      const { channel } = (await w.client.call("channels", "add", {
        platform,
        accountId,
        name: accountId,
        token: secret,
        allowedSenders: [senderId],
        target,
        enabled: true,
      })) as { channel: ChannelView };
      return channel.id;
    };
    const ids = new Map<string, string>();
    for (const account of accounts) ids.set(account, await add(account));
    await channels.tick();
    expect(hosts).toContain(gateway());
    expect(channels.list().map((row) => row.status)).toEqual([
      "connected",
      "connected",
    ]);
    if (platform === "slack") {
      expect(
        (
          await channels.push(
            target,
            { channelId: ids.get(accounts[0]!)!, senderId },
            "initial",
          )
        ).sent,
      ).toBe(true);
      expect(sent.at(-1)?.to).toBe(senderId);
    }
    if (accepted) expect(accepted).toHaveBeenCalledTimes(2);
    const sends = accepted?.mock.contexts.map((client) => {
      if (client instanceof QQSocket)
        return vi.spyOn(client.bot.internal, "sendPrivateMessage");
      if (client instanceof SlackSocket)
        return vi.spyOn(client.bot.internal, "chatPostMessage");
      throw new Error("Expected a Satori WebSocket client");
    });
    function emit(
      account: string,
      id: string,
      text: string,
      user = senderId,
      group = false,
    ) {
      const ws = sockets.get(account)!;
      if (platform === "wecom") {
        send(ws, {
          cmd: "aibot_msg_callback",
          headers: { req_id: `req-${account}${id}` },
          body: {
            msgid: id,
            aibotid: account,
            chattype: group ? "group" : "single",
            image: {
              url: "https://work.weixin.qq.com/img",
              aeskey: key.toString("base64"),
              filename: picture.name,
            },
            msgtype:
              id === "image"
                ? "image"
                : id.startsWith("voice")
                  ? "voice"
                  : id === "file"
                    ? "file"
                    : "text",
            voice: { content: text || "voice transcript" },
            file: {
              url: "https://work.weixin.qq.com/plan",
              aeskey: key.toString("base64"),
              filename: sample.name,
            },
            from: { userid: user === "U00000000" ? account : user },
            text: { content: text },
          },
        });
        return;
      }
      if (platform === "slack") {
        send(ws, {
          type: "events_api",
          envelope_id: `env-${account}${id}`,
          payload: {
            type: "event_callback",
            event_id: id,
            team_id: "T1",
            api_app_id: account,
            event: {
              type: "message",
              channel_type: group ? "channel" : "im",
              channel: `D${account}`,
              ts: `1234.${Array.from(id)
                .map((char) => char.charCodeAt(0))
                .join("")}`,
              ...(id === "image"
                ? {
                    subtype: "file_share",
                    files: [
                      {
                        url_private: "https://files.slack.com/img",
                        name: picture.name,
                        mimetype: picture.contentType,
                      },
                    ],
                  }
                : id === "file"
                  ? {
                      subtype: "file_share",
                      files: [
                        {
                          url_private: "https://files.slack.com/plan",
                          name: sample.name,
                          mimetype: sample.contentType,
                        },
                      ],
                    }
                  : {}),
              thread_ts: scenario === "threads" ? id[0] : id,
              user,
              text,
            },
          },
        });
        return;
      }
      send(ws, {
        op: 0,
        t: group ? "GROUP_AT_MESSAGE_CREATE" : "C2C_MESSAGE_CREATE",
        s: 8,
        d: {
          id,
          timestamp: new Date().toISOString(),
          ...(id === "image"
            ? {
                attachments: [
                  {
                    url: "https://multimedia.nt.qq.com/img",
                    filename: picture.name,
                    content_type: picture.contentType,
                  },
                ],
              }
            : id === "file"
              ? {
                  attachments: [
                    {
                      url: "https://multimedia.nt.qq.com/plan",
                      filename: sample.name,
                      content_type: "file",
                    },
                  ],
                }
              : {}),
          author: { user_openid: user },
          content: text,
        },
      });
    }
    if (group && scenario === "threads") {
      const account = accounts[0]!;
      const wait = async (text: string) =>
        until(
          async () => {
            await channels.tick();
            return sent.some((r) => r.text === text);
          },
          undefined,
          () => JSON.stringify(sent),
        );
      emit(account, "A", "create");
      await wait("ok");
      emit(account, "B", "later");
      await wait("received");
      emit(account, "A2", "/help");
      emit(account, "B2", "/help");
      await until(async () => {
        await channels.tick();
        return sent.filter((r) => r.text.includes("/pending")).length === 2;
      });
      expect(
        sent.filter((r) => r.text.includes("/pending")).map((r) => r.ref),
      ).toEqual(["A", "B"]);
      const task = w.host.db
        .query<{ id: string }, []>("SELECT id FROM task")
        .get()!;
      w.client.close();
      await w.host.close();
      await until(() => !sockets.size, 3000);
      const next = await start(true);
      await next.host.product.channels.tick();
      await next.client.call("tasks", "update", {
        taskId: task.id,
        status: "todo",
        start: true,
      });
      await until(
        () => sent.some((r) => r.text.includes("report-ready")),
        8000,
        () => JSON.stringify(sent),
      );
      expect(sent.filter((r) => r.text.includes("report-ready"))).toMatchObject(
        [{ account, to: `D${account}`, ref: "A" }],
      );
      return;
    }
    if (scenario === "choices") {
      const stopped = platform === "qq" ? watchTyping() : undefined;
      const first = accounts[0]!;
      await checkChoice(
        w,
        requests,
        (id, text) => emit(first, id, text),
        () => !!choice,
        (i, denied, wrong) => {
          const senderId = denied ? "U22222222" : "U11111111";
          const account = wrong && platform !== "slack" ? accounts[1]! : first;
          const ws = sockets.get(account)!;
          if (platform === "wecom")
            send(ws, {
              cmd: "aibot_event_callback",
              headers: { req_id: "card" },
              body: {
                chattype: "single",
                aibotid: account,
                from: { userid: senderId },
                event: {
                  eventtype: "template_card_event",
                  template_card_event: { event_key: choice },
                },
              },
            });
          else if (platform === "slack")
            send(ws, {
              type: "interactive",
              envelope_id: `click${i}`,
              payload: {
                type: "block_actions",
                api_app_id: first,
                team: { id: "T1" },
                user: { id: senderId },
                channel: { id: `D${first}` },
                message: { thread_ts: wrong ? "another" : "question" },
                actions: [{ value: choice }],
              },
            });
          else
            send(ws, {
              op: 0,
              t: "INTERACTION_CREATE",
              s: 9 + i,
              d: {
                id: `click${i}`,
                type: 11,
                chat_type: 2,
                user_openid: senderId,
                data: { resolved: { button_id: choice, button_data: choice } },
              },
            });
        },
        () => sent.length,
      );
      if (stopped) {
        expect(
          sent.filter((r) => r.text === "typing" && r.ref === "question"),
        ).toHaveLength(1);
        await stopped();
      }
      return;
    }
    if (group) {
      await w.watch(group.id);
      await checkTranscripts(
        w,
        group.id,
        (id, text) => emit(accounts[0]!, id, text),
        sent,
        requests,
      );
      // Two decisions can arrive together for the same incoming WeCom frame.
      const account = accounts[0]!;
      const origin = { channelId: ids.get(account)!, senderId, chat: "start" };
      await Promise.all(
        ["first prompt", "second prompt"].map((text) =>
          channels.announce(target, () => ({ text, buttons: [] }), origin),
        ),
      );
      expect(sent.filter((entry) => entry.text.endsWith(" prompt"))).toEqual([
        {
          account,
          to: senderId,
          text: "first prompt",
          ref: `req-${account}start`,
        },
        {
          account,
          to: senderId,
          text: "second prompt",
          ref: `req-${account}start`,
        },
      ]);
      return;
    }
    for (const account of accounts) {
      emit(account, "self", "ignore", "U00000000");
      emit(account, "group", "ignore", senderId, true);
      emit(
        account,
        "blocked",
        platform === "slack" ? "!help" : "/help",
        "U22222222",
      );
      emit(account, "same", `hello ${account}`);
      emit(account, "same", "duplicate");
      emit(
        account,
        "cmd",
        platform === "slack" && account === accounts[0] ? "!help" : "/help",
      );
    }
    await until(async () => {
      await channels.tick();
      return sent.filter((row) => row.text.includes("/pending")).length >= 2;
    }, 3000);
    const messages = () =>
      w.rows(conversationId).filter((row) => row.data.channel);
    await until(() => messages().length >= 2, 3000);
    expect(messages()).toHaveLength(2);
    expect(channels.list().map((row) => row.droppedCount)).toEqual([1, 1]);
    expect(
      sent
        .filter((row) => row.text.includes("/pending"))
        .map((row) => row.text),
    ).toEqual([
      expect.stringContaining("/pending"),
      expect.stringContaining("/pending"),
    ]);
    for (const [account, channelId] of ids) {
      const row = messages().find((item) =>
        item.text.includes(`hello ${account}`),
      )!;
      expect(row.data.channel).toMatchObject({
        platform,
        channelId,
        senderId,
        chat: "same",
      });
      await channels.reply(
        target,
        { channelId, senderId, chat: "same" },
        `reply ${account}`,
      );
      expect(sent.find((row) => row.text === `reply ${account}`)).toMatchObject(
        {
          account,
          to: platform === "slack" ? `D${account}` : senderId,
          text: `reply ${account}`,
          ref: platform === "wecom" ? `req-${account}same` : "same",
        },
      );
    }
    for (const sentByAdapter of sends ?? []) {
      expect(sentByAdapter.mock.calls.length).toBeGreaterThanOrEqual(2);
      sentByAdapter.mockRestore();
    }
    const first = accounts[0]!;
    const channelId = ids.get(first)!;
    if (platform !== "wecom") {
      const profile = await channels.senderAvatar(channelId, senderId);
      expect(profile.image).toBe("data:image/png;base64,iVBORw==");
      if (platform === "slack") {
        expect(profile.name).toBe("Ann");
        send(sockets.get(first)!, {
          type: "slash_commands",
          envelope_id: "shortcut",
          payload: {
            team_id: "T1",
            api_app_id: first,
            channel_id: `D${first}`,
            user_id: senderId,
            command: "/eta",
            text: "pending",
          },
        });
        await until(async () => {
          await channels.tick();
          return (
            envelopes.includes("shortcut") &&
            sent.some((r) => r.account === first && !r.ref)
          );
        }, 3000);
      }
    } else {
      emit(first, "voice", "");
      await until(async () => {
        await channels.tick();
        return messages().some((r) => r.text.includes("voice transcript"));
      }, 3000);
    }
    if (platform === "qq") {
      // Drive the real adapter after both accounts have received sequence 8.
      for (const client of accepted!.mock.contexts) {
        if (client instanceof QQSocket) client.heartbeat();
      }
      await until(() => beats.length >= accounts.length, 3000);
      expect(beats).toEqual(accounts.map(() => 8));
      for (let i = 0; i < 4; i++)
        await channels.reply(
          target,
          { channelId, senderId, chat: "same" },
          "extra",
        );
      expect(
        sent
          .filter((row) => row.ref === "same" && row.account === first)
          .map((row) => row.seq),
      ).toEqual([1, 2, 3, 4]);
    }
    if (platform === "slack") {
      await until(() => envelopes.length >= 12, 3000);
      expect(envelopes.filter((id) => id === `env-${first}same`)).toHaveLength(
        2,
      );
    }
    const text = "**<b>&**";
    const destination = { channelId, senderId, chat: "cmd" };
    const addr = {
      account: first,
      to: platform === "slack" ? `D${first}` : senderId,
      ref: platform === "wecom" ? `req-${first}cmd` : "cmd",
    };
    await channels.reply(target, destination, text);
    expect(sent.at(-1)).toMatchObject({
      ...addr,
      text: platform === "slack" ? "*&lt;b&gt;&amp;*" : "**&lt;b&gt;&amp;**",
    });
    rejectRich = true;
    await channels.reply(target, destination, text);
    rejectRich = false;
    expect(sent.at(-1)).toMatchObject({
      ...addr,
      text: platform === "wecom" ? "\\*\\*&lt;b&gt;&amp;\\*\\*" : text,
    });
    emit(first, "file", "note");
    const row = await transfer(w, dataDir, conversationId, channelId);
    expect(row.text).toContain("note");
    expect(uploaded).toEqual([sample.bytes]);
    emit(first, "image", "caption");
    const image = await transfer(
      w,
      dataDir,
      conversationId,
      channelId,
      true,
      picture,
    );
    expect(image.text).toContain("caption");
    expect(uploaded[1]).toEqual(picture.bytes);
    expect(sent.find((r) => r.text === "report")?.ref).toBe(
      platform === "wecom" ? `req-${first}file` : "file",
    );

    const count = sent.filter((row) => row.text.includes("/pending")).length;
    hosts.length = 0;
    slackHost = "wss-111.slack.com";
    qqHost = "api.sgroup.qq.com";
    sockets.get(first)!.close();
    await until(async () => {
      await channels.tick();
      return channels.list().some((row) => row.status === "error");
    }, 3000);
    now += 10000;
    await channels.tick();
    expect(hosts).toContain(gateway());
    await channels.reply(target, { channelId, senderId, chat: "same" }, "late");
    if (platform === "qq") {
      expect(sent.some((r) => r.text === "late")).toBe(false);
      await channels.reply(
        target,
        { channelId, senderId, chat: "file" },
        "resume",
      );
      expect(sent.find((r) => r.text === "resume")?.seq).toBe(
        (sent.find((r) => r.text === "report")?.seq ?? 0) + 1,
      );
    } else
      expect(sent.find((r) => r.text === "late")?.ref).toBe(
        platform === "wecom" ? `req-${first}same` : "same",
      );
    emit(first, "cmd", platform === "slack" ? "!help" : "/help");
    emit(first, "blocked2", "ignore", "U22222222");
    await until(async () => {
      await channels.tick();
      return channels.list().some((row) => row.droppedCount === 2);
    }, 3000);
    expect(sent.filter((row) => row.text.includes("/pending"))).toHaveLength(
      count,
    );
    await channels.setEnabled(channelId, false);
    await until(() => !sockets.has(first), 3000);
    await channels.setEnabled(channelId, true);
    await channels.tick();
    emit(first, "cmd", platform === "slack" ? "!help" : "/help");
    emit(first, "blocked3", "ignore", "U22222222");
    await until(async () => {
      await channels.tick();
      return channels.list().some((row) => row.droppedCount === 3);
    }, 3000);
    expect(sent.filter((row) => row.text.includes("/pending"))).toHaveLength(
      count,
    );
    await channels.setEnabled(channelId, false);
    await until(() => !sockets.has(first), 3000);
    await channels.update(channelId, { token: token("99") });
    await channels.setEnabled(channelId, true);
    await channels.tick();
    expect(channels.list().find((row) => row.id === channelId)?.status).toBe(
      "needs_reauth",
    );
    expect(JSON.stringify(channels.list())).not.toContain("fixture-");
    for (const row of w.host.db
      .query<{ secret: Uint8Array }, []>("SELECT secret FROM channel")
      .all())
      expect(Buffer.from(row.secret).toString("latin1")).not.toContain(
        "fixture-",
      );
    await channels.stop();
    await until(() => !sockets.size, 3000);
    w.client.close();
    await w.host.close();
    hosts.length = 0;
    slackHost = "wss-backup.slack.com";
    const second = await start();
    const restored = second.host.product.channels;
    await restored.tick();
    expect(hosts).toContain(gateway());
    const other = accounts[1]!;
    await restored.reply(
      target,
      { channelId: ids.get(other)!, senderId, chat: "same" },
      "restored",
    );
    expect(sent.at(-1)).toMatchObject({
      account: other,
      text: "restored",
      ref: platform === "wecom" ? `req-${other}same` : "same",
    });
    if (platform === "qq")
      expect(sent.at(-1)?.seq).toBe(
        sent.filter((r) => r.account === other && r.ref === "same").length,
      );
    expect(
      (
        await restored.push(
          target,
          { channelId: ids.get(other)!, senderId },
          "push",
        )
      ).sent,
    ).toBe(true);
    expect(sent.at(-1)?.ref).toBe(platform === "wecom" ? senderId : undefined);
    await restored.stop();
  });
}
