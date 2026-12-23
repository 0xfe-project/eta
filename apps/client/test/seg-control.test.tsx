import { expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;

async function show(scene: string) {
  const app = await open("./fixtures/seg-control.tsx", {
    width: 800,
    height: 600,
    platform: "linux",
  });
  await app.press(`text:show ${scene}`);
  return app;
}

const log = (app: App) => app.texts().find((text) => text.startsWith("log:"));

async function keys(app: App, ...pressed: string[]) {
  for (const key of pressed) await app.keyboard.press(key);
}

async function intoStrip(app: App) {
  await keys(app, "tab", "tab");
}

test("seg control: arrows report numbers and skip disabled items", async () => {
  const app = await show("seg");
  await intoStrip(app);
  await keys(app, "right", "right", "left", "end", "home");
  expect(log(app)).toBe("log:number-3,number-1,number-3,number-1");
});

test("seg control: has one Tab stop, on the selected item", async () => {
  const app = await show("seg");
  await app.press("label:Three");
  await intoStrip(app);
  await keys(app, "enter", "tab", "enter");
  expect(log(app)).toBe("log:number-3,number-3,after");
});

test("seg control: the Tab stop follows a value changed from outside", async () => {
  const app = await show("seg");
  await intoStrip(app);
  await keys(app, "right");
  await app.press("text:set number 1");
  await intoStrip(app);
  await keys(app, "enter", "tab", "enter");
  expect(log(app)).toBe("log:number-3,number-1,after");
});

test("seg control: exposes selected and disabled tabs and re-reports a press", async () => {
  const app = await show("seg");
  expect(app.count("role:tablist")).toBe(1);
  expect(app.count("role:tab")).toBe(3);
  expect(app.accessibility("label:One")?.selected).toBe(true);
  expect(app.accessibility("label:Two")?.disabled).toBe(true);
  await app.press("label:One");
  expect(log(app)).toBe("log:number-1");
});

test("seg control: a disabled group takes no focus and no presses", async () => {
  const app = await show("seg-off");
  for (const label of ["One", "Three"]) {
    expect(app.accessibility(`label:${label}`)?.disabled).toBe(true);
    await app.press(`label:${label}`).catch(() => {});
  }
  await intoStrip(app);
  await keys(app, "enter");
  expect(log(app)).toBe("log:after");
});
