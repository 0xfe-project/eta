import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = () =>
  open("./fixtures/tasks-status-fold.tsx", {
    platform: "macos",
    width: 1600,
    height: 900,
    locale: "en-US",
    reducedMotion: true,
  });

const listByStatus = async (app: App) => {
  await app.press("label:List");
  await app.press("label:Group tasks by");
  await app.press("label:Status");
  await app.waitFor("label:In review 1");
};

test("pressing a board lane that always stands open leaves the list's groups open", async () => {
  const app = await start();
  // Nothing to press there: the press may find no target, never one that folds the group.
  await app.press("text:In review").catch(() => {});
  expect(app.shows("text:Check the contrast")).toBe(true);
  await listByStatus(app);
  expect(app.shows("text:Check the contrast")).toBe(true);
});

test("opening a folded board lane does not fold its group in the list", async () => {
  const app = await start();
  expect(app.shows("text:Later idea")).toBe(false);
  await app.press("label:Backlog");
  await app.waitFor("text:Later idea");
  await listByStatus(app);
  expect(app.shows("text:Later idea")).toBe(true);
});

test("folding a group in the list leaves the board's lanes as they are", async () => {
  const app = await start();
  await listByStatus(app);
  await app.press("label:Backlog 1");
  await app.waitUntil(() => !app.shows("text:Later idea"));
  await app.press("label:Board");
  await app.waitFor("text:Check the contrast");
  expect(app.shows("text:Later idea")).toBe(false);
});
