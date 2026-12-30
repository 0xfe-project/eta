import type { ChannelView } from "@eta/client-contracts";
import type { ServerWebSocket } from "bun";
import { Buffer } from "node:buffer";
import { egressFor } from "@searxng-js/sex-egress";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  directAdapters,
  directConnectionError,
  FeishuConnectionError,
} from "../src/channels/direct";
import { media } from "../src/channels/direct-files";
import * as network from "../src/channels/direct-network";
import * as runtime from "../src/channels/direct-runtime";
import { openSocket } from "../src/channels/direct-socket";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { checkChoice, choiceModel } from "./support/im-decisions";
import {
  download,
  picture,
  sample,
  transfer,
  upload,
} from "./support/im-media";
import { localGateway } from "./support/im-socket";
import { world } from "./support/world";

// Independent wire fixture for a single-part Feishu protobuf event.
function frame(body: unknown) {
  const field = (tag: number, value: string | number[]) => {
    const bytes = typeof value === "string" ? [...Buffer.from(value)] : value;
    const n = bytes.length;
    return [tag, ...(n < 128 ? [n] : [(n % 128) + 128, n >> 7]), ...bytes];
  };
  const header = (key: string, value: string) =>
    field(42, [...field(10, key), ...field(18, value)]);
  return new Uint8Array([
    8,
    1,
    16,
    1,
    24,
    1,
    32,
    1,
    ...header("type", "event"),
    ...header("sum", "1"),
    ...header("seq", "0"),
    ...field(66, JSON.stringify(body)),
  ]);
}

