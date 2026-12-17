import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-captain-model.tsx";

const tabs = ["members", "tasks", "artifacts", "files", "terminal"] as const;

test("Captain's colorful sidebar defaults to compact summary, expands on Edit, cancels cleanly, and returns to summary after Save", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: "eta://fixture/captain",
  });

  await app.waitFor("id:next-right-sidebar");
  await app.waitFor("id:next-captain-model-controls");
  await app.waitFor("id:next-captain-model-summary");
  expect(app.count("id:captain-model-controls")).toBe(0);
  expect(app.shows("id:next-captain-model-edit")).toBe(true);
  expect(app.shows("id:next-captain-model-summary >> text:Claude Sonnet")).toBe(
    true,
  );
  expect(
    app.shows("id:next-captain-model-summary >> text:Thinking level"),
  ).toBe(true);
  expect(app.shows("id:next-captain-model-effort >> text:high")).toBe(true);
  expect(app.count("id:next-captain-model-select")).toBe(0);
  expect(app.count("id:next-captain-thinking-select")).toBe(0);
  expect(app.count("id:next-captain-model-save")).toBe(0);
  for (const tab of tabs) expect(app.shows(`id:next-rtab-${tab}`)).toBe(true);

  // Open editor via Edit button -> Cancel discards draft and returns to compact summary
  await app.press("id:next-captain-model-edit");
  await app.waitFor("id:next-captain-model-select");
  expect(app.count("id:next-captain-model-summary")).toBe(0);
  expect(app.shows("id:next-captain-model-cancel")).toBe(true);
  expect(app.enabled("id:next-captain-model-save")).toBe(false);

  await app.press("id:next-captain-model-select");
  await app.waitFor("id:next-captain-model-select-popup");
  await app.press("id:next-captain-model-select-popup >> label:Tiny");
  await app.waitUntil(() => !app.shows("id:next-captain-model-select-popup"));
  await app.waitFor("id:next-captain-thinking-warning");
  expect(app.enabled("id:next-captain-model-save")).toBe(true);

  await app.press("id:next-captain-model-cancel");
  await app.waitFor("id:next-captain-model-summary");
  expect(app.count("id:next-captain-model-select")).toBe(0);
  expect(app.shows("id:next-captain-model-summary >> text:Claude Sonnet")).toBe(
    true,
  );
  expect(app.shows("id:next-captain-model-effort >> text:high")).toBe(true);

  // Reopen editor: draft & warning were discarded, Save is disabled again
  await app.press("id:next-captain-model-edit");
  await app.waitFor("id:next-captain-model-select");
  expect(app.count("id:next-captain-thinking-warning")).toBe(0);
  expect(app.enabled("id:next-captain-model-save")).toBe(false);

  // Change thinking level on current model and save -> collapses back to summary with new effort
  await app.press("id:next-captain-thinking-select");
  await app.waitFor("id:next-captain-thinking-select-popup");
  await app.press("id:next-captain-thinking-select-popup >> label:medium");
  await app.waitUntil(
    () => !app.shows("id:next-captain-thinking-select-popup"),
  );
  expect(app.enabled("id:next-captain-model-save")).toBe(true);

  await app.press("id:next-captain-model-save");
  await app.waitFor(
    "text:captain setModel model=llm:claude-sonnet thinkingLevel=medium",
  );
  await app.waitFor("id:next-captain-model-summary");
  expect(app.count("id:next-captain-model-select")).toBe(0);
  expect(app.shows("id:next-captain-model-summary >> text:Claude Sonnet")).toBe(
    true,
  );
  expect(app.shows("id:next-captain-model-effort >> text:medium")).toBe(true);

  // Reopen, switch to incompatible model Tiny, see warning, save -> collapses back with Tiny + Model default
  await app.press("id:next-captain-model-edit");
  await app.waitFor("id:next-captain-model-select");
  await app.press("id:next-captain-model-select");
  await app.waitFor("id:next-captain-model-select-popup");
  await app.press("id:next-captain-model-select-popup >> label:Tiny");
  await app.waitUntil(() => !app.shows("id:next-captain-model-select-popup"));

  await app.waitFor("id:next-captain-thinking-warning");
  expect(app.texts()).toContain(
    "The new model does not take medium; set back to the model's default.",
  );
  expect(
    app.shows("id:next-captain-thinking-select >> text:Model default"),
  ).toBe(true);
  expect(app.enabled("id:next-captain-model-save")).toBe(true);

  await app.press("id:next-captain-model-save");
  await app.waitFor("text:captain setModel model=llm:tiny thinkingLevel=null");
  await app.waitFor("id:next-captain-model-summary");
  expect(app.count("id:next-captain-model-select")).toBe(0);
  expect(app.shows("id:next-captain-model-summary >> text:Tiny")).toBe(true);
  expect(app.shows("id:next-captain-model-effort >> text:Model default")).toBe(
    true,
  );
});

test("Captain's conversation hides redundant members header and Captain card (en-US & zh-CN)", async () => {
  const appEn = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: "eta://fixture/captain",
  });

  await appEn.waitFor("id:next-captain-model-summary");
  expect(appEn.count("id:next-members-tab-header")).toBe(0);
  expect(appEn.count("id:next-members-tab-empty")).toBe(0);
  expect(appEn.count("id:next-member-captain-card")).toBe(0);
  expect(appEn.count("id:next-member-captain-open-btn")).toBe(0);
  expect(appEn.texts()).not.toContain("0 members");
  expect(appEn.texts()).not.toContain("Open ↗");

  const appZh = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    urlScheme: "eta://fixture/captain",
  });

  await appZh.waitFor("id:next-captain-model-summary");
  expect(appZh.texts()).toContain("Claude Sonnet");
  expect(appZh.texts()).toContain("思考档");
  expect(appZh.texts()).toContain("high");
  expect(appZh.texts()).toContain("编辑");
  expect(appZh.texts()).not.toContain("保存模型");
  expect(appZh.count("id:next-members-tab-header")).toBe(0);
  expect(appZh.count("id:next-member-captain-card")).toBe(0);
  expect(appZh.count("id:next-member-captain-open-btn")).toBe(0);
  expect(appZh.texts()).not.toContain("0 位成员");
  expect(appZh.texts()).not.toContain("打开 ↗");

  await appZh.press("id:next-captain-model-edit");
  await appZh.waitFor("id:next-captain-model-save");
  expect(appZh.texts()).toContain("Captain 模型");
  expect(appZh.texts()).toContain("思考档");
  expect(appZh.texts()).toContain("取消");
  expect(appZh.texts()).toContain("保存模型");
});

test("a group chat's colorful sidebar keeps member count header without Captain card or Captain model entry", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: "eta://fixture/group",
  });

  await app.waitFor("id:next-right-sidebar");
  expect(app.shows("text:Captain model")).toBe(false);
  expect(app.shows("text:CAPTAIN MODEL")).toBe(false);
  expect(app.count("id:next-captain-model-controls")).toBe(0);
  expect(app.count("id:captain-model-controls")).toBe(0);

  expect(app.count("id:next-members-tab-header")).toBe(1);
  expect(app.texts()).toContain("0 members");
  expect(app.shows("id:next-invite-member-btn")).toBe(true);
  expect(app.count("id:next-member-captain-card")).toBe(0);
  expect(app.count("id:next-member-captain-open-btn")).toBe(0);

  for (const tab of tabs) expect(app.shows(`id:next-rtab-${tab}`)).toBe(true);
});
