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

  // Installed scene shows state-grouped plugins, typed config, MCP server test, and connected Composio
  expect(app.texts()).toContain("需处理");
  expect(app.texts()).toContain("运行中");
  expect(app.texts()).toContain("github-mcp");
  expect(app.texts()).toContain("linear-sync");

  // Select github-mcp and verify typed config (boolean, number, select) + save
  await app.press("id:next-plugin-item:github-mcp");
  await app.waitFor("id:next-plugin-bool:AUTO_LABEL");
  await app.press("id:next-plugin-bool:AUTO_LABEL");
  await app.press("id:next-plugin-select:REVIEW_STYLE:thorough");
  await app.press("id:next-plugin-save-config:github-mcp");
  await app.waitFor("text:已保存");

  // Run MCP Server Test Connection and verify discovered tools
  await app.press("id:next-plugin-server-test:github");
  await app.waitFor("id:next-plugin-server-result:github");
  expect(app.texts()).toContain("list_pull_requests");

  // Open Remove confirmation modal and cancel
  await app.press("id:next-plugin-remove:github-mcp");
  await app.waitFor("id:next-plugin-remove-modal");
  await app.press("label:取消");

  // Open Add from Git modal and close
  await app.press("id:next-plugins-add-git-btn");
  await app.waitFor("id:next-add-plugin-modal");
  await app.press("label:取消");

  // Select connected Composio toolkit in Installed list
  await app.waitFor("id:next-composio-item:slack");
  await app.press("id:next-composio-item:slack");
  await app.waitFor("id:next-composio-detail:slack");
  expect(app.texts()).toContain("Composio · @composio/slack");

  // Switch to Market scene
  await app.press("label:商城");
  await app.waitFor("id:next-plugins-market-scene");
  expect(app.texts()).toContain("Slack");
  expect(app.texts()).toContain("figma-mcp");

  // Open Composio Slack preview and verify both Reconnect and Disconnect confirmation
  await app.press("id:next-market-card:Slack");
  await app.waitFor("id:next-market-preview-modal");
  await app.press("id:next-market-preview-danger-btn");
  await app.waitFor("id:next-market-composio-disconnect-modal");
  await app.press("label:取消");
  await app.press("label:关闭");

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

test("Next Usage page renders subscriptions, provider filter, KPI strip, Daily Trend Cost/Token toggle, and 4-dim Leaderboards", async () => {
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

  // Subscriptions tray + KPI strip + provider selector
  await app.waitFor("text:Claude Code");
  expect(app.texts()).toContain("Codex");
  expect(app.texts()).toContain("总费用");
  expect(app.texts()).toContain("$18.42");
  expect(app.texts()).toContain("USD / day");
  await app.waitFor("id:next-usage-provider-select");
  expect(app.texts()).toContain("全部渠道");

  // Toggle Daily Trend metric Cost -> Token
  await app.press("label:Token");
  await app.waitFor("text:Tokens / day");

  // Switch Leaderboard tab Models -> Providers -> Routines
  await app.press("id:next-usage-page >> label:渠道");
  await app.waitFor("id:next-usage-provider-row-anthropic");
  await app.press("id:next-usage-page >> label:自动化");
  await app.waitFor("text:Nightly Audit");

  // Switch Range 7d -> 30d
  await app.press("label:近 30 天");
  await app.waitFor("text:$64.47");
});
