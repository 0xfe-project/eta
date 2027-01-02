import { expect, open, test } from "nsh/test";
import {
  nextAutomationsRailLimits,
  nextInnerRailLimits,
  nextOuterSidebarLimits,
} from "../src/shared/next-sidebar-width";

const workspaceFixture = "./fixtures/next-workspace.tsx";
const automationsFixture = "./fixtures/next-automations.tsx";

test("expanded vs collapsed sidebar avatars preserve a monotonic visual hierarchy", async () => {
  const app = await open(workspaceFixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-desktop-sidebar");
  const expandedCaptain = app.layout("id:next-captain-avatar")!;
  const expandedGroupSlot = app.layout("id:next-conv-avatars-eta")!;
  const expandedDesignSlot = app.layout("id:next-conv-avatars-design")!;
  const expandedCaptainTitle = app.layout("id:next-captain-title")!;
  const expandedEtaTitle = app.layout("id:next-conv-title-eta")!;
  const expandedDesignTitle = app.layout("id:next-conv-title-design")!;
  expect(expandedCaptain.width).toBe(28);
  expect(expandedCaptain.height).toBe(28);
  expect(expandedGroupSlot.width).toBe(28);
  expect(expandedGroupSlot.height).toBe(28);
  expect(expandedDesignSlot.width).toBe(28);
  expect(expandedDesignSlot.height).toBe(28);
  expect(expandedEtaTitle.x).toBe(expandedCaptainTitle.x);
  expect(expandedDesignTitle.x).toBe(expandedCaptainTitle.x);

  await app.press("id:next-sidebar-collapse-btn");
  await app.waitUntil(
    () => app.layout("id:next-desktop-sidebar")?.width === 56,
  );
  await app.waitFor("id:next-conv-avatar-eta");

  const rail = app.layout("id:next-desktop-sidebar")!;
  const collapsedCaptainCard = app.layout("id:next-captain-card")!;
  const collapsedCaptain = app.layout("id:next-captain-avatar")!;
  const collapsedGroupRow = app.layout("id:next-conv-row-eta")!;
  const collapsedGroup = app.layout("id:next-conv-avatar-eta")!;

  expect(collapsedCaptainCard.height).toBe(32);
  expect(collapsedCaptain.width).toBe(20);
  expect(collapsedCaptain.height).toBe(20);
  expect(collapsedGroupRow.width).toBe(28);
  expect(collapsedGroupRow.height).toBe(28);
  expect(collapsedGroup.width).toBe(18);
  expect(collapsedGroup.height).toBe(18);

  expect(collapsedCaptain.width).toBeLessThan(expandedCaptain.width);
  expect(collapsedGroup.width).toBeLessThan(expandedGroupSlot.width);
  expect(collapsedCaptain.width).toBeGreaterThan(collapsedGroup.width);
  expect(collapsedCaptain.x + collapsedCaptain.width).toBeLessThanOrEqual(
    rail.x + rail.width,
  );
  expect(collapsedGroup.x + collapsedGroup.width).toBeLessThanOrEqual(
    rail.x + rail.width,
  );
});

test("dragged sidebar width persists and inherits across Chat, Settings, Plugins, Skills, and Pending", async () => {
  const app = await open(workspaceFixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-desktop-sidebar");
  expect(app.layout("id:next-desktop-sidebar")?.width).toBe(288);

  await app.drag("id:pane-handle-sidebar", { x: 48 });
  await app.waitUntil(
    () => app.layout("id:next-desktop-sidebar")?.width === 336,
  );
  expect(app.storage()["eta.sidebar.width"]).toBe("336");

  // Settings inherits 336px with 0px jump and shares the same resize handle state.
  await app.press("id:next-nav-settings");
  await app.waitFor("id:next-settings-nav");
  expect(app.layout("id:next-settings-nav")?.width).toBe(336);

  await app.drag("id:pane-handle-settings", { x: 16 });
  await app.waitUntil(() => app.layout("id:next-settings-nav")?.width === 352);
  expect(app.storage()["eta.sidebar.width"]).toBe("352");

  await app.press("id:next-settings-back-btn");
  await app.waitFor("id:next-desktop-sidebar");
  expect(app.layout("id:next-desktop-sidebar")?.width).toBe(352);

  // Plugins (Installed) and Skills share 352px and stay synchronized when dragged.
  await app.press("id:next-nav-more");
  await app.waitFor("id:next-nav-plugins");
  await app.press("id:next-nav-plugins");
  await app.waitFor("id:next-plugins-rail");
  expect(app.layout("id:next-plugins-rail")?.width).toBe(352);

  await app.press("role:tab[Skills]");
  await app.waitFor("id:next-skills-rail");
  expect(app.layout("id:next-skills-rail")?.width).toBe(352);

  await app.drag("id:pane-handle-skills", { x: -32 });
  await app.waitUntil(() => app.layout("id:next-skills-rail")?.width === 320);
  expect(app.layout("id:next-desktop-sidebar")?.width).toBe(320);
  expect(app.storage()["eta.sidebar.width"]).toBe("320");

  // Pending inherits 320px.
  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-list");
  expect(app.layout("id:next-inbox-list")?.width).toBe(320);

  // Persists across reload.
  const restored = await open(workspaceFixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: app.storage(),
  });
  await restored.waitFor("id:next-desktop-sidebar");
  expect(restored.layout("id:next-desktop-sidebar")?.width).toBe(320);
  restored.dispose();
});

test("Automations report run rail inherits eta.sidebar.width and clamps cleanly at 340px", async () => {
  const inherited = await open(automationsFixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: { "eta.sidebar.width": "320" },
  });
  await inherited.press("id:next-auto-attn-open-r1");
  await inherited.waitFor("id:next-auto-runs-rail");
  expect(inherited.layout("id:next-auto-runs-rail")?.width).toBe(320);
  inherited.dispose();

  const clamped = await open(automationsFixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: { "eta.sidebar.width": "420" },
  });
  await clamped.press("id:next-auto-attn-open-r1");
  await clamped.waitFor("id:next-auto-runs-rail");
  expect(clamped.layout("id:next-auto-runs-rail")?.width).toBe(340);
  clamped.dispose();
});

