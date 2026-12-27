import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/agent-filters.tsx";

for (const mode of ["colorful", "minimalist"]) {
  test(`${mode}: search, filter by runtime and exact model, and clear`, async () => {
    const app = await open(fixture, {
      platform: "linux",
      width: mode === "colorful" ? 960 : 390,
      height: 844,
      locale: "en-US",
      urlScheme: `eta://fixture/${mode}`,
    });
    const search = "label:Search agent names";
    const runtime = "label:Filter by runtime";
    const model = "label:Filter by model";
    const editor = "text:Atlas Editor";
    const planner = "text:Atlas Planner";
    const runner = "text:Atlas Runner";
    const birch = "text:Birch Editor";
    const cedar = "text:Cedar Runner";

    await app.waitFor(cedar);
    await app.press(runtime);
    await app.press("label:Codex");
    await app.waitUntil(() => !app.shows(editor));
    expect(app.shows(runner)).toBe(true);
    expect(app.shows(cedar)).toBe(true);
    await app.press("label:Clear filters");
    await app.waitFor(editor);

    await app.press(model);
    await app.press("label:south:shared");
    await app.waitUntil(() => !app.shows(editor));
    expect(app.shows(planner)).toBe(true);
    expect(app.shows(runner)).toBe(false);
    await app.press("label:Clear filters");
    await app.waitFor(cedar);

    await app.type(search, "  atLAS  ");
    await app.waitUntil(() => !app.shows(birch));
    expect(app.shows(editor)).toBe(true);
    expect(app.shows(planner)).toBe(true);
    expect(app.shows(runner)).toBe(true);
    expect(app.shows(cedar)).toBe(false);
    await app.press(runtime);
    await app.press("label:Codex");
    await app.waitUntil(() => !app.shows(planner));
    expect(app.shows(runner)).toBe(true);
    await app.press(model);
    await app.press("label:south:shared");
    await app.waitFor("text:No matching agents");
    expect(app.shows(runner)).toBe(false);
    expect(app.shows("text:No agents yet")).toBe(false);

    await app.press(model);
    await app.press("label:codex:shared");
    await app.waitFor(runner);
    expect(app.shows(planner)).toBe(false);
    await app.press("label:Clear filters");
    await app.waitFor(birch);
    for (const name of [editor, planner, runner, cedar]) {
      expect(app.shows(name)).toBe(true);
    }
  });
}

for (const [mode, width] of [
  ["colorful", 390],
  ["minimalist", 1280],
] as const) {
  test(`${mode}: the model filter distinguishes long IDs with the same prefix`, async () => {
    const app = await open(fixture, {
      platform: "linux",
      width,
      height: 844,
      locale: "en-US",
      urlScheme: `eta://fixture/${mode}?longModels`,
    });
    const model =
      mode === "colorful"
        ? "id:next-agent-filter-model"
        : "label:Filter by model";
    const prefix =
      "openrouter:anthropic/claude-sonnet-2026-12-27-enterprise-preview-4.";
    const editor = "text:Cedar Editor";
    const planner = "text:Cedar Planner";

    await app.waitFor(editor);
    await app.press(model);
    await app.waitFor(`label:${prefix}5`);
    await app.waitFor(`label:${prefix}6`);
    if (mode === "colorful") {
      expect(app.layout(`label:${prefix}6`)!.width).toBeGreaterThan(
        app.layout(model)!.width,
      );
    }
    await app.press(`label:${prefix}5`);
    await app.waitUntil(() => !app.shows(planner));
    expect(app.shows(editor)).toBe(true);

    await app.press(model);
    await app.press(`label:${prefix}6`);
    await app.waitFor(planner);
    expect(app.shows(editor)).toBe(false);
  });
}

test("an empty agent inventory keeps its original empty state", async () => {
  const app = await open(fixture, {
    locale: "zh-CN",
    urlScheme: "eta://fixture/empty",
  });
  await app.waitFor("text:还没有智能体");
  expect(app.shows("id:next-agents-new-btn")).toBe(true);
  expect(app.shows("id:next-agent-filter-search")).toBe(false);
});
