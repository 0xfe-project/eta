import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-shell-parity.tsx";

test("NextWorkspace fixes duplicate Captain card, supports Cmd+K quick switcher, host switcher, and reconnecting banner", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Captain exclusion in Members grid: nshvm includes ["neon", "gold", "captain"]
  // Regular member cards render neon & gold ONLY; Captain does not appear in Members tab.
  await app.waitFor("id:next-member-card-neon");
  await app.waitFor("id:next-member-card-gold");
  expect(app.count("id:next-member-captain-card")).toBe(0);
  expect(app.count("id:next-member-card-captain")).toBe(0);
  expect(app.texts()).toContain("2 members");

  // 2. Host switcher popover: open via ETA button, verify saved hosts, switch host, dismiss via Escape
  await app.press("id:next-host-btn");
  await app.waitFor("id:next-host-switcher-menu");
  expect(app.texts()).toContain("Local Dev");
  expect(app.texts()).toContain("Remote Box");

  // Dismiss host switcher via Escape
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.count("id:next-host-switcher-menu") === 0);

  // Reopen and switch to Remote Box
  await app.press("id:next-host-btn");
  await app.waitFor("id:next-host-switcher-menu");
  await app.press("id:next-host-item-https://remote.example.com");
  await app.waitFor("text:switched:https://remote.example.com");

  // Reopen and press Add host
  await app.press("id:next-host-btn");
  await app.waitFor("id:next-host-add-btn");
  await app.press("id:next-host-add-btn");
  await app.waitFor("text:connect:1");

  // 3. Reconnecting banner: toggle disconnected state -> banner appears -> press Change host -> hides when reconnected
  expect(app.count("id:next-reconnecting-banner")).toBe(0);
  await app.press("id:test-toggle-disconnected");
  await app.waitFor("id:next-reconnecting-banner");
  await app.press("id:next-reconnecting-change-host-btn");
  await app.waitFor("text:connect:2");
  await app.press("id:test-toggle-disconnected");
  expect(app.count("id:next-reconnecting-banner")).toBe(0);

  // 4. Global Cmd/Ctrl+K Quick Switcher: open via sidebar search icon, search & jump to task #42
  await app.press("id:next-sidebar-search-btn");
  await app.waitFor("id:next-search-palette");
  await app.waitFor("id:next-search-palette-input");
  await app.type("id:next-search-palette-input", "42");
  await app.waitFor("id:next-search-row-task:task-42");
  await app.press("id:next-search-row-task:task-42");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-search-palette", { state: "gone" });

  // Open via Cmd/Ctrl+K shortcut and dismiss via Escape
  await app.keyboard.press("mod+k");
  await app.waitFor("id:next-search-palette");
  await app.keyboard.press("escape");
  await app.waitFor("id:next-search-palette", { state: "gone" });
  expect(app.count("id:next-search-palette")).toBe(0);
});
