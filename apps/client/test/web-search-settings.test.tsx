import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/web-search-settings.tsx";

test("Next and Legacy Web Search settings switch modes, save API key without echoing plaintext, and clear key", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 760,
    locale: "en-US",
  });

  // Next UI: starts Off
  await app.waitFor("id:next-settings-network");
  expect(app.texts()).toContain(
    "web_search is disabled and not registered for agents (zero overhead).",
  );

  // Switch to Built-in SearXNG
  await app.press("text:Built-in SearXNG");
  await app.waitFor(
    'text:{"mode":"searxng","provider":null,"hasApiKeyArg":false,"cleared":false}',
  );

  // Switch to Third-party API
  await app.press("text:Third-party API");
  await app.waitFor("id:next-web-search-api-key");
  expect(app.texts()).toContain("Enter an API key to enable web_search");

  // Save an API key: plaintext is never echoed back in UI
  await app.type("id:next-web-search-api-key", "BSA-secret-xyz");
  await app.press("id:next-web-search-save-key");
  await app.waitFor(
    'text:{"mode":"provider","provider":"brave","hasApiKeyArg":true,"cleared":false}',
  );
  await app.waitFor("text:Stored securely on host");
  expect(app.texts().join("\n")).not.toContain("BSA-secret-xyz");

  // Clear the API key
  await app.press("id:next-web-search-clear-key");
  await app.waitFor(
    'text:{"mode":"provider","provider":"brave","hasApiKeyArg":true,"cleared":true}',
  );
  await app.waitFor("text:Enter an API key to enable web_search");

  // Switch to Legacy UI and verify mode switching & saving works there too
  await app.press("id:switch-legacy");
  await app.waitFor("text:Built-in SearXNG");
  await app.press("text:Built-in SearXNG");
  await app.waitFor(
    'text:{"mode":"searxng","provider":"brave","hasApiKeyArg":false,"cleared":false}',
  );

  await app.press("text:Off");
  await app.waitFor(
    'text:{"mode":"off","provider":"brave","hasApiKeyArg":false,"cleared":false}',
  );
});
