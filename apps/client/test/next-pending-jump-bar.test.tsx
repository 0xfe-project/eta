import { expect, open, test } from "nsh/test";

test("the bar over a chat names an automation draft and a task draft each for what it is", async () => {
  const app = await open("./fixtures/next-pending-jump-bar.tsx", {
    width: 900,
    height: 200,
    locale: "en-US",
  });
  await app.waitFor("text:Morning digest");
  expect(app.shows("text:Automation Draft")).toBe(true);
  expect(app.shows("text:Task draft")).toBe(false);
  await app.press("id:next-pending-jump-next");
  await app.waitFor("text:Tidy the settings page");
  expect(app.shows("text:Task draft")).toBe(true);
});

test("on a narrow phone the pending item's title has a line above the buttons", async () => {
  const app = await open("./fixtures/next-pending-jump-bar.tsx", {
    width: 360,
    height: 200,
    locale: "en-US",
  });
  await app.waitFor("text:Morning digest");
  const title = app.layout("text:Morning digest")!;
  const previous = app.layout("id:next-pending-jump-prev")!;
  const jump = app.layout("id:next-pending-jump-btn")!;
  expect(title.width).toBeGreaterThan(80);
  expect(previous.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(jump.x + jump.width).toBeLessThanOrEqual(360);
});
