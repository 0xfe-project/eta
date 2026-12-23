import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-quote-desktop.tsx";

test("Next quote button inserts the selection into the composer when it collapses before pressStart", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    platform: "macos",
    width: 900,
    height: 700,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  expect(app.value("id:next-composer-input")).toBe("");

  await app.press("label:Select reply");
  await app.waitFor("id:next-quote-selection-btn");
  // Arming does not clear. The button is still mounted, and the press itself
  // empties the selection before pressStart.
  await app.press("label:Desktop order");
  expect(app.shows("id:next-quote-selection-btn")).toBe(true);
  await app.press("id:next-quote-selection-btn");
  await app.waitUntil(() =>
    (app.value("id:next-composer-input") ?? "").includes("Quoted reply line"),
  );
  expect(app.shows("text:phase:button-up")).toBe(true);
  await app.waitUntil(() => !app.shows("id:next-quote-selection-btn"));
});
