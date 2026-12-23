import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/member-compaction.tsx";
const options = {
  reducedMotion: true,
  width: 1440,
  height: 900,
  locale: "en-US",
} as const;
const compactCalls = (texts: string[]) =>
  texts.find((text) => text.startsWith("calls:")) ?? "";

test("a member's menu compacts its context, says it is compacting, and settles on what is left", async () => {
  const app = await open(fixture, options);
  expect(app.shows("label:Context 50% · 64,000 / 128,000 tokens")).toBe(true);

  await app.press("label:Actions for Ada");
  await app.waitFor("label:Compact context");
  expect(app.accessibility("label:Compact context")?.disabled).toBe(false);
  await app.press("label:Compact context");
  expect(compactCalls(app.texts())).toBe("calls:sessions.compact:s-ada");

  // While it runs: the status says so, and the ring keeps the reading it had, dimmed and swept.
  await app.waitFor("label:Compacting context, was 50%");
  expect(app.count("id:context-ring:compacting")).toBe(1);
  expect(app.texts()).toContain("compacting");

  // A second press while it runs is not a second compaction.
  await app.press("label:Actions for Ada");
  await app.waitFor("label:Compacting…");
  expect(app.accessibility("label:Compacting…")?.disabled).toBe(true);
  await app.keyboard.press("escape");

  await app.press("label:Compaction ends");
  await app.waitFor("label:Context 13% · 16,000 / 128,000 tokens");
  expect(app.count("id:context-ring:compacting")).toBe(0);
  expect(app.texts()).not.toContain("compacting");
  expect(app.texts()).toContain("Compacted Ada's context");
  expect(compactCalls(app.texts())).toBe("calls:sessions.compact:s-ada");
});

test("a compaction that fails says so", async () => {
  const app = await open(fixture, options);
  await app.press("label:Actions for Ada");
  await app.waitFor("label:Compact context");
  await app.press("label:Compact context");
  await app.waitFor("label:Compacting context, was 50%");
  await app.press("label:Compaction fails");
  await app.waitUntil(() =>
    app.texts().includes("Could not compact Ada's context"),
  );
  expect(app.texts()).toContain("the model is down");
  expect(app.count("id:context-ring:compacting")).toBe(0);
});

test("a compaction the host starts itself shows the same way", async () => {
  const app = await open(fixture, options);
  await app.press("label:Host compacts on its own");
  await app.waitFor("id:context-ring:compacting");
  expect(app.texts()).toContain("compacting");
});

test("a member whose runtime cannot compact has the item, not to be pressed", async () => {
  const app = await open(fixture, options);
  await app.press("label:Actions for Qi");
  await app.waitFor("label:Compact context");
  expect(app.accessibility("label:Compact context")?.disabled).toBe(true);
  expect(app.texts()).toContain("not supported");
});

test("in Chinese the item and the status are Chinese", async () => {
  const app = await open(fixture, {
    ...options,
    locale: "zh-CN",
  });
  await app.press("label:Ada 的操作");
  await app.waitFor("label:压缩上下文");
  await app.press("label:压缩上下文");
  await app.waitUntil(() => app.texts().includes("压缩中"));
});

test("with less motion asked for, the ring still says it is compacting", async () => {
  const app = await open(fixture, { ...options });
  await app.press("label:Host compacts on its own");
  await app.waitFor("label:Compacting context, was 50%");
  expect(app.count("id:context-ring:compacting")).toBe(1);
});
