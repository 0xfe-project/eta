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

/** The strip's columns from left to right. Each is measured once: one on its way out may leave between two looks. */
function columns(app: App, ids: string[]): string[] {
  return ids
    .filter((id) => app.shows(`id:next-tiling-tile-${id}`))
    .flatMap((id) => {
      const box = app.layout(`id:next-tiling-tile-${id}`);
      return box ? [{ id, x: box.x }] : [];
    })
    .sort((a, b) => a.x - b.x)
    .map(({ id }) => id);
}

/** A column's chat width and its whole width (a border of 1px each side, an open panel included). */
function widths(app: App, id: string) {
  return {
    chat: app.layout(`id:next-tiling-tile-${id} >> id:next-chat-canvas`)!.width,
    tile: app.layout(`id:next-tiling-tile-${id}`)!.width,
  };
}

const all = ["eta", "design", "notes", "ops", "captain-chat", "attic"];

/** Closes a column from its menu: the close is the menu's last row. */
async function closeColumnFromMenu(app: App, tile: string) {
  await app.press(`id:next-tiling-tile-${tile} >> id:next-chat-tile-menu`);
  await app.waitFor(`id:next-chat-tile-close`);
  await app.press(`id:next-chat-tile-close`);
}

/** Presses the column menu's bridge on `node`: the column goes there. */
async function pressBridgeNode(app: App, node: number) {
  await app.press(`id:next-chat-tile-place-node-${node}`);
}

/**
 * Drags the bridge's handle from node `from` onto node `to`, with `of` columns on the deck, and
 * lets go there.
 */
async function dragBridgeHandle(
  app: App,
  from: number,
  to: number,
  of: number,
) {
  const deck = app.layout("id:next-chat-tile-place")!;
  // The handle's half at either end, the rest shared out between the nodes.
  const spacing = (deck.width - 16) / (of - 1);
  await app.drag("id:next-chat-tile-place-handle", {
    x: (to - from) * spacing,
  });
}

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

test("a column closes from its header, the focus moves left, and the last one closes too: an empty strip", async () => {
  // With its exit animation: the column leaves once it has faded.
  const app = await openTiling({}, undefined, { reducedMotion: false });
  const shown = (...ids: string[]) =>
    app.waitUntil(
      () => JSON.stringify(columns(app, all)) === JSON.stringify(ids),
      { timeout: 3000 },
    );
  await shown("eta", "design");
  await app.press("id:next-conv-row-notes");
  await app.waitFor("id:next-tiling-tile-notes");

  // With no mouse to hover with, the menu button is always in view; the close is its last row.
  await app.press("id:next-tiling-tile-notes >> id:next-chat-tile-menu");
  await app.waitFor("id:next-chat-tile-close");
  expect(app.accessibility("id:next-chat-tile-close")).toMatchObject({
    role: "menuitem",
    label: "Close tile",
  });
  // Above the close: the position bar, a segment per column.
  expect(app.shows("id:next-chat-tile-place-node-3")).toBe(true);
  expect(app.shows("id:next-chat-tile-place-node-4")).toBe(false);
  await app.press("id:next-chat-tile-close");
  await shown("eta", "design");
  expect(app.accessibility("id:next-conv-row-design")!.selected).toBe(true);
  // Closing only closes the column: the group is still in the sidebar.
  expect(app.shows("id:next-conv-row-notes")).toBe(true);

  await closeColumnFromMenu(app, "eta");
  await shown("design");
  // Alone, the column keeps its menu for the close alone (no bridge: nowhere to move).
  expect(
    app.shows("id:next-tiling-tile-design >> id:next-chat-tile-menu"),
  ).toBe(true);
  await app.press("id:next-tiling-tile-design >> id:next-chat-tile-menu");
  await app.waitFor("id:next-chat-tile-close");
  expect(app.shows("id:next-chat-tile-place")).toBe(false);
  await app.press("id:next-chat-tile-close");
  // The strip is empty: nothing is selected (no group row marked), nothing fills it back.
  await shown();
  expect(app.shows("id:next-tiling-workspace")).toBe(true);
  for (const id of ["eta", "design", "notes", "ops"]) {
    expect(app.accessibility(`id:next-conv-row-${id}`)!.selected).toBe(false);
  }
  await app.waitUntil(() => app.storage()[storedKey] === "[]");
  await app.wait(400);
  expect(columns(app, all)).toEqual([]);

  // A group picked opens its column, alone.
  await app.press("id:next-conv-row-ops");
  await app.waitFor("id:next-tiling-tile-ops");
  await shown("ops");
  expect(app.accessibility("id:next-conv-row-ops")!.selected).toBe(true);
  app.dispose();

  // After a reload the strip is empty still.
  const again = await openTiling({ [storedKey]: "[]" });
  await again.waitFor("id:next-tiling-workspace");
  await again.wait(500);
  expect(columns(again, all)).toEqual([]);
  expect(again.accessibility("id:next-conv-row-eta")!.selected).toBe(false);
  again.dispose();
});

