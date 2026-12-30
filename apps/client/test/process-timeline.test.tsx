import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/process-timeline.tsx";

async function next(app: App, times: number) {
  for (let at = 0; at < times; at += 1) await app.press("Next");
}

for (const width of [900, 390])
  test(`one agent's steps are written in the page and fold once over (${width}px)`, async () => {
    const app = await open(fixture, {
      width,
      height: 900,
      reducedMotion: true,
    });
    await next(app, 1);
    // The thought being written is open; there is no window around it.
    expect(app.shows("id:process-window")).toBe(false);
    expect(app.texts().some((text) => text.startsWith("A 401"))).toBe(true);

    await next(app, 6);
    // Over, the thought folds, and what it looked at reads as one step.
    expect(app.texts().some((text) => text.startsWith("A 401"))).toBe(false);
    expect(app.shows("Read 2 files · Searched once")).toBe(true);
    expect(app.shows("label:Read config.json")).toBe(false);

    await next(app, 1);
    // A change being made opens to its lines, but not before it lasts.
    expect(app.shows("Editing")).toBe(true);
    await app.wait(500);
    expect(app.texts().some((text) => text.startsWith("+const base"))).toBe(
      true,
    );

    await next(app, 6);
    expect(app.texts().some((text) => text.startsWith("+const base"))).toBe(
      false,
    );
    expect(app.shows("label:Ran bun test provider exit 1")).toBe(true);
    await app.press("label:Ran bun test provider exit 1");
    await app.waitFor("text:$ bun test provider");

    await next(app, 1);
    expect(app.shows("id:process-timeline")).toBe(false);
    expect(app.shows("id:reply-answer")).toBe(true);
    await app.press("label:Thinking process");
    // What the reader opened stays open.
    expect(app.shows("id:process-timeline")).toBe(true);
    await app.waitFor("text:$ bun test provider");
    await app.press("label:Read 2 files · Searched once");
    await app.waitFor("label:Read config.json");
    await app.press("label:Edited provider.ts");
    await app.press("label:View more");
    expect(app.shows("label:Ada process")).toBe(true);
  });

for (const scenario of ["held", "pair"])
  test(`a reply at work alone has its status in the page, not a window (${scenario})`, async () => {
    const app = await open("./fixtures/conversation-layout.tsx", {
      reducedMotion: true,
      width: 1440,
      height: 900,
      urlScheme: `eta://fixture/${scenario}`,
    });
    expect(app.count("id:process-status")).toBe(1);
    expect(app.shows("id:process-window")).toBe(false);
  });

for (const width of [1440, 390])
  test(`replies at work at once are a line each, and open one by one (${width}px)`, async () => {
    const app = await open("./fixtures/conversation-layout.tsx", {
      reducedMotion: true,
      width,
      height: 900,
      urlScheme: "eta://fixture/crowded",
    });
    expect(app.count("id:process-status")).toBe(3);
    expect(app.shows("id:process-timeline")).toBe(false);
    // Each says what its agent is on.
    expect(app.shows("Editing")).toBe(true);
    expect(app.shows("provider.ts")).toBe(true);
    expect(app.shows("bun test provider")).toBe(true);
    expect(app.count("Stop")).toBe(3);

    await app.press("label:Thinking process >> nth=0");
    expect(app.count("id:process-timeline")).toBe(1);
    expect(app.shows("label:Read 2 files")).toBe(true);
    await app.press("label:Thinking process >> nth=0");
    expect(app.shows("id:process-timeline")).toBe(false);
  });

test("a reply folded by the crowd stays folded once it is alone", async () => {
  const app = await open("./fixtures/conversation-layout.tsx", {
    reducedMotion: true,
    width: 1440,
    height: 900,
    urlScheme: "eta://fixture/crowded",
  });
  await app.press("Others finish");
  expect(app.count("id:process-status")).toBe(1);
  expect(app.shows("id:process-timeline")).toBe(false);
  expect(app.shows("provider.ts")).toBe(true);
});

test("the timeline follows the process detail setting", async () => {
  const app = await open(fixture, {
    width: 900,
    height: 900,
    reducedMotion: true,
  });
  await next(app, 7);
  const thought = () => app.texts().some((text) => text.startsWith("A 401"));
  expect(thought()).toBe(false);
  await app.press("Detailed");
  await app.waitUntil(thought);
  // Brief keeps its count row and words, as several replies at once do.
  await app.press("Brief");
  expect(app.shows("id:process-timeline")).toBe(false);
  expect(app.shows("id:process-window")).toBe(true);
});
