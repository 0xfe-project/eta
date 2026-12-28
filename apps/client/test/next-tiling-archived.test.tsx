import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-workspace.tsx";

async function openTiling() {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    platform: "web",
    locale: "en-US",
    reducedMotion: true,
    storage: { nextWorkspaceMode: "tiling-archived" },
  });
  await app.waitFor("id:next-tiling-tile-design");
  return app;
}

test("an archived group picked from the quick switcher gets a column with Unarchive, and a tab that closes it", async () => {
  const app = await openTiling();
  expect(app.shows("id:next-tiling-group-tab-attic")).toBe(false);
  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette-input");
  await app.type("id:next-search-palette-input", "Old site");
  await app.waitFor("id:next-search-row-group:attic");
  await app.press("id:next-search-row-group:attic");
  await app.waitFor("id:next-tiling-tile-attic");
  await app.waitFor(
    "id:next-tiling-tile-attic >> id:next-composer-blocked-action",
  );
  expect(app.shows("id:next-tiling-group-tab-attic")).toBe(true);

  await app.hover("id:next-tiling-group-tab-attic");
  await app.press("id:next-tiling-group-close-attic");
  await app.waitFor("id:next-tiling-tile-attic", { state: "gone" });
  // Still archived: once its column is closed it leaves the top bar too.
  expect(app.shows("id:next-tiling-group-tab-attic")).toBe(false);
  expect(app.shows("id:next-tiling-tile-eta")).toBe(true);
  app.dispose();
});

test("a live group archived while its column is open loses the column, also the selected one", async () => {
  const app = await openTiling();
  await app.press("id:next-tiling-group-tab-design");
  await app.press("id:test-archive-design");
  await app.waitFor("id:next-tiling-tile-design", { state: "gone" });
  expect(app.shows("id:next-tiling-group-tab-design")).toBe(false);
  expect(app.shows("id:next-tiling-tile-eta")).toBe(true);
  app.dispose();
});

test("an archived group's column, unarchived and then archived again while open, closes", async () => {
  const app = await openTiling();
  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette-input");
  await app.type("id:next-search-palette-input", "Old site");
  await app.waitFor("id:next-search-row-group:attic");
  await app.press("id:next-search-row-group:attic");
  await app.waitFor(
    "id:next-tiling-tile-attic >> id:next-composer-blocked-action",
  );

  // Unarchived elsewhere: the column stays, as a live group's, without the Archived bar.
  await app.host.send("tiling-archived", { id: "attic", archived: false });
  await app.waitFor(
    "id:next-tiling-tile-attic >> id:next-composer-blocked-action",
    { state: "gone" },
  );
  expect(app.shows("id:next-tiling-tile-attic")).toBe(true);

  // Archived again without the user picking it: its column closes like any live group's.
  await app.host.send("tiling-archived", { id: "attic", archived: true });
  await app.wait(300);
  expect(app.shows("id:next-tiling-tile-attic")).toBe(false);
  expect(app.shows("id:next-tiling-group-tab-attic")).toBe(false);
  expect(app.shows("id:next-tiling-tile-eta")).toBe(true);
  app.dispose();
});
