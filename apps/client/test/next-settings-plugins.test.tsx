import { expect, open, test } from "nsh/test";

const POPULATED_FIXTURE = "./fixtures/next-settings-plugins.tsx";
const STATES_FIXTURE = "./fixtures/next-settings-plugins-states.tsx";
const OPEN = { width: 1000, height: 900, locale: "en-US" };

function parseCalls(app: Awaited<ReturnType<typeof open>>) {
  const raw = app.texts().find((t) => t.startsWith("calls:")) ?? "calls:[]";
  return JSON.parse(raw.slice(6)) as [string, Record<string, unknown>][];
}

test("loading state before marketSettings resolves shows skeleton and never flashes empty state", async () => {
  const app = await open(STATES_FIXTURE, OPEN);
  expect(app.shows("No plugin sources yet")).toBe(false);
  expect(app.count("id:next-plugins-proxy-input")).toBe(0);

  await app.waitFor("label:Loading plugin sources…");
  expect(app.shows("No plugin sources yet")).toBe(false);

  await app.press("label:resolve settings composio");
  await app.waitFor("text:Composio");
  expect(app.shows("No plugin sources yet")).toBe(false);
  expect(app.count("id:next-plugins-proxy-toggle")).toBe(1);
  expect(app.count("id:next-plugins-proxy-input")).toBe(0);
});

test("marketSettings failure shows error state with working Retry button", async () => {
  const app = await open(STATES_FIXTURE, OPEN);
  await app.press("label:reject settings");
  await app.waitFor("text:Plugin sources didn't load");
  expect(app.shows("Host unreachable")).toBe(true);
  expect(app.shows("No plugin sources yet")).toBe(false);

  await app.press("id:next-settings-plugins-retry");
  await app.waitUntil(() => app.texts().includes("settings-calls:2"));
  expect(app.shows("Retrying…")).toBe(true);

  await app.press("label:resolve settings composio");
  await app.waitFor("text:Cursor");
  expect(app.shows("Plugin sources didn't load")).toBe(false);
});

test("empty sources state shows inline Add source CTA that opens Add Source modal", async () => {
  const app = await open(STATES_FIXTURE, OPEN);
  await app.press("label:resolve settings empty");
  await app.waitFor("text:No plugin sources yet");
  await app.press("id:next-settings-plugins-empty-add");
  await app.waitFor("id:next-plugins-add-source-modal");

  await app.type("id:next-plugins-add-name-input", "Custom");
  await app.type(
    "id:next-plugins-add-url-input",
    "https://custom.test/marketplace.json",
  );
  await app.press("id:next-plugins-add-submit-btn");
  await app.waitFor("text:Custom");
  expect(app.shows("No plugin sources yet")).toBe(false);
});

test("Composio key loading state hides key-missing warnings until composioStatus resolves", async () => {
  const app = await open(STATES_FIXTURE, OPEN);
  await app.press("label:resolve settings composio");
  await app.waitFor("id:next-plugins-composio-setup-btn");

  expect(app.count("id:next-plugins-composio-row-spinner")).toBe(1);
  expect(app.shows("No key is set")).toBe(false);
  expect(app.shows("A key is set")).toBe(false);
  expect(app.enabled("id:next-plugins-composio-setup-btn")).toBe(false);
  expect(app.count("label:Use Composio")).toBe(0);

  await app.press("label:resolve key false");
  await app.waitFor("text:No key is set");
  expect(app.count("id:next-plugins-composio-row-spinner")).toBe(0);
  expect(app.enabled("id:next-plugins-composio-setup-btn")).toBe(true);
  expect(app.count("label:Use Composio")).toBe(0);
});

