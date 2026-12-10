import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-plugins-usage.tsx";

test("Next Plugins page switches Installed and Market, filters sources, and opens MarketPreviewModal", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Open More nav -> Plugins
  await app.press("label:更多");
  await app.waitFor("label:插件");
  await app.press("label:插件");
  await app.waitFor("id:next-plugins-page");

  // Installed scene shows state-grouped plugins and detail
  expect(app.texts()).toContain("需处理");
  expect(app.texts()).toContain("运行中");
  expect(app.texts()).toContain("github-mcp");
  expect(app.texts()).toContain("linear-sync");

  // Switch to Market scene
  await app.press("label:商城");
  await app.waitFor("id:next-plugins-market-scene");
  expect(app.texts()).toContain("Slack");
  expect(app.texts()).toContain("figma-mcp");

  // Filter by source eta-market
  await app.press("id:next-market-source:eta-market");
  expect(app.texts()).toContain("figma-mcp");
  expect(app.texts()).not.toContain("Slack");

  // Open MarketPreviewModal for figma-mcp
  await app.press("id:next-market-card:figma-mcp");
  await app.waitFor("id:next-market-preview-modal");
  await app.waitFor("text:FIGMA_API_KEY *");
  expect(app.texts()).toContain("figma-inspect");
  expect(app.texts()).toContain("Design Auditor");

  // Close modal
  await app.press("label:关闭");
});

test("Next Usage page renders subscriptions, KPI strip, Daily Trend Cost/Token toggle, and Leaderboards without provider dropdown", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Open More nav -> Usage
  await app.press("label:更多");
  await app.waitFor("label:用量");
  await app.press("label:用量");
  await app.waitFor("id:next-usage-page");

  // Subscriptions tray + KPI strip
  await app.waitFor("text:Claude Code");
  expect(app.texts()).toContain("Codex");
  expect(app.texts()).toContain("总费用");
  expect(app.texts()).toContain("$18.42");
  expect(app.texts()).toContain("USD / day");

  // No provider selector dropdown
  expect(app.texts()).not.toContain("全部提供商");

  // Toggle Daily Trend metric Cost -> Token
  await app.press("label:Token");
  await app.waitFor("text:Tokens / day");

  // Switch Leaderboard tab Models -> Routines
  await app.press("id:next-usage-page >> label:自动化");
  await app.waitFor("text:Nightly Audit");

  // Switch Range 7d -> 30d
  await app.press("label:近 30 天");
  await app.waitFor("text:$64.47");
});
