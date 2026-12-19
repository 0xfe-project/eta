import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/machines-access.tsx";

const machines = (ui: string, gated: boolean) =>
  open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: { ui, gated: gated ? "1" : "" },
  });

test("Minimalist: the token is hidden until shown", async () => {
  const app = await machines("", true);
  await app.waitFor("label:Show");
  expect(app.shows("text:first-token-aaaaaaaaaaaa")).toBe(false);
  await app.press("label:Show");
  await app.waitFor("text:first-token-aaaaaaaaaaaa");
});

test("Minimalist: regenerating asks first, then shows the new token", async () => {
  const app = await machines("", true);
  await app.waitFor("label:Regenerate");
  await app.press("label:Show");
  await app.press("label:Regenerate");
  await app.waitFor("text:Regenerate the access token?");
  expect(app.shows("text:first-token-aaaaaaaaaaaa")).toBe(true);
  await app.press("label:Regenerate >> nth=1");
  await app.waitFor("text:second-token-bbbbbbbbbbb");
});

test("Minimalist: a host only this computer reaches says it has no token", async () => {
  const app = await machines("", false);
  await app.waitFor(
    "text:Only this computer can connect, so there is no token.",
  );
  expect(app.shows("label:Regenerate")).toBe(false);
});

test("Colorful: the token is hidden until shown", async () => {
  const app = await machines("colorful", true);
  await app.waitFor("id:next-access-token-toggle");
  expect(app.shows("text:first-token-aaaaaaaaaaaa")).toBe(false);
  await app.press("id:next-access-token-toggle");
  await app.waitFor("text:first-token-aaaaaaaaaaaa");
});

test("Colorful: regenerating asks first, then shows the new token", async () => {
  const app = await machines("colorful", true);
  await app.waitFor("id:next-access-token-regenerate");
  await app.press("id:next-access-token-toggle");
  await app.press("id:next-access-token-regenerate");
  await app.waitFor("id:next-access-token-regenerate-modal");
  expect(app.shows("text:first-token-aaaaaaaaaaaa")).toBe(true);
  await app.press("id:next-access-token-regenerate-confirm");
  await app.waitFor("text:second-token-bbbbbbbbbbb");
});

test("Colorful: a host only this computer reaches says it has no token", async () => {
  const app = await machines("colorful", false);
  await app.waitFor(
    "text:Only this computer can connect, so there is no token.",
  );
  expect(app.shows("id:next-access-token-regenerate")).toBe(false);
});

test("Minimalist: turning LAN access on shows the LAN address and the token, off hides both", async () => {
  const app = await machines("", false);
  await app.waitFor(
    "text:Lets phones and computers on the same network connect, with the access token.",
  );
  await app.press("label:LAN access");
  await app.waitFor("text:http://192.168.1.42:8787");
  await app.waitFor("label:Regenerate");
  await app.press("label:LAN access");
  await app.waitFor(
    "text:Only this computer can connect, so there is no token.",
  );
  expect(app.shows("text:http://192.168.1.42:8787")).toBe(false);
});

test("Colorful: turning LAN access on shows the LAN address and the token, off hides both", async () => {
  const app = await machines("colorful", false);
  await app.waitFor("id:next-lan-access-toggle");
  await app.press("id:next-lan-access-toggle");
  await app.waitFor("text:http://192.168.1.42:8787");
  await app.waitFor("id:next-access-token-regenerate");
  await app.press("id:next-lan-access-toggle");
  await app.waitFor(
    "text:Only this computer can connect, so there is no token.",
  );
  expect(app.shows("text:http://192.168.1.42:8787")).toBe(false);
});