test("Add Source modal validates invalid and duplicate URLs, adds source, and clears market cache", async () => {
  const app = await open(POPULATED_FIXTURE, OPEN);
  await app.waitFor("text:Anthropic");
  expect(app.shows("text:cache-present:true")).toBe(true);

  await app.press("id:next-plugins-open-page-btn");
  expect(app.shows("text:nav-plugins:1")).toBe(true);

  await app.press("id:next-plugins-add-source-btn");
  await app.waitFor("id:next-plugins-add-source-modal");

  await app.type("id:next-plugins-add-url-input", "ftp://invalid.test/x.json");
  await app.press("id:next-plugins-add-submit-btn");
  await app.waitFor("text:Enter an http or https address.");
  expect(app.count("id:next-plugins-add-source-modal")).toBe(1);

  await app.clear("id:next-plugins-add-url-input");
  await app.type(
    "id:next-plugins-add-url-input",
    "https://plain.test/marketplace.json",
  );
  await app.press("id:next-plugins-add-submit-btn");
  await app.waitFor("text:That address is in the list already.");

  await app.type("id:next-plugins-add-name-input", "Mine");
  await app.clear("id:next-plugins-add-url-input");
  await app.type(
    "id:next-plugins-add-url-input",
    "https://mine.test/marketplace.json",
  );
  await app.press("id:next-plugins-add-submit-btn");
  await app.waitFor("text:Mine");
  expect(app.count("id:next-plugins-add-source-modal")).toBe(0);
  expect(app.shows("text:https://mine.test/marketplace.json")).toBe(true);
  expect(app.shows("text:cache-present:false")).toBe(true);
  expect(app.shows("text:cache-clears:1")).toBe(true);
});

test("toggling sources and removing custom source via confirmation modal works cleanly", async () => {
  const app = await open(POPULATED_FIXTURE, OPEN);
  await app.waitFor("label:Use Anthropic");

  expect(app.shows("label:Remove source Composio")).toBe(false);
  expect(app.accessibility("label:Use Anthropic")?.checked).toBe("true");

  await app.press("label:Use Anthropic");
  await app.waitUntil(
    () => app.accessibility("label:Use Anthropic")?.checked === "false",
  );
  expect(app.shows("text:cache-clears:1")).toBe(true);

  await app.press("label:seed market cache");
  expect(app.shows("text:cache-present:true")).toBe(true);

  await app.press("label:Remove source Anthropic");
  await app.waitFor("id:next-plugins-remove-source-modal");
  await app.press("label:Cancel");
  await app.waitUntil(
    () => app.count("id:next-plugins-remove-source-modal") === 0,
  );
  expect(app.shows("text:Anthropic")).toBe(true);

  await app.press("label:Remove source Anthropic");
  await app.waitFor("id:next-plugins-remove-source-modal");
  await app.press("id:next-plugins-remove-confirm-btn");
  await app.waitUntil(() => !app.shows("text:Anthropic"));
  expect(app.shows("text:cache-present:false")).toBe(true);
  expect(app.shows("text:cache-clears:2")).toBe(true);
});

test("Composio key modal sets, replaces, and clears key and invalidates market cache", async () => {
  const app = await open(POPULATED_FIXTURE, OPEN);
  await app.waitFor("text:No key is set");
  expect(app.count("label:Use Composio")).toBe(0);
  expect(app.enabled("id:next-plugins-composio-setup-btn")).toBe(true);

  await app.press("id:next-plugins-composio-setup-btn");
  await app.waitFor("id:next-plugins-composio-key-modal");

  await app.press("id:next-plugins-composio-key-submit-btn");
  await app.waitFor("text:Enter a key first.");

  await app.type("id:next-plugins-composio-key-input", "ak_secret_test");
  await app.press("id:next-plugins-composio-key-submit-btn");
  await app.waitFor("id:next-plugins-composio-change-btn");
  expect(app.count("id:next-plugins-composio-key-modal")).toBe(0);
  expect(app.shows("ak_secret_test")).toBe(false);
  expect(app.shows("No key is set")).toBe(false);
  expect(app.enabled("label:Use Composio")).toBe(true);
  expect(app.shows("text:cache-clears:1")).toBe(true);

  await app.press("id:next-plugins-composio-change-btn");
  await app.waitFor("id:next-plugins-composio-key-modal");
  expect(app.shows("Replace key")).toBe(true);
  await app.press("label:Cancel");
  await app.waitUntil(
    () => app.count("id:next-plugins-composio-key-modal") === 0,
  );

  await app.press("label:seed market cache");
  await app.press("id:next-plugins-composio-clear-btn");
  await app.waitFor("text:No key is set");
  expect(app.count("label:Use Composio")).toBe(0);
  expect(app.enabled("id:next-plugins-composio-setup-btn")).toBe(true);
  expect(app.shows("text:cache-present:false")).toBe(true);
  expect(app.shows("text:cache-clears:2")).toBe(true);
});

