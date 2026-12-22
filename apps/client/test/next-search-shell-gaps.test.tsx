import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-search-shell-gaps.tsx";

test("Next palette: a clicked message hit lands on that message (#58 row 6)", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });
  await app.waitFor("id:next-chat-page");

  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.type("id:next-search-palette-input", "clickme");
  await app.waitFor("id:next-search-row-message:m5");
  await app.press("id:next-search-row-message:m5");
  await app.waitFor("id:next-search-palette", { state: "gone" });

  // The jump paged the history in around seq 5 and its row is on screen.
  await app.waitFor("text:history:5");
  await app.waitFor("text:Message five.");
});

test("Next palette: archived group and message rows carry the badge (#58 row 8)", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.type("id:next-search-palette-input", "Old group");
  await app.waitFor("id:next-search-row-group:arch");
  expect(app.shows("id:next-search-row-archived")).toBe(true);

  // A fresh palette: an archived message hit shows the badge in its meta row.
  await app.keyboard.press("escape");
  await app.waitFor("id:next-search-palette", { state: "gone" });
  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.press("id:next-search-chip-messages");
  await app.type("id:next-search-palette-input", "findme");
  await app.waitFor("id:next-search-row-message:m4");
  expect(app.texts()).toContain("已归档");
});

test("Next palette: indexing progress and the too-long note (#58 row 8)", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.press("id:next-search-chip-messages");
  await app.type("id:next-search-palette-input", "findme");
  await app.waitFor("id:next-search-note-indexing");
  // The note composes label and progress into one text row
  expect(app.texts()).toContain("更早的消息还在建立索引 · 3 / 9");

  // A fresh palette: past 200 code points the query is refused with the note.
  await app.keyboard.press("escape");
  await app.waitFor("id:next-search-palette", { state: "gone" });
  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.type("id:next-search-palette-input", "x".repeat(201));
  await app.waitFor("id:next-search-note-too-long");
});

test("Next palette: New group opens the create dialog (#58 row 7)", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.type("id:next-search-palette-input", "新建群组");
  await app.waitFor("id:next-search-row-action:new-group");
  await app.press("id:next-search-row-action:new-group");
  await app.waitFor("id:next-new-conversation-modal");
});

test("Next palette: New task carries the query as its title (#58 row 7)", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.type("id:next-search-palette-input", "zzquery");
  await app.waitFor("id:next-search-row-create-task");
  await app.press("id:next-search-row-create-task");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-tasks-new-modal");
  // The title arrived prefilled; enter an optional semantic branch and submit.
  await app.waitFor("id:next-create-branch");
  await app.type("id:next-create-branch", "feat/zzquery");
  await app.press("id:next-create-submit");
  await app.waitFor("text:created:zzquery:feat/zzquery");
});

test("Next palette: Escape removes the panel before the clock moves", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    clock: {},
  });
  await app.waitFor("id:next-chat-page");
  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  app.clock!.pause();

  await app.keyboard.press("escape");
  expect(app.shows("id:next-search-palette")).toBe(false);
});

test("Next palette: pressing ⌘K again removes the panel before the clock moves", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    clock: {},
  });
  await app.waitFor("id:next-chat-page");
  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  app.clock!.pause();

  await app.keyboard.press("mod+k");
  expect(app.shows("id:next-search-palette")).toBe(false);
});
