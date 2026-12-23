import { expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;

async function show(scene: string) {
  const app = await open("./fixtures/tab-strips.tsx", {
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

const strips = [
  { scene: "underline", next: "right", previous: "left" },
  { scene: "sidebar", next: "down", previous: "up" },
  { scene: "segmented", next: "right", previous: "left" },
] as const;

for (const { scene, next, previous } of strips) {
  test(`${scene}: arrows select, skip disabled items and wrap`, async () => {
    const app = await show(scene);
    await intoStrip(app);
    await keys(app, next, next, next);
    expect(log(app)).toBe("log:c,d,a");
    await keys(app, previous, previous);
    expect(log(app)).toBe("log:c,d,a,d,c");
  });

  test(`${scene}: Home and End go to the first and last enabled items`, async () => {
    const app = await show(scene);
    await app.press("text:set c");
    await intoStrip(app);
    await keys(app, "end", "home");
    expect(log(app)).toBe("log:d,a");
  });

  test(`${scene}: has one Tab stop, on the selected item`, async () => {
    const app = await show(scene);
    await app.press("text:set c");
    await intoStrip(app);
    await keys(app, "enter", "tab", "enter");
    expect(log(app)).toBe("log:c,after");
  });

  test(`${scene}: the Tab stop follows a value changed from outside`, async () => {
    const app = await show(scene);
    await intoStrip(app);
    await keys(app, next);
    await app.press("text:set d");
    await intoStrip(app);
    await keys(app, "enter", "tab", "enter");
    expect(log(app)).toBe("log:c,d,after");
  });

  for (const value of ["b", "x"]) {
    test(`${scene}: stops on the first enabled item when the value is ${value}`, async () => {
      const app = await show(scene);
      await app.press(`text:set ${value}`);
      await intoStrip(app);
      await keys(app, "enter", "tab", "enter");
      expect(log(app)).toBe("log:a,after");
    });
  }

  test(`${scene}: exposes a tab list with selected and disabled tabs`, async () => {
    const app = await show(scene);
    expect(app.count("role:tablist")).toBe(1);
    expect(app.count("role:tab")).toBe(4);
    expect(app.accessibility("label:Alpha")?.selected).toBe(true);
    expect(app.accessibility("label:Alpha")?.disabled).toBe(false);
    expect(app.accessibility("label:Gamma")?.selected).toBe(false);
    expect(app.accessibility("label:Beta")?.disabled).toBe(true);
    await app.press("label:Gamma");
    expect(app.accessibility("label:Gamma")?.selected).toBe(true);
    expect(app.accessibility("label:Alpha")?.selected).toBe(false);
  });

  test(`${scene}: reports a press on the selected item and none on a disabled one`, async () => {
    const app = await show(scene);
    await app.press("label:Alpha");
    await app.press("label:Beta").catch(() => {});
    await app.press("label:Gamma");
    expect(log(app)).toBe("log:a,c");
  });
}

test("an empty string is a tab value like any other", async () => {
  const app = await show("blank");
  await intoStrip(app);
  await keys(app, "right", "right", "right", "left", "home", "end");
  expect(log(app)).toBe("log:c,d,(empty),d,(empty),d");
});
