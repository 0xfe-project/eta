import { expect, open, test } from "nsh/test";
import { selectTriggerStyles } from "../src/components/model-select";
import { nextElevation, palette } from "../src/shared/theme";
import { control, opacity } from "../src/shared/tokens";

const fixture = "./fixtures/next-captain-model.tsx";

const tabs = ["members", "tasks", "artifacts", "files", "terminal"] as const;
const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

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

for (const scheme of ["light", "dark"] as const)
  test(`NextCaptainModelControls uses rounded Colorful card and NextSelect chrome in ${scheme}`, async () => {
    const pal = palette(scheme);
    const el = nextElevation(pal);
    const app = await open(fixture, {
      platform: "macos",
      width: 1280,
      height: 800,
      locale: "en-US",
      colorScheme: scheme,
      urlScheme: "eta://fixture/captain",
    });

    await app.waitFor("id:next-captain-model-summary");
    expect(
      app.viewStyle("id:next-captain-model-controls")?.backgroundColor,
    ).toBe(rgbaHex(el.card));
    expect(app.layout("id:next-captain-model-edit")?.height).toBe(control.sm);
    await app.hover("id:next-captain-model-edit");
    expect(app.viewStyle("id:next-captain-model-edit")?.backgroundColor).toBe(
      rgbaHex(pal.selected),
    );

    await app.press("id:next-captain-model-edit");
    await app.waitFor("id:next-captain-model-select");

    const modelStyle = app.viewStyle("id:next-captain-model-select");
    const thinkingStyle = app.viewStyle("id:next-captain-thinking-select");
    const saveStyle = app.viewStyle("id:next-captain-model-save");

    expect(modelStyle?.backgroundColor).toBe(rgbaHex(el.card));
    expect(thinkingStyle?.backgroundColor).toBe(rgbaHex(el.card));
    expect(saveStyle?.backgroundColor).toBe(rgbaHex(pal.button));
    expect(Math.abs((saveStyle?.opacity ?? 0) - opacity.disabled)).toBeLessThan(
      0.01,
    );

    expect(app.layout("id:next-captain-model-select")?.height).toBe(control.md);
    expect(app.layout("id:next-captain-thinking-select")?.height).toBe(
      control.md,
    );
    expect(app.layout("id:next-captain-model-cancel")?.height).toBe(control.md);
    expect(app.layout("id:next-captain-model-save")?.height).toBe(control.md);

    await app.hover("id:next-captain-model-select");
    expect(app.viewStyle("id:next-captain-model-select")?.backgroundColor).toBe(
      rgbaHex(el.cardHover),
    );

    await app.hover("id:next-captain-thinking-select");
    expect(
      app.viewStyle("id:next-captain-thinking-select")?.backgroundColor,
    ).toBe(rgbaHex(el.cardHover));
  });

for (const scheme of ["light", "dark"] as const)
  test(`Legacy CaptainModelControls preserves model and thinking-level trigger chrome (${scheme})`, async () => {
    const pal = palette(scheme);
    const app = await open(fixture, {
      platform: "macos",
      width: 1280,
      height: 800,
      locale: "en-US",
      colorScheme: scheme,
      urlScheme: "eta://fixture/legacy",
    });

    await app.waitFor("id:captain-model-controls");
    const modelTrigger = "id:captain-model-controls >> label:Model";
    const thinkingTrigger = "id:captain-model-controls >> label:Thinking level";

    expect(app.shows(modelTrigger)).toBe(true);
    expect(app.shows(thinkingTrigger)).toBe(true);

    const modelStyle = app.viewStyle(modelTrigger);
    const thinkingStyle = app.viewStyle(thinkingTrigger);

    expect(modelStyle?.backgroundColor).toBe(rgbaHex(pal.canvas));
    expect(thinkingStyle?.backgroundColor).toBe(rgbaHex(pal.canvas));
    expect(thinkingStyle?.backgroundColor).toBe(modelStyle?.backgroundColor);
    expect(thinkingStyle?.backgroundColor).not.toBe(rgbaHex(pal.surface));

    const triggerChrome = selectTriggerStyles(pal);
    expect(triggerChrome.style.height).toBe(control.md);
    expect(triggerChrome.style.backgroundColor).toBe(pal.canvas);
    expect(triggerChrome.style.backgroundColor).not.toBe(pal.surface);
    expect(triggerChrome.style.borderColor).toBe(pal.border);
    expect(triggerChrome.style.borderColor).not.toBe(pal.strong);
    expect(triggerChrome.hoverStyle.backgroundColor).toBe(pal.selected);
    expect(triggerChrome.hoverStyle.borderColor).toBe(pal.strong);

    expect(app.layout(modelTrigger)?.height).toBe(control.md);
    expect(app.layout(thinkingTrigger)?.height).toBe(control.md);

    await app.hover(modelTrigger);
    expect(app.viewStyle(modelTrigger)?.backgroundColor).toBe(
      rgbaHex(pal.selected),
    );

    await app.hover(thinkingTrigger);
    expect(app.viewStyle(thinkingTrigger)?.backgroundColor).toBe(
      rgbaHex(pal.selected),
    );
  });
