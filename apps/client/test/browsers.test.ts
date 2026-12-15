import type { BrowserInfo } from "../src/shared/browsers";
import { expect, test } from "nsh/test";
import {
  createPreferredBrowser,
  formatBrowserName,
  isBrowserPickerModifier,
  listInstalledBrowsers,
  openExternalLink,
  openLinkOrPickBrowser,
  PREFERRED_BROWSER_STORAGE_KEY,
  SYSTEM_BROWSER_ID,
} from "../src/shared/browsers";
import { openArtifactInBrowser } from "../src/shared/preview-url";

test("createPreferredBrowser defaults to system, loads stored value, and persists changes", async () => {
  const store = new Map<string, string>([
    [PREFERRED_BROWSER_STORAGE_KEY, "firefox-stable"],
  ]);
  const storage = {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.set(key, value);
    },
  };
  const pref = createPreferredBrowser(storage);
  await Promise.resolve();
  expect(pref.id()).toBe("firefox-stable");

  pref.set("chrome-beta");
  expect(pref.id()).toBe("chrome-beta");
  expect(store.get(PREFERRED_BROWSER_STORAGE_KEY)).toBe("chrome-beta");

  pref.set("");
  expect(pref.id()).toBe(SYSTEM_BROWSER_ID);
  expect(store.get(PREFERRED_BROWSER_STORAGE_KEY)).toBe(SYSTEM_BROWSER_ID);
});

test("openExternalLink uses openUrl for system default", async () => {
  const calls: string[] = [];
  const res = await openExternalLink("https://example.com", {
    browserId: SYSTEM_BROWSER_ID,
    os: "macos",
    openWith: () => {
      throw new Error("should not call openWith");
    },
    openDefault: async (url) => {
      calls.push(url);
      return { opened: true };
    },
  });
  expect(res).toEqual({ opened: true });
  expect(calls).toEqual(["https://example.com"]);
});

test("openExternalLink routes explicit browser through openUrlWith on desktop", async () => {
  const withCalls: Array<[string, string]> = [];
  const defaultCalls: string[] = [];
  const res = await openExternalLink("https://example.com", {
    browserId: "zen-stable",
    os: "linux",
    openWith: (url, id) => {
      withCalls.push([url, id]);
    },
    openDefault: async (url) => {
      defaultCalls.push(url);
      return { opened: true };
    },
  });
  expect(res).toEqual({ opened: true });
  expect(withCalls).toEqual([["https://example.com", "zen-stable"]]);
  expect(defaultCalls).toEqual([]);
});

test("openExternalLink routes non-http schemes like x-apple.systempreferences to openUrl", async () => {
  const defaultCalls: string[] = [];
  const res = await openExternalLink(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
    {
      browserId: "zen-stable",
      os: "macos",
      openWith: () => {
        throw new Error("should not call openWith for non-http scheme");
      },
      openDefault: async (url) => {
        defaultCalls.push(url);
        return { opened: true };
      },
    },
  );
  expect(res).toEqual({ opened: true });
  expect(defaultCalls).toEqual([
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  ]);
});

test("openExternalLink falls back to openUrl on ERR_NSH_BROWSERS_NOT_INSTALLED and ERR_NSH_BROWSERS_UNKNOWN_ID", async () => {
  for (const code of [
    "ERR_NSH_BROWSERS_NOT_INSTALLED",
    "ERR_NSH_BROWSERS_UNKNOWN_ID",
  ]) {
    const defaultCalls: string[] = [];
    const res = await openExternalLink("https://example.com", {
      browserId: "arc-default",
      os: "macos",
      openWith: () => {
        const err = new Error(code) as Error & { code: string };
        err.code = code;
        throw err;
      },
      openDefault: async (url) => {
        defaultCalls.push(url);
        return { opened: true };
      },
    });
    expect(res).toEqual({ opened: true });
    expect(defaultCalls).toEqual(["https://example.com"]);
  }
});

test("openExternalLink falls back to openUrl on non-desktop platforms (web/iOS/Android)", async () => {
  for (const os of ["web", "ios", "android"]) {
    const defaultCalls: string[] = [];
    const res = await openExternalLink("https://example.com", {
      browserId: "chrome-stable",
      os,
      openWith: () => {
        throw new Error("should not call openWith on non-desktop");
      },
      openDefault: async (url) => {
        defaultCalls.push(url);
        return { opened: true };
      },
    });
    expect(res).toEqual({ opened: true });
    expect(defaultCalls).toEqual(["https://example.com"]);
  }
});

test("listInstalledBrowsers returns empty on non-desktop or error", () => {
  expect(
    listInstalledBrowsers({
      os: "web",
      list: () => [
        {
          id: "chrome-stable",
          name: "Chrome",
          channel: "stable",
          isDefault: true,
        },
      ],
    }),
  ).toEqual([]);
  expect(
    listInstalledBrowsers({
      os: "macos",
      list: () => {
        throw new Error("boom");
      },
    }),
  ).toEqual([]);
});

