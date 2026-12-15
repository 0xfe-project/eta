import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/task-steps.tsx";
const longStep =
  "Compare the two sample documents, identify every material difference, and explain which differences affect the recommendation. Include the supporting passage from each document so the conclusion can be checked against the source text.";
const preview = `${longStep.slice(0, 120)}…`;

test("a long task step expands to its full text and collapses again", async () => {
  const app = await open(fixture, {
    width: 360,
    height: 600,
    platform: "macos",
    locale: "en-US",
  });
  const expand = `label:Expand full text · ${longStep}`;
  const collapse = `label:Collapse · ${longStep}`;
  await app.waitFor("text:Steps 1/2");

  expect(app.count(expand)).toBe(1);
  expect(app.accessibility(expand)).toMatchObject({
    role: "button",
    label: `Expand full text · ${longStep}`,
    expanded: false,
  });
  expect(app.texts()).toContain(preview);
  expect(app.texts()).not.toContain(longStep);
  expect(app.shows("text:No associated execution record.")).toBe(false);
  expect(
    app.count(`label:Expand full text · Summarize the recommendation.`),
  ).toBe(0);

  await app.press(expand);
  await app.waitFor(`text:${longStep}`);
  expect(app.accessibility(collapse)).toMatchObject({
    role: "button",
    label: `Collapse · ${longStep}`,
    expanded: true,
  });
  expect(app.texts()).toContain("No associated execution record.");

  await app.press(collapse);
  await app.waitFor(expand);
  expect(app.texts()).toContain(preview);
  expect(app.texts()).not.toContain(longStep);
  expect(app.shows("text:No associated execution record.")).toBe(false);
});

test("Chinese task steps name the expand control and missing execution record", async () => {
  const app = await open(fixture, {
    width: 360,
    height: 600,
    platform: "macos",
    locale: "zh-CN",
  });
  const expand = `label:展开全文 · ${longStep}`;
  await app.waitFor("text:步骤 1/2");
  expect(app.count(expand)).toBe(1);

  await app.press(expand);
  await app.waitFor("text:暂无关联执行记录");
  expect(app.count(`label:收起 · ${longStep}`)).toBe(1);
});
