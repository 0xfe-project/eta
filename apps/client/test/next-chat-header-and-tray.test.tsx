import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-header-and-tray.tsx";

test("NextChatHeader shortens home paths, hides Captain path, and removes machine chip", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Group chat header via NextChatPage shows shortened path and omits machine name
  await app.waitFor("id:next-chat-header");
  expect(app.shows("id:next-chat-header-path")).toBe(true);
  expect(app.texts()).toContain("~/Developer/eta");
  expect(app.texts()).not.toContain("/home/akrc/Developer/eta");
  expect(app.texts()).not.toContain("mac-studio");

  // 2. Captain chat header via NextChatPage hides both project path and machine chips
  await app.host.send("mode-captain");
  await app.waitFor("text:Standing by.");
  expect(app.count("id:next-chat-header-path")).toBe(0);
  expect(app.texts()).toContain("Captain");
  expect(app.texts()).not.toContain("/home/akrc/.eta/captain");
  expect(app.texts()).not.toContain("~/.eta/captain");
  expect(app.texts()).not.toContain("mac-studio");

  // 3. Direct NextChatHeader variants (Linux, macOS, Windows, Captain)
  await app.host.send("mode-header-cases");
  await app.waitFor("id:hdr-linux");
  expect(app.texts()).toContain("~/Developer/eta");
  expect(app.texts()).toContain("~/repo");
  expect(app.texts()).toContain("~\\repo");
  expect(app.count("id:next-chat-header-path")).toBe(3);
  expect(app.texts()).not.toContain("/home/akrc/.eta/captain");
  expect(app.texts()).not.toContain("~/.eta/captain");
});
