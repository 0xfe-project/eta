import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-workspace.tsx";

test("NextWorkspace renders Captain card, collapsible More nav, group chats with unread badge, and modal", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Captain card + groups + inbox badge
  expect(app.texts()).toContain("Captain");
  expect(app.texts()).toContain("eta");
  expect(app.texts()).toContain("Swiss Redesign");

  // More nav is collapsed by default, then expands to reveal Automations/Plugins/Usage
  expect(app.texts()).not.toContain("自动化");
  await app.press("label:更多");
  await app.waitFor("label:自动化");
  expect(app.texts()).toContain("自动化");
  expect(app.texts()).toContain("插件");

  // Navigate to Tasks page
  await app.press("label:任务 >> nth=0");
  await app.waitFor("id:next-tasks-page");

  // Navigate to Plugins page
  await app.press("label:插件");
  await app.waitFor("text:已安装");

  // Navigate to Settings route slot & test Swiss Modal primitive
  await app.press("label:设置");
  await app.waitFor("text:next/settings");

  // Open and close Swiss Modal primitive
  await app.press("label:Modal");
  await app.waitFor("label:关闭");
  await app.press("label:关闭");

  // Collapse and expand sidebar
  await app.press("id:next-sidebar-collapse-btn");
  expect(app.texts()).not.toContain("群聊与会话");
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitFor("text:群聊与会话");
});
