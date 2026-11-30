import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// Markdown in the workspace browser opens rendered and can switch to highlighted
// source. The preview is projects.readFile, the same modal the directory browser uses.

const openOptions = { width: 1440, height: 900, locale: "en-US" } as const;
const fixture = "./fixtures/files-panel.tsx";

function hasText(app: App, needle: string) {
  return app.texts().some((text) => text.includes(needle));
}

test("a markdown file opens rendered and can show its highlighted source", async () => {
  const app = await open(fixture, openOptions);
  await app.press("label:Files");
  await app.waitFor("text:README.md");
  await app.press("label:README.md");
  await app.waitFor("text:README.md · 26 B");
  expect(hasText(app, "Rivus")).toBe(true);
  expect(hasText(app, "Workspace readme.")).toBe(true);
  expect(hasText(app, "# Rivus")).toBe(false);

  await app.press("label:Source");
  await app.waitUntil(() => hasText(app, "# Rivus"));
  expect(app.shows("label:Markdown")).toBe(true);

  await app.press("label:Preview");
  await app.waitUntil(() => !hasText(app, "# Rivus"));
  expect(hasText(app, "Workspace readme.")).toBe(true);
});

test("embedded HTML renders, and source still shows the file", async () => {
  const app = await open(fixture, openOptions);
  await app.press("label:Files");
  await app.waitFor("text:GUIDE.md");
  await app.press("label:GUIDE.md");
  await app.waitFor("text:GUIDE.md · 324 B");
  expect(hasText(app, "bold")).toBe(true);
  expect(hasText(app, "a link")).toBe(true);
  expect(hasText(app, "snippet")).toBe(true);
  expect(hasText(app, "Title")).toBe(true);
  expect(hasText(app, "banner")).toBe(true);
  expect(hasText(app, "visible")).toBe(true);
  expect(hasText(app, "bad")).toBe(true);
  expect(hasText(app, "<p")).toBe(false);
  expect(hasText(app, "<strong>")).toBe(false);
  expect(hasText(app, "alert(1)")).toBe(false);
  expect(hasText(app, "onclick")).toBe(false);
  expect(hasText(app, "javascript:")).toBe(false);

  await app.press("label:Source");
  await app.waitUntil(() => hasText(app, "alert(1)"));
  expect(hasText(app, "<p align")).toBe(true);
  expect(app.shows("label:Preview")).toBe(true);
});

test("a source file is highlighted and has no markdown toggle", async () => {
  const app = await open(fixture, openOptions);
  await app.press("label:Files");
  await app.waitFor("text:src");
  await app.press("label:src");
  await app.waitFor("text:app.ts");
  await app.press("label:app.ts");
  await app.waitFor("text:src/app.ts · 33 B");
  expect(hasText(app, "export const greeting = 'hello';")).toBe(true);
  expect(app.shows("label:TypeScript")).toBe(true);
  expect(app.shows("label:Source")).toBe(false);
});
