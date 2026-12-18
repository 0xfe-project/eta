import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/usage-model-prices.tsx";

async function openFixture(options: {
  ui: "next" | "legacy";
  locale?: string;
  allUnknown?: boolean;
}) {
  const params = new URLSearchParams({ ui: options.ui });
  if (options.allUnknown) params.set("allUnknown", "1");
  return await open(fixture, {
    width: 1440,
    height: 900,
    locale: options.locale ?? "en-US",
    platform: "web",
    modules: {
      nsh: {
        "UrlScheme.url": `https://eta.example/usage?${params.toString()}`,
        "UrlScheme.setUrl": () => {},
      },
    },
  });
}

test("Next UI estimates costs from models.dev and displays Unknown/未知 for unknown models", async () => {
  const app = await openFixture({ ui: "next", locale: "en-US" });
  await app.waitFor("text:my-custom-local-model");
  await app.waitFor("text:$6.30");

  expect(app.texts()).toContain("$6.30");
  expect(app.texts()).toContain("Unknown");
  expect(app.texts()).not.toContain("No usage in this window.");

  const appZh = await openFixture({ ui: "next", locale: "zh-CN" });
  await appZh.waitFor("text:my-custom-local-model");
  await appZh.waitFor("text:未知");
  expect(appZh.texts()).toContain("$6.30");
  expect(appZh.texts()).not.toContain("当前时间范围内暂无用量记录。");
});

test("Next UI displays Unknown/未知 instead of $0.00 when no models have known pricing", async () => {
  const app = await openFixture({
    ui: "next",
    locale: "en-US",
    allUnknown: true,
  });
  await app.waitFor("text:my-custom-local-model");
  await app.waitFor("text:Unknown");
  expect(app.texts()).not.toContain("$0.00");
});

test("Legacy UI estimates costs from models.dev and displays Unknown/未知 for unknown models", async () => {
  const app = await openFixture({ ui: "legacy", locale: "en-US" });
  await app.waitFor("text:my-custom-local-model");
  await app.waitFor("text:$6.30");

  expect(app.texts()).toContain("Est. cost");
  expect(app.texts()).toContain("$6.30");
  expect(app.texts()).toContain("Unknown");
  expect(app.texts()).not.toContain("$0.00");

  const appZh = await openFixture({ ui: "legacy", locale: "zh-CN" });
  await appZh.waitFor("text:my-custom-local-model");
  await appZh.waitFor("text:未知");
  expect(appZh.texts()).toContain("估算费用");
  expect(appZh.texts()).toContain("$6.30");
  expect(appZh.texts()).not.toContain("$0.00");
});

test("Legacy UI displays Unknown/未知 instead of $0.00 when no models have known pricing", async () => {
  const app = await openFixture({
    ui: "legacy",
    locale: "en-US",
    allUnknown: true,
  });
  await app.waitFor("text:my-custom-local-model");
  await app.waitFor("text:Unknown");
  expect(app.texts()).toContain("Est. cost");
  expect(app.texts()).not.toContain("$0.00");
});