const cases = ["transport", "feishu", "kook"];
it.each(cases)("embedded reader %s", async (scenario) => {
  const choice = choiceModel();
  const sockets = new Map<string, ServerWebSocket<string>>();
  const sent: {
    path: string;
    body: Record<string, string>;
    authorization: string;
  }[] = [];
  const uploads: unknown[] = [];
  const requests: string[] = [];
  let acks = 0;
  let rejectRich = false;
  const richResponses: Response[] = [];
  const server = Bun.serve<string>({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, s) {
      const url = new URL(req.url);
      const path = url.pathname;
      if (s.upgrade(req, { data: path.slice(1) })) return;
      requests.push(path);
      const authorization = req.headers.get("authorization") ?? "";
      const ok = (data: unknown) => Response.json({ code: 0, data });
      if (path.endsWith("/img")) return download(picture.bytes, picture);
      if (path.endsWith("/im/v1/images")) {
        uploads.push(await upload(req, "image"));
        return ok({ image_key: "new-image" });
      }
      if (path.endsWith("/asset/create") || path.endsWith("/im/v1/files")) {
        uploads.push(await upload(req));
        return ok(
          path.endsWith("/files")
            ? { file_key: "new-file" }
            : { url: "https://img.kookapp.cn/new-file" },
        );
      }
      if (path.endsWith("/plan")) return download();
      if (path === "/callback/ws/endpoint")
        return ok({
          URL: "wss://msg-frontier.feishu.cn/cli_test",
          ClientConfig: { PingInterval: 30 },
        });
      if (path.endsWith("/face"))
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          headers: { "Content-Type": "image/png" },
        });
      if (path.endsWith("/users/ou_ann"))
        return ok({
          user: {
            open_id: "ou_ann",
            name: "Ann",
            avatar: { avatar_origin: "https://cdn.feishu.cn/face" },
          },
        });
      if (path.endsWith("/internal"))
        return Response.json({ code: 0, tenant_access_token: "tenant" });
      if (/\/chats\/oc_(?:chat|other)$/.test(path))
        return ok({ chat_mode: "p2p" });
      if (path.endsWith("/bot/v3/info"))
        return Response.json({ code: 0, bot: { open_id: "ou_self" } });
      const account = authorization.split("-").at(-1);
      if (path.endsWith("/gateway/index"))
        return ok({ url: `wss://www.kookapp.cn/${account}` });
      if (path.endsWith("/user/me"))
        return ok({ id: account, username: "bot" });
      if (
        path.endsWith("/im/v1/messages") ||
        path.endsWith("/direct-message/create")
      ) {
        sent.push({
          path: url.pathname + url.search,
          body: (await req.json()) as Record<string, string>,
          authorization,
        });
        const last = sent.at(-1)!.body;
        if (
          ["post", "interactive"].includes(last.msg_type!) &&
          richResponses.length
        )
          return richResponses.shift()!;
        if (rejectRich && Number(last.type) === 9)
          return Response.json({ code: 400 }, { status: 400 });
        if (rejectRich && last.msg_type === "post")
          return Response.json(
            { code: 230001, msg: "invalid content" },
            { status: 400 },
          );
        return ok({ message_id: "sent" });
      }
      return new Response(null, { status: 404 });
    },
    websocket: {
      open(ws) {
        sockets.set(ws.data, ws);
        if (ws.data !== "cli_test")
          ws.send(JSON.stringify({ s: 1, d: { code: 0 } }));
      },
      message() {
        acks++;
      },
      close(ws) {
        sockets.delete(ws.data);
      },
    },
  });
  const base = `127.0.0.1:${server.port}`;
  const hosts = localGateway(() => server.port!);
  onTestFinished(() => {
    server.stop(true);
  });
  let now = 100000;
  const dataDir = await tempDir();
  const start = () =>
    world({
      dataDir,
      ...(scenario !== "transport" ? { models: choice.models } : {}),
      captain: true,
      tasks: { runs: false },
      channels: {
        timer: false,
        now: () => now,
        backoffBaseMs: 1,
        fetch: async (url, init) => {
          const parsed = new URL(url);
          return fetch(`http://${base}${parsed.pathname}${parsed.search}`, {
            ...init,
            body: init.body ?? null,
          });
        },
      },
    });
  const w = await start();
  const channels = w.host.product.channels;
  const target =
    scenario === "transport"
      ? { kind: "captain" as const }
      : {
          kind: "group" as const,
          id: (
            await w.group((await w.project({ path: await tempDir() })).id, [
              (await w.agent("Ada")).id,
            ])
          ).id,
        };
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  await w.watch(conversationId);
  const add = async (accountId: string) => {
    const feishu = accountId.startsWith("cli_");
    const { channel } = (await w.client.call("channels", "add", {
      platform: feishu ? "feishu" : "kook",
      accountId,
      name: accountId,
      token: `fixture-${accountId}`,
      allowedSenders: feishu ? ["ou_ann"] : ["123"],
      target,
      enabled: false,
    })) as { channel: ChannelView };
    return channel.id;
  };
  const f = await add("cli_test");
  const k = await add("41");
  const other = await add("42");
  await expect(add("42")).rejects.toThrow(/already added/);
  await channels.tick();
  expect(requests).toEqual([]);
  for (const id of [f, k, other]) await channels.setEnabled(id, true);
  await channels.tick();
  expect(channels.list().map((row) => row.lastError)).toEqual([
    null,
    null,
    null,
  ]);
  expect(sockets.size).toBe(3);
  expect(hosts).toContain("msg-frontier.feishu.cn");
  function feishu(
    id: string,
    text: string,
    sender = "ou_ann",
    chat_type = "p2p",
  ) {
    sockets.get("cli_test")!.send(
      frame({
        header: { event_type: "im.message.receive_v1", app_id: "cli_test" },
        event: {
          sender: { sender_type: "user", sender_id: { open_id: sender } },
          message: {
            message_type:
              text === "picture" ? "image" : text === "media" ? "file" : "text",
            message_id: id,
            chat_type,
            chat_id: "oc_chat",
            content: JSON.stringify(
              text === "picture"
                ? { image_key: "img" }
                : text === "media"
                  ? { file_key: "plan", file_name: sample.name }
                  : { text },
            ),
          },
        },
      }),
    );
  }
  function kook(
    account: string,
    id: string,
    text: string,
    sender = "123",
    channel_type = "PERSON",
  ) {
    sockets.get(account)!.send(
      JSON.stringify({
        s: 0,
        sn: 1,
        d: {
          channel_type,
          target_id: account,
          author_id: sender,
          type: text === "picture" ? 2 : text === "media" ? 4 : 1,
          msg_id: id,
          content: text,
          extra: {
            attachments:
              text === "picture"
                ? { url: "https://img.kookapp.cn/img", name: picture.name }
                : {
                    url: "https://img.kookapp.cn/plan",
                    name: sample.name,
                    size: 7,
                  },
            code: `dm${account}`,
            author: {
              id: sender,
              username: "Ann",
              avatar: "https://img.kookapp.cn/face",
            },
          },
        },
      }),
    );
  }
  if (scenario !== "transport") {
    const isFeishu = scenario === "feishu";
    const cardRow = () =>
      sent.find(
        (r) => r.body.msg_type === "interactive" || Number(r.body.type) === 10,
      );
    await checkChoice(
      w,
      choice.requests,
      (id, text) => (isFeishu ? feishu(id, text) : kook("41", id, text)),
      () => !!cardRow(),
      (i, denied, wrong) => {
        const card = JSON.parse(cardRow()!.body.content!);
        const senderId = isFeishu
          ? denied
            ? "ou_other"
            : "ou_ann"
          : denied
            ? "321"
            : "123";
        if (scenario === "feishu") {
          expect(card.elements[0].text.tag).toBe("plain_text");
          expect(card.elements[1].actions[0].tag).toBe("button");
          const value = card.elements[1].actions[0].value;
          sockets.get("cli_test")!.send(
            frame({
              header: {
                app_id: "cli_test",
                event_type: "card.action.trigger",
              },
              event: {
                operator: { open_id: senderId },
                action: { value },
                context: {
                  open_message_id: "card",
                  open_chat_id: wrong ? "oc_other" : "oc_chat",
                },
              },
            }),
          );
        } else {
          const value = card[0].modules[1].elements[0].value;
          sockets.get("41")!.send(
            JSON.stringify({
              s: 0,
              sn: 3 + i,
              d: {
                type: 255,
                channel_type: "PERSON",
                target_id: "41",
                extra: {
                  type: "message_btn_click",
                  body: {
                    channel_type: "PERSON",
                    chat_code: wrong ? "dm42" : "dm41",
                    user_id: senderId,
                    value,
                  },
                },
              },
            }),
          );
        }
      },
      () => sent.length,
    );
    return;
  }
  for (const account of ["41", "42"]) {
    kook(account, "self", "ignore", account);
    kook(account, "group", "ignore", "123", "GROUP");
    kook(account, "blocked", "/help", "321");
    kook(account, "same", `hello ${account}`);
    kook(account, "same", "duplicate");
    kook(account, "cmd", "/help");
  }
  const table = [
    "| 项目 | 资料 | 说明 |",
    "| --- | --- | --- |",
    "| 搜索 | [设计稿](https://example.com/a) | 移动端需要核对长单元格自动换行后能否继续看到末尾的验收编号，尤其要检查横向滚动时能否对应到正确项目。编号 A17 |",
    "| 导出 | [说明](https://example.com/b) | 保留中文和空格 |",
  ].join("\n");
  const direct = { channelId: f, senderId: "ou_ann" };
  await channels.push(target, direct, table);
  expect(sent.at(-1)!.path).toContain("receive_id_type=open_id");
  expect(sent.at(-1)!.body).toEqual({
    receive_id: "ou_ann",
    msg_type: "post",
    content: JSON.stringify({
      zh_cn: { content: [[{ tag: "md", text: table }]] },
    }),
  });
  feishu("self", "ignore", "ou_self");
  feishu("group", "ignore", "ou_ann", "group");
  feishu("blocked", "/help", "ou_other");
  feishu("same", "hello <x>");
  feishu("same", "duplicate");
  feishu("cmd", "/help");
  await until(() => acks >= 6, 3000);
  await channels.tick();
  expect(channels.list().map((row) => row.droppedCount)).toEqual([1, 1, 1]);
  await until(
    () => w.rows(conversationId).filter((row) => row.data.channel).length >= 3,
    3000,
  );
  const rows = w.rows(conversationId).filter((row) => row.data.channel);
  expect(rows).toHaveLength(3);
  expect(rows.map((row) => row.text)).toEqual(
    expect.arrayContaining(
      ["hello 41", "hello 42", "hello <x>"].map((text) =>
        expect.stringContaining(text),
      ),
    ),
  );
  const commands = () =>
    sent.filter((entry) => entry.body.content?.includes("/pending"));
  expect(commands()).toHaveLength(3);
  for (const [channelId, senderId] of [
    [f, "ou_ann"],
    [k, "123"],
    [other, "123"],
  ] as const)
    await channels.reply(target, { channelId, senderId }, "plain <text>");
  const replies = sent.filter((entry) =>
    entry.body.content?.includes("plain <text>"),
  );
  expect(replies.map((entry) => [entry.authorization, entry.body])).toEqual([
    [
      "Bearer tenant",
      {
        receive_id: "oc_chat",
        msg_type: "text",
        content: JSON.stringify({ text: "plain <text>" }),
      },
    ],
    ["Bot fixture-41", { chat_code: "dm41", type: 1, content: "plain <text>" }],
    ["Bot fixture-42", { chat_code: "dm42", type: 1, content: "plain <text>" }],
  ]);
  expect(replies[0]?.path).toContain("receive_id_type=chat_id");
  const recipient = { channelId: f, senderId: "ou_ann", chat: "same" };
  for (const title of ["", "**日报**\n"]) {
    await channels.reply(target, recipient, `${title}${table}\n结束`);
    const expected = [title.trim(), table, "结束"].filter(Boolean).join("\n\n");
    const body = sent.at(-1)!.body;
    expect(body.msg_type).toBe("post");
    expect(JSON.parse(body.content!)).toEqual({
      zh_cn: {
        content: [[{ tag: "md", text: expected }]],
      },
    });
  }
  const mention = '<at user_id="all"></at>';
  for (const message of [mention, `${table}\n${mention}`]) {
    await channels.reply(target, recipient, message);
    expect(sent.at(-1)!.body.content).not.toContain("<at");
  }
  const refusal = (code: number, status = 400) =>
    Response.json({ code, msg: "private" }, { status });
  const prompt = () => ({
    text: table,
    buttons: [[{ label: "OK", data: "ok" }]],
  });
  let before = sent.length;
  await channels.announce(target, prompt, recipient);
  expect(sent.slice(before).map((r) => r.body.msg_type)).toEqual([
    "interactive",
  ]);
  expect(JSON.parse(sent.at(-1)!.body.content!).elements[0].text.content).toBe(
    table,
  );
  richResponses.push(refusal(230099));
  before = sent.length;
  await channels.announce(target, prompt, recipient);
  expect(sent.slice(before).map((r) => r.body.msg_type)).toEqual([
    "interactive",
    "post",
  ]);
  richResponses.push(refusal(1, 504));
  before = sent.length;
  await channels.announce(target, prompt, recipient);
  expect(sent.slice(before).map((r) => r.body.msg_type)).toEqual([
    "interactive",
  ]);
  richResponses.push(refusal(230025));
  before = sent.length;
  expect((await channels.reply(target, recipient, table)).sent).toBe(true);
  expect(sent.slice(before).map((r) => r.body.msg_type)).toEqual([
    "post",
    "text",
  ]);
  const fallback = JSON.parse(sent.at(-1)!.body.content!).text;
  expect(fallback).toContain("项目： 搜索");
  expect(fallback).toContain("资料： [设计稿](https://example.com/a)");
  expect(fallback).toContain("A17");
  for (const response of [
    refusal(230027),
    refusal(230028),
    refusal(230049),
    refusal(1, 429),
    refusal(1, 503),
  ]) {
    richResponses.push(response);
    before = sent.length;
    const result = await channels.reply(target, recipient, table);
    expect(result.sent).toBe(false);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(sent.slice(before).map((r) => r.body.msg_type)).toEqual(["post"]);
  }
  richResponses.push(
    Response.json({ code: 0, data: { message_id: "first" } }),
    refusal(1, 504),
  );
  before = sent.length;
  const long = `${table}\n${"| 搜索 | 文件 | 说明 |\n".repeat(700)}`;
  expect((await channels.reply(target, recipient, long)).sent).toBe(false);
  expect(sent.slice(before).map((r) => r.body.msg_type)).toEqual([
    "post",
    "post",
  ]);
  expect(sent.at(-2)!.body.content).toContain("A17");
  expect(sent.at(-1)!.body.content).not.toContain("A17");
  for (const [id, sender] of [
    [f, "ou_ann"],
    [k, "123"],
  ] as const)
    expect(await channels.senderAvatar(id, sender)).toEqual({
      name: "Ann",
      image: "data:image/png;base64,iVBORw==",
    });
  const beforeMenu = sent.length;
  sockets.get("cli_test")!.send(
    frame({
      header: {
        event_type: "application.bot.menu_v6",
        app_id: "cli_test",
        event_id: "menu-click",
      },
      event: {
        event_key: "command:pending",
        operator: { operator_id: { open_id: "ou_ann" } },
      },
    }),
  );
  await until(async () => {
    await channels.tick();
    return sent.length > beforeMenu;
  }, 3000);
  feishu("skip", "media", "ou_other");
  feishu("file", "media");
  await transfer(w, dataDir, conversationId, f);
  kook("41", "file", "media");
  await transfer(w, dataDir, conversationId, k);
  expect(requests.filter((r) => r.endsWith("/plan"))).toHaveLength(2);
  expect(uploads).toEqual([sample, sample]);
  expect(sent.filter((e) => e.body.content?.includes("report"))).toHaveLength(
    2,
  );
  feishu("image", "picture");
  await transfer(w, dataDir, conversationId, f, true, picture);
  kook("41", "image", "picture");
  await transfer(w, dataDir, conversationId, k, true, picture);
  expect(uploads.slice(2)).toEqual([picture, picture]);

  for (const [channelId, senderId] of [
    [f, "ou_ann"],
    [k, "123"],
  ] as const) {
    const text = "**<b>&** (met)all(met)";
    const to = { channelId, senderId, chat: "same" };
    rejectRich = false;
    await channels.reply(target, to, text);
    const body = sent.at(-1)!.body;
    if (channelId === f) {
      expect(body).toMatchObject({ msg_type: "post", receive_id: "oc_chat" });
      expect(JSON.parse(body.content!).zh_cn.content[0]).toEqual([
        { tag: "text", text: "<b>&", style: ["bold"] },
        { tag: "text", text: " (met)all(met)" },
      ]);
    } else
      expect(body).toMatchObject({
        type: 9,
        chat_code: "dm41",
        content: "**<b>&** (met\\)all(met\\)",
      });
    rejectRich = true;
    const n = sent.length;
    await channels.reply(target, to, text);
    expect(sent.length).toBe(n + 2);
    expect(sent.at(-1)!.body).toMatchObject(
      channelId === f
        ? {
            msg_type: "text",
            receive_id: "oc_chat",
            content: JSON.stringify({ text }),
          }
        : { type: 1, chat_code: "dm41", content: text },
    );
  }
  hosts.length = 0;
  sockets.get("cli_test")!.close();
  await until(async () => {
    await channels.tick();
    return channels.list().find((row) => row.id === f)?.status === "error";
  }, 3000);
  now += 1000;
  await channels.tick();
  expect(hosts).toContain("msg-frontier.feishu.cn");
  expect(sockets.has("cli_test")).toBe(true);
  sockets.get("41")!.close();
  await until(() => !sockets.has("41"), 3000);
  await until(async () => {
    await channels.tick();
    return channels.list().find((row) => row.id === k)?.status === "error";
  }, 3000);
  now += 1000;
  await channels.tick();
  expect(sockets.has("41")).toBe(true);
  kook("41", "cmd", "/help");
  kook("41", "blocked2", "ignore", "321");
  await until(async () => {
    await channels.tick();
    return channels.list().find((row) => row.id === k)?.droppedCount === 2;
  }, 3000);
  await channels.update(k, { allowedSenders: ["321"] });
  await channels.reply(target, { channelId: k, senderId: "123" }, "denied");
  expect(commands()).toHaveLength(3);
  expect(sent.some((entry) => entry.body.content?.includes("denied"))).toBe(
    false,
  );
  expect(JSON.stringify(channels.list())).not.toContain("fixture-");
  for (const row of w.host.db
    .query<{ secret: Uint8Array }, []>("SELECT secret FROM channel")
    .all())
    expect(Buffer.from(row.secret).toString("latin1")).not.toContain(
      "fixture-",
    );
  await channels.setEnabled(k, false);
  await until(() => !sockets.has("41"), 3000);
  await channels.stop();
  await until(() => sockets.size === 0, 3000);
  w.client.close();
  await w.host.close();
  hosts.length = 0;
  const second = await start();
  const restored = second.host.product.channels;
  await restored.tick();
  expect(hosts).toContain("msg-frontier.feishu.cn");
  await restored.reply(
    target,
    { channelId: f, senderId: "ou_ann", chat: "same" },
    "restored",
  );
  await restored.reply(
    target,
    { channelId: other, senderId: "123", chat: "same" },
    "restored",
  );
  expect(
    sent.slice(-2).map((r) => r.body.receive_id ?? r.body.chat_code),
  ).toEqual(["oc_chat", "dm42"]);
  richResponses.push(refusal(1, 401));
  before = sent.length;
  expect((await restored.reply(target, recipient, table)).sent).toBe(false);
  expect(sent.slice(before).map((r) => r.body.msg_type)).toEqual(["post"]);
  await restored.stop();
});

