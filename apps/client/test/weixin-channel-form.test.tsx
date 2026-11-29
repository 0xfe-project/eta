import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// Adding a WeChat channel as a person goes through it: pick the platform, scan, enter the code
// WeChat asks for, and the form is filled in. The host is scripted (see
// fixtures/weixin-channel-form.tsx); its channels calls are listed on the page.

const fixture = "./fixtures/weixin-channel-form.tsx";
const SIZE = { width: 900, height: 900, locale: "en-US" } as const;

async function form(scenario = "happy") {
  return await open(fixture, {
    ...SIZE,
    urlScheme: `eta://fixture/${scenario}`,
  });
}

const calls = (app: App) =>
  app.texts().filter((text) => /^channels\.\w+/.test(text));
const called = (app: App, action: string) =>
  calls(app).filter((call) => call.startsWith(`channels.${action}`));

test("Telegram is the platform at first, with no scan and no gateway address", async () => {
  const app = await form();
  expect(app.accessibility("label:Telegram")?.checked).toBe("true");
  expect(app.shows("label:Scan to connect")).toBe(false);
  expect(app.shows("label:Gateway address")).toBe(false);
});

test("choosing WeChat offers the scan and the gateway address, and going back takes them away", async () => {
  const app = await form();
  await app.press("label:WeChat");
  expect(app.shows("label:Scan to connect")).toBe(true);
  expect(app.shows("label:Gateway address")).toBe(true);
  expect(app.shows("label:WeChat user id, for example abc123@im.wechat")).toBe(
    false,
  );
  await app.press("label:Telegram");
  expect(app.shows("label:Scan to connect")).toBe(false);
  expect(app.shows("label:Gateway address")).toBe(false);
});

test("a WeChat sender that is not an id ending in @im.wechat is refused", async () => {
  const app = await form();
  await app.press("label:WeChat");
  await app.type("label:Allowed senders", "12345");
  await app.press("label:Add");
  expect(app.shows("A WeChat user id ends in @im.wechat.")).toBe(true);
});

test("scanning shows the QR code, then the scan, the code, and fills the form in", async () => {
  const app = await form();
  await app.press("label:WeChat");
  await app.press("label:Scan to connect");
  await app.waitFor("label:WeChat login QR code");
  await app.waitFor("text:Scanned. Confirm on your phone.");
  await app.waitFor("label:Verification code");
  await app.type("label:Verification code", "000000");
  await app.press("label:Submit code");
  await app.waitFor("text:That code was not accepted. Try again.");
  await app.type("label:Verification code", "123456");
  await app.press("label:Submit code");
  await app.waitFor(
    "text:Connected. The token and gateway address are filled in below.",
  );
  expect(app.shows("label:WeChat login QR code")).toBe(false);
  expect(app.value("label:Gateway address")).toBe(
    "https://ilinkbot.weixin.qq.com",
  );
  expect(app.shows("ann@im.wechat")).toBe(true);
  const sent = called(app, "weixinLoginStatus").filter((call) =>
    call.includes("verifyCode"),
  );
  expect(sent.length).toBe(2);
  expect(app.value("label:Bot token")).toBe("bot-secret-token");
  // The token is in the field only: the host's calls on the page never carry it.
  expect(calls(app).some((call) => call.includes("bot-secret-token"))).toBe(
    false,
  );
});

test("an account that is bound already says so and offers to try again", async () => {
  const app = await form("binded");
  await app.press("label:WeChat");
  await app.press("label:Scan to connect");
  await app.waitFor(
    "text:This WeChat account is already bound, so no new token was issued. If you still have the earlier token, paste it below.",
  );
  expect(app.shows("label:Try again")).toBe(true);
  expect(app.shows("label:WeChat login QR code")).toBe(false);
});

test("cancelling the scan tells the host and takes the code away", async () => {
  const app = await form("hold");
  await app.press("label:WeChat");
  await app.press("label:Scan to connect");
  await app.waitFor("label:WeChat login QR code");
  await app.press("label:Cancel scan");
  await app.waitUntil(() => called(app, "weixinLoginCancel").length === 1);
  expect(app.shows("label:WeChat login QR code")).toBe(false);
  expect(app.shows("label:Scan to connect")).toBe(true);
  expect(called(app, "weixinLoginCancel")[0]).toContain("s1");
});
