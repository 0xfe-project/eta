import { expect, open, test } from "nsh/test";
import { RIGHT_TABS_STORAGE_KEY } from "../src/shared/next-layout-order";
import { avatarSeedFor } from "../src/shared/templates/gallery-helpers";

const fixture = "./fixtures/next-shell-stack2.tsx";

test("Direction A 5-Tab switches pills, supports Colorful/Mono icon variant, and keeps horizontal drag reorder", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-rtab-members");
  await app.waitFor("id:next-rtab-artifacts");

  // Active pill (Members) is wider than inactive icon-only tabs
  const membersInitial = app.layout("id:next-rtab-members")!;
  const artifactsInitial = app.layout("id:next-rtab-artifacts")!;
  expect(membersInitial.width).toBeGreaterThan(artifactsInitial.width + 20);

  // Switch active pill to Artifacts
  await app.press("id:next-rtab-artifacts");
  await app.waitUntil(
    () =>
      (app.layout("id:next-rtab-artifacts")?.width ?? 0) >
      (app.layout("id:next-rtab-members")?.width ?? 999) + 20,
  );

  // Toggle Colorful <-> Mono icon variant cleanly without layout regression
  await app.press("id:test-toggle-icon-variant");
  await app.waitFor("text:icon:mono");
  expect(app.layout("id:next-rtab-artifacts")?.width).toBeGreaterThan(
    app.layout("id:next-rtab-members")!.width + 20,
  );

  // Drag Files before Members
  const filesBox = app.layout("id:next-rtab-files")!;
  const membersBox = app.layout("id:next-rtab-members")!;
  const dx = membersBox.x + 2 - (filesBox.x + filesBox.width / 2);
  await app.drag("id:next-rtab-files", { x: dx, y: 0 });
  await app.waitUntil(() => Boolean(app.storage()[RIGHT_TABS_STORAGE_KEY]));
  const order = JSON.parse(app.storage()[RIGHT_TABS_STORAGE_KEY] ?? "[]");
  expect(order[0]).toBe("files");
});

test("Right-rail toggle collapses/expands the 292px sidebar and persists across reload", async () => {
  const opts = {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
  } as const;
  const app = await open(fixture, opts);
  await app.waitFor("id:next-right-sidebar");
  await app.waitFor("id:next-chat-rail-toggle");
  expect(app.layout("id:next-right-sidebar")?.width).toBe(292);

  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar", { state: "gone" });
  await app.waitUntil(() => app.storage()["eta.panel.open"] === "false");

  const saved = app.storage();
  app.dispose();

  const reopened = await open(fixture, { ...opts, storage: saved });
  await reopened.waitFor("id:next-chat-rail-toggle");
  await reopened.waitFor("id:next-right-sidebar", { state: "gone" });

  await reopened.press("id:next-chat-rail-toggle");
  await reopened.waitFor("id:next-right-sidebar");
  expect(reopened.layout("id:next-right-sidebar")?.width).toBe(292);
});

test("Narrow viewport (<1200px & <1080px) keeps Next UI mounted, keeps left sidebar expanded by default, auto-collapses right rail, and toggles slide-over drawer", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1024,
    height: 768,
    locale: "en-US",
  });

  await app.waitFor("id:next-workspace");
  await app.waitFor("id:next-desktop-sidebar");
  await app.waitFor("id:next-chat-rail-toggle");

  // No Legacy fallback: Next left sidebar starts expanded at <1080px while right rail auto-collapses
  expect(app.layout("id:next-desktop-sidebar")?.width).toBeGreaterThan(100);
  expect(app.shows("id:next-right-sidebar")).toBe(false);

  // User can collapse and re-expand the narrow left sidebar
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitUntil(
    () => app.layout("id:next-desktop-sidebar")?.width === 56,
  );
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitUntil(
    () => (app.layout("id:next-desktop-sidebar")?.width ?? 0) > 100,
  );

  // Right-rail toggle opens slide-over drawer; close button, Escape, and backdrop dismiss it
  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-drawer");
  await app.waitFor("id:next-right-sidebar-close");
  await app.press("id:next-right-sidebar-close");
  await app.waitFor("id:next-right-sidebar-drawer", { state: "gone" });

  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-drawer");
  await app.keyboard.press("Escape");
  await app.waitFor("id:next-right-sidebar-drawer", { state: "gone" });

  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-backdrop");
  await app.press("id:next-right-sidebar-backdrop");
  await app.waitFor("id:next-right-sidebar-drawer", { state: "gone" });
});

test("SystemNotifications stays quiet when disabled or foregrounded and raises desktop banner when backgrounded", async () => {
  const shown: Array<{ id: string; title: string; body: string }> = [];
  let pressListener: ((payload: { id: string }) => void) | undefined;

  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    modules: {
      nsh: {
        "Notifications.show": (n: {
          id: string;
          title: string;
          body: string;
        }) => {
          shown.push(n);
          return true;
        },
        "Notifications.on": (
          event: string,
          handler: (payload: { id: string }) => void,
        ) => {
          if (event === "press") pressListener = handler;
          return () => {};
        },
      },
    },
  });

  await app.waitFor("id:next-workspace");

  // In background with notifications enabled -> raises banner
  await app.setLifecycle("background");
  await app.press("id:test-trigger-pending-notif");
  await app.waitUntil(() => shown.length === 1);
  expect(shown[0]!.id).toBe("eta:waiting:design");

  // Pressing the notification routes to the target conversation when handler is wired
  if (pressListener) {
    pressListener({ id: "eta:waiting:design" });
    await app.waitFor("text:Swiss Redesign");
  }

  // Disabled -> does not raise another banner
  await app.press("id:test-toggle-notif-enabled");
  await app.waitFor("text:notif:false");
  await app.press("id:test-trigger-pending-notif");
  expect(shown.length).toBe(1);
});