it("bounds downloads and never gives credentials to an unexpected host", async () => {
  const http = vi.fn(async () => ({
    status: 200,
    bytes: sample.bytes,
    text: "",
    headers: new Headers(),
  }));
  const load = (url: string, size?: number) =>
    media(
      http,
      /^files\.slack\.com$/,
      () => url,
      "plan.pdf",
      undefined,
      () => "Bearer private",
      size,
    )(6);
  for (const url of [
    "http://files.slack.com/a",
    "https://127.0.0.1/a",
    "https://files.slack.com@localhost/a",
    "https://files.slack.com:8443/a",
  ])
    await expect(load(url)).rejects.toThrow("Unexpected media address");
  const url = "https://files.slack.com/a?sig=private";
  await expect(load(url, 7)).rejects.toThrow("File too large");
  expect(http).not.toHaveBeenCalled();
  await expect(load(url)).rejects.toThrow("Attachment download failed");
  http.mockResolvedValueOnce({
    status: 410,
    bytes: sample.bytes,
    text: "private",
    headers: new Headers(),
  });
  await expect(load(url)).rejects.toThrow(/^Attachment download failed$/);
});
it("rejects non-platform or insecure event addresses before dialing", async () => {
  const input = { token: "test", http: vi.fn(), warn: vi.fn() };
  for (const url of [
    "ws://open.feishu.cn/",
    "wss://127.0.0.1/",
    "wss://open.feishu.cn.example.org/",
    "wss://www.kookapp.cn/",
  ])
    await expect(
      network.connectDirect("feishu", url, {}, input),
    ).rejects.toThrow("Unexpected");
});

