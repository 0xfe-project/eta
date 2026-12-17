import type { ChannelView } from "@eta/client-contracts";
import type { Platform } from "./support/im-fixture";
import { Buffer } from "node:buffer";
import { expect, it, vi } from "vitest";
import * as network from "../src/channels/direct-network";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { accounts, imFixture } from "./support/im-fixture";
import { world } from "./support/world";

it("routes five private transports through the host and commits cursors across restart", async ({
  onTestFinished,
}) => {
  const port = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const callback = `http://127.0.0.1:${port.port}`;
  vi.stubEnv("ETA_CHANNEL_CALLBACK_PORT", String(port.port));
  await port.stop(true);
  const f = imFixture(callback);
  const base = `127.0.0.1:${f.server.port}`;
  const spy = vi
    .spyOn(network, "connectDirect")
    .mockImplementation(async () => new WebSocket(`ws://${base}/connect`));
  onTestFinished(() => {
    spy.mockRestore();
    vi.unstubAllEnvs();
    void f.server.stop(true);
  });
  const dataDir = await tempDir();
  let now = 100000;
  const start = () =>
    world({
      dataDir,
      captain: true,
      tasks: { runs: false },
      channels: {
        timer: false,
        now: () => now,
        backoffBaseMs: 1,
        fetch: async (url, init) => {
          const path = new URL(url);
          return fetch(`http://${base}${path.pathname}${path.search}`, {
            ...init,
            body: init.body ?? null,
          });
        },
      },
    });
  const w = await start();
  const channels = w.host.product.channels;
  const target = { kind: "captain" } as const;
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  await w.watch(conversationId);
  const platforms = Object.keys(accounts) as Platform[];
  const ids = new Map<Platform, string>();
  for (const platform of platforms) {
    const [accountId, sender] = accounts[platform];
    const token =
      platform === "line"
        ? "fixture-secret:fixture-token"
        : platform === "whatsapp"
          ? "fixture-secret:fixture-verify:fixture-token"
          : "fixture-token";
    const { channel } = (await w.client.call("channels", "add", {
      platform,
      accountId,
      name: platform,
      token,
      allowedSenders: [sender],
      target,
      enabled: true,
    })) as { channel: ChannelView };
    ids.set(platform, channel.id);
  }
  await channels.tick();
  const states = () =>
    channels.list().map((row) => [row.platform, row.status, row.lastError]);
  expect(states().filter((row) => row[1] !== "connected")).toEqual([]);
  for (const path of ["/up", "/ws", "/", "/api", "/im/line/not-registered"])
    expect((await fetch(callback + path)).status).toBe(404);
  const verify = `${
    callback
  }/im/whatsapp/12345:67890?hub.mode=subscribe&hub.challenge=42&hub.verify_token=`;
  expect((await fetch(`${verify}bad`)).status).toBe(403);
  expect(await (await fetch(`${verify}fixture-verify`)).text()).toBe("42");
  expect(await f.emit("line", "", "")).toBe(200);
  for (const kind of ["url", "expired", "aud", "tenant"])
    expect(await f.emit("teams", kind, "ignore", kind)).toBe(403);
  expect(await f.emit("whatsapp", "tenant", "ignore", "tenant")).toBe(403);
  await f.emit("dingtalk", "tenant", "ignore", "tenant");
  for (const platform of platforms) {
    if (platform !== "dingtalk" && platform !== "matrix")
      expect(await f.emit(platform, "invalid", "ignore", "invalid")).toBe(403);
    expect(await f.emit(platform, "wrong", "ignore", "wrong")).toBe(
      platform === "dingtalk" || platform === "matrix" ? 200 : 403,
    );
    await f.emit(platform, "self", "ignore", "self");
    if (platform !== "matrix")
      await f.emit(platform, "group", "ignore", "group");
    expect(await f.emit(platform, "denied", "/help", "denied")).toBe(200);
    expect(await f.emit(platform, "same", `hello ${platform}`)).toBe(200);
    await f.emit(platform, "same", "duplicate");
    expect(await f.emit(platform, "cmd", "/help")).toBe(200);
  }
  await until(() => f.acks.length >= 8, 3000);
  await channels.tick();
  const delivered = () =>
    f.sent.filter(
      (r) =>
        r.text.includes("/pending") ||
        r.text.startsWith("answer-") ||
        r.text === "no plaintext",
    );
  const rows = () => w.rows(conversationId).filter((row) => row.data.channel);
  await until(
    () => rows().length >= 5,
    3000,
    () =>
      JSON.stringify([
        states(),
        rows().map((r) => r.text),
        f.sent.map((r) => r.platform),
      ]),
  );
  expect(rows()).toHaveLength(5);
  for (const platform of platforms) {
    const row = rows().find((row) => row.text.includes(`hello ${platform}`))!;
    const channelId = ids.get(platform)!;
    const senderId = accounts[platform][1];
    expect(row.data.channel).toMatchObject({ platform, channelId, senderId });
    const chat = (row.data.channel as { chat: string }).chat;
    await channels.reply(
      target,
      { channelId, senderId, chat },
      `answer-${platform}`,
    );
    const replies = delivered().filter((r) => r.platform === platform);
    expect(replies.map((r) => r.text)).toEqual([
      expect.stringContaining("/pending"),
      `answer-${platform}`,
    ]);
    expect(replies[1]!.recipient).toBe(
      platform === "matrix"
        ? "!one:example.org"
        : platform === "teams"
          ? "dm"
          : senderId,
    );
    if (["matrix", "whatsapp", "teams"].includes(platform))
      expect(replies[1]!.ref).toBe("same");
  }
  expect(channels.list().map((row) => row.droppedCount)).toEqual([
    1, 1, 1, 1, 1,
  ]);
  expect(JSON.stringify(channels.list())).not.toContain("fixture-");
  for (const row of w.host.db
    .query<{ secret: Uint8Array }, []>("SELECT secret FROM channel")
    .all())
    expect(Buffer.from(row.secret).toString("latin1")).not.toContain(
      "fixture-",
    );
  for (const flag of ["extra", "direct", "encrypted"] as const) {
    f.flags[flag] = !f.flags[flag];
    await f.emit("matrix", flag, "/help");
    await channels.tick();
    if (flag === "encrypted") {
      expect(
        channels.list().find((row) => row.platform === "matrix")?.lastError,
      ).toContain("encrypted");
      await channels.reply(
        target,
        {
          channelId: ids.get("matrix")!,
          senderId: accounts.matrix[1],
          chat: "same",
        },
        "no plaintext",
      );
    }
    f.flags[flag] = !f.flags[flag];
  }
  await f.emit("whatsapp", "stale", "/help", "expired");
  await channels.tick();
  expect(delivered()).toHaveLength(10);
  await channels.setEnabled(ids.get("line")!, false);
  expect(await f.emit("line", "late", "/help")).toBe(404);
  await channels.setEnabled(ids.get("line")!, true);
  f.disconnect();
  await until(async () => {
    await channels.tick();
    return channels
      .list()
      .some((row) => row.platform === "dingtalk" && row.status === "error");
  }, 3000);
  now += 10000;
  await channels.tick();
  expect(f.connected()).toBe(true);
  await f.emit("dingtalk", "cmd", "/help");
  await f.emit("dingtalk", "reconnect", "/help");
  await until(() => f.acks.includes("reconnect"), 3000);
  await channels.tick();
  expect(delivered()).toHaveLength(11);
  const lastSync = f.since.length;
  w.client.close();
  await w.host.close();
  await until(() => !f.connected(), 3000);
  const second = await start();
  const readers = second.host.product.channels;
  await readers.tick();
  expect(readers.list().map((r) => r.status)).toEqual(
    platforms.map(() => "connected"),
  );
  expect(f.since.at(-1)).toBe(`s${lastSync}`);
  for (const p of platforms) {
    await f.emit(p, "cmd", "/help");
    await f.emit(p, "fresh", "/help");
  }
  await until(() => f.acks.includes("fresh"), 3000);
  await readers.tick();
  expect(delivered()).toHaveLength(16);
  const project = await second.project();
  const member = await second.agent("Ada");
  const group = await second.group(project.id, [member.id], "Channels");
  await second.watch(group.id);
  for (const channelId of ids.values())
    await readers.update(channelId, {
      target: { kind: "group", id: group.id },
    });
  await readers.tick();
  for (const platform of platforms)
    await f.emit(platform, "routed", `group target ${platform}`);
  await until(() => f.acks.includes("routed"), 3000);
  await readers.tick();
  const routed = () => second.rows(group.id).filter((row) => row.data.channel);
  await until(() => routed().length === 5, 3000);
  for (const platform of platforms) {
    const row = routed().find((item) =>
      item.text.includes(`group target ${platform}`),
    )!;
    expect(row.data.channel).toMatchObject({
      channelId: ids.get(platform),
      platform,
      senderId: accounts[platform][1],
    });
  }
  for (const id of ids.values()) await readers.setEnabled(id, false);
  await until(() => !f.connected(), 3000);
  await expect(fetch(`${callback}/up`)).rejects.toThrow();
  f.flags.bad = true;
  for (const id of ids.values()) await readers.setEnabled(id, true);
  now += 10000;
  await readers.tick();
  expect(
    readers
      .list()
      .map((r) => [r.platform, r.status, r.lastError])
      .filter((row) => row[1] !== "needs_reauth"),
  ).toEqual([]);
  expect(JSON.stringify(readers.list())).not.toContain("fixture-");
  await readers.stop();
}, 30000);