test("sidebar width clamps preserve Tablet and Phone layout bounds with zero overflow", async () => {
  expect(nextOuterSidebarLimits(768)).toEqual({ min: 260, max: 348 });
  expect(nextOuterSidebarLimits(600)).toEqual({ min: 260, max: 260 });
  expect(nextInnerRailLimits(640)).toEqual({ min: 260, max: 280 });
  expect(nextAutomationsRailLimits(420, 768)).toEqual({
    min: 180,
    max: 180,
    draggable: false,
  });

  const tablet = await open(workspaceFixture, {
    platform: "web",
    width: 768,
    height: 1024,
    locale: "en-US",
    storage: { "eta.sidebar.width": "420" },
  });
  await tablet.waitFor("id:next-desktop-sidebar");
  expect(tablet.layout("id:next-desktop-sidebar")?.width).toBe(348);

  await tablet.press("id:next-nav-settings");
  await tablet.waitFor("id:next-settings-nav");
  expect(tablet.layout("id:next-settings-nav")?.width).toBe(348);
  await tablet.press("id:next-settings-back-btn");

  await tablet.press("id:next-nav-pending");
  await tablet.waitFor("id:next-inbox-phone-stack");
  const inboxList = tablet.layout("id:next-inbox-list")!;
  expect(inboxList.x + inboxList.width).toBeLessThanOrEqual(768);

  await tablet.press("id:next-nav-more");
  await tablet.press("id:next-nav-plugins");
  await tablet.waitFor("id:next-plugins-installed-stack");
  const pluginsRail = tablet.layout("id:next-plugins-rail")!;
  expect(pluginsRail.x + pluginsRail.width).toBeLessThanOrEqual(768);
  tablet.dispose();

  const phone = await open(workspaceFixture, {
    platform: "web",
    width: 390,
    height: 844,
    locale: "en-US",
    storage: { "eta.sidebar.width": "420" },
  });
  await phone.waitFor("id:next-phone-chat-list");
  const chatList = phone.layout("id:next-phone-chat-list")!;
  expect(chatList.x + chatList.width).toBeLessThanOrEqual(390);
  await phone.press("id:next-phone-tab-pending");
  await phone.waitFor("id:next-inbox-page");
  const phoneInbox = phone.layout("id:next-inbox-list")!;
  expect(phoneInbox.x + phoneInbox.width).toBeLessThanOrEqual(390);
  await phone.press("id:next-phone-tab-more");
  await phone.press("id:next-phone-more-settings");
  await phone.waitFor("id:next-settings-page");
  const phoneSettings = phone.layout("id:next-settings-nav")!;
  expect(phoneSettings.x + phoneSettings.width).toBeLessThanOrEqual(390);
  phone.dispose();
});
