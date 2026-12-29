import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-workspace.tsx";
const origin = "http://example.invalid";
const storedKey = `eta.next.tiling.open:${origin}`;
const sizesKey = `eta.next.tiling.sizes:${origin}`;

/** The workspace with tiling on; `url` opens it at that web address. */
function openWorkspace(
  storage: Record<string, string> = {},
  url?: string,
  options: { reducedMotion?: boolean; platform?: "macos" } = {},
) {
  return open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    reducedMotion: options.reducedMotion ?? true,
    storage: { nextWorkspaceMode: "tiling", ...storage },
    ...(options.platform ? { platform: options.platform } : {}),
    ...(url
      ? {
          platform: "web" as const,
          modules: {
            nsh: { "UrlScheme.url": url, "UrlScheme.setUrl": () => {} },
          },
        }
      : {}),
  });
}

async function openTiling(
  storage: Record<string, string> = {},
  url?: string,
  options: { reducedMotion?: boolean; platform?: "macos" } = {},
) {
  const app = await openWorkspace(storage, url, options);
  await app.waitFor("id:next-tiling-workspace");
  return app;
}

type App = Awaited<ReturnType<typeof openTiling>>;

/** The strip's columns from left to right. */
function columns(app: App, ids: string[]): string[] {
  return ids
    .filter((id) => app.shows(`id:next-tiling-tile-${id}`))
    .sort(
      (a, b) =>
        app.layout(`id:next-tiling-tile-${a}`)!.x -
        app.layout(`id:next-tiling-tile-${b}`)!.x,
    );
}

/** A column's chat width and its whole width (a border of 1px each side, an open panel included). */
function widths(app: App, id: string) {
  return {
    chat: app.layout(`id:next-tiling-tile-${id} >> id:next-chat-canvas`)!.width,
    tile: app.layout(`id:next-tiling-tile-${id}`)!.width,
  };
}

const all = ["eta", "design", "notes", "ops", "captain-chat", "attic"];

test("tiling keeps the sidebar as it is and has no top bar", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  expect(app.shows("id:next-tiling-groups-bar")).toBe(false);
  expect(app.shows("id:next-tiling-new-group-btn")).toBe(false);
  expect(app.shows("id:next-nav-groups")).toBe(false);
  expect(app.shows("id:next-captain-card")).toBe(true);
  for (const id of ["eta", "design", "notes", "ops"]) {
    expect(app.shows(`id:next-conv-row-${id}`)).toBe(true);
  }
  expect(columns(app, all)).toEqual(["eta", "design"]);
  app.dispose();
});

test("a sidebar row opens its group as the last column, and an open one does not move", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-conv-row-ops");
  await app.waitFor("id:next-tiling-tile-ops");
  expect(columns(app, all)).toEqual(["eta", "design", "ops"]);
  expect(app.accessibility("id:next-conv-row-ops")!.selected).toBe(true);

  await app.press("id:next-conv-row-eta");
  expect(columns(app, all)).toEqual(["eta", "design", "ops"]);
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(true);
  expect(app.accessibility("id:next-conv-row-ops")!.selected).toBe(false);
  app.dispose();
});

test("the Captain card opens Captain as a column and the strip stays", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-captain-card");
  await app.waitFor("id:next-tiling-tile-captain-chat");
  expect(app.shows("id:next-tiling-workspace")).toBe(true);
  expect(columns(app, all)).toEqual(["eta", "design", "captain-chat"]);
  // Captain's column has the focus: no group row is marked.
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(false);
  expect(app.accessibility("id:next-conv-row-design")!.selected).toBe(false);

  // A group picked afterwards opens after Captain's column and takes the focus.
  await app.press("id:next-conv-row-notes");
  await app.waitFor("id:next-tiling-tile-notes");
  expect(columns(app, all)).toEqual(["eta", "design", "captain-chat", "notes"]);
  expect(app.accessibility("id:next-conv-row-notes")!.selected).toBe(true);
  app.dispose();
});

test("a column closes from its header, the focus moves left, and one group column stays", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-conv-row-notes");
  await app.waitFor("id:next-tiling-tile-notes");

  // With no mouse to hover with, the close button is always in view.
  await app.press("id:next-tiling-tile-notes >> id:next-chat-tile-close");
  expect(columns(app, all)).toEqual(["eta", "design"]);
  expect(app.accessibility("id:next-conv-row-design")!.selected).toBe(true);
  // Closing only closes the column: the group is still in the sidebar.
  expect(app.shows("id:next-conv-row-notes")).toBe(true);

  await app.press("id:next-tiling-tile-eta >> id:next-chat-tile-close");
  expect(columns(app, all)).toEqual(["design"]);
  expect(
    app.shows("id:next-tiling-tile-design >> id:next-chat-tile-close"),
  ).toBe(false);
  app.dispose();
});

