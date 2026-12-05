import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/usage-page.tsx";

async function openUsage(options?: {
  width?: number;
  height?: number;
  locale?: string;
  url?: string;
}) {
  const url = options?.url ?? "https://eta.example/usage?trace=1";
  let currentUrl = url;
  const app = await open(fixture, {
    width: options?.width ?? 1440,
    height: options?.height ?? 900,
    locale: options?.locale ?? "en-US",
    platform: "web",
    modules: {
      nsh: {
        "UrlScheme.url": url,
        "UrlScheme.setUrl": (next: string) => {
          currentUrl = next;
        },
      },
    },
  });
  return { app, getUrl: () => currentUrl };
}

test("desktop sidebar navigation opens /usage with clean minimal header and no clutter", async () => {
  const { app, getUrl } = await openUsage({
    url: "https://eta.example/?trace=1",
  });
  await app.waitFor("label:Usage");
  await app.press("label:Usage");
  await app.waitFor("text:Model usage");
  expect(new URL(getUrl()).pathname).toBe("/usage");
  expect(app.shows("label:Refresh quotas")).toBe(true);
  // No fake prepaid balance or counterfactual cache savings text.
  const allText = app.texts().join(" ");
  expect(allText).not.toMatch(/cache savings|缓存节省|balance|余额/i);
});

test("reloading /usage directly opens the Usage page", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1",
  });
  await app.waitFor("text:Model usage");
  expect(app.shows("text:Subscription quotas")).toBe(true);
  expect(app.shows("text:Est. cost")).toBe(true);
});

test("quotas render healthy meters + error reconnect state, refresh triggers llm.refresh, and clicking card toggles provider filter", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1",
  });
  await app.waitFor("text:Subscription quotas");
  // Healthy percentages and error card.
  expect(app.texts()).toContain("68%");
  expect(app.texts()).toContain("94%");
  expect(app.shows("text:Credentials expired")).toBe(true);
  expect(app.shows("label:Reconnect")).toBe(true);

  // Refresh calls llm.refresh and updates quota readout.
  await app.press("label:Refresh quotas");
  await app.waitFor("text:69%");
  expect(app.texts()).toContain("llm.refresh");

  // Clicking a healthy provider card filters Section 2 to that provider.
  await app.press("label:Claude · Max 20x");
  await app.waitFor("text:usage.query:30d:claude");
  // Clicking again clears the filter back to all.
  await app.press("label:Claude · Max 20x");
  await app.waitUntil(
    () =>
      app.texts().filter((item) => item === "usage.query:30d:all").length >= 2,
  );

  // Clicking Reconnect opens Settings > Model services.
  await app.press("label:Reconnect");
  await app.waitFor("text:Model services");
});

test("window switching queries backend and gates prior-period delta chips to 24h and 7d", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1",
  });
  await app.waitFor("text:usage.query:30d:all");
  // 30d has no delta chips.
  expect(app.texts().some((t) => /^[+-]\d+\.\d+(?:%|pp)$/.test(t))).toBe(false);

  // Switch to 7d -> delta chips appear.
  await app.press("label:7d");
  await app.waitFor("text:usage.query:7d:all");
  expect(app.texts().some((t) => /^[+-]\d+\.\d+%$/.test(t))).toBe(true);

  // Switch to 24h -> delta chips appear.
  await app.press("label:24h");
  await app.waitFor("text:usage.query:24h:all");
  expect(app.texts().some((t) => /^[+-]\d+\.\d+%$/.test(t))).toBe(true);

  // Switch to 5h -> delta chips omitted again.
  await app.press("label:5h");
  await app.waitFor("text:usage.query:5h:all");
  expect(app.texts().some((t) => /^[+-]\d+\.\d+(?:%|pp)$/.test(t))).toBe(false);
});

test("trend toggles switch metrics and dimensions while gating Weekly to 30d", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1",
  });
  await app.waitFor("text:Usage trend");
  expect(app.accessibility("label:Weekly")?.disabled).not.toBe(true);

  await app.press("label:Weekly");
  await app.press("label:Cost >> nth=0");
  await app.press("label:Requests >> nth=0");
  await app.press("label:Heatmap");
  await app.waitFor("text:Activity heatmap");

  // On 7d, Weekly becomes disabled.
  await app.press("label:7d");
  await app.waitFor("text:usage.query:7d:all");
  expect(app.accessibility("label:Weekly")?.disabled).toBe(true);
});