test("Captain's column closes too, and the selected group keeps the focus", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-captain-card");
  await app.waitFor("id:next-tiling-tile-captain-chat");
  await closeColumnFromMenu(app, "captain-chat");
  expect(columns(app, all)).toEqual(["eta", "design"]);
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(true);
  app.dispose();
});

test("the last group column closes beside Captain's, which takes the focus and stays alone", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-captain-card");
  await app.waitFor("id:next-tiling-tile-captain-chat");
  await closeColumnFromMenu(app, "eta");
  await closeColumnFromMenu(app, "design");
  // Captain's column, all that is left: the focus is its, and no group is selected.
  expect(columns(app, all)).toEqual(["captain-chat"]);
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(false);
  expect(app.accessibility("id:next-conv-row-design")!.selected).toBe(false);
  // Alone, it keeps its menu for the close alone (no bridge: nowhere to move).
  expect(
    app.shows("id:next-tiling-tile-captain-chat >> id:next-chat-tile-menu"),
  ).toBe(true);
  await app.waitUntil(() => app.storage()[storedKey] === '["@captain"]');
  // A group picked afterwards opens after Captain's column and takes the focus.
  await app.press("id:next-conv-row-notes");
  await app.waitFor("id:next-tiling-tile-notes");
  expect(columns(app, all)).toEqual(["captain-chat", "notes"]);
  expect(app.accessibility("id:next-conv-row-notes")!.selected).toBe(true);
  app.dispose();

  // After a reload the strip is Captain's column alone still: nothing fills it back.
  const again = await openTiling({
    [storedKey]: '["@captain"]',
  });
  await again.waitFor("id:next-tiling-tile-captain-chat");
  await again.wait(300);
  expect(columns(again, all)).toEqual(["captain-chat"]);
  expect(again.accessibility("id:next-conv-row-eta")!.selected).toBe(false);
  // Captain's column closes from there too: the strip is empty, no Captain card marked.
  await closeColumnFromMenu(again, "captain-chat");
  expect(columns(again, all)).toEqual([]);
  expect(again.accessibility("id:next-conv-row-eta")!.selected).toBe(false);
  expect(again.accessibility("id:next-captain-card")!.selected).toBe(false);
  await again.waitUntil(() => again.storage()[storedKey] === "[]");
  // The Captain card opens Captain's column again.
  await again.press("id:next-captain-card");
  await again.waitFor("id:next-tiling-tile-captain-chat");
  expect(columns(again, all)).toEqual(["captain-chat"]);
  expect(again.accessibility("id:next-captain-card")!.selected).toBe(true);
  again.dispose();
});

