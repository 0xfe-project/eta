import type { ChannelView } from "@eta/client-contracts";
import type { Platform } from "./support/im-fixture";
import { Buffer } from "node:buffer";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import * as network from "../src/channels/direct-network";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import {
  checkTranscripts,
  decisionModel,
  reportModel,
  watchTyping,
} from "./support/im-decisions";
import { accounts, imFixture } from "./support/im-fixture";
import { picture, sample, transfer } from "./support/im-media";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

async function setup(models?: ReturnType<typeof scriptedModels>["models"]) {
  const port = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const callback = `http://127.0.0.1:${port.port}`;
  vi.stubEnv("ETA_CHANNEL_CALLBACK_PORT", String(port.port));
  vi.stubEnv("AZURE_FEDERATED_TOKEN_FILE", undefined);
  await port.stop(true);
  const f = imFixture(callback);
  const other = imFixture(callback, true);
  const base = (second: boolean) =>
    `127.0.0.1:${(second ? other : f).server.port}`;
  const spy = vi
    .spyOn(network, "connectDirect")
    .mockImplementation(
      async (_, url) =>
        new WebSocket(
          `ws://${base(new URL(url).searchParams.get("ticket") === other.token)}/connect`,
        ),
    );
  onTestFinished(() => {
    spy.mockRestore();
    vi.unstubAllEnvs();
    void f.server.stop(true);
    void other.server.stop(true);
  });
  const dataDir = await tempDir();
  let now = 100000;
  const start = (runs = false) =>
    world({
      dataDir,
      ...(models ? { models } : {}),
      captain: true,
      tasks: { runs },
      channels: {
        timer: false,
        now: () => now,
        backoffBaseMs: 1,
        fetch: async (url, init) => {
          const path = new URL(url);
          // Select the account by the actual API credential, never the recipient or message text.
          const headers = new Headers(init.headers);
          const second =
            headers.get("authorization") === `Bearer ${other.token}` ||
            headers.get("x-acs-dingtalk-access-token") === other.token ||
            (/\/(?:accessToken|open|token)$/.test(path.pathname) &&
              typeof init.body === "string" &&
              init.body.includes(other.token));
          return fetch(`http://${base(second)}${path.pathname}${path.search}`, {
            ...init,
            body: init.body ?? null,
          });
        },
      },
    });
  return {
    f,
    other,
    callback,
    dataDir,
    start,
    advance: () => {
      now += 10000;
    },
  };
}