test("leaderboard switches all 4 dimensions, sorts columns, and filters rows", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1",
  });
  await app.waitFor("text:claude-opus-4-6");

  await app.press("label:Providers");
  await app.waitFor("text:DeepSeek");

  await app.press("label:Agents");
  await app.waitFor("text:金渐层");
  expect(app.shows("text:Unassigned session")).toBe(true);

  await app.press("label:Routines >> nth=1");
  await app.waitFor("text:CI 巡检日报");

  await app.press("label:Models");
  await app.waitFor("text:claude-opus-4-6");

  // Sort by Total tokens.
  await app.press("label:Total tokens");
  await app.waitFor("text:Total tokens ↓");

  // Search filter and clear.
  await app.type("label:Search", "deepseek");
  await app.waitFor("text:deepseek-reasoner");
  expect(app.shows("text:claude-opus-4-6")).toBe(false);
  await app.press("label:Close");
  await app.waitFor("text:claude-opus-4-6");
});

test("zero-request edge case renders cleanly without NaN or broken ratios", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?empty=1&trace=1",
  });
  await app.waitFor("text:No usage recorded in this window.");
  const texts = app.texts();
  expect(texts).toContain("$0.00");
  expect(texts).toContain("Avg — / req");
  expect(texts.join(" ")).not.toMatch(/NaN|Infinity/);
});

test("Chinese locale renders translated labels and dark theme mounts cleanly", async () => {
  const { app } = await openUsage({
    locale: "zh-CN",
    url: "https://eta.example/usage?theme=dark",
  });
  await app.waitFor("text:订阅配额");
  expect(app.shows("text:模型用量")).toBe(true);
  expect(app.shows("text:估算费用")).toBe(true);
  expect(app.shows("text:总 Tokens")).toBe(true);
  expect(app.shows("text:缓存命中率")).toBe(true);
  expect(app.shows("text:凭证已过期")).toBe(true);
  expect(app.shows("label:重新连接")).toBe(true);
});

test("phone layout navigates via More -> Usage and renders mobile leaderboard", async () => {
  const { app } = await openUsage({
    width: 390,
    height: 844,
    locale: "en-US",
    url: "https://eta.example/?trace=1",
  });
  await app.waitFor("label:More");
  await app.press("label:More");
  await app.waitFor("label:Usage");
  await app.press("label:Usage");
  await app.waitFor("text:Model usage");
  expect(app.shows("text:Sort by")).toBe(true);
  expect(app.shows("text:claude-opus-4-6")).toBe(true);
});

test("subscription cards from the CLIs' own sign-ins show their windows and each problem state", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1&subs=1",
  });
  await app.waitFor("text:usage.subscriptions:cached");
  await app.waitFor("text:Opus 7d");
  expect(app.texts()).toContain("57%");
  expect(app.shows("text:5h")).toBe(true);
  expect(app.shows("text:7d")).toBe(true);
  // One card per account; with two machines each card says where it was read.
  expect(app.shows("label:Claude Code · Max 20x")).toBe(true);
  expect(app.shows("text:this host")).toBe(true);
  // An expired sign-in is a card; a CLI that is not signed in is a line under the cards.
  expect(app.shows("text:Sign-in expired · laptop")).toBe(true);
  expect(app.texts().join(" ")).toMatch(
    /Codex renews it the next time it runs/,
  );
  expect(app.shows("text:No quota read")).toBe(true);
  expect(app.shows("text:Not signed in · laptop")).toBe(true);

  // Refresh reads the subscriptions again, not the cached copy.
  await app.press("label:Refresh quotas");
  await app.waitFor("text:usage.subscriptions:fresh");

  // A CLI's card filters the model usage by its runtime.
  await app.press("label:Claude Code · Max 20x");
  await app.waitFor("text:usage.query:30d:claude");
});

test("with no quota anywhere the section says why and where to connect", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1&subs=none&gateway=none",
  });
  await app.waitFor("text:No subscription quota to show");
  expect(app.texts().join(" ")).toMatch(/Settings › Model services/);
  await app.press("label:Open model services");
  await app.waitFor("text:Model services");
});