test("Captain's column, alone, closes with its exit animation: the strip is empty, the card unmarked", async () => {
  // With its exit animation, Captain's column is still in the open list while it fades: that
  // must not read as picked again, nor bring the focus back to it.
  const app = await openTiling({}, undefined, { reducedMotion: false });
  const shown = (...ids: string[]) =>
    app.waitUntil(
      () => JSON.stringify(columns(app, all)) === JSON.stringify(ids),
      { timeout: 3000 },
    );
  await shown("eta", "design");
  await app.press("id:next-captain-card");
  await shown("eta", "design", "captain-chat");
  expect(app.accessibility("id:next-captain-card")!.selected).toBe(true);
  await closeColumnFromMenu(app, "eta");
  await shown("design", "captain-chat");
  await closeColumnFromMenu(app, "design");
  await shown("captain-chat");
  expect(app.accessibility("id:next-captain-card")!.selected).toBe(true);
  await closeColumnFromMenu(app, "captain-chat");
  await shown();
  expect(app.accessibility("id:next-captain-card")!.selected).toBe(false);
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(false);
  await app.waitUntil(() => app.storage()[storedKey] === "[]");
  await app.wait(300);
  expect(columns(app, all)).toEqual([]);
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

test("a column dragged by its title lands where it was let go, takes the focus, and the order is kept", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-conv-row-ops");
  await app.waitFor("id:next-tiling-tile-ops");
  expect(columns(app, all)).toEqual(["eta", "design", "ops"]);
  const title = "id:next-tiling-tile-eta >> id:next-chat-title-handle";

  // The first column carried past the second one's middle (570 points and a little more).
  await app.drag(title, { x: 600 });
  await app.waitUntil(() => columns(app, all)[0] === "design");
  expect(columns(app, all)).toEqual(["design", "eta", "ops"]);
  // Dragging it is pressing it: it has the focus.
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(true);
  // Not far enough to cross the next one: it stays where it landed.
  await app.drag(title, { x: 300 });
  await app.wait(100);
  expect(columns(app, all)).toEqual(["design", "eta", "ops"]);
  // Far enough: on to the end.
  await app.drag(title, { x: 600 });
  await app.waitUntil(() => columns(app, all)[2] === "eta");
  expect(columns(app, all)).toEqual(["design", "ops", "eta"]);
  // Past the last column there is nowhere to go, and neither is there before the first.
  await app.drag(title, { x: 5000 });
  await app.wait(100);
  expect(columns(app, all)).toEqual(["design", "ops", "eta"]);
  await app.drag(title, { x: -5000 });
  await app.waitUntil(() => columns(app, all)[0] === "eta");
  expect(columns(app, all)).toEqual(["eta", "design", "ops"]);
  await app.wait(400);
  const kept = app.storage()[storedKey];
  expect(JSON.parse(kept!)).toEqual(["eta", "design", "ops"]);

  // The order the reader left the strip in is the one it comes back in.
  await app.drag(title, { x: 600 });
  await app.waitUntil(() => columns(app, all)[0] === "design");
  await app.wait(400);
  const left = app.storage()[storedKey];
  app.dispose();
  const again = await openTiling({ [storedKey]: left! });
  await again.waitFor("id:next-tiling-tile-ops");
  expect(columns(again, all)).toEqual(["design", "eta", "ops"]);
  again.dispose();
});

test("a title pressed without moving focuses its column; one moved up or down does nothing", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(true);

  // Moved down: not a drag of the column, and not a press on it either.
  await app.drag("id:next-tiling-tile-design >> id:next-chat-title-handle", {
    y: 40,
  });
  await app.wait(100);
  expect(columns(app, all)).toEqual(["eta", "design"]);
  expect(app.accessibility("id:next-conv-row-design")!.selected).toBe(false);

  // Pressed: the column takes the focus, as the rest of it does.
  await app.press("id:next-tiling-tile-design >> id:next-chat-title-handle");
  expect(app.accessibility("id:next-conv-row-design")!.selected).toBe(true);
  expect(columns(app, all)).toEqual(["eta", "design"]);
  app.dispose();
});

