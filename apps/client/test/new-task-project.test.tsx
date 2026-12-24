import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = (storage: Record<string, string>) =>
  open("./fixtures/new-task-project.tsx", {
    platform: "macos",
    width: 1280,
    height: 900,
    locale: "en-US",
    reducedMotion: true,
    storage,
  });

const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";

test("colorful: a task made with only a title goes to the open conversation", async () => {
  const app = await start({ ui: "colorful" });
  await app.press("id:next-tasks-create-btn");
  await app.type("id:next-create-title", "Only a title");
  await app.press("id:next-create-submit");
  await app.waitUntil(() => line(app, "sent:") !== "sent: ");
  expect(line(app, "sent:")).toBe("sent: -/launch");
  expect(line(app, "refused:")).toBe("refused: ");
});

test("colorful: under a parent task the conversation is the parent's", async () => {
  const app = await start({ ui: "colorful" });
  await app.press("id:next-tasks-create-btn");
  await app.type("id:next-create-title", "A step");
  await app.press("id:next-create-parent-btn");
  await app.press("id:next-create-parent-list >> text:Design pass");
  await app.press("id:next-create-submit");
  await app.waitUntil(() => line(app, "sent:") !== "sent: ");
  expect(line(app, "sent:")).toBe("sent: parent/-");
});

for (const [ui, title, submit] of [
  ["colorful", "id:next-create-title", "id:next-create-submit"],
  ["minimalist", "label:Title", "label:Create"],
] as const) {
  test(`${ui}: a task with nowhere to work cannot be created, and the form says what is missing`, async () => {
    const app = await start({ ui, groups: "none" });
    if (ui === "colorful") await app.press("id:next-tasks-create-btn");
    await app.type(title, "Nowhere");
    expect(app.enabled(submit)).toBe(false);
    expect(app.shows("text:Pick a conversation or a parent task")).toBe(true);
  });
}
