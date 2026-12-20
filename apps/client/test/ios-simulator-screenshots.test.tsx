import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/ios-simulator-showcase.tsx";
const shotDir = ".nsh/ios-screenshots";

let canCaptureScreenshots = true;

async function capture(app: App, name: string): Promise<void> {
  if (!canCaptureScreenshots) return;
  try {
    await app.wait(600);
    await app.screenshot(`${shotDir}/${name}`);
  } catch {
    // Headless runs do not render pixels and reject app.screenshot().
    canCaptureScreenshots = false;
  }
}

test("NextWorkspace iOS phone flow pushes/pops chat via NavStack and captures iOS Simulator screenshots", async () => {
  const app = await open(fixture, {
    colorScheme: "light",
    locale: "en-US",
  });

  await app.waitFor("id:next-phone-chat-list");
  expect(app.shows("id:next-phone-chat-list")).toBe(true);
  await capture(app, "01-ios-chat-list-light.png");

  // Push Chat detail via native UINavigationController (hidesBottomBarWhenPushed).
  await app.press("text:eta");
  await app.waitFor("id:next-chat-page");
  expect(app.shows("id:next-chat-page")).toBe(true);
  await capture(app, "02-ios-chat-detail-light.png");

  // Pop back via custom header Back button -> native UITabBar returns.
  await app.press("id:next-chat-back-btn");
  await app.waitFor("id:next-phone-chat-list");
  expect(app.shows("id:next-phone-chat-list")).toBe(true);
  await capture(app, "03-ios-chat-list-after-back-light.png");

  // Dark mode: real iOS Liquid Glass UITabBar + NavStack.
  await app.setColorScheme("dark");
  await capture(app, "04-ios-chat-list-dark.png");

  await app.press("text:eta");
  await app.waitFor("id:next-chat-page");
  await capture(app, "05-ios-chat-detail-dark.png");
}, 120_000);
