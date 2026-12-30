import { expect, open, test } from "nsh/test";
import { shortAgentModelLabel } from "../src/shared/agent-filters";
import { palette } from "../src/shared/theme";

const fixture = "./fixtures/agent-filters.tsx";

const centerY = (rect: { y: number; height: number }) =>
  rect.y + rect.height / 2;

test("shortAgentModelLabel trims provider paths while preserving colon-qualified names", () => {
  expect(shortAgentModelLabel("north:shared")).toBe("north:shared");
  expect(shortAgentModelLabel("south:shared")).toBe("south:shared");
  expect(
    shortAgentModelLabel(
      "openrouter:anthropic/claude-sonnet-2026-12-27-enterprise-preview-4.5",
    ),
  ).toBe("claude-sonnet-2026-12-27-enterprise-preview-4.5");
});

for (const mode of ["colorful", "minimalist"]) {
  test(`${mode}: single-row toolbar searches, filters by runtime and exact model, and conditionally clears`, async () => {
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
    const clear = "label:Clear filters";
    const editor = "text:Atlas Editor";
    const planner = "text:Atlas Planner";
    const runner = "text:Atlas Runner";
    const birch = "text:Birch Editor";
    const cedar = "text:Cedar Runner";

    await app.waitFor(cedar);
    expect(app.shows("text:Runtime")).toBe(true);
    expect(app.shows("text:Model")).toBe(true);
    expect(app.shows(clear)).toBe(false);

    const searchRect = app.layout(search)!;
    const runtimeRect = app.layout(runtime)!;
    const modelRect = app.layout(model)!;
    expect(
      Math.abs(centerY(searchRect) - centerY(runtimeRect)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(centerY(runtimeRect) - centerY(modelRect)),
    ).toBeLessThanOrEqual(1);

    await app.press(runtime);
    await app.press("label:Codex");
    await app.waitUntil(() => !app.shows(editor));
    expect(app.shows(runner)).toBe(true);
    expect(app.shows(cedar)).toBe(true);
    expect(app.shows(clear)).toBe(true);
    expect(app.shows("text:Runtime")).toBe(false);
    expect(app.shows("text:Codex")).toBe(true);
    await app.press(clear);
    await app.waitFor(editor);
    expect(app.shows(clear)).toBe(false);
    expect(app.shows("text:Runtime")).toBe(true);

    await app.press(model);
    await app.press("label:south:shared");
    await app.waitUntil(() => !app.shows(editor));
    expect(app.shows(planner)).toBe(true);
    expect(app.shows(runner)).toBe(false);
    expect(app.shows(clear)).toBe(true);
    expect(app.shows("text:Model")).toBe(false);
    expect(app.shows("text:south:shared")).toBe(true);
    await app.press(clear);
    await app.waitFor(cedar);
    expect(app.shows(clear)).toBe(false);

    await app.type(search, "  atLAS  ");
    await app.waitUntil(() => !app.shows(birch));
    expect(app.shows(clear)).toBe(true);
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
    await app.press(clear);
    await app.waitFor(birch);
    expect(app.shows(clear)).toBe(false);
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
    const search = "label:Search agent names";
    const runtime = "label:Filter by runtime";
    const model =
      mode === "colorful"
        ? "id:next-agent-filter-model"
        : "label:Filter by model";
    const prefix =
      "openrouter:anthropic/claude-sonnet-2026-12-27-enterprise-preview-4.";
    const shortPrefix = "claude-sonnet-2026-12-27-enterprise-preview-4.";
    const editor = "text:Cedar Editor";
    const planner = "text:Cedar Planner";

    await app.waitFor(editor);
    const searchRect = app.layout(search)!;
    const runtimeRect = app.layout(runtime)!;
    const modelRect = app.layout(model)!;
    expect(
      Math.abs(centerY(searchRect) - centerY(runtimeRect)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(centerY(runtimeRect) - centerY(modelRect)),
    ).toBeLessThanOrEqual(1);

    await app.press(model);
    await app.waitFor(`label:${prefix}5`);
    await app.waitFor(`label:${prefix}6`);
    expect(app.layout(`label:${prefix}6`)!.width).toBeGreaterThan(
      app.layout(model)!.width,
    );
    await app.press(`label:${prefix}5`);
    await app.waitUntil(() => !app.shows(planner));
    expect(app.shows(editor)).toBe(true);
    expect(app.shows(`text:${shortPrefix}5`)).toBe(true);

    await app.press(model);
    await app.press(`label:${prefix}6`);
    await app.waitFor(planner);
    expect(app.shows(editor)).toBe(false);
    expect(app.shows(`text:${shortPrefix}6`)).toBe(true);
  });

  test(`${mode}: the dark runtime menu matches the model menu`, async () => {
    const app = await open(fixture, {
      platform: "linux",
      width,
      height: 844,
      colorScheme: "dark",
      locale: "en-US",
      urlScheme: `eta://fixture/${mode}?longModels`,
    });
    const runtime = "label:Filter by runtime";
    const allRuntimes = "label:All runtimes";
    const allModels = "label:All models";
    const eta = "role:option[eta (built-in)]";

    await app.press(runtime);
    await app.waitFor(eta);
    const bounds = app.layout(allRuntimes)!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    const ink = `${palette("dark").ink}ff`;
    expect(app.spanStyle("text:All runtimes").color).toBe(ink);
    expect(app.spanStyle("text:eta (built-in)").color).toBe(ink);
    await app.press(eta);
    await app.press(runtime);
    await app.waitFor(eta);
    expect(app.accessibility(eta)?.selected).toBe(true);
    await app.press(allRuntimes);

    await app.press("label:Filter by model");
    await app.waitFor(allModels);
    expect(app.layout(allModels)!.width).toBe(bounds.width);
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
