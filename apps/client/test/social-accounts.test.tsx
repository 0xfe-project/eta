import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// The accounts of chat platforms that write into a group, in its member list: one row for each
// sender on the list of each channel bound to it. The host is scripted (see
// fixtures/social-accounts.tsx).

const fixture = "./fixtures/social-accounts.tsx";

async function list(scenario = "bound") {
  return await open(fixture, {
    width: 400,
    height: 700,
    locale: "en-US",
    urlScheme: `eta://fixture/${scenario}`,
  });
}

const asked = (app: App) =>
  app.texts().filter((text) => text.startsWith("channels.senderAvatar"));

test("a group with channels lists each sender after the agents, and the member count stays the agents'", async () => {
  const app = await list();
  expect(app.shows("text:Social accounts")).toBe(true);
  expect(app.shows("id:social-account:42")).toBe(true);
  expect(app.shows("id:social-account:43")).toBe(true);
  expect(app.shows("id:social-account:ann@im.wechat")).toBe(true);
  expect(app.shows("id:social-account:99")).toBe(false);
  expect(app.shows("text:1 member")).toBe(true);
  expect(app.shows("text:Ada")).toBe(true);
});

test("a group with no channel has no accounts section", async () => {
  const app = await list("none");
  expect(app.shows("text:Social accounts")).toBe(false);
  expect(app.count("id:social-face:logo")).toBe(0);
  expect(app.shows("id:social-account:99")).toBe(false);
  expect(asked(app)).toEqual([]);
});

test("a sender who has written shows the name they gave, and one who has not shows the id", async () => {
  const app = await list();
  expect(app.shows("id:social-account:42 >> text:Ann Lee")).toBe(true);
  expect(app.shows("id:social-account:43 >> text:43")).toBe(true);
  expect(
    app.shows("id:social-account:ann@im.wechat >> text:ann@im.wechat"),
  ).toBe(true);
});

test("a Telegram sender with a picture shows it, the others show their platform's logo", async () => {
  const app = await list();
  await app.waitUntil(() => app.count("id:social-face:photo") === 1);
  expect(app.shows("id:social-account:42 >> id:social-face:photo")).toBe(true);
  expect(app.shows("id:social-account:43 >> id:social-face:logo")).toBe(true);
  expect(
    app.shows("id:social-account:ann@im.wechat >> id:social-face:logo"),
  ).toBe(true);
  expect(app.count("id:social-face:logo")).toBe(2);
});

test("the host is asked for Telegram senders' pictures by channel and sender id, and for no WeChat one", async () => {
  const app = await list();
  await app.waitUntil(() => asked(app).length === 2);
  expect(asked(app).sort()).toEqual([
    'channels.senderAvatar {"channelId":"c1","senderId":"42"}',
    'channels.senderAvatar {"channelId":"c1","senderId":"43"}',
  ]);
});

test("when the host cannot get a picture the logo stays and the sender is still listed", async () => {
  const app = await list("fail");
  await app.waitUntil(() => asked(app).length === 2);
  expect(app.count("id:social-face:photo")).toBe(0);
  expect(app.count("id:social-face:logo")).toBe(3);
  expect(app.shows("id:social-account:42 >> text:Ann Lee")).toBe(true);
});