test("formatBrowserName appends channel only when multiple channels exist and name omits it", () => {
  const browsers: BrowserInfo[] = [
    { id: "chrome-stable", name: "Chrome", channel: "stable", isDefault: true },
    {
      id: "chrome-beta",
      name: "Chrome Beta",
      channel: "beta",
      isDefault: false,
    },
    { id: "zen-stable", name: "Zen", channel: "stable", isDefault: false },
    {
      id: "zen-twilight",
      name: "Twilight",
      channel: "twilight",
      isDefault: false,
    },
    {
      id: "firefox-stable",
      name: "Firefox",
      channel: "stable",
      isDefault: false,
    },
  ];
  expect(formatBrowserName(browsers[0], browsers)).toBe("Chrome (stable)");
  expect(formatBrowserName(browsers[1], browsers)).toBe("Chrome Beta");
  expect(formatBrowserName(browsers[2], browsers)).toBe("Zen (stable)");
  expect(formatBrowserName(browsers[3], browsers)).toBe("Twilight");
  expect(formatBrowserName(browsers[4], browsers)).toBe("Firefox");
});

test("isBrowserPickerModifier and openLinkOrPickBrowser handle Option/Alt+Click and Ctrl+Shift+Click", async () => {
  // macOS: Option+Click and Cmd+Option+Click trigger picker; Shift+Click variants are rejected
  expect(isBrowserPickerModifier({ alt: true }, "macos")).toBe(true);
  expect(isBrowserPickerModifier({ alt: true, platform: true }, "macos")).toBe(
    true,
  );
  expect(
    isBrowserPickerModifier({ platform: true, shift: true }, "macos"),
  ).toBe(false);
  expect(isBrowserPickerModifier({ alt: true, shift: true }, "macos")).toBe(
    false,
  );
  expect(isBrowserPickerModifier({ control: true, shift: true }, "macos")).toBe(
    false,
  );

  // Windows / Linux: Alt+Click and Ctrl+Shift+Click trigger picker
  expect(isBrowserPickerModifier({ alt: true }, "linux")).toBe(true);
  expect(isBrowserPickerModifier({ alt: true }, "windows")).toBe(true);
  expect(isBrowserPickerModifier({ alt: true, shift: true }, "linux")).toBe(
    false,
  );
  expect(isBrowserPickerModifier({ control: true, shift: true }, "linux")).toBe(
    true,
  );
  expect(
    isBrowserPickerModifier({ control: true, shift: true }, "windows"),
  ).toBe(true);
  expect(
    isBrowserPickerModifier({ control: true, shift: false }, "windows"),
  ).toBe(false);

  const popupCalls: number[] = [];
  const withCalls: Array<[string, string]> = [];
  await openLinkOrPickBrowser(
    "https://example.com",
    {
      modifiers: { alt: true },
      pagePosition: { x: 10, y: 20 },
    },
    {
      os: "macos",
      list: () => [
        {
          id: "safari-stable",
          name: "Safari",
          channel: "stable",
          isDefault: true,
        },
        { id: "zen-stable", name: "Zen", channel: "stable", isDefault: false },
      ],
      openWith: (url, id) => {
        withCalls.push([url, id]);
      },
      popup: async (items) => {
        popupCalls.push(items.length);
        // Trigger the second browser ("Zen") from the popup
        const zenItem = items[3];
        if (zenItem && "onSelect" in zenItem) zenItem.onSelect?.();
      },
    },
  );
  expect(popupCalls).toEqual([4]); // System default + separator + 2 browsers
  expect(withCalls).toEqual([["https://example.com", "zen-stable"]]);
});

test("openArtifactInBrowser forwards event modifiers to openLinkOrPickBrowser", async () => {
  const host = {
    address: () => ({ origin: "http://127.0.0.1:4321" }),
    call: async <T>(_target: string, _action: string, _args?: unknown) =>
      ({ url: "/preview/art-1/v2" }) as T,
  };
  const browsers: BrowserInfo[] = [
    {
      id: "safari-stable",
      name: "Safari",
      channel: "stable",
      isDefault: true,
    },
    { id: "zen-stable", name: "Zen", channel: "stable", isDefault: false },
  ];

  // Option/Alt+Click pops up the browser picker
  const popupCounts: number[] = [];
  const pickedCalls: Array<[string, string]> = [];
  const openedWithPicker = await openArtifactInBrowser(
    host,
    "art-1",
    2,
    { modifiers: { alt: true } },
    {
      os: "macos",
      list: () => browsers,
      openWith: (url, id) => {
        pickedCalls.push([url, id]);
      },
      openDefault: async () => ({ opened: true }),
      popup: async (items) => {
        popupCounts.push(items.length);
        const zenItem = items[3];
        if (zenItem && "onSelect" in zenItem) zenItem.onSelect?.();
      },
    },
  );
  expect(openedWithPicker).toBe(true);
  expect(popupCounts).toEqual([4]);
  expect(pickedCalls).toEqual([
    ["http://127.0.0.1:4321/preview/art-1/v2", "zen-stable"],
  ]);

  // Plain click opens directly without popping up the menu
  const directCalls: string[] = [];
  let popupCalled = false;
  const openedDirectly = await openArtifactInBrowser(
    host,
    "art-1",
    2,
    { modifiers: {} },
    {
      os: "macos",
      browserId: SYSTEM_BROWSER_ID,
      list: () => browsers,
      openDefault: async (url) => {
        directCalls.push(url);
        return { opened: true };
      },
      popup: async () => {
        popupCalled = true;
      },
    },
  );
  expect(openedDirectly).toBe(true);
  expect(popupCalled).toBe(false);
  expect(directCalls).toEqual(["http://127.0.0.1:4321/preview/art-1/v2"]);
});
