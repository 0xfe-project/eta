import type {
  ChannelPlatformDescriptor,
  ChannelResults,
  ChannelView,
} from "@eta/client-contracts";
import type {
  ChannelAdapterRegistration,
  ChannelPluginAdapter,
  ChannelPluginSession,
} from "@eta/plugin-sdk";
import { Buffer } from "node:buffer";
import { CHANNEL_PLATFORMS } from "@eta/client-contracts";
import { describe, expect, it, vi } from "vitest";
import { until } from "./support/client";
import { gate } from "./support/models";
import { world } from "./support/world";

const platform = "example.chat";
const fields = [
  { key: "botId", label: "Bot ID" },
  { key: "secret", label: "Bot secret", secret: true },
];
const config = { botId: "private-bot-id", secret: "test-secret/abcdefg" };

function registration(
  open: ChannelPluginAdapter["open"],
): ChannelAdapterRegistration {
  return {
    apiVersion: 1,
    fields,
    adapter: {
      platform,
      name: "Example Chat",
      maxText: 2000,
      maxCommands: 0,
      buttons: false,
      commandMenu: false,
      parseSender: (raw) => raw.trim(),
      open,
    },
  };
}

function session(
  patch: Partial<ChannelPluginSession> = {},
): ChannelPluginSession {
  return {
    kind: "poll",
    baseline: async () => "baseline",
    poll: async (cursor) => ({ cursor, events: [] }),
    send: vi.fn(async () => {}),
    ...patch,
  };
}

async function setup() {
  const warnings: string[] = [];
  const w = await world({
    captain: true,
    channels: { timer: false },
    tasks: { runs: false },
    warn: (line) => warnings.push(line),
  });
  const service = w.host.product.channels;
  const add = async (overrides: Record<string, unknown> = {}) =>
    (
      (await w.client.call("channels", "add", {
        platform,
        name: "One",
        target: { kind: "captain" },
        allowedSenders: ["person"],
        enabled: true,
        config,
        ...overrides,
      })) as ChannelResults["add"]
    ).channel;
  const update = (channelId: string, patch: Record<string, unknown>) =>
    w.client.call("channels", "update", { channelId, ...patch });
  w.client.subscribe("channels");
  const platforms = () =>
    w.client.section<ChannelPlatformDescriptor[]>("channels", "platforms");
  const view = (id: string) => service.list().find((row) => row.id === id)!;
  const cursor = (id: string) =>
    w.host.db
      .query<{ cursor: string | null }, [string]>(
        "SELECT cursor FROM channel WHERE id = ?",
      )
      .get(id)!.cursor;
  return { w, warnings, service, add, update, platforms, view, cursor };
}