it("dingTalk treats recognized decisions as conversation text", async () => {
  const { models, requests } = decisionModel();
  const { f, start } = await setup(models);
  const w = await start();
  const channels = w.host.product.channels;
  const p = await w.project({ path: await tempDir() });
  const g = await w.group(p.id, [(await w.agent("Ada")).id]);
  await w.watch(g.id);
  const [accountId, sender] = accounts.dingtalk;
  await channels.add({
    platform: "dingtalk",
    accountId,
    name: "test",
    token: f.credential("dingtalk"),
    allowedSenders: [sender],
    target: { kind: "group", id: g.id },
    enabled: true,
  });
  await channels.tick();
  await checkTranscripts(
    w,
    g.id,
    (id, text) =>
      f.emit("dingtalk", id, text, id.startsWith("voice") ? "voice" : "ok"),
    f.sent,
    requests,
  );
});
it("restores the original approval after restart and ignores replayed choices", async () => {
  const { models } = scriptedModels((r) =>
    r.index === 0 || r.index === 2
      ? call("draft_task", {
          title: "Report",
          goal: "fixture",
          acceptance: "ready",
          workspace: "local",
          status: "backlog",
        })
      : say("drafted"),
  );
  const { f, start } = await setup(models);
  const w = await start();
  const channels = w.host.product.channels;
  const project = await w.project({ path: await tempDir() });
  const member = await w.agent("Ada");
  const group = await w.group(project.id, [member.id], "draft");
  const [accountId, sender] = accounts.line;
  await channels.add({
    platform: "line",
    accountId,
    name: "line",
    token: f.credential("line"),
    allowedSenders: [sender],
    target: { kind: "group", id: group.id },
    enabled: true,
  });
  await channels.tick();
  await f.emit("line", "new", "make a draft");
  await channels.tick();
  await until(
    () => f.cards.length === 1 && f.sent.some((r) => r.text === "drafted"),
    3500,
    () => JSON.stringify(f.sent),
  );
  const [accept, discard] = f.cards[0]!;
  for (let i = 0; i < 256; i++) {
    await f.emit("line", `later-${i}`, "/help");
    if (i % 64 === 63) await channels.tick();
  }
  expect(
    f.sent.filter((r) => r.text.includes("/pending")).length,
  ).toBeGreaterThanOrEqual(256);
  w.client.close();
  await w.host.close();
  const second = await start();
  const readers = second.host.product.channels;
  await readers.tick();
  const tasks = () => second.host.db.query("SELECT title FROM task").all();
  await f.emit("line", "press1", accept!, "denied");
  await readers.tick();
  expect(tasks()).toEqual([]);
  await f.emit("line", "press2", accept!);
  await readers.tick();
  expect(tasks()).toEqual([{ title: "Report" }]);
  const count = f.sent.length;
  await f.emit("line", "press3", accept!);
  await f.emit("line", "press4", discard!);
  await readers.tick();
  expect(tasks()).toEqual([{ title: "Report" }]);
  expect(f.sent).toHaveLength(count);
  const pending = second.host.product.board;
  expect(pending.pendingDrafts()).toHaveLength(0);
  await f.emit("line", "timeout", "another draft");
  await readers.tick();
  await until(
    () =>
      pending.pendingDrafts().length === 1 &&
      f.sent.filter((r) => r.text === "drafted").length === 2,
  );
  const id = pending.pendingDrafts()[0]!.id;
  const origin = () =>
    second.host.db
      .query(
        "SELECT key FROM credential WHERE integration='channel-origin' AND key=?",
      )
      .get(id);
  expect(origin()).toEqual({ key: id });
  expect(
    pending.settleExpiredDrafts({
      cutoff: Number.MAX_SAFE_INTEGER,
      minutes: 5,
      action: "discard",
    }),
  ).toEqual({ settled: [id], failed: [] });
  expect(origin()).toBeNull();
});
it("delivers finish_task after host restart to the initiating room, never the newer room", async () => {
  const { models, requests } = reportModel();
  const { f, start } = await setup(models);
  f.flags.samePeer = true;
  const w = await start();
  const channels = w.host.product.channels;
  const project = await w.project({ path: await tempDir() });
  const agent = await w.agent("Ada");
  const group = await w.group(project.id, [agent.id], "mail");
  const [accountId, senderId] = accounts.matrix;
  const target = { kind: "group", id: group.id } as const;
  const channel = await channels.add({
    platform: "matrix",
    accountId,
    name: "matrix",
    token: f.token,
    allowedSenders: [senderId],
    target,
    enabled: true,
    mirror: true,
  });
  await channels.tick();
  await f.emit("matrix", "first", "create");
  await channels.tick();
  await until(
    () => f.sent.some((r) => r.text === "ok"),
    5000,
    () => JSON.stringify(requests.map((r) => r.last.slice(-150))),
  );
  const task = w.host.db
    .query<{ id: string }, []>("SELECT id FROM task")
    .get()!;
  expect(task).toBeTruthy();
  await f.emit("matrix", "next", "unrelated", "second");
  await channels.tick();
  await until(() => f.sent.some((r) => r.text === "received"));
  for (let i = 0; i < 256; i++) {
    await f.emit("matrix", `later-${i}`, "/pending", "second");
    if (i % 64 === 63) await channels.tick();
  }
  expect(
    f.sent.filter(
      (r) => r.ref?.startsWith("later-") && r.recipient === "!two:example.org",
    ),
  ).toHaveLength(256);
  const saved = w.host.db
    .query<{ value: Uint8Array }, []>(
      "SELECT value FROM credential WHERE integration='channel-routes'",
    )
    .get()!;
  expect(Buffer.from(saved.value).toString()).not.toContain("!one:example.org");
  w.client.close();
  await w.host.close();
  const second = await start(true);
  const readers = second.host.product.channels;
  await readers.tick();
  await f.emit("matrix", "after-restart", "/pending", "second");
  await readers.tick();
  await second.client.call("tasks", "update", {
    taskId: task.id,
    status: "todo",
    start: true,
  });
  await until(
    () => f.sent.some((r) => r.text.includes("report-ready")),
    8000,
    () =>
      JSON.stringify([
        f.sent.slice(-3),
        requests.map((r) => r.last.slice(-100)),
      ]),
  );
  expect(f.sent.filter((r) => r.text.includes("report-ready"))).toMatchObject([
    { ref: "first", recipient: "!one:example.org" },
  ]);
  const long = "ab🔥".repeat(2200);
  const startAt = f.sent.length;
  await readers.reply(
    target,
    { channelId: channel.id, senderId, chat: "first" },
    long,
  );
  const parts = f.sent.slice(startAt);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.map((p) => p.text).join("")).toBe(long);
  expect(
    parts.every((p) => p.recipient === "!one:example.org" && p.ref === "first"),
  ).toBe(true);
  await readers.update(channel.id, { allowedSenders: ["@other:example.org"] });
  await readers.tick();
  await readers.update(channel.id, { allowedSenders: [senderId] });
  await readers.tick();
  await readers.reply(
    target,
    { channelId: channel.id, senderId, chat: "first" },
    "revoked",
  );
  expect(f.sent.some((r) => r.text === "revoked")).toBe(false);
});
for (const platform of ["line", "teams", "whatsapp"] as const)
  it(`${platform} handles single-use private choices through authenticated callbacks`, async () => {
    const { models, requests } = scriptedModels((r) =>
      r.lastRole === "toolResult"
        ? say(`Chose ${r.last}`)
        : call(
            "ask_user",
            {
              question: "Colour?",
              options: [{ title: "red" }, { title: "blue" }],
            },
            "colours",
          ),
    );
    const { f, start } = await setup(models);
    const w = await start();
    const channels = w.host.product.channels;
    const project = await w.project({ path: await tempDir() });
    const agent = await w.agent("Ada");
    const group = await w.group(project.id, [agent.id], "choice");
    const [accountId, sender] = accounts[platform];
    await channels.add({
      platform,
      accountId,
      name: platform,
      token: f.credential(platform),
      allowedSenders: [sender],
      target: { kind: "group", id: group.id },
      enabled: true,
    });
    await channels.tick();
    const stopped = watchTyping();
    await f.emit(platform, "question", "paint");
    await channels.tick();
    await until(
      () => f.cards.length === 1,
      4000,
      () => JSON.stringify([f.sent, channels.list().map((c) => c.lastError)]),
    );
    expect(f.typing).toContain(true);
    expect(f.sent[0]?.text).toContain("/answer");
    const [red, blue] = f.cards[0]!;
    await f.emit(platform, "press1", red!, "denied");
    await channels.tick();
    expect(requests).toHaveLength(1);
    await f.emit(platform, "press2", blue!);
    await f.emit(platform, "press3", red!);
    await channels.tick();
    await until(() => f.sent.some((r) => r.text.includes("Chose")), 3000);
    expect(requests[1]?.last).toContain("blue");
    expect(f.sent).toHaveLength(3);
    await stopped();
  });
