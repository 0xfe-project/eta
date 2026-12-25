import { expect, open, test } from "nsh/test";
import { fontFamily, nextSansFont } from "../src/shared/theme";

const fixture = "./fixtures/next-select.tsx";

type TestApp = Awaited<ReturnType<typeof open>>;

async function start(storage: Record<string, string> = {}) {
  const app = await open(fixture, {
    platform: "linux",
    width: 800,
    height: 600,
    storage,
    clock: {},
  });
  await app.waitFor("id:pick");
  return app;
}

async function focusTrigger(app: TestApp) {
  await app.keyboard.press("tab");
  await app.keyboard.press("tab");
}

async function keys(app: TestApp, ...names: string[]) {
  for (const name of names) await app.keyboard.press(name);
}

const closed = (app: TestApp) =>
  app.waitUntil(() => !app.shows("id:pick-popup"));

for (const key of ["down", "up", "enter", "space"]) {
  test(`${key} on the trigger opens with focus on the chosen option`, async () => {
    const app = await start();
    await focusTrigger(app);
    await keys(app, key);
    await app.waitFor("id:pick-popup");

    await keys(app, "down", "enter");
    await closed(app);
    expect(app.shows("text:value: delta")).toBe(true);
    expect(app.shows("text:changes: delta")).toBe(true);
  });
}

test("choosing returns focus to the trigger and reopening lands on the new choice", async () => {
  const app = await start();
  await focusTrigger(app);
  await keys(app, "down", "down", "enter");
  await closed(app);

  await keys(app, "down");
  await app.waitFor("id:pick-popup");
  await keys(app, "down", "enter");
  await closed(app);
  expect(app.shows("text:changes: delta epsilon")).toBe(true);
});

test("Escape closes without choosing, returns focus, and reopening starts from the choice", async () => {
  const app = await start();
  await focusTrigger(app);
  await keys(app, "down", "down", "escape");
  await closed(app);
  expect(app.shows("text:changes: ")).toBe(true);

  await keys(app, "down");
  await app.waitFor("id:pick-popup");
  await keys(app, "down", "enter");
  await closed(app);
  expect(app.shows("text:changes: delta")).toBe(true);
});

test("arrows skip disabled options, and Home and End reach the ends", async () => {
  const app = await start();
  await focusTrigger(app);
  await keys(app, "down", "up", "enter");
  await closed(app);
  expect(app.shows("text:value: alpha")).toBe(true);

  await keys(app, "down", "down", "enter");
  await closed(app);
  expect(app.shows("text:value: gamma")).toBe(true);

  await keys(app, "down", "end", "enter");
  await closed(app);
  expect(app.shows("text:value: zeta")).toBe(true);

  await keys(app, "down", "home", "enter");
  await closed(app);
  expect(app.shows("text:value: alpha")).toBe(true);
});

test("typing a letter jumps to the matching option", async () => {
  const app = await start();
  await focusTrigger(app);
  await keys(app, "down", "e", "enter");
  await closed(app);
  expect(app.shows("text:value: epsilon")).toBe(true);
});

test("without a chosen option focus lands on the first enabled one", async () => {
  const app = await start({ initial: "", disabled: "alpha" });
  await focusTrigger(app);
  await keys(app, "down", "enter");
  await closed(app);
  expect(app.shows("text:changes: beta")).toBe(true);
});

test("arrow keys work after opening with a press", async () => {
  const app = await start();
  await app.press("id:pick");
  await app.waitFor("id:pick-popup");
  await keys(app, "down", "enter");
  await closed(app);
  expect(app.shows("text:changes: delta")).toBe(true);
});

test("pressing an option reports it once, the chosen one included", async () => {
  const app = await start();
  await app.press("id:pick");
  await app.press("label:Zeta");
  await closed(app);
  expect(app.shows("text:changes: zeta")).toBe(true);

  await app.press("id:pick");
  await app.press("id:pick-popup >> label:Zeta");
  await closed(app);
  expect(app.shows("text:changes: zeta zeta")).toBe(true);
});

for (const key of ["enter", "space"]) {
  test(`${key} on the chosen option reports it once`, async () => {
    const app = await start();
    await focusTrigger(app);
    await keys(app, "down", key);
    await closed(app);
    expect(app.shows("text:changes: gamma")).toBe(true);
  });
}

for (const inactive of ["disabled", "busy"]) {
  test(`a ${inactive} select opens neither by press nor by keys`, async () => {
    const app = await start({ inactive });
    await app.press("id:pick").catch(() => {});
    expect(app.shows("id:pick-popup")).toBe(false);
    await focusTrigger(app);
    await keys(app, "down", "enter", "space", "up");
    expect(app.shows("id:pick-popup")).toBe(false);
  });
}

test("in a dialog one Escape closes only the list", async () => {
  const app = await start({ dialog: "on" });
  await app.press("id:pick");
  await app.waitFor("id:pick-popup");

  await keys(app, "escape");
  await closed(app);
  await app.clock!.runFor(1000);
  expect(app.shows("text:dialog open")).toBe(true);

  await keys(app, "escape");
  await app.clock!.runFor(1000);
  await app.waitUntil(() => !app.shows("text:dialog open"));
});

