import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-automations.tsx";

test("AutomationsPage renders Rules | Runs tabs, Needs you card, calm hairline rows, and collapsed Paused disclosure", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  expect(app.texts()).toContain("自动化");
  expect(app.texts()).toContain("规则");
  expect(app.texts()).toContain("运行记录");
  expect(app.texts()).toContain("需要你");
  expect(app.texts()).toContain("打开");
  expect(app.texts()).toContain("每日 PR 与 CI 巡检");
  expect(app.texts()).toContain("每夜依赖安全审计");

  // Paused section is collapsed by default
  expect(app.texts()).not.toContain("周报汇总草稿");
  await app.press("id:next-auto-paused-toggle");
  await app.waitFor("text:周报汇总草稿");
  expect(app.texts()).toContain("周报汇总草稿");

  // Switch to cross-routine Runs activity feed
  await app.press("role:tab[运行记录]");
  await app.waitFor("id:next-auto-runs-view");
  expect(app.texts()).toContain("全部");
  expect(app.texts()).toContain("失败");
  expect(app.texts()).toContain("运行中");
  expect(app.texts()).toContain("已跳过");

  // Filter Runs to Failed only
  await app.press("id:next-auto-runs-filter-failed");
  await app.waitFor("id:next-auto-runs-view");

  // Switch back to Rules
  await app.press("role:tab[规则]");
  await app.waitFor("id:next-auto-rules-view");
});

test("In-page Report view shows vertical Recent runs rail, inline collapsible Brief vN, and retry without feedback composer", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.press("id:next-auto-attn-open-r1");
  await app.waitFor("id:next-auto-report-view");
  expect(app.texts()).toContain("全部 6 条 PR CI 绿，1 条待审");
  expect(app.texts()).toContain("巡检结论");
  expect(app.texts()).toContain("执行成功");

  // Vertical Recent runs rail
  await app.waitFor("id:next-auto-runs-rail");

  // Inline collapsible Brief vN (no nested modal)
  await app.waitFor("id:next-auto-brief-header");
  expect(app.texts()).toContain("要求 v1");
  await app.press("id:next-auto-brief-read-btn");
  await app.waitFor("id:next-auto-brief-body");
  await app.press("id:next-auto-brief-read-btn");
  await app.waitFor("id:next-auto-brief-body", { state: "gone" });

  // Feedback/revise composer is removed
  expect(app.shows("id:next-auto-feedback-form")).toBe(false);

  // Return via breadcrumb
  await app.press("id:next-auto-breadcrumb-back");
  await app.waitFor("id:next-auto-rules-view");

  // Open failed routine report and verify Retry button works without Fix with feedback
  await app.press("id:next-auto-attn-open-r2");
  await app.waitFor("id:next-auto-report-retry-btn");
  expect(app.shows("id:next-auto-report-fix-btn")).toBe(false);
  await app.press("id:next-auto-report-retry-btn");
  await app.waitFor("text:手动触发完成，无新增异常");

  // Pause from the single Active toggle in document header
  await app.press("id:next-auto-doc-toggle");
  await app.press("id:next-auto-breadcrumb-back");
  await app.waitFor("id:next-auto-rules-view");
  await app.waitFor("text:2 运行中");
});

