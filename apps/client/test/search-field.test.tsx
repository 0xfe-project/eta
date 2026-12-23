import { expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;

async function show(scene: string) {
  const app = await open("./fixtures/search-field.tsx", {
    width: 800,
    height: 600,
    platform: "linux",
  });
  await app.press(`text:show ${scene}`);
  return app;
}

const line = (app: App, name: "log" | "value") =>
  app.texts().find((text) => text.startsWith(`${name}:`));

test("search field: typing reports each new value once", async () => {
  const app = await show("plain");
  await app.type("label:Find", "ab");
  expect(line(app, "value")).toBe("value:ab");
  expect(line(app, "log")).toBe("log:change:a,change:ab");
});

test("search field: each Enter submits once without reporting the value again", async () => {
  const app = await show("plain");
  await app.type("label:Find", "a");
  await app.submit("label:Find");
  await app.keyboard.press("enter");
  expect(line(app, "log")).toBe("log:change:a,submit,submit");
});

test("search field: clear appears only with text, empties it and refocuses the input", async () => {
  const app = await show("plain");
  expect(app.count("label:Close")).toBe(0);
  await app.type("label:Find", "a");
  expect(app.count("label:Close")).toBe(1);
  await app.press("label:Close");
  expect(line(app, "value")).toBe("value:");
  expect(line(app, "log")).toBe("log:change:a,change:");
  expect(app.count("label:Close")).toBe(0);
  await app.keyboard.press("enter");
  expect(line(app, "log")).toBe("log:change:a,change:,submit");
});

test("search field: clearable={false} never shows a clear button", async () => {
  const app = await show("locked");
  await app.type("label:Find", "a");
  expect(line(app, "value")).toBe("value:a");
  expect(app.count("label:Close")).toBe(0);
});

test("search field: without a submit handler Enter leaves the input", async () => {
  const app = await show("no-submit");
  await app.type("label:Find", "a");
  await app.keyboard.press("enter");
  await app.keyboard.press("b");
  expect(line(app, "value")).toBe("value:a");
});
