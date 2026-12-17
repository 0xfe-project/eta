import { expect, open, test } from "nsh/test";
const fixture = "./fixtures/captain-context-menu.tsx";
const card = "label:Captain";
const item = "label:Clear context…";
const confirm = "label:Clear context";
const sent = 'conversations.resetContext:{"conversationId":"captain-chat"}';
async function ready(locale = "en-US") {
  const app = await open(fixture, {
    platform: "web",
    width: 800,
    height: 700,
    locale,
  });
  await app.waitFor(card);
  return app;
}

test("Captain offers only a reset, cancel leaves it untouched and confirm targets the private chat", async () => {
  const app = await ready();
  await app.rightClick(card);
  await app.waitFor(item);
  expect(app.shows("label:Archive…")).toBe(false);
  expect(app.shows("label:Rename…")).toBe(false);
  await app.press(item);
  await app.waitFor(confirm);
  expect(app.texts().join(" ")).toContain(
    "Chat history and long-term memory will be kept.",
  );
  await app.press("label:Cancel");
  await app.waitFor(confirm, { state: "gone" });
  expect(app.texts()).not.toContain(sent);
  await app.rightClick(card);
  await app.press(item);
  await app.press(confirm);
  await app.waitFor(`text:${sent}`);
  await app.waitFor("text:Captain’s context cleared");
});
test("an unsupported host cannot reset Captain", async () => {
  const app = await ready();
  await app.press("label:Toggle support");
  await app.rightClick(card);
  await app.waitFor(item);
  expect(app.enabled(item)).toBe(false);
});
test("a running reply blocks confirmation and a failed reset leaves the dialog open", async () => {
  const app = await ready();
  await app.press("label:Toggle working");
  await app.rightClick(card);
  await app.press(item);
  await app.waitFor("text:A reply is still running. Stop it first.");
  expect(app.enabled(confirm)).toBe(false);
  await app.press("label:Cancel");
  await app.press("label:Toggle working");
  await app.press("label:Toggle failure");
  await app.rightClick(card);
  await app.press(item);
  await app.press(confirm);
  await app.waitFor("text:reset failed");
  expect(app.enabled(confirm)).toBe(true);
  expect(app.texts()).not.toContain(sent);
});
test("collapsed rail can clear the Captain context in Chinese", async () => {
  const app = await ready("zh-CN");
  await app.press("label:Rail");
  await app.rightClick(card);
  await app.press("label:清理上下文…");
  await app.press("label:清理上下文");
  await app.waitFor(`text:${sent}`);
});
test("long press on the phone Captain tab opens its sheet", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 390,
    height: 844,
    locale: "en-US",
  });
  await app.waitFor("label:Phone");
  await app.press("label:Phone");
  await app.longPress(card);
  await app.waitFor(item);
  await app.press(item);
  await app.waitFor(confirm);
  await app.press(confirm);
  await app.waitFor(`text:${sent}`);
});
