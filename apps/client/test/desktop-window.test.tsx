import { expect, open, test } from "nsh/test";
import { windowMaterial } from "../src/desktop/material";
import { palette } from "../src/shared/theme";

const fixture = "./fixtures/desktop-window.tsx";
const styleKey = "eta.appearance.uiVersion";
const materialKey = "eta.appearance.windowTransparency";
const rgba = (hex: string) => `${hex}ff`;

test("window materials are scoped to desktop platform support", () => {
  expect(windowMaterial("windows").backdrop).toBe("popover");
  expect(windowMaterial("macos").backdrop).toBe("sidebar");
  expect(windowMaterial("linux")).toEqual({
    transparent: true,
    backdrop: "none",
  });
});

test("existing profiles retain both interface styles and older clients can read changes", async () => {
  const app = await open(fixture, {
    platform: "web",
    storage: { [styleKey]: "next" },
  });
  expect(app.shows("id:desktop-window-bar")).toBe(false);
  await app.waitFor("text:colorful");
  await app.press("id:style");
  expect(app.storage()[styleKey]).toBe("legacy");
  const restored = await open(fixture, {
    platform: "web",
    storage: app.storage(),
  });
  await restored.waitFor("text:minimalist");
  await restored.press("id:style");
  expect(restored.storage()[styleKey]).toBe("next");
});

test("macOS hides the main window on close and brings the same window back on reopen", async () => {
  const app = await open(fixture, { platform: "macos" });
  const main = app.window("main");
  await app.waitFor("id:desktop-window-bar");
  await app.press("id:count");
  await app.press("id:count");
  await app.waitFor("text:count:2");
  for (let cycle = 0; cycle < 2; cycle++) {
    await main.pressClose();
    expect(main.state()?.visible).toBe(false);
    await app.reopen();
    expect(main.state()?.visible).toBe(true);
    await app.waitFor("text:count:2");
    await app.reopen();
    expect(app.count("id:desktop-window-bar")).toBe(1);
  }
});

for (const platform of ["windows", "linux", "macos"] as const) {
  test(`${platform} window controls and saved transparency`, async () => {
    const app = await open(fixture, { platform, width: 480, height: 420 });
    await app.waitFor("id:desktop-window-bar");
    expect(app.shows("id:window-close")).toBe(platform !== "macos");
    if (platform !== "macos") {
      const x = ["close", "minimize", "maximize"].map(
        (name) => app.layout(`id:window-${name}`)?.x,
      );
      expect(x).toEqual([8, 32, 56]);
      await app.hover("id:window-minimize");
      for (const action of ["close", "minimize", "maximize"]) {
        const target = app.layout(`id:window-${action}`)!;
        const mark = app.layout(`id:window-${action}-mark`)!;
        expect(mark.x + mark.width / 2).toBe(target.x + target.width / 2);
        expect(mark.y + mark.height / 2).toBe(target.y + target.height / 2);
      }
    }
    const linux = platform === "linux";
    await app.waitFor(linux ? "text:solid" : "text:glass");
    await app.press("id:material");
    expect(app.storage()[materialKey]).toBe(String(linux));
    const restored = await open(fixture, { platform, storage: app.storage() });
    await restored.waitFor(linux ? "text:glass" : "text:solid");
    expect(restored.viewStyle("id:material")?.backgroundColor).toEqual(
      app.viewStyle("id:material")?.backgroundColor,
    );
  });
}

