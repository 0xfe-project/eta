import type { LayoutTreeNode } from "nsh/test";
import { expect, open, test } from "nsh/test";
import {
  formatPhoneTabBadge,
  resolvePhoneTabId,
  resolvePhoneTabIndex,
} from "../src/next/navigation/phone-tab-bar";

const fixture = "./fixtures/mobile-nav-tabbar.tsx";

function findNode(
  nodes: LayoutTreeNode[],
  testID: string,
): LayoutTreeNode | undefined {
  for (const node of nodes) {
    if (node.testID === testID) return node;
    const found = findNode(node.children, testID);
    if (found) return found;
  }
  return undefined;
}

test("NextPhoneTabBar resolves tab ids, indices, and badges accurately", () => {
  expect(resolvePhoneTabId("chat")).toBe("chat");
  expect(resolvePhoneTabId("captain")).toBe("chat");
  expect(resolvePhoneTabId("pending")).toBe("pending");
  expect(resolvePhoneTabId("tasks")).toBe("tasks");
  expect(resolvePhoneTabId("more")).toBe("more");
  expect(resolvePhoneTabId("routines")).toBe("more");
  expect(resolvePhoneTabId("plugins")).toBe("more");
  expect(resolvePhoneTabId("settings")).toBe("more");

  expect(resolvePhoneTabIndex("chat")).toBe(0);
  expect(resolvePhoneTabIndex("pending")).toBe(1);
  expect(resolvePhoneTabIndex("tasks")).toBe(2);
  expect(resolvePhoneTabIndex("more")).toBe(3);
  expect(resolvePhoneTabIndex("usage")).toBe(3);

  expect(formatPhoneTabBadge(0)).toBeUndefined();
  expect(formatPhoneTabBadge(3)).toBe("3");
  expect(formatPhoneTabBadge(99)).toBe("99");
  expect(formatPhoneTabBadge(120)).toBe("99+");
});

test("NextPhoneTabBar uses native TabBar ONLY on iOS", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "ios",
    locale: "en-US",
  });

  expect(app.shows("text:nativeTabBar:true")).toBe(true);
  const tabBarNode = findNode(app.layoutTree(), "next-phone-tab-bar");
  expect(tabBarNode?.type).toBe("native");
  // Custom tab Views are NOT mounted on iOS when native TabBar is active.
  expect(app.shows("id:next-phone-tab-chat")).toBe(false);
  expect(app.shows("id:next-phone-tab-tasks")).toBe(false);

  // Toggling pending count and hidden prop updates cleanly without crashing.
  await app.press("id:set-pending-high");
  await app.press("id:set-pending-zero");
  await app.press("id:toggle-hidden");
  expect(findNode(app.layoutTree(), "next-phone-tab-bar")?.type).toBe("native");
});

test("NextPhoneTabBar keeps custom tab bar on Android (never native TabBar)", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    locale: "en-US",
  });

  expect(app.shows("text:nativeTabBar:false")).toBe(true);
  expect(findNode(app.layoutTree(), "next-phone-tab-bar")?.type).toBe("view");
  expect(app.shows("id:next-phone-tab-bar")).toBe(true);
  expect(app.shows("id:next-phone-tab-chat")).toBe(true);
  expect(app.shows("id:next-phone-tab-pending")).toBe(true);
  expect(app.shows("id:next-phone-tab-tasks")).toBe(true);
  expect(app.shows("id:next-phone-tab-more")).toBe(true);
  expect(app.shows("text:3")).toBe(true);

  await app.press("id:next-phone-tab-tasks");
  expect(app.shows("text:page:tasks")).toBe(true);

  await app.press("id:set-pending-high");
  expect(app.shows("text:99+")).toBe(true);
});

test("NextPhoneTabBar keeps custom tab bar on Web and Desktop", async () => {
  for (const platform of ["web", "macos"] as const) {
    const app = await open(fixture, {
      width: 390,
      height: 844,
      platform,
      locale: "en-US",
    });

    expect(app.shows("text:nativeTabBar:false")).toBe(true);
    expect(findNode(app.layoutTree(), "next-phone-tab-bar")?.type).toBe("view");
    expect(app.shows("id:next-phone-tab-chat")).toBe(true);
    expect(app.shows("id:next-phone-tab-more")).toBe(true);

    await app.press("id:next-phone-tab-more");
    expect(app.shows("text:page:more")).toBe(true);
  }
});
