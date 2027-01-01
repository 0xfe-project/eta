import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-workspace.tsx";
const origin = "http://example.invalid";
const storedKey = `eta.next.tiling.open:${origin}`;
const strip = "id:next-tiling-strip";
const list = "id:next-phone-chat-list";
const all = ["eta", "design", "notes", "ops", "captain-chat"];
const tile = (id: string) => `id:next-tiling-tile-${id}`;

/** The workspace on a phone: 360 is a foldable's outer screen, 390 a common phone. */
function openPhone(
  width: number,
  options: {
    open?: string[];
    tiling?: boolean;
    platform?: "ios" | "android" | "web";
    reducedMotion?: boolean;
  } = {},
) {
  return open(fixture, {
    width,
    height: 800,
    locale: "en-US",
    platform: options.platform ?? "android",
    reducedMotion: options.reducedMotion ?? true,
    storage: {
      ...(options.tiling === false ? {} : { nextWorkspaceMode: "tiling" }),
      ...(options.open ? { [storedKey]: JSON.stringify(options.open) } : {}),
    },
  });
}

type App = Awaited<ReturnType<typeof openPhone>>;

const shown = (app: App) => all.filter((id) => app.shows(tile(id)));
const kept = (app: App) =>
  JSON.parse(app.storage()[storedKey] ?? "null") as unknown;

/** Waits until column `id` is where a phone shows one: a gap in from the strip's edge, or at the strip's end. */
async function inView(app: App, id: string, width: number) {
  await app.waitUntil(() => {
    const box = app.layout(tile(id));
    return box !== null && box.x >= 0 && box.x + box.width <= width;
  });
}

for (const width of [360, 390]) {
  test(`a ${width}px phone opens a group in the strip, a column a screen, and swipes between them`, async () => {
    const app = await openPhone(width, { open: ["eta", "design", "notes"] });
    await app.waitFor(list);
    expect(app.shows(strip)).toBe(false);

    await app.press("id:next-phone-conv-eta");
    await app.waitFor(strip);
    await app.waitUntil(() => shown(app).length === 3);
    await inView(app, "eta", width);

    // A screen wide but for the gaps and the next column's edge, which shows.
    const first = app.layout(tile("eta"))!;
    const second = app.layout(tile("design"))!;
    expect(first.x).toBe(8);
    expect(first.width).toBe(width - 32);
    expect(second.x).toBe(width - 16);
    // No edge to drag and no title to drag: both would take the swipe.
    expect(app.shows("id:next-tiling-tile-resize-eta")).toBe(false);

    // Swiped to the next column: it has the focus, and its composer is the one in view.
    await app.scroll(strip, width - 24);
    await inView(app, "design", width);
    expect(app.layout(tile("design"))!.x).toBe(8);

    // Back is the list; the focused group is the one the strip comes back to.
    await app.press(`${tile("design")} >> id:next-chat-back-btn`);
    await app.waitFor(list);
    await app.waitFor(strip, { state: "gone" });
    expect(kept(app)).toEqual(["eta", "design", "notes"]);

    // A group not open yet joins at the end, in view.
    await app.press("id:next-phone-conv-ops");
    await app.waitFor(tile("ops"));
    await inView(app, "ops", width);
    await app.waitUntil(
      () => JSON.stringify(kept(app)) === '["eta","design","notes","ops"]',
    );
    app.dispose();
  });
}

test("the column swiped to takes the focus: closing it goes to the one on its left, and the last one closed goes back to the list", async () => {
  const app = await openPhone(360, { open: ["eta", "design"] });
  await app.press("id:next-phone-conv-eta");
  await app.waitUntil(() => shown(app).length === 2);
  await inView(app, "eta", 360);
  await app.scroll(strip, 400);
  await inView(app, "design", 360);

  await app.press(`${tile("design")} >> id:next-chat-tile-menu`);
  await app.waitFor("id:next-chat-tile-close");
  await app.press("id:next-chat-tile-close");
  await app.waitFor(tile("design"), { state: "gone" });
  await inView(app, "eta", 360);
  // Alone it has the whole width: there is nothing to swipe to.
  await app.waitUntil(() => app.layout(tile("eta"))!.width === 344);

  await app.press(`${tile("eta")} >> id:next-chat-tile-menu`);
  await app.waitFor("id:next-chat-tile-close");
  await app.press("id:next-chat-tile-close");
  await app.waitFor(list);
  await app.waitFor(strip, { state: "gone" });
  expect(kept(app)).toEqual([]);

  // A group picked from there opens its column again.
  await app.press("id:next-phone-conv-notes");
  await app.waitFor(tile("notes"));
  await app.waitUntil(() => JSON.stringify(shown(app)) === '["notes"]');
  app.dispose();
});