describe("registered channel platforms", () => {
  it("publishes only validated descriptors; built-ins and another registration cannot be replaced", async () => {
    const t = await setup();
    const spec = registration(async () => session());
    const builtins = t.service.platforms();
    expect(builtins.map(({ id }) => id).sort()).toEqual(
      [...CHANNEL_PLATFORMS].sort(),
    );
    expect(builtins.every((entry) => !("fields" in entry))).toBe(true);
    const remove = t.service.register(spec);
    await until(
      () => t.platforms()?.some(({ id }) => id === platform) === true,
    );
    expect(t.platforms()?.find(({ id }) => id === platform)).toEqual({
      id: platform,
      label: spec.adapter.name,
      guilds: false,
      fields,
    });
    expect(() => t.service.register(spec)).toThrow(/duplicate/i);
    // A JS module has no TypeScript gate: both the version and metadata must fail at registration.
    expect(() =>
      t.service.register({
        ...spec,
        // @ts-expect-error A JS plugin can supply a different API version.
        apiVersion: 2,
      }),
    ).toThrow(/version/i);
    for (const id of [
      ...CHANNEL_PLATFORMS,
      "Example.chat",
      "example.constructor",
      `example.${"a".repeat(65)}`,
    ])
      expect(() =>
        t.service.register({
          ...spec,
          adapter: { ...spec.adapter, platform: id },
        }),
      ).toThrow(/id/i);
    for (const keys of [
      ["x", "x"],
      ["__proto__"],
      ["constructor"],
      ["prototype"],
      Array.from({ length: 17 }, (_, i) => `f${i}`),
    ])
      expect(() =>
        t.service.register({
          ...spec,
          fields: keys.map((key) => ({ key, label: "Field" })),
          adapter: { ...spec.adapter, platform: "example.other" },
        }),
      ).toThrow(/field/i);
    remove();
    await until(() => t.platforms()?.length === builtins.length);
    expect(t.platforms()).toEqual(builtins);
  });

  it("seals the declared fields, merges partial edits, and uses the usual sender and reply rules", async () => {
    const t = await setup();
    const { conversationId } = (await t.w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await t.w.watch(conversationId);
    const opened: Readonly<Record<string, string>>[] = [];
    const sent: string[] = [];
    t.service.register(
      registration(async (input) => {
        opened.push(input.config);
        return session({
          poll: async () => ({
            cursor: "end",
            events: [
              {
                kind: "message",
                id: "1",
                cursor: "1",
                senderId: "outsider",
                senderName: "Other",
                text: "no",
              },
              {
                kind: "message",
                id: "group",
                cursor: "group",
                senderId: "person",
                senderName: "Person",
                chat: "not-enabled",
                text: "private channels must not hear this",
              },
              {
                kind: "message",
                id: "2",
                cursor: "2",
                senderId: "person",
                senderName: "Person",
                text: "/help",
                command: { name: "help", args: "" },
              },
              {
                kind: "message",
                id: "3",
                cursor: "3",
                senderId: "person",
                senderName: "Person",
                text: "Hello from the plugin",
                images: [
                  {
                    name: "expired.png",
                    contentType: "image/png",
                    download: async () => {
                      throw Object.assign(new Error(config.secret), {
                        name: "ChannelFileUnavailableError",
                      });
                    },
                  },
                ],
              },
            ],
          }),
          send: async (to, text) => {
            sent.push(`${to}: ${text}`);
          },
        });
      }),
    );
    for (const bad of [
      { botId: "a" },
      { ...config, secret: "   " },
      { ...config, other: "x" },
      { ...config, botId: 1 },
      { ...config, secret: "x".repeat(65536) },
      JSON.parse('{"__proto__":"not a field"}'),
    ])
      await expect(t.add({ config: bad })).rejects.toThrow();
    await expect(t.add({ token: "wrong shape" })).rejects.toThrow(
      /configuration/i,
    );
    await expect(
      t.add({
        platform: "telegram",
        config: undefined,
        allowedSenders: ["42"],
      }),
    ).rejects.toThrow(/token/i);
    expect(t.service.list()).toEqual([]);
    const added = await t.add();
    await t.service.tick();
    expect(t.view(added.id)).toMatchObject({
      status: "connected",
      droppedCount: 2,
      lastError: null,
    });
    expect(sent[0]).toMatch(/^person: [\s\S]*\/help/);
    const inbound = () =>
      t.w.rows(conversationId).filter((row) => row.data.channel !== undefined);
    await until(() => inbound().length === 1);
    expect(inbound()[0]).toMatchObject({
      author: "system",
      text: expect.stringContaining("Hello from the plugin"),
      data: {
        channel: {
          channelId: added.id,
          platform,
          senderId: "person",
          senderName: "Person",
        },
      },
    });
    expect(inbound()[0]?.text).toContain("[image not available]");
    expect(inbound()[0]?.text).not.toContain(config.secret);
    expect(opened).toEqual([config]);
    const updated = await t.update(added.id, {
      config: { botId: "replacement-id", secret: "" },
    });
    await t.service.tick();
    expect(opened[1]).toEqual({
      botId: "replacement-id",
      secret: config.secret,
    });
    await t.update(added.id, { config: {} });
    expect(t.cursor(added.id)).toBe("end");
    const sealed = t.w.host.db
      .query<{ secret: Uint8Array }, [string]>(
        "SELECT secret FROM channel WHERE id = ?",
      )
      .get(added.id)!;
    const publicState = JSON.stringify([
      added,
      updated,
      t.service.list(),
      t.platforms(),
      t.warnings,
      t.w.client.section<ChannelView[]>("channels", "list"),
      Buffer.from(sealed.secret).toString("latin1"),
    ]);
    for (const value of [config.botId, config.secret, "replacement-id"])
      expect(publicState).not.toContain(value);
  });

  it.each(["open", "poll"] as const)(
    "disposal during %s aborts the old account reader without moving the new reader's cursor",
    async (phase) => {
      const t = await setup();
      const entered = gate();
      const release = gate();
      const close = vi.fn();
      const baseline = vi.fn(async () => "baseline");
      const signals: AbortSignal[] = [];
      const remove = t.service.register(
        registration(async (input) => {
          signals.push(input.signal);
          if (phase === "open") {
            entered.open();
            await release.opened;
          }
          return session({
            close,
            baseline,
            poll: async () => {
              entered.open();
              await release.opened;
              return {
                cursor: "stale",
                events: [
                  {
                    kind: "message",
                    id: "old",
                    cursor: "stale",
                    senderId: "outsider",
                    senderName: "Other",
                    text: "old",
                  },
                ],
              };
            },
          });
        }),
      );
      const active = await t.add();
      const disabled = await t.add({ name: "Two", enabled: false });
      const oldTick = t.service.tick();
      await entered.opened;
      remove();
      expect(signals[0]?.aborted).toBe(true);
      expect(t.view(active.id)).toMatchObject({
        status: "plugin_missing",
        enabled: true,
        lastError: null,
        retryAt: null,
      });
      expect(t.view(disabled.id).status).toBe("disabled");
      await t.service.stop();
      t.service.start();
      await t.service.tick();
      expect(t.view(active.id).status).toBe("plugin_missing");
      const replacement = vi.fn<ChannelPluginAdapter["open"]>(async () =>
        session({ poll: async () => ({ cursor: "new", events: [] }) }),
      );
      t.service.register(registration(replacement));
      remove(); // A disposer for the old registration does not own the new one.
      await t.service.tick();
      release.open();
      await oldTick;
      expect(close).toHaveBeenCalledTimes(1);
      expect(baseline).toHaveBeenCalledTimes(phase === "open" ? 0 : 1);
      expect(replacement).toHaveBeenCalledTimes(1);
      expect(replacement.mock.calls[0]?.[0]).toMatchObject({
        config,
        cursor: phase === "open" ? null : "baseline",
      });
      expect(t.view(active.id)).toMatchObject({
        status: "connected",
        droppedCount: 0,
      });
      expect(t.cursor(active.id)).toBe("new");
    },
  );

  it("revokes queued words and files, including the rest of an in-flight multipart send", async () => {
    const t = await setup();
    const entered = gate();
    const release = gate();
    const send = vi.fn(async () => {
      entered.open();
      await release.opened;
    });
    const sendFile = vi.fn(async () => {});
    t.service.register(registration(async () => session({ send, sendFile })));
    const channel = await t.add();
    await t.service.tick();
    const to = { channelId: channel.id, senderId: "person" };
    const target = { kind: "captain" } as const;
    const first = t.service.push(target, to, "x".repeat(2001));
    await entered.opened;
    const next = t.service.reply(target, to, "queued");
    const file = t.service.sendFile(
      target,
      to,
      {
        name: "report.txt",
        contentType: "text/plain",
        bytes: new Uint8Array([65]),
      },
      "report",
    );
    try {
      await t.update(channel.id, { allowedSenders: ["another"] });
    } finally {
      release.open();
    }
    await next;
    for (const result of await Promise.all([first, file]))
      expect(result).toMatchObject({
        sent: false,
        failed: false,
        reason: expect.stringContaining("list"),
      });
    expect(send).toHaveBeenCalledTimes(1);
    expect(sendFile).not.toHaveBeenCalled();
    expect(t.view(channel.id).lastError).toBeNull();
  });

  it("does not mirror a queued block after mirroring is switched off", async () => {
    const t = await setup();
    const entered = gate();
    const release = gate();
    const sent: string[] = [];
    t.service.register(
      registration(async () =>
        session({
          send: async (_to, text) => {
            sent.push(text);
            entered.open();
            await release.opened;
          },
        }),
      ),
    );
    const channel = await t.add({ mirror: true });
    await t.service.tick();
    const target = { kind: "captain" } as const;
    const to = { channelId: channel.id, senderId: "person" };
    const reply = t.service.reply(target, to, "direct");
    await entered.opened;
    const mirror = t.service.mirrorText(target, "block", "private");
    try {
      await t.update(channel.id, { mirror: false });
    } finally {
      release.open();
    }
    await reply;
    expect(await mirror).toBe(0);
    expect(sent).toEqual(["direct"]);
  });

  it("refuses historical group destinations after guilds is turned off, without redirecting them to a DM", async () => {
    const t = await setup();
    const send = vi.fn(async () => {});
    const sendFile = vi.fn(async () => {});
    const spec = registration(async () => session({ send, sendFile }));
    t.service.register({ ...spec, adapter: { ...spec.adapter, guilds: true } });
    const channel = await t.add({ guilds: true });
    await t.service.tick();
    const target = { kind: "captain" } as const;
    const dm = { channelId: channel.id, senderId: "person" };
    const group = { ...dm, chat: "room" };
    await t.service.reply(target, group, "before");
    expect(send).toHaveBeenCalledWith("person", "before", undefined, "room");
    await t.update(channel.id, { guilds: false });
    await t.service.tick();
    await t.service.reply(target, group, "after");
    expect(
      await t.service.sendFile(
        target,
        group,
        {
          name: "report.txt",
          contentType: "text/plain",
          bytes: new Uint8Array([65]),
        },
        "",
      ),
    ).toMatchObject({
      sent: false,
      failed: false,
      reason: expect.stringContaining("group"),
    });
    expect(sendFile).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    await t.service.reply(target, dm, "private");
    expect(send).toHaveBeenLastCalledWith(
      "person",
      "private",
      undefined,
      undefined,
    );
    expect(await t.service.push(target, group, "proactive")).toMatchObject({
      sent: true,
    });
    expect(send).toHaveBeenLastCalledWith(
      "person",
      "proactive",
      undefined,
      undefined,
    );
  });

  it("drops a plugin button from a group when group chats are off, without dropping direct-chat buttons", async () => {
    const t = await setup();
    const answer = vi.fn(async () => {});
    const clearButtons = vi.fn(async () => {});
    const spec = registration(async () =>
      session({
        answer,
        clearButtons,
        poll: async () => ({
          cursor: "2",
          events: ["room", undefined].map((chat, n) => ({
            kind: "callback",
            id: `${n}`,
            cursor: `${n}`,
            chat,
            senderId: "person",
            callbackId: `button-${n}`,
            data: "unknown",
            messageRef: `msg-${n}`,
          })),
        }),
      }),
    );
    t.service.register({
      ...spec,
      adapter: { ...spec.adapter, buttons: true, guilds: true },
    });
    const channel = await t.add({ guilds: false });
    await t.service.tick();
    expect(t.view(channel.id).droppedCount).toBe(1);
    expect(answer.mock.calls).toEqual([
      ["button-1", expect.any(String), expect.any(Function)],
    ]);
    expect(clearButtons.mock.calls).toEqual([["person", "msg-1"]]);
  });

  it("does not mirror a policy-denied route back to its sender or expose the plugin's diagnostic", async () => {
    const t = await setup();
    const sent: string[] = [];
    const spec = registration(async () =>
      session({
        send: async (to, _text, _buttons, chat) => {
          if (chat !== undefined)
            throw Object.assign(new Error(config.secret), {
              name: "ChannelRouteDeniedError",
            });
          sent.push(to);
        },
      }),
    );
    t.service.register({ ...spec, adapter: { ...spec.adapter, guilds: true } });
    const channel = await t.add({
      guilds: true,
      mirror: true,
      allowedSenders: ["person", "another"],
    });
    await t.service.tick();
    const target = { kind: "captain" } as const;
    const to = {
      channelId: channel.id,
      senderId: "person",
      chat: "revoked-room",
    };
    const outcome = await t.service.reply(
      target,
      to,
      "hello",
      undefined,
      "block",
    );
    expect(outcome).toEqual({
      sent: false,
      failed: false,
      reason: "The channel does not allow this destination",
    });
    expect(
      await t.service.mirrorText(target, "block", "hello", undefined, {
        to,
        outcome,
      }),
    ).toBe(1);
    expect(sent).toEqual(["another"]);
    expect(t.view(channel.id).lastError).toBeNull();
    expect(t.warnings.join("\n")).not.toContain(config.secret);
  });

  it("skips an unreachable mirror recipient without exposing plugin diagnostics or failing the channel", async () => {
    const t = await setup();
    const send = vi.fn(async () => {
      throw Object.assign(new Error(config.secret), {
        name: "ChannelSenderNotReachableError",
      });
    });
    t.service.register(registration(async () => session({ send })));
    const channel = await t.add({ mirror: true });
    await t.service.tick();
    const target = { kind: "captain" } as const;
    expect(await t.service.mirrorText(target, "block", "hello")).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(t.view(channel.id).lastError).toBeNull();
    const direct = await t.service.push(
      target,
      { channelId: channel.id, senderId: "person" },
      "hello",
    );
    expect(direct).toMatchObject({
      sent: false,
      failed: true,
      reason: expect.stringMatching(/cannot be reached/i),
    });
    expect(
      JSON.stringify([direct, t.view(channel.id), t.warnings]),
    ).not.toContain(config.secret);
  });

  it.each(["ChannelAuthError", "ChannelConflictError"] as const)(
    "classifies %s without exposing the plugin's diagnostics",
    async (name) => {
      const t = await setup();
      const fragment = config.secret.slice(-6);
      t.service.register(
        registration(async ({ warn }) => {
          warn(`Warning: ${fragment}`);
          const error = Object.assign(new Error(`Provider says ${fragment}`), {
            name,
          });
          if (name === "ChannelAuthError") throw error;
          return session({
            poll: async () => {
              throw error;
            },
          });
        }),
      );
      const added = await t.add();
      await t.service.tick();
      const failed = t.view(added.id);
      expect(failed.status).toBe(
        name === "ChannelAuthError" ? "needs_reauth" : "conflict",
      );
      expect(failed.lastError).toBeTruthy();
      expect(t.warnings.length).toBeGreaterThan(0);
      expect(JSON.stringify([failed, t.warnings])).not.toContain(fragment);
    },
  );
});
