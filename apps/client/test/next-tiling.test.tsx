import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-workspace.tsx";
const storedKey = "eta.next.tiling.open:http://example.invalid";

/** The workspace with tiling on; `url` opens it at that web address. */
function openWorkspace(storage: Record<string, string> = {}, url?: string) {
  return open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    reducedMotion: true,
    storage: { nextWorkspaceMode: "tiling", ...storage },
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

async function openTiling(storage: Record<string, string> = {}, url?: string) {
  const app = await openWorkspace(storage, url);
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
  await app.wait(300);
  // eta's panel closes once it loses the selection, so its width changes under the scroll.
  await app.press("id:next-conv-row-design");
  await app.wait(500);
  expect(columns(app, all)).toEqual(["eta", "design", "notes"]);
  const strip = app.layout("id:next-tiling-strip")!;
  const before = app.layout("id:next-tiling-tile-eta")!;
  const target = app.layout("id:next-tiling-tile-design")!;
  expect(before.x + before.width).toBeLessThanOrEqual(strip.x);
  expect(target.x).toBe(strip.x + 8);
  app.dispose();
});