test("closing the first of several phone columns shows the one that takes its place", async () => {
  const app = await openPhone(360, {
    open: ["eta", "design", "notes"],
    reducedMotion: false,
  });
  await app.press("id:next-phone-conv-eta");
  await app.waitUntil(() => shown(app).length === 3);
  await inView(app, "eta", 360);
  await app.press(`${tile("eta")} >> id:next-chat-tile-menu`);
  await app.waitFor("id:next-chat-tile-close");
  await app.press("id:next-chat-tile-close");
  await app.waitFor(tile("eta"), { state: "gone" });
  await app.wait(500);
  expect(app.layout(tile("design"))!.x).toBe(8);
  expect(app.layout(tile("notes"))!.x).toBe(344);
  app.dispose();
});

test("closing a phone column in the middle shows the one that takes the focus, not the one that slides in", async () => {
  const app = await openPhone(360, { open: ["eta", "design", "notes"] });
  await app.press("id:next-phone-conv-design");
  await app.waitUntil(() => shown(app).length === 3);
  await inView(app, "design", 360);
  await app.press(`${tile("design")} >> id:next-chat-tile-menu`);
  await app.waitFor("id:next-chat-tile-close");
  await app.press("id:next-chat-tile-close");
  await app.waitFor(tile("design"), { state: "gone" });
  await app.wait(500);
  expect(app.layout(tile("eta"))!.x).toBe(8);
  app.dispose();
});

test("Captain opens as a phone column, and the menu moves a column with it in view", async () => {
  const app = await openPhone(360, { open: ["eta", "design"] });
  await app.press("id:next-phone-captain-card");
  await app.waitFor(tile("captain-chat"));
  await inView(app, "captain-chat", 360);
  await app.waitUntil(
    () => JSON.stringify(kept(app)) === '["eta","design","@captain"]',
  );

  await app.press(`${tile("captain-chat")} >> id:next-chat-tile-menu`);
  await app.waitFor("id:next-chat-tile-place-node-1");
  await app.press("id:next-chat-tile-place-node-1");
  await app.waitUntil(
    () => JSON.stringify(kept(app)) === '["@captain","eta","design"]',
  );
  await app.wait(500);
  expect(app.layout(tile("captain-chat"))!.x).toBe(8);
  app.dispose();
});

test("a phone loads the chats next to the one in view, and what is typed in one stays while another is read", async () => {
  const app = await openPhone(360, {
    open: ["eta", "design", "notes", "ops"],
  });
  const page = (id: string) => app.shows(`${tile(id)} >> id:next-chat-page`);
  await app.press("id:next-phone-conv-eta");
  await app.waitUntil(() => shown(app).length === 4);
  await inView(app, "eta", 360);
  expect([page("eta"), page("design"), page("notes")]).toEqual([
    true,
    true,
    false,
  ]);
  const composer = `${tile("eta")} >> id:next-composer-input`;
  await app.type(composer, "half a thought");
  await app.scroll(strip, 336);
  await app.waitUntil(() => page("notes"));
  await app.scroll(strip, 336);
  await app.waitUntil(() => page("ops"));
  // Two away now, and still there, with what was typed.
  expect(page("eta")).toBe(true);
  expect(app.value(composer)).toBe("half a thought");
  app.dispose();
});

test("a foldable opened and folded again stays on the column swiped to", async () => {
  const app = await openPhone(360, { open: ["eta", "design", "notes"] });
  await app.press("id:next-phone-conv-eta");
  await app.waitUntil(() => shown(app).length === 3);
  await inView(app, "eta", 360);
  await app.scroll(strip, 336);
  await inView(app, "design", 360);
  await app.wait(200);

  // The inner screen: the sidebar is back and marks the column that was in view.
  await app.setViewport(720, 800);
  await app.waitFor("id:next-conv-row-design");
  await app.waitFor(strip);
  expect(app.accessibility("id:next-conv-row-design")!.selected).toBe(true);
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(false);
  await app.waitUntil(() => app.layout(tile("design"))!.width > 360);

  await app.setViewport(360, 800);
  await app.waitFor("id:next-conv-row-design", { state: "gone" });
  await inView(app, "design", 360);
  expect(app.layout(tile("design"))!.x).toBe(8);
  expect(app.layout(tile("design"))!.width).toBe(328);
  app.dispose();
});

test("the system's back leaves the strip for the list", async () => {
  const app = await openPhone(360, { open: ["eta", "design"] });
  await app.press("id:next-phone-conv-design");
  await app.waitFor(strip);
  await inView(app, "design", 360);
  await app.back();
  await app.waitFor(strip, { state: "gone" });
  expect(app.shows(list)).toBe(true);
  app.dispose();
});

test("without Scrollable Tiling a phone keeps its chat page", async () => {
  const app = await openPhone(360, { tiling: false });
  await app.press("id:next-phone-conv-eta");
  await app.waitFor("id:next-chat-page");
  expect(app.shows("id:next-tiling-workspace")).toBe(false);
  await app.press("id:next-chat-back-btn");
  await app.waitFor(list);
  app.dispose();
});
