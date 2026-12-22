/**
 * What other people and agents put into a conversation, on a real host: a chat platform's message
 * and a file an agent sends.
 */
import type { ChannelFetch } from "../../../eta/src/channels/service";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { call, say } from "../../../eta/test/support/models";
import { until } from "../support/temp";
import { plain } from "../ui-support/render";
import { hostWorld, screenShows } from "./view-host-world";

const SENDER = 42;

function telegram() {
  const updates: unknown[] = [];
  const json = (body: unknown) => new Response(JSON.stringify(body));
  const fetch = (async (url) => {
    const method = url.slice(url.lastIndexOf("/") + 1);
    if (method === "getMe")
      return json({ ok: true, result: { id: 999, is_bot: true } });
    if (method === "getUpdates")
      return json({ ok: true, result: updates.splice(0) });
    return json({ ok: true, result: true });
  }) as ChannelFetch;
  const write = (text: string) =>
    updates.push({
      update_id: 1,
      message: {
        from: { id: SENDER, is_bot: false, first_name: "Ann Lee" },
        chat: { type: "private" },
        text,
      },
    });
  return { fetch, write };
}

describe("a chat platform's message", () => {
  it("shows who sent it and what they wrote, without the host's header line", async () => {
    const bot = telegram();
    const world = await hostWorld(() => say("noted"), {
      channels: { fetch: bot.fetch, timer: false, longPollSeconds: 0 },
    });
    const ada = await world.agent("Ada");
    const project = await world.project();
    const group = await world.conversation(project.id, [ada.id]);
    await world.raw.call("channels", "add", {
      platform: "telegram",
      name: "My bot",
      token: "123456:GOOD-token_abc",
      allowedSenders: [String(SENDER)],
      target: { kind: "group", id: group.id },
      enabled: true,
    });
    await world.host.product.channels.tick();
    const r = await world.showConversation(group.id);
    bot.write("ship it today?\nsecond line");
    await world.host.product.channels.tick();
    await screenShows(r, "noted");
    const screen = plain(r);
    expect(screen).toContain("‹ Ann Lee · Telegram");
    expect(screen).toContain("  ship it today?");
    expect(screen).toContain("  second line");
    expect(screen).not.toContain("account My bot");
  }, 60_000);
});

describe("a file an agent sends", () => {
  it("is listed with its size even with no caption", async () => {
    let projectPath = "";
    let asked = 0;
    const world = await hostWorld(() =>
      asked++ === 0
        ? call("send_file", { path: join(projectPath, "chart.txt") })
        : say("sent it"),
    );
    const ada = await world.agent("Ada");
    const project = await world.project();
    projectPath = project.path;
    await writeFile(join(projectPath, "chart.txt"), "x".repeat(2048));
    const group = await world.conversation(project.id, [ada.id]);
    const sent = await world.send(group.id, "send me the chart");
    await until(
      async () =>
        (
          await world.rowWhere(
            group.id,
            (row) => row.id === sent.replies[0]!.id,
          )
        )?.status === "done",
      20_000,
      "the reply",
    );
    const r = await world.showConversation(group.id);
    await screenShows(r, "sent it");
    expect(plain(r)).toContain("[file] chart.txt · 2 KB");
  }, 60_000);
});
