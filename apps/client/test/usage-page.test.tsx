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

test("quotas render healthy meters and leave out an account that could not be read, refresh triggers llm.refresh, and clicking card toggles provider filter", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1",
  });
  await app.waitFor("text:Subscription quotas");
  // Healthy percentages; the account that needs a sign-in is not a card.
  expect(app.texts()).toContain("68%");
  expect(app.texts()).toContain("94%");
  expect(app.shows("text:Credentials expired")).toBe(false);
  expect(app.shows("label:Reconnect")).toBe(false);

  // Refresh calls llm.refresh and updates quota readout.
  await app.press("label:Refresh quotas");
  await app.waitFor("text:69%");
  expect(app.texts()).toContain("llm.refresh");

  // Clicking a healthy provider card filters Section 2 to that provider.
  const beforeFilter = app
    .texts()
    .filter((item) => item === "usage.query:30d:all").length;
  await app.press("label:Claude · Max 20x");
  await app.waitFor("text:usage.query:30d:claude");
  // Clicking again clears the filter back to all using fresh cached 30d:all (0 extra RPCs).
  await app.press("label:Claude · Max 20x");
  await app.waitFor("text:deepseek-reasoner");
  expect(
    app.texts().filter((item) => item === "usage.query:30d:all").length,
  ).toBe(beforeFilter);
});

test("switching usage windows back to an already loaded window keeps queryFn call count at 1", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1",
  });
  await app.waitFor("text:usage.query:30d:all");
  expect(app.texts().filter((t) => t === "usage.query:30d:all").length).toBe(1);

  await app.press("label:7d");
  await app.waitFor("text:usage.query:7d:all");
  expect(app.texts().filter((t) => t === "usage.query:7d:all").length).toBe(1);

  // Returning to 30d within the default staleTime reuses cached data without re-calling queryFn.
  await app.press("label:30d");
  await app.waitUntil(
    () => app.accessibility("label:Weekly")?.disabled !== true,
  );
  expect(app.texts().filter((t) => t === "usage.query:30d:all").length).toBe(1);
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

  await app.press("label:Routines");
  await app.waitFor("text:CI 巡检日报");

  await app.press("label:Models");
  await app.waitFor("text:claude-opus-4-6");

  // Sorted by total tokens first; another column, then back.
  expect(app.shows("text:Total tokens ↓")).toBe(true);
  await app.press("label:Requests >> nth=1");
  await app.waitFor("text:Requests ↓");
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
  // Nothing priced: no $0.00 cost cell.
  expect(texts).not.toContain("$0.00");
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
  expect(app.shows("text:凭证已过期")).toBe(false);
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

test("subscription cards from the CLIs' own sign-ins show their windows, and nothing for one that was not read", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1&subs=1",
  });
  await app.waitFor("text:usage.subscriptions:cached");
  await app.waitFor("text:Opus 7d");
  expect(app.texts()).toContain("57%");
  expect(app.shows("text:5h")).toBe(true);
  expect(app.shows("text:7d")).toBe(true);
  expect(app.shows("label:Claude Code · Max 20x")).toBe(true);
  // An expired sign-in and a CLI that is not signed in (both on laptop) are not shown at all.
  expect(app.texts().join(" ")).not.toMatch(
    /laptop|Sign-in expired|Not signed in|No quota read|renews it/,
  );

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

test("with no price anywhere, shares come from tokens and no cost is shown", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?trace=1&free=1",
  });
  await app.waitFor("text:claude-opus-4-6");
  const texts = app.texts();
  expect(texts).not.toContain("Est. cost");
  expect(texts.some((t) => t.startsWith("Cost"))).toBe(false);
  expect(texts.join(" ")).not.toMatch(/\$0\.00/);
  // Each row's share is of the tokens: they are not all 0%.
  const shares = texts.filter((t) => /^\d+%$/.test(t));
  expect(shares.some((t) => t !== "0%")).toBe(true);
  expect(app.shows("text:Total tokens ↓")).toBe(true);
});

test("reopening the page shows what it showed last at once, then updates it", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/?trace=1&subs=1&slow=1500",
  });
  await app.waitFor("label:Usage");
  await app.press("label:Usage");
  await app.waitFor("text:claude-opus-4-6");
  await app.waitFor("label:Claude Code · Max 20x");

  await app.press("label:Plugins");
  await app.waitUntil(() => !app.shows("text:Model usage"));
  await app.press("label:Usage");
  await app.waitFor("text:Model usage");
  // The host is still answering (1.5 s), and the page already has the last report and quotas.
  expect(app.shows("text:claude-opus-4-6")).toBe(true);
  expect(app.shows("label:Claude Code · Max 20x")).toBe(true);
  expect(app.shows("text:Reading the CLIs' quotas on each machine…")).toBe(
    false,
  );
});

const NO_USAGE = "text:No usage recorded in this window.";

test("usage still on its way is not shown as no usage", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?slow=3000",
  });
  await app.waitFor("text:Model usage");
  await app.waitFor("label:Loading usage…");
  expect(app.shows(NO_USAGE)).toBe(false);
  expect(app.shows("text:Total tokens")).toBe(false);
  await app.waitFor("text:Total tokens", { timeout: 6000 });
});

test("usage that could not be read says so, and Retry reads it again", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?refuse=1",
  });
  await app.waitFor("text:Could not load usage data.");
  expect(app.shows(NO_USAGE)).toBe(false);
  await app.press("label:Retry");
  await app.waitFor("text:Total tokens");
  expect(app.shows("text:Could not load usage data.")).toBe(false);
});

test("usage behind a dropped connection says so instead of no usage", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?offline=1",
  });
  await app.waitFor("text:Could not load usage data.");
  expect(app.shows(NO_USAGE)).toBe(false);
  expect(app.shows("text:Total tokens")).toBe(false);
});

test("quotas that could not be read are not shown as none", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage?subs=refused&gateway=none",
  });
  await app.waitFor("text:Could not read subscription quotas.");
  expect(app.shows("text:No subscription quota to show")).toBe(false);
  await app.press("label:Retry");
  await app.waitFor("text:No subscription quota to show");
});

test("on a narrow phone the usage chart's choices stay on the screen", async () => {
  const { app } = await openUsage({
    url: "https://eta.example/usage",
    width: 360,
  });
  await app.waitFor("text:Heatmap");
  const heatmap = app.layout("text:Heatmap")!;
  expect(heatmap.x + heatmap.width).toBeLessThan(361);
});
