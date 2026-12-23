import { expect, open, test } from "nsh/test";

const start = (width: number) =>
  open("./fixtures/new-task-project.tsx", {
    platform: "macos",
    width,
    height: 900,
    locale: "en-US",
    reducedMotion: true,
    storage: { ui: "colorful" },
  });

test("in a narrow window the header's buttons and status tabs stay inside the page", async () => {
  const app = await start(620);
  await app.waitFor("text:Design pass");
  const create = app.layout("id:next-tasks-create-btn")!;
  const display = app.layout("id:next-tasks-display-btn")!;
  const lastTab = app.layout("id:next-tasks-tab-blocked")!;
  expect(create.x + create.width).toBeLessThan(621);
  expect(display.x + display.width).toBeLessThan(create.x);
  expect(lastTab.x + lastTab.width).toBeLessThan(621);
});

test("on a narrow phone New stays inside the screen", async () => {
  const app = await start(360);
  await app.waitFor("text:Design pass");
  const create = app.layout("id:next-tasks-create-btn")!;
  expect(create.x + create.width).toBeLessThan(361);
});

test("in a wide window the status tabs share the header's line", async () => {
  const app = await start(1440);
  await app.waitFor("text:Design pass");
  const create = app.layout("id:next-tasks-create-btn")!;
  const lastTab = app.layout("id:next-tasks-tab-blocked")!;
  expect(lastTab.y).toBeLessThan(create.y + create.height);
});

test("a task that just moved shows its time on one line", async () => {
  const app = await start(1440);
  await app.waitFor("text:Just now");
  expect(app.layout("text:Just now")!.height).toBe(
    app.layout("text:#7")!.height,
  );
});

test("on a phone a task's title has the row's first line to itself", async () => {
  const app = await start(360);
  await app.waitFor("text:Just now");
  const number = app.layout("text:#7")!;
  const title = app.layout("text:Design pass")!;
  const time = app.layout("text:Just now")!;
  expect(time.height).toBe(number.height);
  expect(title.width).toBeGreaterThan(200);
  expect(time.y).toBeGreaterThanOrEqual(title.y + title.height);
});

test("on a narrow phone the new task's two choices are not cut short", async () => {
  const app = await start(360);
  await app.waitFor("text:Design pass");
  await app.press("id:next-tasks-create-btn");
  await app.waitFor("id:next-create-workspace-seg");
  const status = app.layout("id:next-create-status-seg")!;
  const workspace = app.layout("id:next-create-workspace-seg")!;
  expect(workspace.y).toBeGreaterThan(status.y + status.height);
});
