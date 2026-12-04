import type { ChannelResults, ChannelView } from "@eta/client-contracts";
import { cp, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { connect, until } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { world } from "./support/world";

const example = fileURLToPath(
  new URL("../../../examples/eta-channel-wecom/", import.meta.url),
);

it("discovers an independently installed channel and retains its account across uninstall and reinstall", async () => {
  const dataDir = await tempDir();
  const plugins = join(dataDir, "plugins");
  const installed = join(plugins, "wecom");
  const removed = join(dataDir, "removed");
  await mkdir(plugins);
  await cp(example, installed, { recursive: true });
  const platform = "example.wecom";
  const start = async () => {
    // Manual ticks: a real host/loader/socket/store, but never contact a tenant.
    const host = await testHost({ dataDir, channels: { timer: false } });
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
    await client.hello();
    return {
      host,
      client,
      close: async () => {
        client.close();
        await host.close();
      },
    };
  };
  const first = await start();
  const credentials = {
    botId: "test-bot",
    secret: "secret-not-for-views",
    allowedGroups: "none",
  };
  let id: string;
  try {
    expect(first.client.section("channels", "platforms")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: platform,
          fields: expect.arrayContaining([
            expect.objectContaining({ key: "secret", secret: true }),
          ]),
        }),
      ]),
    );
    const result = (await first.client.call("channels", "add", {
      platform,
      config: credentials,
      name: "Engineering",
      allowedSenders: ["alice"],
      target: { kind: "captain" },
      enabled: true,
    })) as ChannelResults["add"];
    id = result.channel.id;
    expect(result.channel.enabled).toBe(true);
    expect(JSON.stringify(result)).not.toContain(credentials.secret);
  } finally {
    await first.close();
  }
  await rename(installed, removed);
  // Same adapter, directory-independent JS name and even package name; only the
  // loader's effective manifest identity is different. It must never claim this account.
  const other = join(plugins, "other");
  await cp(removed, other, { recursive: true });
  await writeFile(
    join(other, "package.json"),
    JSON.stringify({
      name: platform,
      type: "module",
      "eta-plugin": { name: "another.wecom", main: "index.js" },
    }),
  );
  const second = await start();
  try {
    expect((await second.client.hello()).mounted).toContainEqual(
      expect.objectContaining({
        name: "another.wecom",
        error: expect.stringMatching(/manifest name/),
      }),
    );
    expect(second.client.section<ChannelView[]>("channels", "list")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id, platform, status: "plugin_missing" }),
      ]),
    );
    expect(second.client.section("channels", "platforms")).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: platform })]),
    );
  } finally {
    await second.close();
  }
  await rename(other, join(dataDir, "rejected"));
  await rename(removed, installed);
  const third = await start();
  try {
    expect(third.client.section<ChannelView[]>("channels", "list")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id,
          platform,
          enabled: true,
          status: "connecting",
        }),
      ]),
    );
  } finally {
    await third.close();
  }
});

it("delivers an installed adapter's group message to a conversation and the agent's reply to the original room", async () => {
  const dataDir = await tempDir();
  const installed = join(dataDir, "plugins", "loopback");
  await mkdir(installed, { recursive: true });
  const callback = (msgid: string, text: string) =>
    JSON.stringify({
      cmd: "aibot_msg_callback",
      headers: { req_id: msgid },
      body: {
        msgid,
        aibotid: "test-bot",
        chattype: "group",
        chatid: "room",
        from: { userid: "alice" },
        msgtype: "text",
        text: { content: text },
      },
    });
  const sent: unknown[] = [];
  const peer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, server) {
      if (!server.upgrade(req)) return new Response(null, { status: 404 });
    },
    websocket: {
      open(ws) {
        ws.subscribe("events");
      },
      message(ws, data) {
        const frame = JSON.parse(data.toString());
        ws.send(JSON.stringify({ headers: frame.headers, errcode: 0 }));
        if (frame.cmd === "aibot_subscribe")
          ws.send(callback("start", "/help"));
        if (frame.cmd === "aibot_send_msg") sent.push(frame.body);
      },
    },
  });
  try {
    const platform = "example.wecom";
    await cp(example, installed, { recursive: true });
    // Exercise the shipped manifest, registration and WeCom implementation. Only the
    // transport destination is changed, in this installation, not on the host's global socket.
    await rename(join(installed, "session.js"), join(installed, "wecom.js"));
    await writeFile(
      join(installed, "session.js"),
      `
      export { parseSender } from "./wecom.js";
      import { openWeCom as open } from "./wecom.js";
      export const openWeCom = input => open(input, { url: "ws://127.0.0.1:${peer.port}" });
    `,
    );
    const w = await world({
      dataDir,
      captain: true,
      channels: { timer: false },
    });
    const { conversationId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await w.watch(conversationId);
    const { channel } = (await w.client.call("channels", "add", {
      platform,
      name: "Loopback",
      target: { kind: "captain" },
      enabled: true,
      guilds: true,
      allowedSenders: ["alice"],
      config: {
        botId: "test-bot",
        secret: "local-only",
        allowedGroups: "room",
      },
    })) as ChannelResults["add"];
    await w.host.product.channels.tick();
    expect(sent).toContainEqual(
      expect.objectContaining({ chatid: "room", chat_type: 2 }),
    );
    peer.publish("events", callback("question", "Hello from my room"));
    await w.host.product.channels.tick();
    await until(() =>
      w.rows(conversationId).some((row) => row.data.channel !== undefined),
    );
    expect(w.rows(conversationId)).toContainEqual(
      expect.objectContaining({
        author: "system",
        text: expect.stringContaining("Hello from my room"),
        data: expect.objectContaining({
          channel: expect.objectContaining({
            channelId: channel.id,
            platform,
            chat: "room",
            senderId: "alice",
          }),
        }),
      }),
    );
    await until(() => sent.length >= 2);
    expect(sent).toContainEqual({
      chatid: "room",
      chat_type: 2,
      msgtype: "markdown",
      markdown: { content: "fake answer" },
    });
  } finally {
    await peer.stop(true);
  }
});
