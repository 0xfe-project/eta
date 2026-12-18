import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-automations-usage-stack6.tsx";

test("Automations page removes header debug switches, supports report feedback, and jumps to webhook secret management", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Navigate to Automations
  await app.press("label:更多");
  await app.waitFor("label:自动化");
  await app.press("label:自动化");
  await app.waitFor("id:next-automations-page");

  // The desktop defaults to the week calendar; the roster is the 列表 view.
  await app.press("label:列表");
  await app.waitFor("id:next-auto-active-sec");

  // Chrome cleanup: top-right debug switches must be absent
  expect(app.shows("id:next-theme-seg")).toBe(false);
  expect(app.shows("id:next-switch-legacy-btn")).toBe(false);

  // Open Report Reader -> submit feedback -> jump to Webhook settings
  await app.press("id:next-auto-attn-open-r-wh");
  await app.waitFor("id:next-auto-report-modal");
  await app.type("id:next-auto-feedback-input", "增加流水线耗时统计");
  await app.press("id:next-auto-feedback-send");
  await app.waitFor("text:增加流水线耗时统计");

  // Jump from Report Reader header directly to Rule Editor & Webhook Panel
  await app.press("id:next-auto-report-webhook-btn");
  await app.waitFor("id:next-auto-webhook-panel");
  expect(app.texts()).not.toContain("whsec_stack6_alpha");
  await app.press("id:next-auto-webhook-toggle-secret");
  await app.waitFor("text:whsec_stack6_alpha");

  await app.press("id:next-auto-webhook-rotate-btn");
  await app.press("id:next-auto-webhook-rotate-confirm");
  await app.waitFor("text:http://example.invalid/hooks/tok_stack6_rotated");
});

test("Usage Analytics supports live provider filtering via card, dropdown, and Providers rows, 3x3 trend controls, and 4-dim sorting/search", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.press("label:更多");
  await app.waitFor("label:用量");
  await app.press("label:用量");
  await app.waitFor("id:next-usage-page");

  // Subscription logo tiles render & initial KPIs reflect all providers ($24.00)
  await app.waitFor("id:next-usage-sub-icon-claude");
  await app.waitFor("id:next-usage-sub-icon-codex");
  await app.waitFor("text:$24.00");

  // Refresh button updates quota live
  await app.press("id:next-usage-refresh-btn");
  await app.waitFor("text:5h · 50%");

  // Provider dropdown filter -> select OpenAI -> verify $8.40 -> clear via active pill
  await app.press("id:next-usage-provider-select");
  await app.waitFor("id:next-usage-provider-popup");
  await app.press("id:next-usage-provider-popup >> text:OpenAI");
  await app.waitFor("id:next-usage-active-provider-pill");
  await app.waitFor("text:$8.40");
  await app.press("id:next-usage-active-provider-pill");
  await app.waitFor("text:$24.00");

  // Trend 3x3: Weekly is disabled on 7d, enabled on 30d, plus Requests & Heatmap
  await app.press("label:近 30 天");
  await app.waitFor("text:$72.00");
  await app.press("label:按周");
  await app.press("id:next-usage-trend-card >> label:请求");
  await app.press("label:热力图");
  await app.waitFor("id:next-usage-heatmap");

  // Leaderboard 4 dimensions + provider row click filter + search + sort
  await app.press("id:next-usage-page >> label:渠道");
  await app.waitFor("id:next-usage-provider-row-anthropic");
  await app.press("id:next-usage-provider-row-anthropic");
  await app.waitFor("text:$46.80");
  await app.press("id:next-usage-active-provider-pill");
  await app.waitFor("text:$72.00");

  await app.press("id:next-usage-page >> label:智能体");
  await app.waitFor("text:Neon");
  await app.type("id:next-usage-lb-search", "Gold");
  await app.waitFor("text:Gold");
  expect(app.texts()).not.toContain("Neon");
  await app.press("id:next-usage-lb-search-clear");
  await app.waitFor("text:Neon");
  await app.press("id:next-usage-sort-requests");
  await app.waitFor("text:请求 ↓");
});
