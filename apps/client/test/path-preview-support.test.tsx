import { expect, open, test } from "nsh/test";

test("file links and inline images recover when the host gains path previews", async () => {
  const app = await open("./fixtures/path-preview-support.tsx", {
    locale: "en-US",
    width: 1000,
    height: 800,
  });
  const hint = "Update the Host in Settings to preview this file.";
  await app.waitFor(`text:${hint}`);
  await app.press("text:Open file");
  await app.waitFor("label:Copy path");
  expect(app.texts().filter((text) => text === hint).length).toBe(2);
  expect(app.shows("label:Retry")).toBe(false);
  await app.press("label:Close");
  // the viewer covers the page until it has left
  await app.waitUntil(
    () => app.texts().filter((text) => text === hint).length === 1,
  );
  expect(app.shows("text:Reads: 0")).toBe(true);

  await app.press("label:Connect updated host");
  await app.waitFor("label:Thumbnail");
  expect(app.shows(`text:${hint}`)).toBe(false);
  await app.press("text:Open file");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("workstation:")),
  );
  await app.press("label:Close");
  expect(app.shows("text:Reads: 2")).toBe(true);
});
