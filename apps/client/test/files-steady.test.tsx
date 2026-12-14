import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// A host snapshot arrives for a target the panel does not read. The directory stays (no
// skeleton), an open preview stays, and the shell is not opened again. Browsing the files starts
// no shell: only the Terminal tab does.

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
  return app;
}

async function push(app: App) {
  const before = times(app, "call:pushed");
  await app.press("label:Push state");
  await app.waitUntil(() => times(app, "call:pushed") > before);
}

test("an unrelated host push leaves the directory up, and no shell starts", async () => {
  const app = await filesTab();
  expect(times(app, "call:directory")).toBe(1);

  await push(app);

  expect(app.shows("label:app.ts")).toBe(true);
  expect(app.shows("label:README.md")).toBe(true);
  expect(app.shows("label:Loading files…")).toBe(false);
  expect(times(app, "call:directory")).toBe(1);
  expect(times(app, "call:terminal")).toBe(0);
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
  expect(times(app, "call:terminal")).toBe(0);
});

test("the Terminal tab opens one shell, which a push does not open again", async () => {
  const app = await filesTab();
  await app.press("label:Terminal");
  await app.waitUntil(() => log(app).includes("call:terminalAttach"));
  expect(times(app, "call:terminalOpen")).toBe(1);

  await push(app);
  // Back to the files and to the shell again: it is attached to, not opened, and not closed.
  await app.press("label:Files");
  await app.waitFor("label:app.ts");
  await app.press("label:Terminal");
  await app.waitUntil(() => times(app, "call:terminalAttach") === 2);
  expect(times(app, "call:terminalOpen")).toBe(1);
  expect(times(app, "call:terminalClose")).toBe(0);
});

test("the browser and the preview do not reset each other", async () => {
  const app = await filesTab();
  await app.press("label:README.md");
  await app.waitUntil(() => log(app).includes("A short plan."));
  // Preview is #1114: the file's own text, in a code fence, not a rendered page.
  expect(log(app)).toContain("# Notes");
  expect(times(app, "call:readFile")).toBe(1);
  expect(times(app, "call:directory")).toBe(1);

  await app.press("label:Close");
  await app.waitUntil(() => !log(app).includes("A short plan."));
  expect(app.shows("label:app.ts")).toBe(true);
  expect(times(app, "call:directory")).toBe(1);
});
