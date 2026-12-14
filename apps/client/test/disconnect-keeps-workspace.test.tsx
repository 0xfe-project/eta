import { expect, open, test } from "nsh/test";

// A connection that drops — briefly, for long enough that the retries give up, through the app
// waking up or a Retry while the host is still away — leaves the groups and Captain (its name and
// avatar) where they were, says the connection is down, and refreshes them in place once the host
// answers. Only picking another host starts over empty (#748).

const fixture = "./fixtures/disconnect-keeps-workspace.tsx";

async function online() {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    clock: {},
  });
  await app.press("Greet");
  expect(app.shows("text:Groups: Website, GPU lab")).toBe(true);
  expect(app.shows("text:Captain: Skipper harbor")).toBe(true);
  return app;
}

function keepsSidebar(app: Awaited<ReturnType<typeof online>>) {
  expect(app.shows("text:Groups: Website, GPU lab")).toBe(true);
  expect(app.shows("text:Captain: Skipper harbor")).toBe(true);
}

test("a dropped connection keeps the groups and Captain", async () => {
  const app = await online();
  await app.press("Drop");
  await app.clock!.runFor(5_000);
  keepsSidebar(app);
});

test("retries that give up keep them, and say the connection is down", async () => {
  const app = await online();
  await app.press("Drop");
  await app.clock!.runFor(120_000);
  expect(app.shows("text:Paused yes")).toBe(true);
  expect(app.shows("text:Disconnected yes")).toBe(true);
  keepsSidebar(app);
});

test("waking up while the host is still away keeps them", async () => {
  const app = await online();
  await app.press("Drop");
  await app.clock!.runFor(120_000);
  await app.press("Wake");
  keepsSidebar(app);
  expect(app.shows("text:Disconnected yes")).toBe(true);
  // The attempts after waking fail too.
  for (let i = 0; i < 8; i++) {
    await app.press("Drop");
    await app.clock!.runFor(15_000);
  }
  keepsSidebar(app);
  expect(app.shows("text:Disconnected yes")).toBe(true);
});

test("Retry while the host is away keeps them", async () => {
  const app = await online();
  await app.press("Drop");
  await app.clock!.runFor(120_000);
  await app.press("Retry");
  await app.press("Drop");
  await app.clock!.runFor(1_000);
  keepsSidebar(app);
});

test("back online, they stay until the host's snapshot refreshes them in place", async () => {
  const app = await online();
  await app.press("Drop");
  await app.clock!.runFor(120_000);
  await app.press("Wake");
  await app.press("Hello only");
  keepsSidebar(app);
  expect(app.shows("text:Disconnected no")).toBe(true);
  await app.press("Renamed");
  expect(app.shows("text:Groups: Website v2, GPU lab")).toBe(true);
  expect(app.shows("text:Captain: Skipper harbor")).toBe(true);
});

test("picking another host starts clean", async () => {
  const app = await online();
  await app.press("Switch host");
  expect(app.shows("text:Groups: none")).toBe(true);
  expect(app.shows("text:Captain: none")).toBe(true);
});