test("In-page Configuration and + New use Capy sentence-chip Triggers and Prompt | ESM Script Instructions composer", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Open + New in-page composer
  await app.press("id:next-auto-new-btn");
  await app.waitFor("id:next-auto-config-view");
  await app.waitFor("id:next-auto-triggers-card");
  await app.waitFor("id:next-auto-instructions-card");
  await app.waitFor("id:next-auto-trigger-row-schedule");

  // Switch between Prompt and ESM Script modes to verify 3-gate strip
  await app.press("id:next-auto-mode-script");
  await app.waitFor("id:next-auto-verify-strip");
  expect(app.texts()).toContain("AST 白名单: —");
  expect(app.texts()).toContain("TLA+/TLC: —");
  expect(app.texts()).toContain("只读预检: —");

  // Switch back to Prompt, pick schedule time via clickable hour/minute selects, and create a rule
  await app.press("id:next-auto-mode-prompt");
  await app.waitFor("id:next-auto-brief-input");
  await app.press("id:next-auto-time-hour-select");
  await app.waitFor("id:next-auto-time-hour-popup");
  await app.press("text:14");
  await app.press("id:next-auto-time-minute-select");
  await app.waitFor("id:next-auto-time-minute-popup");
  await app.press("text:35");
  await app.type("id:next-auto-name-input", "发版前冒烟检查");
  await app.type("id:next-auto-brief-input", "检查 typecheck 与核心测试");
  await app.press("id:next-auto-save-btn");
  await app.waitFor("id:next-auto-rules-view");
  await app.waitFor("text:发版前冒烟检查");
  expect(app.texts().some((t) => t.includes("14:35"))).toBe(true);

  // Open r1 Configuration and verify two-step delete
  await app.press("id:next-auto-settings-r1");
  await app.waitFor("id:next-auto-config-view");
  await app.waitFor("id:next-auto-delete-btn");
  await app.press("id:next-auto-delete-btn");
  await app.waitFor("text:确认删除");
  await app.press("id:next-auto-delete-btn");
  await app.waitFor("id:next-auto-rules-view");
});

test("Webhook routine Configuration manages secret reveal, custom secret, and rotation inline", async () => {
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
  expect(app.texts()).not.toContain("whsec_initial_4444");
  await app.press("id:next-auto-webhook-toggle-secret");
  await app.waitFor("text:whsec_initial_4444");

  await app.type("id:next-auto-webhook-custom-secret", "whsec_custom_1234");
  await app.press("id:next-auto-webhook-save-secret");
  await app.waitFor("text:whsec_custom_1234");

  await app.press("id:next-auto-webhook-rotate-btn");
  await app.waitFor("id:next-auto-webhook-rotate-confirm");
  await app.press("id:next-auto-webhook-rotate-confirm");
  await app.waitFor("text:http://example.invalid/hooks/wh_tok_rotated_4");
  expect(app.texts()).not.toContain("whsec_rotated_9999");
  await app.press("id:next-auto-webhook-toggle-secret");
  await app.waitFor("text:whsec_rotated_9999");
});

test("Rules rows show anomaly notices only on errors and Configuration warns on missing trigger provider key", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-auto-row-r1");
  expect(
    app.texts().some((t) => t.startsWith("正在监听 3 个路径 · 最近事件 ·")),
  ).toBe(false);

  await app.waitFor("id:next-auto-row-r5");
  await app.waitFor("id:next-auto-notice-r5");
  expect(app.texts()).toContain("已降级：webhook 不可用，已回退轮询");
  expect(app.texts()).toContain("权限被拒绝，无法监听该目录");

  await app.press("id:next-auto-row-r5");
  await app.waitFor("id:next-auto-report-view");
  await app.waitFor("id:next-auto-observation-r5");
  expect(
    app.texts().some((t) => t.startsWith("正在监听 3 个路径 · 最近事件 ·")),
  ).toBe(true);

  await app.press("id:next-auto-breadcrumb-back");
  await app.waitFor("id:next-auto-rules-view");

  // Add event trigger in + New and check provider setup warning
  await app.press("id:next-auto-new-btn");
  await app.waitFor("id:next-auto-config-view");
  await app.press("id:next-auto-add-trigger-btn");
  await app.waitFor("id:next-auto-trigger-row-event");
  await app.waitFor("id:next-auto-provider-warning-github");
  expect(app.texts()).toContain("Github 需要配置 API 密钥");
  await app.press("id:next-auto-provider-open-github");
  await app.waitFor("text:settings");
});

test("on a narrow phone New stays inside the Automations header", async () => {
  const app = await open(fixture, {
    width: 320,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-auto-new-btn");
  const create = app.layout("id:next-auto-new-btn")!;
  expect(create.x + create.width).toBeLessThan(321);
});