test("Captain's column closes too, and the selected group keeps the focus", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-captain-card");
  await app.waitFor("id:next-tiling-tile-captain-chat");
  await app.press(
    "id:next-tiling-tile-captain-chat >> id:next-chat-tile-close",
  );
  expect(columns(app, all)).toEqual(["eta", "design"]);
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(true);
  app.dispose();
});

test("the open columns come back in their order after a reload", async () => {
  const first = await openTiling();
  await first.waitFor("id:next-tiling-tile-design");
  await first.press("id:next-conv-row-ops");
  await first.waitFor("id:next-tiling-tile-ops");
  await first.press("id:next-captain-card");
  await first.waitFor("id:next-tiling-tile-captain-chat");
  const kept = first.storage()[storedKey];
  expect(JSON.parse(kept ?? "[]")).toEqual([
    "eta",
    "design",
    "ops",
    "@captain",
  ]);
  first.dispose();

  const again = await openTiling({ [storedKey]: kept! });
  await again.waitFor("id:next-tiling-tile-captain-chat");
  expect(columns(again, all)).toEqual(["eta", "design", "ops", "captain-chat"]);
  again.dispose();
});

test("after a reload the strip scrolls to the focused column", async () => {
  const app = await openTiling(
    { [storedKey]: JSON.stringify(["eta", "design", "notes", "ops"]) },
    "http://example.invalid/?conversation=ops",
  );
  await app.waitFor("id:next-tiling-tile-ops");
  await app.wait(500);
  expect(columns(app, all)).toEqual(["eta", "design", "notes", "ops"]);
  expect(app.accessibility("id:next-conv-row-ops")!.selected).toBe(true);
  // The fourth column starts well past the strip's right edge.
  const strip = app.layout("id:next-tiling-strip")!;
  const focused = app.layout("id:next-tiling-tile-ops")!;
  expect(focused.x).toBeGreaterThanOrEqual(strip.x);
  expect(focused.x + focused.width).toBeLessThanOrEqual(strip.x + strip.width);
  app.dispose();
});

test("the Captain address opens the strip with Captain's column", async () => {
  const app = await openWorkspace({}, "http://example.invalid/captain");
  await app.waitFor("id:next-captain-card");
  await app.wait(300);
  expect(app.shows("id:next-tiling-workspace")).toBe(true);
  await app.waitFor("id:next-tiling-tile-captain-chat");
  expect(columns(app, all)).toEqual(["eta", "design", "captain-chat"]);
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(false);
  app.dispose();
});

test("scrolling to a column in the middle leaves none of the column before it in view", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-conv-row-notes");
  await app.waitFor("id:next-tiling-tile-notes");
  // A fourth column, so the strip has room to scroll the first one out entirely.
  await app.press("id:next-conv-row-ops");
  await app.waitFor("id:next-tiling-tile-ops");
  await app.wait(300);
  await app.press("id:next-conv-row-design");
  await app.wait(500);
  expect(columns(app, all)).toEqual(["eta", "design", "notes", "ops"]);
  const strip = app.layout("id:next-tiling-strip")!;
  const before = app.layout("id:next-tiling-tile-eta")!;
  const target = app.layout("id:next-tiling-tile-design")!;
  expect(before.x + before.width).toBeLessThanOrEqual(strip.x);
  expect(target.x).toBe(strip.x + 8);
  app.dispose();
});

test("a column's right panel stays closed until the reader opens it, and then stays as they left it", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  expect(widths(app, "eta")).toEqual({ chat: 560, tile: 562 });
  expect(app.shows("id:next-tiling-tile-eta >> id:next-right-sidebar")).toBe(
    false,
  );
  expect(app.shows("id:next-tiling-tile-design >> id:next-right-sidebar")).toBe(
    false,
  );

  // Picking a column does not open its panel.
  await app.press("id:next-conv-row-design");
  await app.wait(100);
  expect(app.shows("id:next-tiling-tile-design >> id:next-right-sidebar")).toBe(
    false,
  );

  // The reader opens eta's: its column grows by the panel, the chat keeps its width.
  await app.press("id:next-tiling-tile-eta >> id:next-chat-rail-toggle");
  await app.waitFor("id:next-tiling-tile-eta >> id:next-right-sidebar");
  await app.wait(100);
  expect(widths(app, "eta")).toEqual({ chat: 560, tile: 854 });
  expect(app.shows("id:next-tiling-tile-design >> id:next-right-sidebar")).toBe(
    false,
  );

  // It stays open when the focus moves, and closes when the reader closes it.
  await app.press("id:next-conv-row-design");
  await app.wait(100);
  expect(app.shows("id:next-tiling-tile-eta >> id:next-right-sidebar")).toBe(
    true,
  );
  await app.press("id:next-tiling-tile-eta >> id:next-chat-rail-toggle");
  await app.waitFor("id:next-tiling-tile-eta >> id:next-right-sidebar", {
    state: "gone",
  });
  expect(widths(app, "eta")).toEqual({ chat: 560, tile: 562 });
  app.dispose();
});