test("Colorful aligns desktop actions with Minimalist and keeps chat in place on collapse", async () => {
  const app = await open("./fixtures/next-workspace.tsx", {
    platform: "windows",
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });
  await app.waitFor("id:window-close");
  const sidebar = "id:next-desktop-sidebar";
  const toggle = "id:next-sidebar-collapse-btn";
  const host = app.layout("id:next-host-btn")!;
  const search = app.layout("id:next-sidebar-search-btn")!;
  const collapse = app.layout(toggle)!;
  const plus = app.layout("id:next-sidebar-new-group-btn")!;
  const group = app.layout("text:群聊与会话")!;
  const top = app.layout("id:next-chat-header")!.y;
  const width = app.layout(sidebar)!.width;
  expect(host.x).toBeGreaterThan(app.layout("id:window-maximize")!.x);
  expect(search.x).toBeGreaterThan(host.x + host.width);
  expect(collapse.x).toBeGreaterThan(search.x);
  expect(collapse.x + collapse.width).toBe(width - 8);
  expect(plus.x).toBeGreaterThan(group.x + group.width);
  expect(plus.y + plus.height / 2).toBe(group.y + group.height / 2);
  await app.press("id:next-sidebar-search-btn");
  await app.waitFor("id:next-search-palette");
  await app.keyboard.press("escape");
  await app.waitFor("id:next-search-palette", { state: "gone" });
  await app.press("id:next-sidebar-new-group-btn");
  await app.waitFor("id:next-new-conversation-modal");
  await app.press("id:next-new-conversation-cancel");
  await app.waitFor("id:next-new-conversation-modal", { state: "gone" });
  await app.press(toggle);
  expect(app.count("id:window-close")).toBe(1);
  expect(app.layout(sidebar)!.width).toBe(64);
  expect(app.layout(sidebar)!.y).toBe(0);
  expect(app.layout("id:window-maximize")!.clipped).toBe(false);
  expect(app.layout(toggle)!.y).toBeGreaterThan(
    app.layout("id:window-close")!.y,
  );
  expect(app.layout("id:next-chat-header")!.y).toBe(top);
  await app.press(toggle);
  expect(app.layout(sidebar)!.width).toBe(width);
  expect(app.layout("id:next-sidebar-new-group-btn")).toEqual(plus);
  expect(app.layout("id:next-chat-header")!.y).toBe(top);
  await app.press("label:设置");
  await app.waitFor("id:settings-window-transparency");
  await app.press("id:settings-window-transparency");
  expect(app.storage()[materialKey]).toBe("false");
  await app.press("id:next-settings-back-btn");
  await app.waitFor("id:next-right-sidebar");
  for (const id of ["next-desktop-sidebar", "next-right-sidebar"]) {
    expect(app.viewStyle(`id:${id}`)?.backgroundColor?.slice(-2)).toBe("ff");
  }
});

test("Linux keeps the window controls above reconnect and the narrow chat list", async () => {
  const narrow = await open("./fixtures/next-workspace.tsx", {
    platform: "linux",
    width: 480,
    height: 650,
  });
  await narrow.waitFor("id:next-phone-chat-list");
  expect(narrow.count("id:window-close")).toBe(1);
  expect(narrow.layout("id:next-phone-chat-list")?.y).toBe(44);
  const app = await open("./fixtures/next-shell-parity.tsx", {
    platform: "linux",
    width: 1280,
    height: 800,
  });
  await app.waitFor("id:window-close");
  const y = app.layout("id:window-close")?.y;
  await app.press("id:test-toggle-disconnected");
  await app.waitFor("id:next-reconnecting-banner");
  expect(app.count("id:window-close")).toBe(1);
  expect(app.layout("id:window-close")?.y).toBe(y);
  const closeBox = app.layout("id:window-close")!;
  const bannerBox = app.layout("id:next-reconnecting-banner")!;
  expect(bannerBox.y).toBeGreaterThanOrEqual(closeBox.y + closeBox.height);
});

test("Collapsed desktop actions support search and opening and cancelling a group", async () => {
  const app = await open("./fixtures/next-workspace.tsx", {
    platform: "windows",
    width: 920,
    height: 800,
  });
  await app.waitFor("id:next-sidebar-collapse-btn");
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitFor("id:next-sidebar-collapsed-new-group-btn");
  await app.press("id:next-sidebar-collapsed-new-group-btn");
  await app.waitFor("id:next-new-conversation-modal");
  await app.press("id:next-new-conversation-cancel");
  await app.waitFor("id:next-new-conversation-modal", { state: "gone" });
  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.keyboard.press("escape");
  await app.waitFor("id:next-search-palette", { state: "gone" });
  await app.press("id:next-sidebar-collapse-btn");
  await app.press("id:next-host-btn");
  await app.waitFor("id:next-host-switcher-menu");
});