it("resolves allowed profiles, accepts DingTalk recognition and reuses pending from native menus", async () => {
  const { f, start } = await setup();
  const w = await start();
  const channels = w.host.product.channels;
  const target = { kind: "captain" } as const;
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  await w.watch(conversationId);
  for (const platform of Object.keys(accounts) as Platform[]) {
    const [accountId, sender] = accounts[platform];
    const channel = await channels.add({
      platform,
      accountId,
      name: platform,
      token: f.credential(platform),
      allowedSenders: [sender],
      target,
      enabled: true,
    });
    await channels.tick();
    await f.emit(
      platform,
      "contact",
      "transcription",
      platform === "dingtalk" ? "voice" : "ok",
    );
    await until(async () => {
      await channels.tick();
      return w
        .rows(conversationId)
        .some(
          (r) => r.text.includes(platform) && r.text.includes("transcription"),
        );
    }, 3500);
    const profile = await channels.senderAvatar(channel.id, sender);
    expect(profile.name, platform).toBe("Alice");
    if (platform === "matrix" || platform === "line")
      expect(profile.image).toBe("data:image/png;base64,iVBORw==");
    if (
      platform === "line" ||
      platform === "whatsapp" ||
      platform === "teams"
    ) {
      await f.emit(platform, "menu", "/menu");
      await channels.tick();
      const buttons = f.cards.at(-1)!;
      expect(buttons).toHaveLength(2);
      const count = f.sent.length;
      await f.emit(platform, "press-pending", buttons[1]!);
      await channels.tick();
      expect(f.sent.length).toBe(count + 1);
      expect(f.sent.at(-1)?.text).not.toContain("/menu");
    }
  }
});
it("lets the agent read a received Matrix file and send its bytes back", async () => {
  const { models, requests } = scriptedModels((request) => {
    const path = /\[attachment: (.+?) \(application\/pdf,/.exec(
      request.transcript.join("\n"),
    )?.[1];
    if (!path) return say("missing");
    if (!request.index)
      return call("esmrun", {
        script: `import fs from "node:fs/promises";console.log(await fs.readFile(${JSON.stringify(path)},"hex"))`,
      });
    if (request.index === 1)
      return call("send_file", { path, caption: "returned" });
    return say("done");
  });
  const { f, start } = await setup(models);
  const w = await start();
  const channels = w.host.product.channels;
  const project = await w.project({ path: await tempDir() });
  const agent = await w.agent("Ada");
  const group = await w.group(project.id, [agent.id], "media");
  await w.watch(group.id);
  const [accountId, sender] = accounts.matrix;
  await channels.add({
    platform: "matrix",
    accountId,
    name: "matrix",
    token: f.token,
    allowedSenders: [sender],
    target: { kind: "group", id: group.id },
    enabled: true,
    mirror: true,
  });
  await channels.tick();
  await f.emit("matrix", "doc", "note", "file");
  await channels.tick();
  await until(
    () =>
      f.sent.some((r) => r.text === "done") ||
      f.sent.some((r) => r.text === "missing"),
    5000,
    () => JSON.stringify(requests.map((r) => r.last.slice(-230))),
  );
  expect(requests[1]?.last.replace(/\s/g, "")).toContain(
    sample.bytes.toString("hex"),
  );
  expect(f.uploads).toHaveLength(1);
  expect(f.uploads[0]).toEqual(sample);
  await until(() => f.typing.includes(false));
  expect(f.typing[0]).toBe(true);
  const to = w.rows(group.id).find((r) => r.data.channel)!.data.channel as {
    channelId: string;
    senderId: string;
    chat: string;
  };
  const target = { kind: "group", id: group.id } as const;
  const text = "**<b>&**";
  await channels.reply(target, to, text);
  expect(f.sent.at(-1)).toMatchObject({
    ref: "doc",
    recipient: "!one:example.org",
  });
  expect(f.markup).toEqual(["<strong>&lt;b&gt;&amp;</strong>"]);
  f.flags.rejectRich = true;
  await channels.reply(target, to, text);
  expect(f.sent.at(-1)).toMatchObject({
    ref: "doc",
    recipient: "!one:example.org",
    text,
  });
});
async function federatedIdentity(dir: string, assertion = "fixture-assertion") {
  const [client, tenant] = accounts.teams[0].split(":");
  const path = join(dir, "workload.jwt");
  await writeFile(path, `${assertion}\n`);
  vi.stubEnv("AZURE_CLIENT_ID", client);
  vi.stubEnv("AZURE_TENANT_ID", tenant);
  vi.stubEnv("AZURE_FEDERATED_TOKEN_FILE", path);
  return path;
}
const signedFile = "?TempAuth=fixture-signature";
const cutoff = Date.UTC(2027, 2, 1);
it.each([
  {
    label: "secret alone",
    query: "",
    time: cutoff - 1,
    identity: "none",
    delivery: "blocked",
  },
  {
    label: "empty signature",
    query: "?tempauth=",
    time: cutoff - 1,
    identity: "none",
    delivery: "blocked",
  },
  {
    label: "signed fallback without identity",
    query: signedFile,
    time: cutoff - 1,
    identity: "none",
    delivery: "signed",
  },
  {
    label: "signed fallback on exchange failure",
    query: signedFile,
    time: cutoff - 1,
    identity: "invalid",
    delivery: "signed",
  },
  {
    label: "prefer identity over signature",
    query: signedFile,
    time: cutoff - 1,
    identity: "valid",
    delivery: "bearer",
  },
  {
    label: "SharePoint denies a bearer on a signed URL",
    query: signedFile,
    time: cutoff - 1,
    identity: "valid",
    delivery: "denied",
  },
  {
    label: "signature at cutoff",
    query: signedFile,
    time: cutoff,
    identity: "none",
    delivery: "blocked",
  },
  {
    label: "other bot",
    query: "",
    time: cutoff,
    identity: "other",
    delivery: "blocked",
  },
  {
    label: "federated identity after cutoff",
    query: "",
    time: cutoff + 1,
    identity: "valid",
    delivery: "bearer",
  },
])("teams files with $label", async ({ query, time, identity, delivery }) => {
  const { f, start, dataDir } = await setup();
  const w = await start();
  const channels = w.host.product.channels;
  const target = { kind: "captain" } as const;
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  await w.watch(conversationId);
  const [accountId, sender] = accounts.teams;
  const channel = await channels.add({
    platform: "teams",
    accountId,
    name: "teams",
    token: f.credential("teams"),
    allowedSenders: [sender],
    target,
    enabled: true,
  });
  await channels.tick();
  // Start with a real attachment and a pending offer, then rotate the file credential.
  const path = await federatedIdentity(dataDir);
  await f.emit("teams", "original", "original", "file");
  const row = await transfer(w, dataDir, conversationId, channel.id, false);
  const [file] = row.data.attachments as { id: string; name: string }[];
  const original = join(
    dataDir,
    "attachments",
    conversationId,
    `${file!.id}-${file!.name}`,
  );
  expect(f.fileCredentials).toEqual(["federated"]);
  expect(f.fileRequests).toHaveLength(1);
  expect(f.offers).toHaveLength(1);
  const { fileId } = f.offers[0]!.content.acceptContext;
  if (identity === "none") vi.stubEnv("AZURE_FEDERATED_TOKEN_FILE", undefined);
  if (identity === "invalid") await writeFile(path, "expired-assertion");
  if (identity === "other") vi.stubEnv("AZURE_CLIENT_ID", "other-bot");
  f.flags.fileQuery = query;
  f.flags.denyFiles = delivery === "denied";
  const clock = vi.spyOn(Date, "now").mockReturnValue(time);
  onTestFinished(() => {
    clock.mockRestore();
  });
  await f.emit("teams", "incoming", "second document", "file");
  await channels.tick();
  const incoming = () =>
    w.rows(conversationId).find((r) => r.text.includes("second document"));
  await vi.waitFor(() => expect(incoming()).toBeDefined());
  expect(await f.emit("teams", "consent", fileId)).toBe(200);
  await vi.waitFor(() =>
    expect(f.sent.at(-1)).toMatchObject({
      recipient: "dm",
      ref: "original",
      text: expect.stringContaining(sample.name),
    }),
  );
  expect(await f.emit("teams", "consent", fileId)).toBe(403);
  expect(f.fileCredentials.slice(1)).toEqual(
    identity === "valid"
      ? ["federated", "federated"]
      : identity === "invalid"
        ? ["invalid", "invalid"]
        : [],
  );
  if (delivery === "blocked" || delivery === "denied") {
    expect(f.fileRequests.slice(1)).toMatchObject(
      delivery === "denied"
        ? [
            { path: "/teams-plan", auth: true },
            { path: "/onedrive", auth: true },
          ]
        : [],
    );
    expect(f.fileCards).toHaveLength(0);
    expect(incoming()!.text).toContain("file credential");
    expect(f.sent).toContainEqual(
      expect.objectContaining({
        ref: "incoming",
        text: expect.stringContaining("file credential"),
      }),
    );
    expect(f.sent.at(-1)!.text).toContain("original in Eta");
  } else {
    const auth = delivery === "bearer";
    expect(f.fileRequests.slice(1)).toMatchObject([
      { path: "/teams-plan", auth },
      { path: "/onedrive", auth, range: "bytes 0-6/7", bytes: sample.bytes },
    ]);
    expect(f.fileCards).toHaveLength(1);
    const [saved] = incoming()!.data.attachments as {
      id: string;
      name: string;
    }[];
    expect(
      await readFile(
        join(
          dataDir,
          "attachments",
          conversationId,
          `${saved!.id}-${saved!.name}`,
        ),
      ),
    ).toEqual(sample.bytes);
  }
  expect(await readFile(original)).toEqual(sample.bytes);
  expect(JSON.stringify(f.sent)).not.toContain("fixture-signature");
  await f.emit("teams", "still-chatting", "/help");
  await channels.tick();
  expect(f.sent.at(-1)).toMatchObject({
    recipient: "dm",
    ref: "still-chatting",
  });
});
it("stores private documents, uploads the original bytes and reports unavailable delivery", async () => {
  const { f, start, dataDir } = await setup();
  const w = await start();
  const channels = w.host.product.channels;
  const target = { kind: "captain" } as const;
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  await w.watch(conversationId);
  for (const platform of Object.keys(accounts) as Platform[]) {
    const [accountId, sender] = accounts[platform];
    const channel = await channels.add({
      platform,
      accountId,
      name: platform,
      token: f.credential(platform),
      allowedSenders: [sender],
      target,
      enabled: true,
    });
    await channels.tick();
    if (platform === "teams") await federatedIdentity(dataDir);
    await f.emit(platform, "media", "note", "file");
    const immediate = platform !== "line" && platform !== "teams";
    const row = await transfer(
      w,
      dataDir,
      conversationId,
      channel.id,
      immediate,
    );
    if (["matrix", "whatsapp", "teams"].includes(platform))
      expect(row.text).toContain("note");
    expect(
      f.sent.some(
        (r) =>
          r.platform === platform &&
          (platform !== "line"
            ? r.text === "report"
            : r.text.includes(sample.name)),
      ),
    ).toBe(true);
    if (platform === "teams") {
      expect(f.offers).toHaveLength(1);
      const offer = f.offers[0]!;
      const { fileId } = offer.content.acceptContext;
      expect(offer).toMatchObject({
        name: sample.name,
        content: {
          description: "report",
          sizeInBytes: sample.bytes.length,
          acceptContext: { fileId },
          declineContext: { fileId },
        },
      });
      expect(f.fileCredentials).toEqual(["federated"]);
      expect(f.fileRequests).toMatchObject([
        { path: "/teams-plan", auth: true },
      ]);
      for (const kind of ["denied", "wrong-room", "tenant", "group", "invalid"])
        expect(await f.emit("teams", "consent", fileId, kind)).toBe(403);
      expect(f.fileRequests).toHaveLength(1);
      expect(await f.emit("teams", "consent", fileId)).toBe(200);
      await until(() => f.fileCards.length === 1);
      expect(f.fileCredentials).toEqual(["federated", "federated"]);
      expect(f.fileRequests[1]).toEqual({
        path: "/onedrive",
        auth: true,
        range: "bytes 0-6/7",
        bytes: sample.bytes,
      });
      expect(f.fileCards).toMatchObject([
        {
          name: sample.name,
          contentUrl: "https://fixture.sharepoint.com/stored",
          content: { uniqueId: "document", fileType: "pdf" },
        },
      ]);
      expect(f.sent.at(-1)).toMatchObject({
        platform: "teams",
        recipient: "dm",
        ref: "media",
      });
      expect(await f.emit("teams", "consent", fileId)).toBe(403);
      const to = row.data.channel as {
        channelId: string;
        senderId: string;
        chat: string;
      };
      for (const kind of ["decline", "foreign", "unsafe"]) {
        const result = await channels.sendFile(target, to, sample, "another");
        expect(result).toMatchObject({
          sent: false,
          failed: false,
          reason: expect.stringContaining("waiting"),
        });
        const next = f.offers.at(-1)!.content.acceptContext.fileId;
        expect(await f.emit("teams", `consent-${kind}`, next, kind)).toBe(200);
        expect(await f.emit("teams", "consent", next)).toBe(403);
        if (kind !== "decline")
          await until(() => !!f.sent.at(-1)?.text.includes(sample.name));
      }
      expect(f.fileRequests).toHaveLength(2);
      expect(f.fileCards).toHaveLength(1);
      await channels.sendFile(target, to, sample, "expires");
      const stale = f.offers.at(-1)!.content.acceptContext.fileId;
      await channels.setEnabled(channel.id, false);
      await channels.setEnabled(channel.id, true);
      await channels.tick();
      expect(await f.emit("teams", "consent", stale)).toBe(403);
      expect(f.fileRequests).toHaveLength(2);
    }
    await f.emit(platform, "image", "caption", "image");
    const photo = await transfer(
      w,
      dataDir,
      conversationId,
      channel.id,
      platform !== "line",
      picture,
    );
    if (["matrix", "whatsapp", "teams"].includes(platform))
      expect(photo.text).toContain("caption");
  }
  expect(f.uploads).toEqual([
    sample,
    picture,
    sample,
    picture,
    sample,
    picture,
    picture,
  ]);
});
it("routes five private transports through the host and commits cursors across restart", async () => {
  const { f, callback, start, advance } = await setup();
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
    const token = f.credential(platform);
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
  advance();
  await channels.tick();
  expect(f.connected()).toBe(true);
  await f.emit("dingtalk", "cmd", "/help");
  await f.emit("dingtalk", "reconnect", "/help");
  await until(() => f.acks.includes("reconnect"), 3000);
  await channels.tick();
  expect(delivered()).toHaveLength(11);
  await f.emit("line", "renewed", "/pending");
  await channels.tick();
  const teamsRef = (
    rows().find((r) => r.text.includes("hello teams"))!.data.channel as {
      chat: string;
    }
  ).chat;
  expect(teamsRef).toMatch(/^[a-f0-9]{64}$/);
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
  await readers.reply(
    target,
    {
      channelId: ids.get("line")!,
      senderId: accounts.line[1],
      chat: "renewed",
    },
    "renewed-reply",
  );
  expect(f.sent.at(-1)?.text).toBe("renewed-reply");
  await readers.reply(
    target,
    {
      channelId: ids.get("whatsapp")!,
      senderId: accounts.whatsapp[1],
      chat: "stale",
    },
    "expired-reply",
  );
  expect(f.sent.some((r) => r.text === "expired-reply")).toBe(false);
  expect(f.since.at(-1)).toBe(`s${lastSync}`);
  for (const platform of platforms) {
    const text = `restored-${platform}`;
    await readers.reply(
      target,
      {
        channelId: ids.get(platform)!,
        senderId: accounts[platform][1],
        chat: platform === "teams" ? teamsRef : "same",
      },
      text,
    );
    // Disabling LINE invalidates the old context, even after re-enabling.
    expect(
      f.sent.some((r) => r.text === text && r.platform === platform),
      platform,
    ).toBe(platform !== "line");
  }
  for (const platform of ["dingtalk", "teams", "whatsapp"] as const) {
    const text = "**<b>&**";
    const senderId = accounts[platform][1];
    const to = {
      channelId: ids.get(platform)!,
      senderId,
      chat: platform === "teams" ? teamsRef : "same",
    };
    const addr = {
      platform,
      recipient: platform === "teams" ? "dm" : senderId,
      ...(platform !== "dingtalk" ? { ref: "same" } : {}),
    };
    await readers.reply(target, to, text);
    expect(f.sent.at(-1)).toMatchObject({
      ...addr,
      text: platform === "whatsapp" ? "*<b>&*" : "**&lt;b&gt;&amp;**",
    });
    f.flags.rejectRich = true;
    await readers.reply(target, to, text);
    f.flags.rejectRich = false;
    expect(f.sent.at(-1)).toMatchObject({ ...addr, text });
  }
  for (const platform of platforms) {
    const result = await readers.push(
      target,
      { channelId: ids.get(platform)!, senderId: accounts[platform][1] },
      "proactive",
    );
    expect(result.sent, platform).toBe(true);
    expect(f.sent.at(-1)).toMatchObject({ platform, text: "proactive" });
    expect(f.sent.at(-1)?.ref).toBeUndefined();
  }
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
  advance();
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

it("skips Matrix backlog only on explicit re-enable and keeps processed IDs", async () => {
  const { f, start, advance } = await setup();
  const w = await start();
  const channels = w.host.product.channels;
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  const group = await w.group(
    (await w.project()).id,
    [(await w.agent("Ada")).id],
    "After",
  );
  await w.watch(conversationId);
  await w.watch(group.id);
  const { channel } = (await w.client.call("channels", "add", {
    platform: "matrix",
    accountId: accounts.matrix[0],
    name: "Matrix",
    token: f.token,
    allowedSenders: [accounts.matrix[1]],
    target: { kind: "captain" },
    enabled: true,
  })) as { channel: ChannelView };
  const channelId = channel.id;
  const cursor = () =>
    JSON.parse(
      w.host.db
        .query<{ cursor: string }, [string]>(
          "SELECT cursor FROM channel WHERE id=?",
        )
        .get(channelId)!.cursor,
    );
  const rows = (id: string) =>
    w
      .rows(id)
      .filter((r) => r.data.channel)
      .map((r) => r.text.split("\n").at(-1));
  const commands = () =>
    f.sent.filter((r) => r.text.includes("/pending")).map((r) => r.ref);
  await channels.tick();
  await f.emit("matrix", "before", "/help");
  await channels.tick();
  expect(commands()).toEqual(["before"]);
  const saved = cursor();
  expect(saved.recent).toEqual(["before"]);
  await w.client.call("channels", "setEnabled", { channelId, enabled: false });
  await f.emit("matrix", "off-text", "while disabled");
  await f.emit("matrix", "off-command", "/help");
  await w.client.call("channels", "update", {
    channelId,
    target: { kind: "group", id: group.id },
  });
  const offset = f.since.length;
  await w.client.call("channels", "setEnabled", { channelId, enabled: true });
  await channels.tick();
  const resumed = cursor();
  for (const id of ["before", "new-command", "new-command"])
    await f.emit("matrix", id, "/help");
  for (let i = 0; i < 2; i++)
    await f.emit("matrix", "new-text", "after enabling");
  await channels.tick();
  await until(() => rows(group.id).includes("after enabling"));
  expect({
    requests: f.since.slice(offset, offset + 2),
    resumed,
    captain: rows(conversationId),
    group: rows(group.id),
    commands: commands(),
    stored: cursor(),
  }).toEqual({
    requests: ["", `s${offset + 1}`],
    resumed: { since: `s${offset + 1}`, recent: saved.recent },
    captain: [],
    group: ["after enabling"],
    commands: ["before", "new-command"],
    stored: {
      since: `s${offset + 2}`,
      recent: ["before", "new-command", "new-text"],
    },
  });
  const connected = cursor();
  f.flags.offline = true;
  await channels.tick();
  expect(channels.list()[0]?.status).toBe("error");
  expect(cursor()).toEqual(connected);
  f.flags.offline = false;
  advance();
  await f.emit("matrix", "new-command", "/help");
  await f.emit("matrix", "during-outage", "/help");
  await channels.tick();
  expect(f.since.at(-1)).toBe(connected.since);
  expect(commands()).toEqual(["before", "new-command", "during-outage"]);
});

it("replies to the original Matrix room and event after interleaved messages", async () => {
  const { f, start } = await setup();
  const w = await start();
  const channels = w.host.product.channels;
  const target = { kind: "captain" } as const;
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  await w.watch(conversationId);
  const { channel } = (await w.client.call("channels", "add", {
    platform: "matrix",
    accountId: accounts.matrix[0],
    name: "Rooms",
    token: f.token,
    allowedSenders: [accounts.matrix[1], "@other:example.org"],
    target,
    enabled: true,
  })) as { channel: ChannelView };
  await channels.tick();
  for (const [id, kind] of [
    ["a1", "ok"],
    ["b1", "second"],
    ["a2", "ok"],
    ["b2", "second"],
  ] as const) {
    await f.emit("matrix", id, id, kind);
    await channels.tick();
  }
  const rows = () => w.rows(conversationId).filter((r) => r.data.channel);
  await until(() => rows().length === 4);
  const reply = (id: string) => {
    const row = rows().find((r) => r.text.endsWith(id))!;
    const { senderId, chat } = row.data.channel as {
      senderId: string;
      chat: string;
    };
    return channels.reply(
      target,
      { channelId: channel.id, senderId, chat },
      `answer-${id}`,
    );
  };
  for (const id of ["b1", "a2", "a1", "b2"]) await reply(id);
  for (const flag of ["extra", "direct", "encrypted"] as const) {
    f.flags[flag] = !f.flags[flag];
    await reply("b1");
    f.flags[flag] = !f.flags[flag];
  }
  expect(
    f.sent
      .filter((r) => r.text.startsWith("answer-"))
      .map((r) => [r.text, r.recipient, r.ref]),
  ).toEqual([
    ["answer-b1", "!two:example.org", "b1"],
    ["answer-a2", "!one:example.org", "a2"],
    ["answer-a1", "!one:example.org", "a1"],
    ["answer-b2", "!two:example.org", "b2"],
  ]);
});

it("isolates two accounts of each transport on one host, including after disabling one", async () => {
  const { f, other, start } = await setup();
  const w = await start();
  const channels = w.host.product.channels;
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  const group = await w.group(
    (await w.project()).id,
    [(await w.agent("Ada")).id],
    "Second",
  );
  const sides = [
    { fixture: f, id: conversationId, target: { kind: "captain" } },
    { fixture: other, id: group.id, target: { kind: "group", id: group.id } },
  ] as const;
  const platforms = Object.keys(accounts) as Platform[];
  const ids = new Map<string, string>();
  for (const { fixture, id, target } of sides) {
    await w.watch(id);
    for (const platform of platforms) {
      const [accountId, sender] = fixture.ids[platform];
      const { channel } = (await w.client.call("channels", "add", {
        platform,
        accountId,
        name: platform + target.kind,
        token: fixture.credential(platform),
        allowedSenders: [sender],
        target,
        enabled: true,
      })) as { channel: ChannelView };
      ids.set(accountId, channel.id);
    }
  }
  await channels.tick();
  expect(
    channels
      .list()
      .filter((r) => r.status !== "connected")
      .map((r) => [r.name, r.lastError]),
  ).toEqual([]);
  const rows = (id: string) => w.rows(id).filter((r) => r.data.channel);
  const send = async (side: (typeof sides)[number], suffix: string) => {
    const { fixture, target } = side;
    for (const platform of platforms) {
      await fixture.emit(
        platform,
        `text${suffix}`,
        platform + target.kind + suffix,
      );
      await fixture.emit(platform, `help${suffix}`, "/help");
    }
    await until(() => fixture.acks.includes(`help${suffix}`), 3000);
  };
  const verify = async (side: (typeof sides)[number], suffix: string) => {
    const { fixture, id, target } = side;
    await until(() => rows(id).length >= (suffix ? 10 : 5), 3000);
    expect(rows(id)).toHaveLength(suffix ? 10 : 5);
    for (const platform of platforms) {
      const [accountId, senderId] = fixture.ids[platform];
      const channelId = ids.get(accountId)!;
      const row = rows(id).find((r) =>
        r.text.endsWith(platform + target.kind + suffix),
      )!;
      expect(row.data.channel).toMatchObject({ channelId, senderId, platform });
      const { chat } = row.data.channel as { chat: string };
      const answer = `answer-${target.kind}${suffix}`;
      await channels.reply(target, { channelId, senderId, chat }, answer);
      const replies = fixture.sent.filter(
        (r) =>
          r.platform === platform &&
          (r.text.includes("/pending") || r.text.startsWith("answer-")),
      );
      expect(replies).toHaveLength(suffix ? 4 : 2);
      const recipient =
        platform === "matrix"
          ? "!one:example.org"
          : platform === "teams"
            ? "dm"
            : senderId;
      expect(replies.at(-2)?.text).toContain(platform + target.kind);
      expect(replies.slice(-2).map((r) => [r.text, r.recipient])).toEqual([
        [expect.stringContaining("/pending"), recipient],
        [answer, recipient],
      ]);
      if (["matrix", "teams", "whatsapp"].includes(platform))
        expect(replies.slice(-2).map((r) => r.ref)).toEqual([
          `help${suffix}`,
          `text${suffix}`,
        ]);
    }
  };
  for (const side of sides) await send(side, "");
  await channels.tick();
  for (const side of sides) await verify(side, "");
  const count = f.sent.length;
  for (const platform of platforms)
    await channels.setEnabled(ids.get(f.ids[platform][0])!, false);
  await until(() => !f.connected(), 3000);
  for (const platform of ["line", "whatsapp", "teams"] as const)
    expect(await f.emit(platform, "late", "/help")).toBe(404);
  await f.emit("matrix", "late", "/help");
  await send(sides[1], "-again");
  await channels.tick();
  await verify(sides[1], "-again");
  expect(rows(conversationId)).toHaveLength(5);
  expect(f.sent).toHaveLength(count);
  expect(channels.list().filter((r) => r.status === "connected")).toHaveLength(
    5,
  );
}, 30000);
