import { expect, open, test } from "nsh/test";

test("directory search keeps local rows during typing and only accepts the current machine reply", async () => {
  const app = await open("./fixtures/directory-parent-search.tsx", {
    width: 1024,
    height: 768,
    locale: "en-US",
  });
  const input = "label:Directory field";
  await app.press("label:New directory");
  await app.type(input, "open-source/");
  const local = "text:~/open-source/weapp-local";
  expect(app.shows(local)).toBe(true);
  await app.waitFor("label:Reply: open-source/");
  expect(app.texts().filter((text) => text.startsWith("Reply:"))).toEqual([
    "Reply: open-source/",
  ]);
  await app.press("label:Reply: open-source/");
  await app.waitFor("text:weapp-older");

  await app.type(input, "weapp-");
  expect(app.shows(local)).toBe(true);
  expect(app.shows("text:weapp-older")).toBe(false);
  await app.waitFor("label:Reply: open-source/weapp-");
  await app.type(input, "v");
  expect(app.shows(local)).toBe(false);
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("Chosen parent: ");

  await app.waitFor("label:Reply: open-source/weapp-v");
  await app.press("label:Reply: open-source/weapp-v");
  await app.waitUntil(() => app.texts().includes("/home/user/open-source/weapp-vite"));
  expect(app.texts()).toContain("/srv/open-source/weapp-vite");
  await app.press("label:Reply: open-source/weapp-");
  expect(app.shows("text:weapp-obsolete")).toBe(false);
  await app.keyboard.press("enter");
  await app.waitFor("text:Chosen parent: /home/user/open-source/weapp-vite");
});