test("Sidebar conversation context menu supports Rename, Reset Context, and Archive with Undo toast", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-conv-row-design");

  // 1. Rename
  await app.rightClick("id:next-conv-row-design");
  await app.waitFor("id:next-conv-context-menu");
  await app.press("id:next-conv-context-menu >> text:Rename…");
  await app.waitFor("id:next-rename-group-modal");
  await app.clear("id:next-rename-group-input");
  await app.type("id:next-rename-group-input", "Swiss Design v2");
  await app.press("id:next-rename-group-save");
  await app.waitFor("id:next-rename-group-modal", { state: "gone" });
  expect(app.texts()).toContain("Swiss Design v2");

  // 2. Reset context
  await app.rightClick("id:next-conv-row-design");
  await app.waitFor("id:next-conv-context-menu");
  await app.press("id:next-conv-context-menu >> text:Clear context…");
  await app.waitFor("id:next-reset-context-modal");
  await app.press("id:next-reset-context-confirm");
  await app.waitFor("id:next-reset-context-modal", { state: "gone" });
  expect(app.texts().join("\n")).toContain(
    'conversations.resetContext:{"conversationId":"design"}',
  );

  // 3. Archive + Undo toast
  await app.rightClick("id:next-conv-row-design");
  await app.waitFor("id:next-conv-context-menu");
  await app.press("id:next-conv-context-menu >> text:Archive…");
  await app.waitFor("id:next-archive-group-modal");
  await app.press("id:next-archive-group-confirm");
  await app.waitFor("id:next-conv-row-design", { state: "gone" });
  await app.waitFor("id:toast");
  await app.press("id:toast >> label:Undo");
  await app.waitFor("id:next-conv-row-design");
});

test("Settings > Agents hides standalone TemplateGallery button while deep links and Plugins bundled agents still import with avatarSeed", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Settings > Agents hides the standalone Template Gallery entry button
  await app.press("id:next-nav-settings");
  await app.waitFor("id:next-settings-page");
  await app.press("id:next-settings-nav-agents");
  await app.waitFor("id:next-agents-new-btn");
  expect(app.shows("id:next-agents-templates-btn")).toBe(false);
  expect(app.texts()).not.toContain("From templates");

  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-modal");
  expect(app.texts()).not.toContain("From templates");
  expect(app.shows("id:next-template-gallery-modal")).toBe(false);
  await app.press("label:Cancel");
  await app.waitFor("id:next-agent-modal", { state: "gone" });

  // 2. Deep link opens TemplateGallery on requested template and imports with avatarSeed
  await app.press("id:test-deep-link-template");
  await app.waitFor("id:next-template-gallery-modal");
  expect(app.texts()).toContain("Triage");

  await app.type("id:next-template-search", "pr reviewer");
  await app.waitFor("id:next-template:pr-reviewer");
  await app.press("id:next-template:pr-reviewer");
  await app.type("id:next-template-name", "Harbor");
  await app.press("id:next-template-import-btn");
  await app.waitFor("id:next-template-gallery-modal", { state: "gone" });

  const callsText = app.texts().join("\n");
  expect(callsText).toContain('"name":"Harbor"');
  expect(callsText).toContain(`"avatarSeed":"${avatarSeedFor("pr-reviewer")}"`);
  expect(callsText).toContain("conversations.create");

  // 3. Plugin bundled agent Import button opens TemplateGallery preloaded with parent plugin draft
  await app.press("id:next-nav-more");
  await app.waitFor("id:next-nav-plugins");
  await app.press("id:next-nav-plugins");
  await app.waitFor("id:next-plugin-agent-import-standup-bot");
  await app.press("id:next-plugin-agent-import-standup-bot");
  await app.waitFor("id:next-template-gallery-modal");
  expect(app.texts()).toContain("Standup Bot");
  expect(app.texts().join("\n")).toContain("Parent plugin: slack-tools");
});

test("Captain direct initializes lazily on navigation and retries cleanly on error", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-captain-card");
  await app.press("id:test-toggle-captain-fail");
  await app.waitFor("text:capfail:true");

  await app.press("id:next-captain-card");
  await app.waitFor("id:next-captain-retry-btn");

  await app.press("id:test-toggle-captain-fail");
  await app.waitFor("text:capfail:false");
  await app.press("id:next-captain-retry-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("captain.direct"));
  await app.waitFor("id:next-captain-retry-btn", { state: "gone" });
});

test("Captain context menu clears the private conversation in expanded and collapsed Next sidebar", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  const card = "id:next-captain-card";
  await app.waitFor(card);
  await app.press(card);
  await app.waitUntil(() => app.texts().join(" ").includes("captain.direct"));
  const reset = async () => {
    await app.rightClick(card);
    await app.waitFor("id:next-captain-context-menu");
    expect(app.shows("text:Archive…")).toBe(false);
    expect(app.shows("text:Rename…")).toBe(false);
    await app.press("id:next-captain-context-menu >> text:Clear context…");
    await app.waitFor("id:next-reset-context-modal");
  };
  await reset();
  await app.press("id:next-reset-context-cancel");
  expect(app.texts().join(" ")).not.toContain("conversations.resetContext:");
  await app.press("id:next-sidebar-collapse-btn");
  await reset();
  await app.press("id:next-reset-context-confirm");
  await app.waitFor("id:next-reset-context-modal", { state: "gone" });
  expect(app.texts().join(" ")).toContain(
    'conversations.resetContext:{"conversationId":"captain-chat"}',
  );
});