test("Captain's column is dragged like any other, and its place is kept too", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-captain-card");
  await app.waitFor("id:next-tiling-tile-captain-chat");
  await app.press("id:next-conv-row-notes");
  await app.waitFor("id:next-tiling-tile-notes");
  expect(columns(app, all)).toEqual(["eta", "design", "captain-chat", "notes"]);

  await app.drag(
    "id:next-tiling-tile-captain-chat >> id:next-chat-title-handle",
    {
      x: 700,
    },
  );
  await app.waitUntil(() => columns(app, all)[3] === "captain-chat");
  expect(columns(app, all)).toEqual(["eta", "design", "notes", "captain-chat"]);
  // Carried all the way to the front.
  await app.drag(
    "id:next-tiling-tile-captain-chat >> id:next-chat-title-handle",
    {
      x: -5000,
    },
  );
  await app.waitUntil(() => columns(app, all)[0] === "captain-chat");
  expect(columns(app, all)).toEqual(["captain-chat", "eta", "design", "notes"]);
  await app.wait(400);
  const kept = app.storage()[storedKey];
  expect(JSON.parse(kept!)).toEqual(["@captain", "eta", "design", "notes"]);
  app.dispose();

  const again = await openTiling({ [storedKey]: kept! });
  await again.waitFor("id:next-tiling-tile-notes");
  expect(columns(again, all)).toEqual([
    "captain-chat",
    "eta",
    "design",
    "notes",
  ]);
  again.dispose();
});

test("the column menu's bridge moves a column to the node pressed, and its handle drags it, the way a drag lands", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-conv-row-ops");
  await app.waitFor("id:next-tiling-tile-ops");

  await app.press("id:next-tiling-tile-eta >> id:next-chat-tile-menu");
  await app.waitFor("id:next-chat-tile-place-handle");
  expect(app.texts()).toContain("TILE POSITION");
  expect(app.texts()).toContain("1 / 3");
  // A node a column along a deck inside a labeled control group, this column's node the handle:
  // an adjustable slider.
  expect(app.accessibility("id:next-chat-tile-place")).toMatchObject({
    role: "adjustable",
    label: "Position among the columns",
  });
  expect(app.shows("id:next-chat-tile-place-node-3")).toBe(true);
  expect(app.shows("id:next-chat-tile-place-node-4")).toBe(false);
  const deck = app.layout("id:next-chat-tile-place")!;
  // Each node owns a stretch of the deck (so the deck is as wide as ever, whatever presses land
  // on it): the first starts it, the last ends it, and the handle sits over the first.
  const cell = (node: number) =>
    app.layout(`id:next-chat-tile-place-node-${node}`)!;
  expect(cell(1).x).toBe(deck.x);
  expect(cell(2).x).toBe(cell(1).x + cell(1).width);
  expect(cell(3).x + cell(3).width).toBe(deck.x + deck.width);
  expect(app.layout("id:next-chat-tile-place-handle")!.x).toBe(deck.x);
  // The nodes are evenly spaced, the end ones where the handle rests (5 = half of what the
  // 16px handle has over a 6px node).
  const dot = (node: number) =>
    app.layout(`id:next-chat-tile-place-dot-${node}`)!;
  expect(dot(1).x).toBe(deck.x + 5);
  expect(dot(3).x + dot(3).width).toBe(deck.x + deck.width - 5);
  expect(dot(2).x - dot(1).x).toBe(dot(3).x - dot(2).x);

  // Its own node: a press is no move.
  await pressBridgeNode(app, 1);
  expect(columns(app, all)).toEqual(["eta", "design", "ops"]);

  // The handle dragged to the end: the column follows and lands there.
  await dragBridgeHandle(app, 1, 3, 3);
  await app.waitUntil(() => columns(app, all)[2] === "eta");
  expect(columns(app, all)).toEqual(["design", "ops", "eta"]);

  // The front, in one press on its node; the menu stays open, back under its column's button.
  await pressBridgeNode(app, 1);
  await app.waitUntil(() => columns(app, all)[0] === "eta");
  expect(columns(app, all)).toEqual(["eta", "design", "ops"]);
  const button = app.layout(
    "id:next-tiling-tile-eta >> id:next-chat-tile-menu",
  )!;
  const popover = app.layout("id:next-chat-tile-menu-popover")!;
  expect(popover.x + popover.width).toBe(button.x + button.width);
  // Right under it: the menu reads as the button's.
  expect(popover.y).toBe(button.y + button.height + 4);
  expect(app.shows("id:next-chat-tile-place-handle")).toBe(true);
  expect(app.accessibility("id:next-conv-row-eta")!.selected).toBe(true);

  // The end again, in one press.
  await pressBridgeNode(app, 3);
  await app.waitUntil(() => columns(app, all)[2] === "eta");
  expect(columns(app, all)).toEqual(["design", "ops", "eta"]);

  // The front again, where it stays.
  await pressBridgeNode(app, 1);
  await app.waitUntil(() => columns(app, all)[0] === "eta");
  await app.wait(400);
  expect(JSON.parse(app.storage()[storedKey]!)).toEqual([
    "eta",
    "design",
    "ops",
  ]);
  app.dispose();
});

