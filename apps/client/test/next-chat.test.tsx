import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat.tsx";

test("NextChatPage renders header, message stream, attachments, recipient bar, and all 5 right-sidebar tabs", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    platform: "macos",
  });

  // 1. Chat header shows title + shortened project path chip (no machine chip)
  expect(app.texts()).toContain("~/Developer/eta");
  expect(app.texts()).not.toContain("mac-studio");

  // 2. Message stream shows user & agent messages, process strip, artifact & draft tiles
  expect(app.texts()).toContain("Swiss Redesign Prototype");
  expect(app.texts()).toContain("Polish dark mode shadows");
  await app.press("id:next-process-strip >> nth=0");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("text:read_file");
  const processBox = app.layout("id:next-process-modal")!;
  expect(processBox.width).toBe(960);
  expect(processBox.height).toBe(700);
  await app.press("label:Close");
  await app.waitFor("id:next-process-modal", { state: "gone" });

  // 3. Recipient selector bar works (no Everyone toggle)
  expect(app.texts()).not.toContain("所有人");
  await app.press("id:next-recipient-neon");
  await app.press("id:next-recipient-neon");

  // 4. Members tab shows rich Neon card (context & running task), Inspect, Action Menu, Invite, and Captain card
  expect(app.texts()).toContain("ctx 38%");
  expect(app.texts()).toContain("#817");
  await app.press("id:next-member-inspect-neon");
  await app.waitFor("id:next-member-inspect-modal");
  const inspectBox = app.layout("id:next-member-inspect-modal")!;
  expect(inspectBox.width).toBe(960);
  expect(inspectBox.height).toBe(700);
  await app.press("label:Close");
  await app.waitFor("id:next-member-inspect-modal", { state: "gone" });
  await app.press("id:next-member-menu-neon");
  await app.waitFor("id:next-member-popover-neon");
  expect(app.texts()).toContain("停止");
  await app.press("id:next-member-menu-neon");
  await app.press("id:next-invite-member-btn");
  await app.waitFor("id:next-invite-agents-modal");
  await app.press("id:next-invite-candidate-fable");
  await app.press("label:Close");
  await app.waitFor("id:next-invite-agents-modal", { state: "gone" });

  // 5. Tasks tab + Docked Detail
  await app.press("id:next-rtab-tasks");
  await app.waitFor("id:next-task-row-task-817");
  await app.press("id:next-task-row-task-817");
  await app.waitFor("id:next-docked-task-detail");
  expect(app.texts()).toContain("Neon");
  expect(app.texts()).toContain("Started implementing Chat page.");
  await app.waitFor("id:next-docked-goal");
  expect(app.texts()).toContain(
    "Build desktop chat column and 5 right-sidebar tabs.",
  );
  await app.press("id:next-docked-task-back");
  await app.waitFor("id:next-task-row-task-817");

  // 6. Artifacts tab + Advanced Filter Popover
  await app.press("id:next-rtab-artifacts");
  await app.waitFor("id:next-artifact-row-art-1");
  await app.press("id:next-artifacts-filter-btn");
  await app.waitFor("id:next-artifacts-filter-popover");
  await app.press("id:next-artifacts-task-only-toggle");
  await app.press("id:next-artifacts-filter-btn");
  await app.waitFor("id:next-artifacts-active-filters");
  expect(app.texts()).toContain("Swiss Redesign Prototype");
  expect(app.texts()).not.toContain("Architecture Notes");
  await app.press("id:next-artifacts-reset-btn");
  await app.waitFor("id:next-artifact-row-art-2");
  await app.press("id:next-artifact-row-art-1");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("id:next-artifact-preview-frame");
  const previewBox = app.layout("id:next-artifact-preview-modal")!;
  expect(previewBox.width).toBe(1216);
  expect(previewBox.height).toBe(736);
  const toolbarBox = app.layout("id:next-artifact-preview-toolbar")!;
  expect(toolbarBox.height).toBe(44);
  const frameBox = app.layout("id:next-artifact-preview-frame")!;
  expect(frameBox.x).toBe(previewBox.x);
  expect(frameBox.width).toBe(previewBox.width);
  expect(frameBox.y + frameBox.height).toBe(previewBox.y + previewBox.height);
  expect(frameBox.height).toBeGreaterThan(680);
  await app.press("label:Close");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

  // 7. Files tab IDE tree + Unified NextFilePreviewModal
  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-file-node-apps");
  await app.press("id:next-file-node-apps");
  await app.waitFor("id:next-file-node-apps/chat-page.tsx");
  await app.press("id:next-file-node-apps/chat-page.tsx");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("id:next-file-source-viewer");
  expect(app.texts()).toContain("export function NextChatPage() {");
  await app.press("label:Close");
  await app.waitFor("id:next-local-file-viewer", { state: "gone" });

  // 8. Terminal tab
  await app.press("id:next-rtab-terminal");
  await app.waitFor("id:next-tab-terminal");
});
