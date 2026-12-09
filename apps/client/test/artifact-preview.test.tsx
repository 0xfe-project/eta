import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/artifact-preview.tsx";

test("switches from a text preview to printable HTML to a download-only report", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1440,
    height: 900,
  });
  expect(app.shows("label:Export PDF")).toBe(false);
  await app.press("label:Open in new window");
  expect(app.openedUrls()).toEqual([
    "http://host.test/preview/cap/files/report.md",
  ]);

  await app.press("label:Artifact version");
  await app.press("label:Version 2");
  expect(app.shows("label:Export PDF")).toBe(true);
  await app.press("label:Open in new window");
  expect(app.openedUrls().at(-1)).toBe(
    "http://host.test/preview/cap/files/prototype.html",
  );

  await app.press("label:Artifact version");
  await app.press("label:Version 1");
  await app.waitFor("text:Available as a ZIP download");
  expect(app.shows("label:Export PDF")).toBe(false);
  expect(app.shows("label:Open in new window")).toBe(false);
  await app.press("label:Download");
  expect(app.openedUrls().at(-1)).toBe(
    "http://host.test/artifacts/report/1/archive.zip",
  );
});

test("a phone offers the ZIP directly for a version it cannot show", async () => {
  const app = await open(fixture, { platform: "web", width: 390, height: 844 });
  await app.press("label:Artifact version");
  await app.press("label:Version 1");
  await app.waitFor("text:Available as a ZIP download");
  expect(app.shows("label:Export PDF")).toBe(false);
  await app.press("label:Download");
  expect(app.openedUrls().at(-1)).toBe(
    "http://host.test/artifacts/report/1/archive.zip",
  );
});