test("a column moved from its menu lands in view: past an edge, the strip scrolls after it", async () => {
  const app = await openTiling({
    [storedKey]: JSON.stringify(["eta", "design", "notes", "ops"]),
  });
  await app.waitFor("id:next-tiling-tile-ops");
  await app.wait(500);
  // Four columns: the last starts past the strip's right edge.
  const strip = app.layout("id:next-tiling-strip")!;
  expect(app.layout("id:next-tiling-tile-ops")!.x).toBeGreaterThanOrEqual(
    strip.x + strip.width,
  );

  // To the end: the strip follows, and the menu stays on the moved column.
  await app.press("id:next-tiling-tile-eta >> id:next-chat-tile-menu");
  await app.waitFor("id:next-chat-tile-place-handle");
  await pressBridgeNode(app, 4);
  await app.waitUntil(() => columns(app, all)[3] === "eta");
  await app.wait(500);
  const moved = app.layout("id:next-tiling-tile-eta")!;
  expect(moved.x).toBeGreaterThanOrEqual(strip.x);
  expect(moved.x + moved.width).toBeLessThanOrEqual(strip.x + strip.width);
  expect(app.shows("id:next-chat-tile-place-handle")).toBe(true);

  // To the front again: it follows back.
  await pressBridgeNode(app, 1);
  await app.waitUntil(() => columns(app, all)[0] === "eta");
  await app.wait(500);
  const front = app.layout("id:next-tiling-tile-eta")!;
  expect(front.x).toBeGreaterThanOrEqual(strip.x);
  expect(front.x).toBeLessThan(strip.x + 16);
  app.dispose();
});

test("the column menu closes on a press anywhere else, and on Escape", async () => {
  const app = await openTiling();
  await app.waitFor("id:next-tiling-tile-design");
  await app.press("id:next-tiling-tile-eta >> id:next-chat-tile-menu");
  await app.waitFor("id:next-chat-tile-close");

  // A press on another column (not on a control): the menu goes.
  await app.press("id:next-tiling-tile-design >> id:next-chat-header");
  await app.waitFor("id:next-chat-tile-close", { state: "gone" });
  expect(
    app.accessibility("id:next-tiling-tile-eta >> id:next-chat-tile-menu")!
      .expanded,
  ).toBe(false);

  // Open again: the other column's menu button is outside this one, so it switches.
  await app.press("id:next-tiling-tile-eta >> id:next-chat-tile-menu");
  await app.waitFor("id:next-chat-tile-close");
  await app.press("id:next-tiling-tile-design >> id:next-chat-tile-menu");
  await app.waitFor("id:next-chat-tile-close");
  expect(
    app.accessibility("id:next-tiling-tile-eta >> id:next-chat-tile-menu")!
      .expanded,
  ).toBe(false);
  expect(
    app.accessibility("id:next-tiling-tile-design >> id:next-chat-tile-menu")!
      .expanded,
  ).toBe(true);

  // Escape closes it too.
  await app.keyboard.press("Escape");
  await app.waitFor("id:next-chat-tile-close", { state: "gone" });
  app.dispose();
});