it("keeps QQ, WeCom, Slack and DingTalk sockets on their own secure gateways", async () => {
  const input = { token: "fixture", http: vi.fn(), warn: vi.fn() };
  await expect(
    network.connectDirect(
      "slack",
      "wss://wss-somethiing.slack.com/",
      {},
      input,
    ),
  ).rejects.toThrow("Unexpected");
  for (const platform of ["qq", "slack", "wecom", "dingtalk"] as const) {
    for (const url of [
      "wss://127.0.0.1/",
      "wss://wss-open-connection.dingtalk.com.invalid/",
      "wss://wss.slack.com.invalid/",
      "wss://openws.work.weixin.qq.com:8080/",
      "ws://api.bot.qq.com/",
      "wss://api.bot.qq.com@localhost/",
    ]) {
      await expect(
        network.connectDirect(platform, url, {}, input),
      ).rejects.toThrow("Unexpected");
    }
  }
});

it("keeps Feishu on its hostname while resolving and rejects unsafe addresses", async () => {
  const input = { token: "fixture", http: vi.fn(), warn: vi.fn() };
  const resolve = vi
    .spyOn(egressFor(false), "resolve")
    .mockResolvedValue(["192.0.2.25"]);
  const sockets: {
    url: string;
    headers: Record<string, string>;
    options: unknown;
  }[] = [];
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor(url: string, options: { headers: Record<string, string> }) {
        sockets.push({ url, headers: options.headers, options });
      }
    },
  );
  onTestFinished(() => {
    resolve.mockRestore();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  await network.connectDirect(
    "feishu",
    "wss://msg-frontier.feishu.cn/ws/v2?ticket=private",
    { Authorization: "Bearer fixture" },
    input,
  );
  expect(resolve.mock.calls.at(-1)?.[0]).toBeInstanceOf(URL);
  expect((resolve.mock.calls.at(-1)?.[0] as URL).href).toBe(
    "wss://msg-frontier.feishu.cn/ws/v2?ticket=private",
  );
  expect(resolve.mock.calls.at(-1)?.[1]).toBe(false);
  expect(sockets[0]?.url).toBe(
    "wss://msg-frontier.feishu.cn/ws/v2?ticket=private",
  );
  expect(sockets[0]?.headers).toEqual({ Authorization: "Bearer fixture" });
  expect(sockets[0]?.headers).not.toHaveProperty("Host");
  expect(sockets[0]?.options).not.toHaveProperty("tls");
  vi.stubEnv("HTTPS_PROXY", "http://proxy.example.test:8080");
  vi.stubEnv("NO_PROXY", "");
  await network.connectDirect(
    "feishu",
    "wss://msg-frontier.feishu.cn/ws/v2?ticket=private",
    {},
    input,
  );
  expect(sockets[1]?.url).toBe(
    "wss://msg-frontier.feishu.cn/ws/v2?ticket=private",
  );
  expect((sockets[1]?.options as { proxy?: string }).proxy).toBe(
    "http://proxy.example.test:8080",
  );
  expect(sockets[1]?.headers).not.toHaveProperty("Host");
  expect(sockets[1]?.options).not.toHaveProperty("tls");
  expect(resolve.mock.calls.at(-1)?.[0]).toBeInstanceOf(URL);
  expect((resolve.mock.calls.at(-1)?.[0] as URL).href).toBe(
    "wss://msg-frontier.feishu.cn/ws/v2?ticket=private",
  );
  expect(resolve.mock.calls.at(-1)?.[1]).toBe(true);
  vi.stubEnv("NO_PROXY", "msg-frontier.feishu.cn");
  await network.connectDirect(
    "feishu",
    "wss://msg-frontier.feishu.cn/ws/v2?ticket=private",
    {},
    input,
  );
  expect(sockets[2]?.options).not.toHaveProperty("proxy");
  expect(sockets[2]?.headers).not.toHaveProperty("Host");
  expect(sockets[2]?.options).not.toHaveProperty("tls");
  expect(resolve.mock.calls.at(-1)?.[0]).toBeInstanceOf(URL);
  expect((resolve.mock.calls.at(-1)?.[0] as URL).href).toBe(
    "wss://msg-frontier.feishu.cn/ws/v2?ticket=private",
  );
  expect(resolve.mock.calls.at(-1)?.[1]).toBe(false);
  await expect(
    network.connectDirect(
      "feishu",
      "wss://msg-frontier.feishu.cn:8443/",
      {},
      input,
    ),
  ).rejects.toThrow("Unexpected event address");
});

