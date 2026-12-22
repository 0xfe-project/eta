import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/menu-keyboard.tsx";
const layouts = [
  ["popover", 1024],
  ["sheet", 390],
] as const;

type TestApp = Awaited<ReturnType<typeof open>>;

async function start(width: number, storage: Record<string, string> = {}) {
  const app = await open(fixture, {
    platform: "linux",
    width,
    height: 700,
    locale: "en-US",
    storage,
    clock: {},
  });
  await app.waitFor("label:Menu");
  return app;
}

async function keys(app: TestApp, ...names: string[]) {
  for (const name of names) await app.keyboard.press(name);
}

async function openByKeyboard(app: TestApp) {
  await keys(app, "tab", "enter");
  await app.waitFor("label:Alpha");
}

const closed = (app: TestApp) => app.waitUntil(() => !app.shows("label:Alpha"));

const logged = (app: TestApp) =>
  app.texts().find((text) => text.startsWith("log:")) ?? "";

for (const [layout, width] of layouts) {
  test(`${layout}: opening by keyboard focuses the checked row and arrows move from it`, async () => {
    const app = await start(width, { checked: "Gamma" });
    await openByKeyboard(app);
    await keys(app, "down", "enter");
    await closed(app);
    expect(logged(app)).toBe("log: open:true open:false select:Delta");
  });

  test(`${layout}: without a checked row the first enabled one is focused, and arrows skip disabled rows`, async () => {
    const app = await start(width);
    await openByKeyboard(app);
    await keys(app, "down", "enter");
    await closed(app);
    expect(logged(app)).toContain("select:Gamma");
  });

  test(`${layout}: Home, End and typing move between rows`, async () => {
    for (const [moves, chosen] of [
      [["end"], "Delta"],
      [["end", "home"], "Alpha"],
      [["g"], "Gamma"],
    ] as const) {
      const app = await start(width);
      await openByKeyboard(app);
      await keys(app, ...moves, "enter");
      await closed(app);
      expect(logged(app)).toContain(`select:${chosen}`);
    }
  });

  test(`${layout}: Escape closes and returns focus to the trigger`, async () => {
    const app = await start(width);
    await openByKeyboard(app);
    await keys(app, "escape");
    await closed(app);
    await keys(app, "enter");
    await app.waitFor("label:Alpha");
    expect(logged(app)).toBe("log: open:true open:false open:true");
  });

  test(`${layout}: opening with the pointer leaves focus where it was`, async () => {
    const app = await start(width);
    await app.press("label:Menu");
    await app.waitFor("label:Alpha");
    await keys(app, "enter");
    expect(logged(app)).toBe("log: open:true");
  });

  test(`${layout}: a row added while open takes its place on screen`, async () => {
    const app = await start(width);
    await app.press("label:Insert soon");
    await openByKeyboard(app);
    await app.clock!.runFor(1000);
    await app.waitFor("label:Early");
    await keys(app, "home", "enter");
    await closed(app);
    expect(logged(app)).toContain("select:Early");
  });

  test(`${layout}: becoming disabled closes it and leaves no layer behind`, async () => {
    const app = await start(width);
    await app.press("label:Lower");
    await app.press("label:Disable soon");
    await app.press("label:Menu");
    await app.waitFor("label:Alpha");
    await app.clock!.runFor(1000);
    await closed(app);
    expect(app.shows("text:layers: 1")).toBe(true);
    await keys(app, "escape");
    expect(app.shows("text:lower layer open")).toBe(false);

    await app.press("label:Enable");
    await app.clock!.runFor(1000);
    expect(app.shows("label:Alpha")).toBe(false);
    expect(logged(app)).toBe("log: open:true open:false");
  });

  test(`${layout}: opening by keyboard scrolls the checked row and a typed match into view`, async () => {
    const app = await start(width, { many: "60", checked: "Row 50" });
    await openByKeyboard(app);
    await app.clock!.runFor(1000);
    expect(app.layout("label:Row 50")?.clipped).toBe(false);

    await keys(app, "z");
    await app.clock!.runFor(1000);
    expect(app.layout("label:Zulu")?.clipped).toBe(false);
  });

  test(`${layout}: opening with the pointer does not scroll`, async () => {
    const app = await start(width, { many: "60", checked: "Row 50" });
    await app.press("label:Menu");
    await app.waitFor("label:Alpha");
    await app.clock!.runFor(1000);
    expect(app.layout("label:Alpha")?.clipped).toBe(false);
    expect(app.layout("label:Row 50")?.clipped).toBe(true);
  });

  test(`${layout}: a search panel keeps the focus off the rows`, async () => {
    const app = await start(width, { panel: "search" });
    await openByKeyboard(app);
    await keys(app, "enter");
    expect(logged(app)).not.toContain("select:");
  });

  test(`${layout}: Escape closes a dialog over the menu before the menu`, async () => {
    const app = await start(width);
    await app.press("label:Dialog soon");
    await app.press("label:Menu");
    await app.waitFor("label:Alpha");
    await app.clock!.runFor(1000);
    await app.waitFor("text:dialog open");

    await keys(app, "escape");
    await app.clock!.runFor(1000);
    await app.waitUntil(() => !app.shows("text:dialog open"));
    expect(app.shows("label:Alpha")).toBe(true);
  });
}

test("a menu of four hundred rows opens and takes End and Enter", async () => {
  const app = await start(1024, { many: "400" });
  await openByKeyboard(app);
  await keys(app, "end", "enter");
  await closed(app);
  expect(logged(app)).toContain("select:Zulu");
});

for (const host of ["menu", "panel"]) {
  test(`one Escape closes a phone menu and leaves the ${host} around it open`, async () => {
    const app = await start(390, { host });
    await app.press("label:Host");
    await app.waitFor("text:host body");
    for (let step = 0; step < 12; step++) {
      if (app.shows("text:on inner: true")) break;
      await keys(app, "tab");
    }
    await keys(app, "enter");
    await app.waitFor("label:Sub row");

    await keys(app, "escape");
    await app.waitUntil(() => !app.shows("label:Sub row"));
    await app.clock!.runFor(1000);
    expect(app.shows("text:host body")).toBe(true);
    expect(app.shows("text:inner: true false")).toBe(true);
  });
}
