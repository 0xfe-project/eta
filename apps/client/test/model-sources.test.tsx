import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const providerCalls = (app: App, action: "save" | "delete") =>
  app.texts().filter((text) => text.startsWith(`providers.${action} `));

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
  [320, 640],
]) {
  test(`reads the visible list once and keeps details free of billing controls at ${width}`, async () => {
    const app = await open("./fixtures/model-sources.tsx", {
      width,
      height,
      locale: "en-US",
    });
    await app.waitFor("text:USD 1");
    expect(app.texts()).toContain("CNY 0.00");
    expect(app.texts()).toContain("0% used this week");
    await app.press("label:Lab · codex · active · 37.5% used this week");
    expect(app.texts()).not.toContain("37.5% used this week");
    expect(app.texts()).not.toContain("Refresh subscriptions");
    await app.press("Connection");
    expect(app.texts()).toContain("Lab · Team · active");
    expect(app.texts()).toContain("visits 1");
    await app.press("id:settings-section >> label:Back");
    await app.waitFor("text:USD 2");
    await app.press("label:Source · USD 2 · CNY 0.00");
    expect(app.texts()).not.toContain("Check balance");
    await app.press("Check");
    expect(app.texts()).toContain("Working");
    await app.press("label:model");
    expect(app.texts()).toContain("providers.save");
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`Connection tab edits API key, URL, and headers inline while preserving models and removing cleanly at ${width}`, async () => {
    const app = await open("./fixtures/model-sources.tsx", {
      width,
      height,
      urlScheme: "eta://fixture/connection",
      locale: "en-US",
    });
    await app.waitFor("text:USD 1");
    await app.press("label:Source · USD 1 · CNY 0.00");
    await app.press("Connection");

    // Redesigned remove area: muted explanation + single "Remove this source" button.
    expect(app.texts()).toContain(
      "Agents using these models will need another source.",
    );
    expect(app.shows("label:Remove this source")).toBe(true);
    expect(app.shows("label:Remove")).toBe(false);

    // 1. Inline API key change + clear key, preserving models & headers.
    await app.press("label:Change API key");
    expect(app.shows("label:Model IDs separated by commas")).toBe(false);
    await app.type("label:New API key", "sk-updated-123");
    await app.press("label:Save API key");
    await app.waitUntil(() => providerCalls(app, "save").length === 1);
    const keySave = providerCalls(app, "save")[0]!;
    expect(keySave).toContain('"apiKey":"sk-updated-123"');
    expect(keySave).toContain('"X-Existing":"one"');
    expect(keySave).toContain('"model-a"');
    expect(keySave).toContain('"model-b"');

    await app.press("label:Change API key");
    await app.press("label:Clear key");
    await app.waitUntil(() => providerCalls(app, "save").length === 2);
    const clearSave = providerCalls(app, "save")[1]!;
    expect(clearSave).toContain('"apiKey":null');
    expect(clearSave).toContain('"model-a"');
    expect(clearSave).toContain('"model-b"');
    expect(app.texts()).toContain("No API key saved");

    // 2. Advanced -> inline URL validation and save (omits apiKey, keeps models & headers).
    await app.press("label:Advanced: URL, headers");
    await app.press("label:Change URL");
    await app.clear("label:URL");
    await app.type("label:URL", "ftp://bad.example");
    await app.press("label:Save URL");
    expect(app.texts()).toContain(
      "Enter an http:// or https:// URL without embedded credentials.",
    );
    expect(providerCalls(app, "save")).toHaveLength(2);

    await app.clear("label:URL");
    await app.type("label:URL", "https://proxy.example.com/v1");
    await app.press("label:Save URL");
    await app.waitUntil(() => providerCalls(app, "save").length === 3);
    const urlSave = providerCalls(app, "save")[2]!;
    expect(urlSave).toContain('"baseUrl":"https://proxy.example.com/v1"');
    expect(urlSave).not.toContain('"apiKey"');
    expect(urlSave).toContain('"X-Existing":"one"');
    expect(urlSave).toContain('"model-a"');
    expect(urlSave).toContain('"model-b"');
    expect(app.texts()).toContain("https://proxy.example.com/v1");

    // 3. Inline Headers editor: validate invalid header name, add regular & null-suppressed headers, then clear all.
    await app.press("label:Change headers");
    await app.press("label:Add header");
    await app.type("label:Header name >> nth=1", "Bad Header");
    await app.type("label:Header value >> nth=1", "val");
    await app.press("label:Save headers");
    expect(app.texts()).toContain(
      'Invalid header name "Bad Header". Use standard HTTP header token characters without spaces.',
    );
    expect(providerCalls(app, "save")).toHaveLength(3);

    await app.clear("label:Header name >> nth=1");
    await app.type("label:Header name >> nth=1", "X-Team");
    await app.clear("label:Header value >> nth=1");
    await app.type("label:Header value >> nth=1", "core");
    await app.press("label:Add header");
    await app.type("label:Header name >> nth=2", "User-Agent");
    await app.press("label:Save headers");
    await app.waitUntil(() => providerCalls(app, "save").length === 4);
    const headersSave = providerCalls(app, "save")[3]!;
    expect(headersSave).toContain(
      '"headers":{"X-Existing":"one","X-Team":"core","User-Agent":null}',
    );
    expect(headersSave).not.toContain('"apiKey"');
    expect(headersSave).toContain('"model-a"');
    expect(headersSave).toContain('"model-b"');
    expect(app.texts()).toContain("X-Existing, X-Team, User-Agent (omitted)");

    await app.press("label:Change headers");
    await app.press("label:Clear all");
    await app.press("label:Save headers");
    await app.waitUntil(() => providerCalls(app, "save").length === 5);
    const clearedHeadersSave = providerCalls(app, "save")[4]!;
    expect(clearedHeadersSave).toContain('"headers":null');
    expect(clearedHeadersSave).not.toContain('"apiKey"');
    expect(clearedHeadersSave).toContain('"model-a"');
    expect(clearedHeadersSave).toContain('"model-b"');
    expect(app.texts()).toContain("None");

    // 4. Remove via updated bottom bar + confirmation modal.
    await app.press("label:Remove this source");
    await app.waitFor("text:Remove this source?");
    await app.press("label:Remove source");
    await app.waitUntil(() => providerCalls(app, "delete").length === 1);
    expect(providerCalls(app, "delete")[0]).toContain('"id":"source"');
    expect(app.shows("label:Remove this source")).toBe(false);
  });
}

for (const mode of ["legacy", "offline"]) {
  test(`silently leaves the list empty for ${mode}`, async () => {
    const app = await open("./fixtures/model-sources.tsx", {
      urlScheme: `eta://fixture/${mode}`,
      locale: "en-US",
    });
    expect(app.shows("label:Source")).toBe(true);
    expect(app.texts().join(" ")).not.toContain("%");
    expect(app.texts()).not.toContain("CNY 0.00");
    expect(app.texts().includes("visits 1")).toBe(mode === "offline");
  });
}

for (const mode of ["reentry", "host"]) {
  test(`discards the previous visit event after ${mode} and drops a rotated row`, async () => {
    const app = await open("./fixtures/model-sources.tsx", {
      width: 1024,
      height: 768,
      urlScheme: "eta://fixture/race",
      locale: "en-US",
    });
    await app.waitFor("text:visits 1");
    if (mode === "host") await app.press("Switch Host");
    else {
      await app.press("Source");
      await app.press("id:settings-section >> label:Back");
    }
    await app.waitFor("text:USD 2");
    await app.press("Release first");
    expect(app.texts()).toContain("USD 2");
    expect(app.texts()).not.toContain("USD 1");
    await app.press("Rotate");
    expect(app.texts()).not.toContain("USD 2");
    expect(app.texts()).toContain("visits 2");
    expect(app.texts()).toContain("37.5% used this week");
  });
}

test("a late event cannot populate a source removed and recreated during the visit", async () => {
  const app = await open("./fixtures/model-sources.tsx", {
    width: 1024,
    height: 768,
    urlScheme: "eta://fixture/race",
    locale: "en-US",
  });
  await app.waitFor("text:visits 1");
  await app.press("Remove row");
  expect(app.shows("label:Source")).toBe(false);
  await app.press("Restore row");
  await app.press("Release first");
  await app.waitFor("text:37.5% used this week");
  expect(app.shows("label:Source")).toBe(true);
  expect(app.texts()).not.toContain("USD 1");
  expect(app.texts()).toContain("visits 1");
});

test("reentry marks prior successes and done clears unanswered rows and ignores late events", async () => {
  const app = await open("./fixtures/model-sources.tsx", {
    width: 1024,
    height: 768,
    urlScheme: "eta://fixture/stale",
    locale: "en-US",
  });
  await app.waitFor("text:USD 1");
  await app.press("label:Source · USD 1 · CNY 0.00");
  await app.press("id:settings-section >> label:Back");
  await app.waitFor("text:visits 2");
  expect(
    app.texts().filter((text) => /^Last checked \d{2}:\d{2}$/.test(text)),
  ).toHaveLength(3);
  await app.press("Release current");
  await app.waitFor("text:42% used this week");
  expect(app.texts().join(" ")).not.toMatch(
    /Last checked|USD 1|0% used this week|99%/,
  );
});

test("disconnect ends the current visit and reconnecting does not retry it", async () => {
  const app = await open("./fixtures/model-sources.tsx", {
    width: 1024,
    height: 768,
    urlScheme: "eta://fixture/race",
    locale: "en-US",
  });
  await app.waitFor("text:visits 1");
  await app.press("Toggle connection");
  await app.press("Toggle connection");
  await app.press("Release first");
  expect(app.texts()).not.toContain("USD 1");
  expect(app.texts()).toContain("visits 1");
  await app.press("Source");
  await app.press("id:settings-section >> label:Back");
  await app.waitFor("text:USD 2");
});

test("unmount ends the visit and reopening starts a fresh one", async () => {
  const app = await open("./fixtures/model-sources.tsx", {
    width: 1024,
    height: 768,
    urlScheme: "eta://fixture/race",
    locale: "en-US",
  });
  await app.waitFor("text:visits 1");
  await app.press("Toggle settings");
  await app.press("Release first");
  expect(app.shows("label:Source")).toBe(false);
  await app.press("Toggle settings");
  await app.waitFor("text:USD 2");
  expect(app.texts()).not.toContain("USD 1");
  expect(app.texts()).toContain("visits 2");
});