it.each(["qq", "slack", "dingtalk", "wecom"] as const)(
  "keeps %s direct connection diagnostics through adapter.open",
  async (platform) => {
    const adapter = directAdapters.find(
      (entry) => entry.platform === platform,
    )!;
    const open = vi
      .spyOn(runtime, "openDirect")
      .mockRejectedValue(
        directConnectionError(
          adapter.name,
          "connection failed",
          new Error("ECONNREFUSED wss://gateway.example/ws?access_key=secret"),
        ),
      );
    try {
      await expect(
        adapter.open({
          accountId: "fixture",
          token: "fixture-secret",
          http: vi.fn(),
          warn: vi.fn(),
        }),
      ).rejects.toThrow(/ECONNREFUSED/);
    } finally {
      open.mockRestore();
    }
  },
);

it("preserves WeCom socket ErrorEvent reasons through openSocket", async () => {
  const input = {
    accountId: "fixture",
    token: "secret",
    http: vi.fn(),
    warn: vi.fn(),
  };
  const connect = vi.fn(async () => {
    throw new ErrorEvent("error", {
      message: "ECONNREFUSED wss://openws.work.weixin.qq.com/?ticket=secret",
      error: new Error(
        "access_key=private Authorization: Bearer bearer-secret",
      ),
    });
  });
  await expect(
    openSocket(
      "wecom",
      input,
      connect,
      "wss://openws.work.weixin.qq.com",
      () => ({
        message: () => {},
      }),
    ),
  ).rejects.toThrow(/ECONNREFUSED/);
  await expect(
    openSocket(
      "wecom",
      input,
      connect,
      "wss://openws.work.weixin.qq.com",
      () => ({
        message: () => {},
      }),
    ),
  ).rejects.not.toThrow(
    /wss?:\/\/|ticket|access_key|Authorization|bearer-secret|secret/i,
  );
});

