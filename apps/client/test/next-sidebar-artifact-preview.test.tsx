import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat.tsx";

test("opening an artifact from the narrow right sidebar closes the drawer and keeps the preview", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 412,
    height: 892,
    locale: "en-US",
    platform: "android",
  });

  await app.waitFor("id:next-phone-conv-conv-eta");
  await app.press("id:next-phone-conv-conv-eta");
  await app.waitFor("id:next-chat-rail-toggle");
  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-sheet");
  await app.press("id:next-rtab-artifacts");
  await app.waitFor("id:next-artifact-row-art-1");

  await app.press("id:next-artifact-row-art-1");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("id:next-right-sidebar-sheet", { state: "gone" });
  expect(app.shows("id:next-artifact-preview-modal")).toBe(true);

  await app.press("id:next-artifact-close-btn");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });
  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-sheet");
  await app.waitFor("id:next-artifact-row-art-1");
});

test("opening an artifact from a docked task detail closes the drawer and keeps the preview", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 412,
    height: 892,
    locale: "en-US",
    platform: "android",
  });

  await app.waitFor("id:next-phone-conv-conv-eta");
  await app.press("id:next-phone-conv-conv-eta");
  await app.waitFor("id:next-chat-rail-toggle");
  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-sheet");
  await app.press("id:next-rtab-tasks");
  await app.waitFor("id:next-task-row-task-817");
  await app.press("id:next-task-row-task-817");
  await app.waitFor("id:next-docked-task-detail");
  await app.waitFor("id:next-task-artifact-art-1");

  await app.press("id:next-task-artifact-art-1");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("id:next-right-sidebar-sheet", { state: "gone" });
  expect(app.shows("id:next-artifact-preview-modal")).toBe(true);

  await app.press("id:next-artifact-close-btn");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });
  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-docked-task-detail");
});
