import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// A host snapshot arrives for a target the Files tab does not read. The directory
// stays (no skeleton), an open preview stays, and the shell is not closed and
// opened again. The browser, the preview and the terminal share one panel and
// do not reset each other.

const openOptions = { width: 1440, height: 900, locale: "en-US" } as const;

function log(app: App) {
  return app.texts().join("\n");
}

function times(app: App, marker: string) {
  return log(app).split(marker).length - 1;
}

async function filesTab() {
  const app = await open("./fixtures/files-steady.tsx", openOptions);
  await app.press("label:Files");
  await app.waitFor("label:app.ts");
  await app.waitUntil(() => log(app).includes("call:terminalOpen"));
  return app;
}

async function push(app: App) {
  const before = times(app, "call:pushed");
  await app.press("label:Push state");
  await app.waitUntil(() => times(app, "call:pushed") > before);
}

test("an unrelated host push leaves the directory and the terminal up", async () => {
  const app = await filesTab();
  expect(times(app, "call:directory")).toBe(1);
  expect(times(app, "call:terminalOpen")).toBe(1);

  await push(app);

  expect(app.shows("label:app.ts")).toBe(true);
  expect(app.shows("label:README.md")).toBe(true);
  expect(app.shows("label:Loading files…")).toBe(false);
  expect(times(app, "call:directory")).toBe(1);
  expect(times(app, "call:terminalOpen")).toBe(1);
  expect(times(app, "call:terminalClose")).toBe(0);
  expect(app.shows("label:Terminal")).toBe(true);
});

test("an unrelated host push leaves an open preview on screen", async () => {
  const app = await filesTab();
  await app.press("label:app.ts");
  await app.waitUntil(() => log(app).includes("steady-preview-body"));
  expect(times(app, "call:readFile")).toBe(1);

  await push(app);

  expect(log(app)).toContain("steady-preview-body");
  expect(app.shows("label:Loading file…")).toBe(false);
  expect(times(app, "call:readFile")).toBe(1);
  expect(times(app, "call:directory")).toBe(1);
  expect(times(app, "call:terminalOpen")).toBe(1);
  expect(times(app, "call:terminalClose")).toBe(0);
});

test("the browser, the preview, and the terminal do not reset each other", async () => {
  const app = await filesTab();
  await app.press("label:README.md");
  await app.waitUntil(() => log(app).includes("A short plan."));
  // Preview is #1114: the file's own text, in a code fence, not a rendered page.
  expect(log(app)).toContain("# Notes");
  expect(times(app, "call:readFile")).toBe(1);
  expect(times(app, "call:directory")).toBe(1);
  expect(times(app, "call:terminalOpen")).toBe(1);
  expect(times(app, "call:terminalClose")).toBe(0);
  expect(app.shows("label:Terminal")).toBe(true);

  await app.press("label:Close");
  await app.waitUntil(() => !log(app).includes("A short plan."));
  expect(app.shows("label:app.ts")).toBe(true);
  expect(times(app, "call:directory")).toBe(1);
  expect(times(app, "call:terminalOpen")).toBe(1);
  expect(times(app, "call:terminalClose")).toBe(0);
});
