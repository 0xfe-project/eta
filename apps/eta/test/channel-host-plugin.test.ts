import type { ChannelResults, ChannelView } from "@eta/client-contracts";
import { cp, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { connect, until } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { world } from "./support/world";

/** Write a minimal manifest-owned host channel plugin into `dir`. */
async function writeChannelPlugin(
  dir: string,
  options: {
    platform: string;
    manifestName?: string;
    webhookSupport?: boolean;
  },
): Promise<void> {
  await mkdir(dir, { recursive: true });
  const manifestName = options.manifestName ?? options.platform;
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: options.platform,
        type: "module",
        "eta-plugin": { name: manifestName, main: "index.js" },
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(dir, "index.js"),
    `
export const name = ${JSON.stringify(manifestName)};
export const inject = ["channelAdapters"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.channelAdapters.register({
      apiVersion: 1,
      fields: [
        { key: "endpoint", label: "Endpoint" },
        { key: "secret", label: "Secret", secret: true },
      ],
      adapter: {
        platform: ${JSON.stringify(options.platform)},
        name: "Fixture Chat",
        maxText: 4000,
        maxCommands: 0,
        buttons: false,
        commandMenu: false,
        guilds: true,
        parseSender(raw) {
          const id = raw.trim();
          if (!id || /\\s/.test(id)) throw new Error("Invalid sender");
          return id;
        },
        async open({ config, guilds }) {
          let seq = 0;
          const queue = [];
          return {
            kind: "poll",
            async baseline() {
              return String(seq);
            },
            async poll(cursor) {
              const ack = Number.parseInt(cursor, 10) || 0;
              while (queue.length > 0 && queue[0].seq <= ack) queue.shift();
              const events = queue.map((item) => item.event);
              return {
                events,
                cursor: events.length > 0 ? events.at(-1).cursor : cursor,
              };
            },
            async send(to, text, _buttons, chat) {
              if (!config.endpoint.startsWith("http://")) return;
              await fetch(config.endpoint, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ to, text, chat: chat ?? null }),
              });
            },
            ${
              options.webhookSupport
                ? `async webhook(request) {
              const payload = await request.json();
              if (payload.chat && !guilds)
                return new Response("ignored", { status: 202 });
              const next = ++seq;
              queue.push({
                seq: next,
                event: {
                  kind: "message",
                  id: payload.id ?? "evt-" + next,
                  cursor: String(next),
                  senderId: payload.senderId,
                  senderName: payload.senderName ?? payload.senderId,
                  text: payload.text,
                  ...(payload.chat ? { chat: payload.chat } : {}),
                },
              });
              return new Response("accepted", { status: 200 });
            },`
                : ""
            }
          };
        },
      },
    }),
  );
}
`,
  );
}

it("discovers an independently installed channel and retains its account across uninstall and reinstall", async () => {
  const dataDir = await tempDir();
  const plugins = join(dataDir, "plugins");
  const installed = join(plugins, "fixture-chat");
  const removed = join(dataDir, "removed");
  const platform = "example.chat";
  await writeChannelPlugin(installed, { platform });

  const start = async () => {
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
    endpoint: "http://127.0.0.1:9/noop",
    secret: "secret-not-for-views",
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
  // Same adapter, different effective manifest identity: it must never claim this account.
  const other = join(plugins, "other");
  await cp(removed, other, { recursive: true });
  await writeFile(
    join(other, "package.json"),
    JSON.stringify({
      name: platform,
      type: "module",
      "eta-plugin": { name: "another.chat", main: "index.js" },
    }),
  );
  const second = await start();
  try {
    expect((await second.client.hello()).mounted).toContainEqual(
      expect.objectContaining({
        name: "another.chat",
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

it("routes an installed webhook plugin's group message to a conversation and replies to the original room", async () => {
  const dataDir = await tempDir();
  const installed = join(dataDir, "plugins", "webhook-chat");
  const platform = "example.webhook";
  await writeChannelPlugin(installed, { platform, webhookSupport: true });

  const sent: { to: string; text: string; chat: string | null }[] = [];
  const sink = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      sent.push((await req.json()) as (typeof sent)[number]);
      return new Response("ok");
    },
  });

  try {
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
      name: "Webhook Room",
      target: { kind: "captain" },
      enabled: true,
      guilds: true,
      allowedSenders: ["alice"],
      config: {
        endpoint: `http://127.0.0.1:${sink.port}/send`,
        secret: "local-only",
      },
    })) as ChannelResults["add"];

    // First tick opens the session so its webhook hook is active.
    await w.host.product.channels.tick();

    // Deliver an inbound webhook directly through eta-host's HTTP route.
    const hookRes = await fetch(
      `http://127.0.0.1:${w.host.port}/webhooks/channels/${encodeURIComponent(channel.id)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "msg-1",
          senderId: "alice",
          senderName: "Alice",
          chat: "room-42",
          text: "Hello from webhook room",
        }),
      },
    );
    expect(hookRes.status).toBe(200);
    expect(await hookRes.text()).toBe("accepted");

    await w.host.product.channels.tick();
    await until(() =>
      w.rows(conversationId).some((row) => row.data.channel !== undefined),
    );
    expect(w.rows(conversationId)).toContainEqual(
      expect.objectContaining({
        author: "system",
        text: expect.stringContaining("Hello from webhook room"),
        data: expect.objectContaining({
          channel: expect.objectContaining({
            channelId: channel.id,
            platform,
            chat: "room-42",
            senderId: "alice",
          }),
        }),
      }),
    );

    await until(() => sent.length >= 1);
    expect(sent).toContainEqual({
      to: "alice",
      text: "fake answer",
      chat: "room-42",
    });
  } finally {
    await sink.stop(true);
  }
});