test("Both Appearance pages share the Linux material switch", async () => {
  const app = await open("./fixtures/browser-settings.tsx", {
    platform: "linux",
    width: 1200,
    height: 1300,
    locale: "en-US",
  });
  await app.press("id:settings-window-transparency");
  expect(app.storage()[materialKey]).toBe("true");
  await app.press("id:switch-legacy");
  await app.press("label:Window transparency");
  expect(app.storage()[materialKey]).toBe("false");
});

test("Minimalist preserves the ruled sidebar, group action and chat position across collapse", async () => {
  const app = await open("./fixtures/desktop-settings-page.tsx", {
    platform: "windows",
    width: 1280,
    height: 800,
    locale: "zh-CN",
    storage: { "eta.sidebar.width": "315" },
  });
  const sidebar = "id:desktop-sidebar";
  await app.waitFor("id:sidebar-collapse-icon");
  expect(app.layout("id:desktop-sidebar >> label:任务")!.width).toBe(
    app.layout(sidebar)!.width - 1,
  );
  expect(app.layout("label:收起侧栏")!.x).toBeGreaterThan(
    app.layout("label:搜索对话")!.x,
  );
  const plus = app.layout("id:sidebar-new-group-icon")!;
  const group = app.layout("text:群组")!;
  expect(plus.y + plus.height / 2).toBe(group.y + group.height / 2);
  await app.press("text:Design review >> nth=0");
  await app.waitFor("id:conversation-messages");
  const top = app.layout("id:conversation-messages")!.y;
  const width = app.layout(sidebar)!.width;
  await app.press("label:收起侧栏");
  expect(app.layout(sidebar)!.width).toBe(64);
  expect(app.layout(sidebar)!.y).toBe(0);
  expect(app.layout("id:conversation-messages")!.y).toBe(top);
  expect(app.count("id:window-close")).toBe(1);
  expect(app.layout("id:window-maximize")!.clipped).toBe(false);
  expect(app.count("label:新建群组")).toBe(1);
  await app.press("label:展开侧栏");
  expect(app.layout(sidebar)!.width).toBe(width);
  expect(app.layout("id:sidebar-new-group-icon")).toEqual(plus);
});

for (const [style, entry, left, parent, center, right] of [
  [
    "Minimalist",
    "./fixtures/desktop-settings-page.tsx",
    "desktop-sidebar",
    "workspace-content",
    "conversation-canvas",
    "conversation-panel",
  ],
  [
    "Colorful",
    "./fixtures/next-workspace.tsx",
    "next-desktop-sidebar",
    "next-chat-page",
    "next-chat-canvas",
    "next-right-sidebar",
  ],
] as const) {
  test(`${style} lets the window show through both sidebars while keeping chat opaque`, async () => {
    const app = await open(entry, {
      platform: "windows",
      width: 1280,
      height: 800,
    });
    await app.waitFor(`id:${right}`);
    const fill = (id: string) => app.viewStyle(`id:${id}`)?.backgroundColor;
    expect(fill(right)).toBe(fill(left));
    expect(fill(right)?.slice(-2)).toBe("d6");
    expect(app.shows(`id:${parent}`)).toBe(true);
    expect(Boolean(fill(parent))).toBe(false);
    expect(fill(center)?.slice(-2)).toBe("ff");
  });
}

for (const [style, entry, settings, nav] of [
  [
    "Minimalist",
    "./fixtures/desktop-settings-page.tsx",
    "label:Settings",
    "settings-navigation",
  ],
  [
    "Colorful",
    "./fixtures/next-workspace.tsx",
    "id:next-nav-settings",
    "next-settings-nav",
  ],
] as const) {
  test(`${style} Settings carries its section list's material up to the window's top`, async () => {
    const app = await open(entry, {
      platform: "macos",
      width: 1280,
      height: 800,
      locale: "en-US",
    });
    await app.waitFor(settings);
    await app.press(settings);
    await app.waitFor(`id:${nav}`);
    const list = app.viewStyle(`id:${nav}`)?.backgroundColor;
    expect(list?.slice(-2)).toBe("80");
    expect(app.viewStyle("id:desktop-window-bar-column")?.backgroundColor).toBe(
      list,
    );
    expect(app.layout("id:desktop-window-bar-column")?.width).toBe(
      app.layout(`id:${nav}`)?.width,
    );
  });
}