test("arrows follow the order on screen after the options reorder while open", async () => {
  const app = await start();
  await app.press("label:Reorder soon");
  await app.press("id:pick");
  await app.waitFor("id:pick-popup");
  await app.clock!.runFor(1000);

  await keys(app, "down", "enter");
  await closed(app);
  expect(app.shows("text:changes: beta")).toBe(false);
  expect(app.shows("text:changes: alpha")).toBe(true);
});

test("a frozen order keeps arrows on the order shown while open", async () => {
  const app = await start({ freeze: "on" });
  await app.press("label:Reorder soon");
  await app.press("id:pick");
  await app.waitFor("id:pick-popup");
  await app.clock!.runFor(1000);

  await keys(app, "down", "enter");
  await closed(app);
  expect(app.shows("text:changes: delta")).toBe(true);
});

test("an empty string is an option like any other for the keyboard", async () => {
  const app = await start({ empty: "on", initial: "" });
  await focusTrigger(app);
  for (const [moves, changes] of [
    [["down"], "alpha"],
    [["home"], "alpha (empty)"],
    [["down", "g"], "alpha (empty) gamma"],
    [["end"], "alpha (empty) gamma zeta"],
  ] as const) {
    await keys(app, "down", ...moves, "enter");
    await closed(app);
    expect(app.shows(`text:changes: ${changes}`)).toBe(true);
  }
});

const inView = (app: TestApp, label: string) =>
  app.layout(`id:pick-popup >> label:${label}`)?.clipped === false;

test("opening and typing scroll the focused option into view", async () => {
  const app = await start({ extra: "60", initial: "row 50" });
  await focusTrigger(app);
  await keys(app, "down");
  await app.waitFor("id:pick-popup");
  await app.clock!.runFor(1000);
  expect(inView(app, "Row 50")).toBe(true);

  await keys(app, "z");
  await app.clock!.runFor(1000);
  expect(inView(app, "Zeta")).toBe(true);
});

test("a list that turns busy closes and stays closed afterwards", async () => {
  const app = await start();
  await app.press("label:Busy soon");
  await app.press("id:pick");
  await app.waitFor("id:pick-popup");

  await app.clock!.runFor(1000);
  await closed(app);
  await app.clock!.runFor(2000);
  expect(app.shows("id:pick-popup")).toBe(false);
});

test("an option pressed while the list is leaving reports nothing more", async () => {
  const app = await start();
  await app.press("id:pick");
  await app.press("label:Zeta");
  await app.press("id:pick-popup >> label:Delta").catch(() => {});
  await closed(app);
  expect(app.shows("text:changes: zeta")).toBe(true);
});

test("SetSelect applies per-option fontFamily to labels and trigger while keeping badges in sans", async () => {
  const app = await open(fixture, {
    platform: "linux",
    width: 800,
    height: 600,
    storage: { fonts: "on" },
    clock: {},
  });
  await app.waitFor("id:pick");
  const triggerHeightBefore = app.layout("id:pick")!.height;
  expect(app.spanStyle("id:pick >> text:Default").fontFamily).toBe(
    nextSansFont,
  );

  await app.press("id:pick");
  await app.waitFor("label:Serif Face");
  expect(app.spanStyle("label:Default >> text:Default").fontFamily).toBe(
    nextSansFont,
  );
  expect(app.spanStyle("label:Default >> text:System").fontFamily).toBe(
    nextSansFont,
  );
  expect(app.spanStyle("label:Serif Face >> text:Serif Face").fontFamily).toBe(
    fontFamily("Georgia", nextSansFont),
  );
  expect(app.spanStyle("label:Serif Face >> text:Editorial").fontFamily).toBe(
    nextSansFont,
  );
  expect(app.spanStyle("label:Mono Face >> text:Mono Face").fontFamily).toBe(
    fontFamily("Menlo", nextSansFont),
  );
  expect(
    Math.abs(
      app.layout("label:Default")!.height -
        app.layout("label:Serif Face")!.height,
    ),
  ).toBeLessThan(0.5);
  expect(
    Math.abs(
      app.layout("label:Serif Face")!.height -
        app.layout("label:Mono Face")!.height,
    ),
  ).toBeLessThan(0.5);

  await app.press("label:Mono Face");
  await app.waitFor("text:value: mono");
  await app.waitUntil(() => !app.shows("label:Serif Face"));
  expect(app.spanStyle("id:pick >> text:Mono Face").fontFamily).toBe(
    fontFamily("Menlo", nextSansFont),
  );
  expect(
    Math.abs(app.layout("id:pick")!.height - triggerHeightBefore),
  ).toBeLessThan(0.5);

  await app.press("id:pick");
  await app.waitFor("label:Default");
  await app.press("label:Default");
  await app.waitFor("text:value: default");
  await app.waitUntil(() => !app.shows("label:Serif Face"));
  expect(app.spanStyle("id:pick >> text:Default").fontFamily).toBe(
    nextSansFont,
  );
});
