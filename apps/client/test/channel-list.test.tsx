import { expect, open, test } from "nsh/test";

// The channel list says which accounts eta cannot send to yet (a WeChat sender who has not written to
// the bot since eta started), by name, never by id. The host is scripted (see fixtures/channel-list.tsx).

const fixture = "./fixtures/channel-list.tsx";
const SIZE = { width: 700, height: 700, locale: "en-US" } as const;
const open_ = async (scenario: string) =>
  await open(fixture, { ...SIZE, urlScheme: `eta://fixture/${scenario}` });

test("a channel with accounts eta cannot send to yet lists them by name and says what to do", async () => {
  const app = await open_("unreachable");
  expect(
    app.shows(
      "text:Ann Home, WeChat account can't get pushed messages yet: they need to send the bot a message first",
    ),
  ).toBe(true);
});

test("the list never shows an account's id", async () => {
  const app = await open_("unreachable");
  for (const id of ["ann@im.wechat", "bo@im.wechat", "cy@im.wechat"])
    expect(app.texts().some((text) => text.includes(id))).toBe(false);
});

test("accounts with the same name are numbered", async () => {
  const app = await open_("twins");
  expect(
    app.shows(
      "text:WeChat account 1, WeChat account 2 can't get pushed messages yet: they need to send the bot a message first",
    ),
  ).toBe(true);
});

test("a channel whose accounts can all be reached has no such line", async () => {
  const app = await open_("reachable");
  expect(app.texts().some((text) => text.includes("pushed messages"))).toBe(
    false,
  );
  expect(app.shows("text:Home WeChat")).toBe(true);
});

test("a channel whose platform can always send has no such line", async () => {
  const app = await open_("unreachable");
  expect(app.count("text:Ops bot")).toBe(1);
  expect(
    app.texts().filter((text) => text.includes("pushed messages")),
  ).toHaveLength(1);
});

test("a missing plugin shows its ID and allows disable and delete, not editing", async () => {
  const app = await open_("missing");
  expect(app.shows("text:Plugin unavailable")).toBe(true);
  expect(app.texts().some((text) => text.includes("sample.office"))).toBe(true);
  await app.press("label:Enable Office bot");
  await app.waitFor('text:setEnabled {"channelId":"c1","enabled":false}');
  await app.press("label:Office bot");
  await app.waitFor("label:Delete");
  expect(app.shows("label:Edit")).toBe(false);
  await app.press("label:Delete");
  await app.press("label:Delete channel");
  await app.waitFor('text:remove {"channelId":"c1"}');
});
