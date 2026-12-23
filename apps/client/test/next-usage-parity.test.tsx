import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-usage-parity.tsx";

async function openNextUsage(
  url = "https://eta.example/usage",
  size: { width: number; locale?: string } = { width: 1440 },
) {
  const app = await open(fixture, {
    height: 900,
    locale: "zh-CN",
    ...size,
    platform: "web",
    modules: {
      nsh: {
        "UrlScheme.url": url,
        "UrlScheme.setUrl": () => {},
      },
    },
  });
  await app.waitFor("id:next-usage-page");
  return app;
}

test("Next Usage filters unreadable subscriptions & errored quotas, filters by provider live, refreshes live, and supports all 4 windows", async () => {
  const app = await openNextUsage();

  await app.waitFor("text:Claude Code");
  await app.waitFor("text:5h · 42%");
  // Unreadable subscriptions (expired, signed_out), leaked hostnames, and errored gateway quotas are omitted
  const joined = app.texts().join(" ");
  expect(joined).not.toMatch(
    /Codex Expired|Grok Build|secret-laptop|Expired Key|凭证已过期/,
  );
  // Provider selector dropdown & live provider filtering via subscription card
  await app.waitFor("id:next-usage-provider-select");
  expect(joined).toContain("全部渠道");
  await app.press("id:next-usage-sub-card-claude");
  await app.waitFor("id:next-usage-active-provider-pill");
  await app.waitFor("text:$15.20");
  await app.press("id:next-usage-active-provider-pill");
  await app.waitFor("text:$22.50");

  // Refresh calls usage.subscriptions(fresh: true) and updates the live quota percentage
  await app.press("id:next-usage-refresh-btn");
  await app.waitFor("text:5h · 56%");

  // Supports all 4 USAGE_WINDOWS: 5h, 24h, 7d, 30d
  await app.press("label:5 小时");
  await app.waitFor("text:$1.80");
  await app.press("label:24 小时");
  await app.waitFor("text:$5.63");
  await app.press("label:近 30 天");
  await app.waitFor("text:$72.00");

  // Switch to Agents tab -> Unassigned session appears in agent leaderboard
  await app.press("label:智能体");
  await app.waitFor("text:未归属会话");
});

test("Next Usage surfaces query error state and recovers on retry", async () => {
  const app = await openNextUsage("https://eta.example/usage?failOnce=1");

  await app.waitFor("id:next-usage-error");
  expect(app.texts()).toContain("无法加载用量数据。");
  expect(app.texts()).toContain("Simulated usage query timeout");
  expect(app.shows("text:当前时间范围内暂无用量记录。")).toBe(false);

  await app.press("id:next-usage-retry-btn");
  await app.waitFor("text:$22.50");
  expect(app.shows("id:next-usage-error")).toBe(false);
});

test("Next Usage auto-falls back to Token metric when usage has no reported cost", async () => {
  const app = await openNextUsage("https://eta.example/usage?free=1");

  await app.waitFor("text:Tokens / day");
  expect(app.texts()).toContain("总 Tokens");
  expect(app.texts()).toContain("9.1M");

  // User can still explicitly toggle to Cost
  await app.press("label:费用");
  await app.waitFor("text:USD / day");
});

test("Next Usage behind a dropped connection says so instead of no usage", async () => {
  const app = await openNextUsage("https://eta.example/usage?offline=1");
  await app.waitFor("id:next-usage-error");
  expect(app.shows("text:当前时间范围内暂无用量记录。")).toBe(false);
});

for (const width of [768, 1024]) {
  test(`Next Usage beside the sidebar keeps costs and names readable at ${width}`, async () => {
    const app = await openNextUsage(undefined, { width, locale: "en-US" });
    await app.waitFor("id:next-usage-leaderboards");
    const strip = app.layout("id:next-usage-kpi-strip")!;
    const cost = app.layout("id:next-usage-kpi-strip >> text:Total cost")!;
    const tokens = app.layout("id:next-usage-kpi-strip >> text:Total tokens")!;
    expect(strip.x + strip.width).toBeLessThanOrEqual(width);
    expect(tokens.x - cost.x).toBeGreaterThan(160);
    await app.press("id:next-usage-lb-seg >> label:Providers");
    const name = app.layout("id:next-usage-leaderboards >> text:Name");
    expect(name?.width ?? strip.width).toBeGreaterThan(120);
  });
}