it("preserves safe Feishu WebSocket failure reasons without credentials", () => {
  const error = new FeishuConnectionError("handshake", {
    error: new Error(
      "ECONNREFUSED wss://msg-frontier.feishu.cn/ws?access_key=secret&x=private",
    ),
    message:
      'WebSocket failed Authorization: Bearer jwt-secret Authorization: Basic basic-secret {"token":"json-secret"}',
  });
  expect(error.message).toContain("ECONNREFUSED");
  expect(error.message).not.toMatch(
    /wss?:\/\/|access_key|Authorization|Bearer|jwt-secret|basic-secret|json-secret|token|secret|[?&]x=/i,
  );
});

it("preserves safe WebSocket reasons across direct platforms", () => {
  const event = {
    error: new Error(
      "ECONNREFUSED wss://gateway.example.test/ws?access_key=secret&ticket=signed",
    ),
    message:
      'Authorization: Bearer token-secret Authorization: Basic basic-secret {"token":"json-secret"}',
  };
  for (const platform of ["QQ", "Slack", "DingTalk", "WeCom"]) {
    const error = directConnectionError(
      platform,
      "connection interrupted",
      event,
    );
    expect(error.message).toContain("ECONNREFUSED");
    expect(error.message).not.toMatch(
      /wss?:\/\/|access_key|ticket|Authorization|Bearer|token-secret|basic-secret|json-secret|token|secret|[?&]x=/i,
    );
  }
});

it("reports Feishu resolution failures without credentials or signed URLs", async () => {
  const input = { token: "secret-token", http: vi.fn(), warn: vi.fn() };
  const resolve = vi
    .spyOn(egressFor(false), "resolve")
    .mockRejectedValue(
      new Error(
        "TLS failed for https://msg-frontier.feishu.cn/ws?ticket=secret&sig=private",
      ),
    );
  onTestFinished(() => resolve.mockRestore());
  await expect(
    network.connectDirect(
      "feishu",
      "wss://msg-frontier.feishu.cn/ws?v=secret",
      {},
      input,
    ),
  ).rejects.toThrow("Feishu gateway resolution failed");
  await expect(
    network.connectDirect(
      "feishu",
      "wss://msg-frontier.feishu.cn/ws?v=secret",
      {},
      input,
    ),
  ).rejects.not.toThrow(/secret|ticket|sig|https?:\/\//i);
});
