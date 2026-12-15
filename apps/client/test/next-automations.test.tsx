import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-automations.tsx";

test("AutomationsPage renders single-column duty roster, attention cards with unified 打开, and collapsed paused section", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  expect(app.texts()).toContain("自动化");
  expect(app.texts()).toContain("需要关注");
  expect(app.texts()).toContain("值班中");
  expect(app.texts()).toContain("已暂停");
  expect(app.texts()).toContain("打开");
  expect(app.texts()).toContain("每日 PR 与 CI 巡检");
  expect(app.texts()).toContain("每夜依赖安全审计");

  // Paused section is collapsed by default
  expect(app.texts()).not.toContain("周报汇总草稿");
  await app.press("id:next-auto-paused-toggle");
  await app.waitFor("text:周报汇总草稿");
  expect(app.texts()).toContain("周报汇总草稿");
});

test("Report Reader Modal renders full Markdown via NextMarkdown, supports feedback submission, and supports retry on failure", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.press("id:next-auto-attn-open-r1");
  await app.waitFor("id:next-auto-report-modal");
  expect(app.texts()).toContain("全部 6 条 PR CI 绿，1 条待审");
  expect(app.texts()).toContain("巡检结论");
  expect(app.texts()).toContain("执行成功");

  // Submit report correction/feedback via the report reader modal
  await app.waitFor("id:next-auto-feedback-form");
  await app.type("id:next-auto-feedback-input", "补充展示 PR 链接与负责人");
  await app.press("id:next-auto-feedback-send");
  await app.waitFor("text:补充展示 PR 链接与负责人");
  expect(app.texts()).toContain("补充展示 PR 链接与负责人");

  // Close modal
  await app.press("label:Close");

  // Open failed routine report and verify Retry button is available
  await app.press("id:next-auto-attn-open-r2");
  await app.waitFor("id:next-auto-report-retry-btn");
  await app.press("id:next-auto-report-retry-btn");
  await app.waitFor("text:手动触发完成，无新增异常");
  await app.press("label:Close");
});

test("Rule Create/Edit Modal creates, edits, toggles, deletes, and configures event triggers", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Toggle r2 to paused
  await app.press("id:next-auto-toggle-r2");
  await app.waitFor("text:1 运行中");

  // Open Rule Create Modal
  await app.press("id:next-auto-new-btn");
  await app.waitFor("id:next-auto-editor-modal");
  expect(app.texts()).toContain("新建自动化");
  expect(app.texts()).toContain("定时");
  expect(app.texts()).toContain("事件触发");
  expect(app.texts()).toContain("定时 + 事件");

  await app.type("id:next-auto-name-input", "发版前冒烟检查");
  await app.type("id:next-auto-brief-input", "检查 typecheck 与核心测试");
  await app.press("id:next-auto-save-btn");
  await app.waitFor("text:发版前冒烟检查");
  expect(app.texts()).toContain("发版前冒烟检查");

  // Open Rule Edit Modal for r1 and verify edit title + delete confirmation flow
  await app.press("id:next-auto-settings-r1");
  await app.waitFor("id:next-auto-editor-modal");
  expect(app.texts()).toContain("自动化设置");
  expect(app.texts()).toContain("删除自动化");
  await app.press("id:next-auto-delete-btn");
  await app.waitFor("text:确认删除");
  await app.press("id:next-auto-delete-btn");
  await app.waitFor("text:1 运行中");
});

test("Webhook routine editor manages secret reveal, custom secret, and credential rotation", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.press("id:next-auto-paused-toggle");
  await app.waitFor("id:next-auto-settings-r4");
  await app.press("id:next-auto-settings-r4");
  await app.waitFor("id:next-auto-webhook-panel");

  expect(app.texts()).toContain(
    "http://example.invalid/hooks/wh_tok_initial_4",
  );
  // Secret starts masked until toggled
  expect(app.texts()).not.toContain("whsec_initial_4444");
  await app.press("id:next-auto-webhook-toggle-secret");
  await app.waitFor("text:whsec_initial_4444");

  // Save a custom secret
  await app.type("id:next-auto-webhook-custom-secret", "whsec_custom_1234");
  await app.press("id:next-auto-webhook-save-secret");
  await app.waitFor("text:whsec_custom_1234");

  // Rotate webhook URL + secret with inline confirm
  await app.press("id:next-auto-webhook-rotate-btn");
  await app.waitFor("id:next-auto-webhook-rotate-confirm");
  await app.press("id:next-auto-webhook-rotate-confirm");
  await app.waitFor("text:http://example.invalid/hooks/wh_tok_rotated_4");
  // Secret re-masks after rotation until explicitly revealed again
  expect(app.texts()).not.toContain("whsec_rotated_9999");
  await app.press("id:next-auto-webhook-toggle-secret");
  await app.waitFor("text:whsec_rotated_9999");
  expect(app.texts()).toContain("whsec_rotated_9999");
});