test("a narrow window has a solid bar above its solid rail", async () => {
  const app = await open("./fixtures/desktop-settings-page.tsx", {
    platform: "macos",
    width: 700,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:desktop-window-bar");
  expect(app.shows("id:desktop-window-bar-column")).toBe(false);
});

test("Settings in a narrow window leaves the window controls uncovered", async () => {
  const app = await open("./fixtures/desktop-settings-page.tsx", {
    platform: "windows",
    width: 760,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:window-maximize");
  await app.press("label:Settings");
  await app.waitFor("id:settings-navigation");
  const maximize = app.layout("id:window-maximize")!;
  expect(app.layout("id:settings-navigation")!.y).toBeGreaterThanOrEqual(
    maximize.y + maximize.height,
  );
});

for (const [width, steps, heading, maximize] of [
  [500, [], "text:Tasks", "id:window-maximize"],
  [
    1280,
    ["text:Open task"],
    "label:Back",
    "id:task-layer >> id:window-maximize",
  ],
] as const) {
  test(`a task opened from Pending starts below the window controls at ${width}`, async () => {
    const app = await open("./fixtures/pending-nav.tsx", {
      platform: "windows",
      width,
      height: 800,
      locale: "en-US",
    });
    const row = "text:#481 Keep phone list timestamps on a single line";
    for (const step of ["text:Pending", row, ...steps]) {
      await app.waitFor(step);
      await app.press(step);
    }
    await app.waitFor("id:task-layer");
    const controls = app.layout(maximize)!;
    expect(app.layout(`id:task-layer >> ${heading}`)!.y).toBeGreaterThanOrEqual(
      controls.y + controls.height,
    );
  });
}

for (const [style, entry, settings, sidebar, panel, sections] of [
  [
    "Minimalist",
    "./fixtures/desktop-settings-page.tsx",
    "label:Settings",
    "id:desktop-sidebar >> text:GROUPS",
    "id:conversation-panel >> text:0 members",
    "id:settings-navigation >> text:APP & SYSTEM",
  ],
  [
    "Colorful",
    "./fixtures/next-workspace.tsx",
    "id:next-nav-settings",
    "id:next-desktop-sidebar >> text:GROUPS & CHATS",
    "id:next-right-sidebar >> text:3 members",
    "id:next-settings-nav >> text:App & System",
  ],
] as const) {
  test(`${style} draws secondary text on the window material in a theme's stronger ink`, async () => {
    const app = await open(entry, {
      platform: "macos",
      width: 1280,
      height: 800,
      locale: "en-US",
      storage: { fixturePalette: "rosePine" },
    });
    const ink = rgba(palette("light", "rosePine").mutedInk);
    await app.waitFor(panel);
    expect(app.spanStyle(sidebar).color).toBe(ink);
    expect(app.spanStyle(panel).color).toBe(ink);
    await app.press(settings);
    await app.waitFor(sections);
    expect(app.spanStyle(sections).color).toBe(ink);
  });

  test(`${style} keeps the default palette's secondary text on the window material`, async () => {
    const app = await open(entry, {
      platform: "macos",
      width: 1280,
      height: 800,
      locale: "en-US",
    });
    await app.waitFor(panel);
    expect(app.spanStyle(sidebar).color).toBe(rgba(palette("light").muted));
  });
}

test("a narrow window's solid section list keeps a theme's secondary text", async () => {
  const app = await open("./fixtures/desktop-settings-page.tsx", {
    platform: "macos",
    width: 760,
    height: 800,
    locale: "en-US",
    storage: { fixturePalette: "rosePine" },
  });
  await app.waitFor("label:Settings");
  await app.press("label:Settings");
  const heading = "id:settings-navigation >> text:APP & SYSTEM";
  await app.waitFor(heading);
  expect(app.spanStyle(heading).color).toBe(
    rgba(palette("light", "rosePine").muted),
  );
});