test("dragging a panel's edge moves it with the pointer: the chat gives way and the column keeps its width", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-tiling-tile-eta >> id:next-chat-rail-toggle");
  await app.waitFor("id:next-tiling-tile-eta >> id:next-right-sidebar");
  const handle = `id:next-tiling-tile-eta >> id:pane-handle-nextPanel`;
  const panel = `id:next-tiling-tile-eta >> id:next-right-sidebar`;
  expect(app.layout(panel)!.width).toBe(292);
  expect(app.layout(handle)!.x).toBe(app.layout(panel)!.x - 4);
  expect(app.accessibility(handle)).toMatchObject({
    role: "adjustable",
    label: "Resize panel",
  });

  // Left: wider, into the chat, so the edge stays under the pointer.
  await app.drag(handle, { x: -68 });
  await app.waitUntil(() => app.layout(panel)!.width === 360);
  expect(widths(app, "eta")).toEqual({ chat: 492, tile: 854 });
  expect(app.layout(handle)!.x).toBe(app.layout(panel)!.x - 4);
  expect(app.layout(panel)!.x).toBe(296 + 1 + 492);
  // The other column is not in it.
  expect(widths(app, "design")).toEqual({ chat: 560, tile: 562 });

  // Far left: the chat keeps those.
  await app.drag(handle, { x: -500 });
  await app.waitUntil(() => app.layout(panel)!.width === 492);
  expect(widths(app, "eta")).toEqual({ chat: 360, tile: 854 });

  // Right: narrower, and the chat takes the room back.
  await app.drag(handle, { x: 140 });
  await app.waitUntil(() => app.layout(panel)!.width === 352);
  expect(widths(app, "eta")).toEqual({ chat: 500, tile: 854 });
  // The device's own panel width is not the one that moved.
  expect(app.storage()["eta.next.panel.width"]).toBeUndefined();
  app.dispose();
});

test("the edge between two columns resizes the chat on its left, and the widths come back after a reload", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  const handle = "id:next-tiling-tile-resize-eta";
  // The last column has no edge on its right.
  expect(app.shows("id:next-tiling-tile-resize-design")).toBe(false);
  expect(app.accessibility(handle)).toMatchObject({
    role: "adjustable",
    label: "Resize column",
  });
  expect(app.layout(handle)!.x + app.layout(handle)!.width).toBe(
    app.layout("id:next-tiling-tile-eta")!.x +
      app.layout("id:next-tiling-tile-eta")!.width +
      4,
  );

  // Right: wider; the next column moves over by as much.
  const designX = app.layout("id:next-tiling-tile-design")!.x;
  await app.drag(handle, { x: 100 });
  await app.waitUntil(() => widths(app, "eta").chat === 660);
  expect(widths(app, "eta")).toEqual({ chat: 660, tile: 662 });
  expect(app.layout("id:next-tiling-tile-design")!.x).toBe(designX + 100);

  // Far left: no narrower than 360.
  await app.drag(handle, { x: -500 });
  await app.waitUntil(() => widths(app, "eta").chat === 360);
  expect(widths(app, "design")).toEqual({ chat: 560, tile: 562 });
  await app.drag(handle, { x: 200 });
  await app.waitUntil(() => widths(app, "eta").chat === 560);

  // The panel's share is kept beside the chat's, and both come back.
  await app.press("id:next-tiling-tile-eta >> id:next-chat-rail-toggle");
  await app.waitFor("id:next-tiling-tile-eta >> id:next-right-sidebar");
  await app.drag(`id:next-tiling-tile-eta >> id:pane-handle-nextPanel`, {
    x: -40,
  });
  await app.waitUntil(
    () =>
      app.layout(`id:next-tiling-tile-eta >> id:next-right-sidebar`)!.width ===
      332,
  );
  expect(widths(app, "eta")).toEqual({ chat: 520, tile: 854 });
  await app.wait(400);
  const kept = app.storage()[sizesKey];
  expect(JSON.parse(kept!)).toEqual({ eta: { chat: 520, panel: 332 } });
  app.dispose();

  const again = await openTiling({
    [sizesKey]: kept!,
    [storedKey]: '["eta", "design"]',
  });
  await again.waitFor("id:next-tiling-tile-design");
  await again.press("id:next-tiling-tile-eta >> id:next-chat-rail-toggle");
  await again.waitFor("id:next-tiling-tile-eta >> id:next-right-sidebar");
  await again.wait(200);
  expect(widths(again, "eta")).toEqual({ chat: 520, tile: 854 });
  expect(
    again.layout("id:next-tiling-tile-eta >> id:next-right-sidebar")!.width,
  ).toBe(332);
  expect(widths(again, "design")).toEqual({ chat: 560, tile: 562 });
  again.dispose();
});
