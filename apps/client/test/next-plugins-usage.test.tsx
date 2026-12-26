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

  // Select github-mcp, expand Advanced configuration for optional fields, and save
  await app.press("id:next-plugin-item:github-mcp");
  await app.press("id:next-plugin-disc-advanced:github-mcp");
  await app.waitFor("id:next-plugin-bool:AUTO_LABEL");
  await app.press("id:next-plugin-bool:AUTO_LABEL");
  await app.press("id:next-plugin-select:REVIEW_STYLE:thorough");
  await app.press("id:next-plugin-save-config:github-mcp");
  await app.waitFor("text:已保存");

  // Expand MCP servers & diagnostics, run Test Connection, and verify discovered tools
  await app.press("id:next-plugin-disc-diagnostics:github-mcp");
  await app.waitFor("id:next-plugin-server-test:github");
  await app.press("id:next-plugin-server-test:github");
  await app.waitFor("id:next-plugin-server-result:github");
  expect(app.texts()).toContain("list_pull_requests");

  // Open ⋯ overflow menu -> Remove confirmation modal and cancel
  await app.press("id:next-plugin-more:github-mcp");
  await app.waitFor("id:next-plugin-remove:github-mcp");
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
  expect(app.count("id:next-market-cta:figma-mcp")).toBe(1);
  expect(app.texts()).toContain("eta-market");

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

  // Open MarketPreviewModal for figma-mcp (required credentials, skills & agents up front; technical details disclosed on demand)
  await app.press("id:next-market-card:figma-mcp");
  await app.waitFor("id:next-market-preview-modal");
  await app.waitFor("text:FIGMA_API_KEY");
  expect(app.texts()).toContain("/figma-inspect");
  expect(app.texts()).toContain("Design Auditor");
  expect(app.count("id:next-preview-copy-sha")).toBe(0);
  await app.press("id:next-preview-technical-toggle");
  await app.waitFor("id:next-preview-copy-sha");

  // Close modal
  await app.press("label:关闭");
});

test("Market preview names the command a plugin runs on the host with the technical details closed", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.press("label:More");
  await app.waitFor("label:Plugins");
  await app.press("label:Plugins");
  await app.press("label:Market");
  await app.press("id:next-market-card:figma-mcp");
  await app.waitFor("text:FIGMA_API_KEY");

  expect(app.count("id:next-preview-copy-sha")).toBe(0);
  expect(app.count("id:next-preview-host-commands")).toBe(1);
  expect(app.texts()).toContain("FIGMA_READONLY=1 npx -y figma-developer-mcp");
});

test("Tablet (834x820) uses push-stack Installed Plugins and 2-column Market with overflow menu", async () => {
  const app = await open(fixture, {
    width: 834,
    height: 820,
    locale: "en-US",
  });

  await app.press("label:More");
  await app.waitFor("label:Plugins");
  await app.press("label:Plugins");
  await app.waitFor("id:next-plugins-installed-stack");
  await app.waitFor("id:next-plugin-item:github-mcp");
  expect(app.count("id:next-plugins-stack-back")).toBe(0);

  // Push detail view and return via back button
  await app.press("id:next-plugin-item:github-mcp");
  await app.waitFor("id:next-plugins-stack-back");
  await app.waitFor("id:next-plugin-detail:github-mcp");
  await app.press("id:next-plugins-stack-back");
  await app.waitFor("id:next-plugin-item:github-mcp");

  // Switch to Market: verify 2-column storefront cards and clean overflow menu without Add from Git
  await app.press("label:Market");
  await app.waitFor("id:next-plugins-market-scene");
  await app.waitFor("id:next-market-card:figma-mcp");
  expect(app.count("id:next-market-cta:figma-mcp")).toBe(1);
  expect(app.count("id:next-plugins-add-git-btn")).toBe(0);
  await app.press("id:next-market-more-btn");
  await app.waitFor("id:next-plugins-refresh-btn");
  await app.waitFor("id:next-plugins-settings-btn");
});

test("Phone (390x844) navigates Installed Plugins list -> detail -> back and renders single-column Market", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 390,
    height: 844,
    locale: "en-US",
  });

  await app.press("id:next-phone-tab-more");
  await app.waitFor("id:next-phone-more-plugins");
  await app.press("id:next-phone-more-plugins");
  await app.waitFor("id:next-plugins-installed-stack");
  await app.waitFor("id:next-plugin-item:github-mcp");

  await app.press("id:next-plugin-item:github-mcp");
  await app.waitFor("id:next-plugins-stack-back");
  await app.press("id:next-plugins-stack-back");
  await app.waitFor("id:next-plugin-item:github-mcp");

  await app.press("id:next-phone-subpage-back");
  await app.waitFor("id:next-phone-more-market");
  await app.press("id:next-phone-more-market");
  await app.waitFor("id:next-plugins-market-scene");
  await app.waitFor("id:next-market-card:figma-mcp");
  expect(app.count("id:next-market-cta:figma-mcp")).toBe(1);
  expect(app.count("id:next-plugins-add-git-btn")).toBe(0);
});
