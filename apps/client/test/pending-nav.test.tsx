import { expect, open, test } from "nsh/test";

// The desktop sidebar and the tablet rail carry a Pending entry, with the number of questions
// waiting for the user, the way the phone tabs already do (#1315). The entry opens the pending
// page, and an answered inbox leaves no count on it. The Tasks entry's review count doubles as a
// control: the badge machinery itself must render in both states.

const fixture = "./fixtures/pending-nav.tsx";

async function start(width: number) {
  const app = await open(fixture, {
    width,
    height: 900,
    locale: "en-US",
    storage: { mode: "waiting" },
  });
  await app.waitFor("text:Website redesign");
  return app;
}

test("the desktop sidebar's Pending entry shows the number of waiting questions", async () => {
  const app = await start(1440);
  expect(app.shows("label:Tasks >> text:1")).toBe(true);
  expect(app.shows("label:Pending >> text:2")).toBe(true);
});

test("the Pending entry opens the pending page with the waiting questions", async () => {
  const app = await start(1440);
  await app.press("id:sidebar-nav-icon-pending");
  // The page's own count: both questions and the task in review, in its "All" filter.
  await app.waitFor("text:All 3");
  expect(app.shows("text:Questions 2")).toBe(true);
  expect(app.shows("text:Tasks to review 1")).toBe(true);
});

test("answering the questions clears the Pending count on the same page", async () => {
  const app = await start(1440);
  expect(app.shows("label:Pending >> text:2")).toBe(true);
  await app.press("label:Answer pending questions");
  await app.wait(100);
  expect(app.shows("label:Pending >> text:2")).toBe(false);
});

test("the tablet rail's Pending entry shows the same count", async () => {
  const app = await start(1000);
  expect(app.shows("label:Pending >> text:2")).toBe(true);
});
