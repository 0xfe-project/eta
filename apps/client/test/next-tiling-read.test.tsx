import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-workspace.tsx";
const storedKey = "eta.next.tiling.open:http://example.invalid";

test("a tiling column cut off at the strip's edge keeps its unread; one in view is read once it has stayed there", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    reducedMotion: true,
    storage: {
      nextWorkspaceMode: "tiling-read",
      [storedKey]: JSON.stringify(["eta", "design", "notes"]),
    },
  });
  await app.waitFor("id:next-tiling-tile-notes");
  const reads = () =>
    JSON.parse(app.storage().fixtureReads ?? "[]") as string[];

  // eta (selected, 2 unread) fills the left; Release notes (1 unread) runs past the strip's edge.
  const strip = app.layout("id:next-tiling-strip")!;
  const notes = app.layout("id:next-tiling-tile-notes")!;
  expect(notes.x + notes.width).toBeGreaterThan(strip.x + strip.width);
  await app.wait(1500);
  expect(reads()).toContain("eta");
  expect(reads()).not.toContain("notes");

  // Its sidebar row brings it into view; it counts only once it has stayed in view a moment.
  await app.press("id:next-conv-row-notes");
  await app.wait(300);
  expect(reads()).not.toContain("notes");
  await app.wait(1200);
  expect(reads()).toContain("notes");
  app.dispose();
});

test("a read column the strip has scrolled away from keeps a new reply unread until it is back in view", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    reducedMotion: true,
    storage: {
      nextWorkspaceMode: "tiling-read",
      [storedKey]: JSON.stringify(["eta", "design", "notes"]),
    },
  });
  await app.waitFor("id:next-tiling-tile-notes");
  const readsOf = (id: string) =>
    (JSON.parse(app.storage().fixtureReads ?? "[]") as string[]).filter(
      (read) => read === id,
    ).length;
  await app.wait(1500);
  expect(readsOf("eta")).toBe(1);

  // Release notes comes into view; eta, read a moment ago, is now scrolled past the strip's left edge.
  await app.press("id:next-conv-row-notes");
  await app.wait(500);
  await app.host.send("tiling-reply", "eta");
  await app.wait(1500);
  expect(readsOf("eta")).toBe(1);

  // Back in view, the reply is read.
  await app.press("id:next-conv-row-eta");
  await app.wait(1500);
  expect(readsOf("eta")).toBe(2);
  app.dispose();
});