test("GitHub proxy validates URL, tracks dirty state, saves/clears via progressive disclosure, and Clear Cache respects host capability", async () => {
  const app = await open(POPULATED_FIXTURE, OPEN);
  await app.waitFor("id:next-plugins-proxy-toggle");

  // Collapsed cleanly behind toggle when no proxy is configured
  expect(app.accessibility("id:next-plugins-proxy-toggle")?.checked).toBe(
    "false",
  );
  expect(app.count("id:next-plugins-proxy-input")).toBe(0);

  await app.press("id:next-plugins-proxy-toggle");
  await app.waitFor("id:next-plugins-proxy-input");
  expect(app.accessibility("id:next-plugins-proxy-toggle")?.checked).toBe(
    "true",
  );
  expect(app.enabled("id:next-plugins-proxy-save")).toBe(false);

  await app.type("id:next-plugins-proxy-input", "not-a-url");
  expect(app.enabled("id:next-plugins-proxy-save")).toBe(true);
  await app.press("id:next-plugins-proxy-save");
  await app.waitFor("text:Enter an http or https address, or leave it empty.");
  expect(app.shows("text:cache-clears:0")).toBe(true);

  await app.clear("id:next-plugins-proxy-input");
  await app.type("id:next-plugins-proxy-input", "https://proxy.test");
  await app.press("id:next-plugins-proxy-save");
  await app.waitUntil(
    () => app.value("id:next-plugins-proxy-input") === "https://proxy.test/",
  );
  expect(app.shows("Proxy saved")).toBe(true);
  expect(app.enabled("id:next-plugins-proxy-save")).toBe(false);
  expect(app.shows("text:cache-clears:1")).toBe(true);

  await app.press("label:seed market cache");
  await app.press("id:next-plugins-proxy-toggle");
  await app.waitUntil(() => app.count("id:next-plugins-proxy-input") === 0);
  expect(app.accessibility("id:next-plugins-proxy-toggle")?.checked).toBe(
    "false",
  );
  expect(app.shows("text:cache-present:false")).toBe(true);
  expect(app.shows("text:cache-clears:2")).toBe(true);

  await app.press("label:seed market cache");
  await app.press("id:next-plugins-clear-cache-btn");
  await app.waitFor("text:Market cache cleared");
  expect(app.shows("text:cache-present:false")).toBe(true);
  expect(app.shows("text:cache-clears:3")).toBe(true);
  expect(
    parseCalls(app).some(([method]) => method === "marketClearCache"),
  ).toBe(true);

  await app.press("label:toggle clear cache cap");
  await app.waitUntil(() => app.count("id:next-plugins-clear-cache-btn") === 0);
  expect(
    parseCalls(app).filter(([method]) => method === "marketSettings").length,
  ).toBe(1);
});

test("errors stay scoped per section without wiping unrelated section errors", async () => {
  const app = await open(POPULATED_FIXTURE, OPEN);
  await app.waitFor("id:next-plugins-proxy-toggle");
  await app.press("id:next-plugins-proxy-toggle");
  await app.waitFor("id:next-plugins-proxy-input");

  await app.type("id:next-plugins-proxy-input", "bad-proxy");
  await app.press("id:next-plugins-proxy-save");
  await app.waitFor("text:Enter an http or https address, or leave it empty.");

  await app.press("id:next-plugins-add-source-btn");
  await app.waitFor("id:next-plugins-add-source-modal");
  await app.type(
    "id:next-plugins-add-url-input",
    "ftp://bad-source.test/a.json",
  );
  await app.press("id:next-plugins-add-submit-btn");
  await app.waitFor("text:Enter an http or https address.");

  await app.press("label:Cancel");
  await app.waitUntil(
    () => app.count("id:next-plugins-add-source-modal") === 0,
  );
  expect(app.shows("Enter an http or https address, or leave it empty.")).toBe(
    true,
  );
});
